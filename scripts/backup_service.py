"""Private backup worker. Only progress metadata crosses the HTTP boundary."""
from datetime import datetime, timezone
import hmac
import json
import os
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import tarfile
import tempfile
from threading import Lock, Thread
import time

sys.path.insert(0, str(Path(__file__).resolve().parent))
from archives import ARCHIVE, FORMAT, PAYLOAD, digest, validate_media

STORE = Path('/backups')
CURRENT = STORE / 'latest.tar'
INCOMPLETE = STORE / '.incomplete'
SOURCE = Path(__file__).resolve().with_name(ARCHIVE)
MEDIA = Path('/media')
PATH = re.compile(r'[a-f0-9-]{36}/[a-f0-9-]{36}(?:\.[a-z0-9]{1,10})?')
LOCK = Lock()
token = os.environ.get('HERITAGE_BACKUP_TOKEN', '')
running = False
next_start = 0.0


def now():
    return datetime.now(timezone.utc)


def ensure(ok):
    if not ok:
        raise ValueError('Backup integrity check failed')


def media_archive(connection, target):
    # Include only files referenced at this snapshot. Ignore unrelated files
    # and the upload staging directory, even during an active upload.
    with tarfile.open(target, 'x') as output:
        for (relative,) in connection.execute('SELECT DISTINCT "filePath" FROM "Media" ORDER BY 1'):
            ensure(isinstance(relative, str) and PATH.fullmatch(relative))
            folder, leaf = relative.split('/')
            directory = os.open(MEDIA / folder, os.O_DIRECTORY | os.O_NOFOLLOW | os.O_RDONLY)
            try:
                fd = os.open(leaf, os.O_NOFOLLOW | os.O_RDONLY | os.O_NONBLOCK, dir_fd=directory)
                with os.fdopen(fd, 'rb') as stream:
                    info = os.fstat(stream.fileno())
                    ensure(stat.S_ISREG(info.st_mode) and info.st_nlink == 1)
                    item = tarfile.TarInfo(relative)
                    item.mode = 0o600
                    item.size = info.st_size
                    output.addfile(item, stream)
            finally:
                os.close(directory)
    validate_media(target)


def capture(work):
    import psycopg
    # Files are immutable and deletions follow removal of the media row.
    # Keep media changes waiting while copying the referenced files. Export
    # the same PostgreSQL snapshot to pg_dump. Other edits can continue.
    with psycopg.connect(connect_timeout=8) as connection:
        connection.execute('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ')
        connection.execute("SET LOCAL lock_timeout = '15s'")
        connection.execute("SET LOCAL idle_in_transaction_session_timeout = '2h'")
        connection.execute('LOCK TABLE "Media" IN SHARE MODE')
        snapshot, = connection.execute('SELECT pg_export_snapshot()').fetchone()
        media_archive(connection, work / 'media.tar')
        with (work / 'database.dump').open('xb') as output:
            subprocess.run(['pg_dump', '--no-password', '--format=custom', '--no-owner', '--no-acl',
                            '--snapshot', snapshot, '--lock-wait-timeout=15s',
                            '--exclude-table-data=public."Session"',
                            '--exclude-table-data=public."PasskeyChallenge"',
                            '--exclude-table-data=public."ArchiveGrant"',
                            '--exclude-table-data=public."ArchivePreview"',
                            '--exclude-table-data=public."Invitation"'],
                           stdout=output, stderr=subprocess.DEVNULL, check=True, timeout=3600)
    with (work / 'database.dump').open('rb') as db:
        ensure(db.read(5) == b'PGDMP')


def make_backup():
    ensure(digest(SOURCE) == os.environ['HERITAGE_SOURCE'])
    with tempfile.TemporaryDirectory(prefix='pending-', dir=STORE) as name:
        work = Path(name)
        shutil.copyfile(SOURCE, work / ARCHIVE)
        capture(work)
        receipt = dict(format=FORMAT, created=now().strftime('%Y%m%dT%H%M%S%fZ'),
                       digests={item: digest(work / item) for item in PAYLOAD})
        (work / 'manifest.json').write_text(json.dumps(receipt, indent=2) + '\n')
        output = work / 'packed.tar'
        with output.open('xb') as stream:
            with tarfile.open(fileobj=stream, mode='w') as archive:
                for item in ('manifest.json', *PAYLOAD):
                    archive.add(work / item, arcname=item, recursive=False)
            stream.flush()
            os.fsync(stream.fileno())
        # The previous complete archive survives interruption or a full disk.
        os.replace(output, CURRENT)
        fd = os.open(STORE, os.O_DIRECTORY | os.O_RDONLY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)


def worker():
    global running
    try:
        make_backup()
        INCOMPLETE.unlink(missing_ok=True)
    except (Exception, SystemExit) as error:
        # Never put PostgreSQL output, parameters, family data or paths in logs.
        print('Backup failed:', type(error).__name__, file=sys.stderr, flush=True)
    finally:
        with LOCK:
            running = False


def status():
    saved = datetime.fromtimestamp(CURRENT.stat().st_mtime, timezone.utc).isoformat() if CURRENT.is_file() else None
    state = 'running' if running else 'failed' if INCOMPLETE.exists() else 'complete' if saved else 'idle'
    return {'state': state, 'lastCompletedAt': saved}


class Requests(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def setup(self):
        self.request.settimeout(5)
        super().setup()

    def respond(self, code, details=None):
        payload = json.dumps(details or {}).encode()
        self.send_response(code)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(payload)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self):
        if self.path == '/health':
            return self.respond(200)
        if not self.allowed('/status'):
            return
        with LOCK:
            details = status()
        self.respond(200, details)

    def allowed(self, path):
        supplied = self.headers.get('Authorization', '').encode('utf-8')
        if self.path != path or not hmac.compare_digest(supplied, ('Bearer ' + token).encode()):
            self.respond(403)
            return False
        return True

    def do_POST(self):
        global running, next_start
        if not self.allowed('/start'):
            return
        with LOCK:
            if running:
                return self.respond(409)
            if time.monotonic() < next_start:
                return self.respond(429)
            try:
                INCOMPLETE.touch(mode=0o600, exist_ok=True)
                running = True
                Thread(target=worker, daemon=True).start()
            except (OSError, RuntimeError):
                running = False
                return self.respond(503)
            next_start = time.monotonic() + 60
            self.respond(202, status())


if __name__ == '__main__':
    os.umask(0o077)
    ensure(re.fullmatch('[a-f0-9]{64}', token) and digest(SOURCE) == os.environ['HERITAGE_SOURCE'])
    ensure(STORE.stat().st_uid == os.getuid() and not STORE.stat().st_mode & 0o077)
    # Only the worker has this volume. Recover temporary space after a restart.
    for folder in STORE.glob('pending-*'):
        if folder.is_dir() and not folder.is_symlink():
            shutil.rmtree(folder)
    HTTPServer(('0.0.0.0', 7080), Requests).serve_forever()
