"""Consistent local backups. Never execute code from the backup on this host."""
from datetime import datetime, timezone
from hashlib import sha256
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import subprocess as sp
import tarfile
import tempfile

from release import ARCHIVE

PAYLOAD = ('database.dump', 'media.tar', ARCHIVE)
FORMAT = 'heritage-backup-v1'
MEDIA_PATH = re.compile(r'[0-9a-f-]{36}/[0-9a-f-]{36}(?:\.[a-z0-9]{1,10})?')


def check(value, message):
    if not value:
        raise SystemExit(message)


def digest(path):
    result = sha256()
    with open(path, 'rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            result.update(chunk)
    return result.hexdigest()


def validate_media(path):
    seen = set()
    files = {}
    # Read just the headers while writes are paused. The manifest hashes the
    # entire payload when packing the backup.
    with tarfile.open(path, 'r:') as media:
        for item in media:
            p = PurePosixPath(item.name)
            parts = p.parts
            check(not p.is_absolute() and '..' not in parts and str(p) not in seen and
                  item.name.removeprefix('./') == str(p) and item.size >= 0 and
                  not item.issym() and not item.islnk() and not item.issparse(), 'Invalid media archive entry.')
            seen.add(str(p))
            # Heritage generates both tree and media identifiers and never
            # derives a storage path from a user-provided original filename.
            if item.isdir() and not parts:
                continue
            check((item.isdir() and re.fullmatch(r'[0-9a-f-]{36}', str(p))) or
                  (item.isfile() and MEDIA_PATH.fullmatch(str(p))),
                  'Backup contains an unsupported media filename or type.')
            if item.isfile():
                files[str(p)] = item.size
        # tarfile accepts EOF or a bad header after a valid member. Both
        # supported writers terminate the archive with two empty blocks.
        media.fileobj.seek(media.offset)
        check(media.fileobj.read(1024) == bytes(1024), 'Incomplete media archive.')
    return files


def media_references(site):
    # JSON preserves empty strings, whitespace and newlines in invalid rows.
    result = site.sql('''SELECT COALESCE(json_agg(DISTINCT "filePath"), '[]'::json) FROM "Media"''')
    try:
        paths = json.loads(result)
    except (ValueError, TypeError):
        raise SystemExit('Could not read the database media list.') from None
    check(isinstance(paths, list) and all(isinstance(p, str) and MEDIA_PATH.fullmatch(p) for p in paths),
          'The database contains an invalid media path.')
    return set(paths)


def check_references(required, files):
    check(required <= files.keys(), 'The backup is missing media referenced by the database.')


# Run only this fixed code from the reviewed checkout, as the API user.
# Pass validated paths on stdin so they cannot appear in the command line.
CHECK_RESTORED_MEDIA = """
const fs = require('node:fs');
try {
  process.chdir(process.argv[1]);
  for (const [path, size] of Object.entries(JSON.parse(fs.readFileSync(0, 'utf8')))) {
    if (!fs.lstatSync(path.split('/')[0]).isDirectory()) process.exit(1);
    const info = fs.lstatSync(path);
    if (!info.isFile() || info.nlink !== 1 || info.size !== size) process.exit(1);
    fs.accessSync(path, fs.constants.R_OK);
  }
} catch { process.exit(1); }
"""


def backup_directory(site):
    target = site.folder / 'backups'
    check(not target.is_symlink(), 'Refusing a linked backup directory.')
    target.mkdir(mode=0o700, exist_ok=True)
    check(target.stat().st_uid == os.getuid() and not target.stat().st_mode & 0o077,
          'Backup directory must be private.')
    return target


def publish(archive, name):
    os.chmod(archive, 0o600)
    with archive.open('rb') as stream:
        os.fsync(stream.fileno())
    os.link(archive, name)


def report(name):
    print(f'Private backup saved at {name}')
    print('Contains personal data. Encrypt an off-device copy. Sessions and invitation links are excluded.')


def pack(work, name, date):
    """Package the payload after validating its media while writes are paused."""
    with (work / 'database.dump').open('rb') as db:
        check(db.read(5) == b'PGDMP', 'Expected a PostgreSQL archive.')
    metadata = dict(format=FORMAT, created=date, digests={n: digest(work / n) for n in PAYLOAD})
    (work / 'manifest.json').write_text(json.dumps(metadata, indent=2) + '\n')
    tmp = work / 'packed.tar'
    with tarfile.open(tmp, 'x') as archive:
        for n in ('manifest.json', *PAYLOAD):
            archive.add(work / n, arcname=n, recursive=False)
    publish(tmp, name)


def backup(site, *, handoff=None):
    running = site.running()
    check({'api', 'app', 'db'} <= running, 'Start this installation before making a backup.')
    target = backup_directory(site)
    date = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
    name = target / f'heritage-{site.name}-{date}.tar'
    with tempfile.TemporaryDirectory(dir=target) as directory:
        work = Path(directory)
        with (work / ARCHIVE).open('xb') as output:
            site.compose('exec', '-T', 'app', 'cat', '/usr/share/nginx/html/' + ARCHIVE, stdout=output)
        check(digest(work / ARCHIVE) == site.cfg['release']['version'],
              'The running source does not match the receipt. Check the installation.')
        print('Pausing writes while saving the database and media…', flush=True)
        previous = site.cfg
        services = ('app', 'api')
        if handoff:
            services += ('backup',)
        try:
            site.compose('stop', *services)
            with (work / 'database.dump').open('xb') as output:
                site.compose('exec', '-T', 'db', 'pg_dump', '-U', 'heritage', '-d', 'heritage',
                             '--format=custom', '--no-owner', '--no-acl', '--exclude-table-data=public."Session"',
                             '--exclude-table-data=public."PasskeyChallenge"', '--exclude-table-data=public."Invitation"',
                             stdout=output)
            required = media_references(site)
            with (work / 'media.tar').open('xb') as output:
                site.compose('run', '--rm', '-T', '--no-deps', '--entrypoint', 'tar',
                             'api', '-C', '/prod/data/media', '--exclude=./tmp', '-cf', '-', '.', stdout=output)
            try:
                files = validate_media(work / 'media.tar')
            except (tarfile.TarError, EOFError, ValueError):
                raise SystemExit('The media archive is damaged or unsupported.') from None
            check_references(required, files)
            if handoff:
                pack(work, name, date)
                report(name)
                handoff(name)
        finally:
            if site.cfg is previous:
                site.resume(tuple(service for service in services if service in running))
        if not handoff:
            pack(work, name, date)
            report(name)
    return name


def collect(site):
    check('backup' in site.running(), 'Start this installation before collecting a backup.')
    target = backup_directory(site)
    date = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
    name = target / f'heritage-{site.name}-web-{date}.tar'
    with tempfile.TemporaryDirectory(dir=target) as directory:
        work = Path(directory)
        archive = work / 'quick.tar'
        try:
            with archive.open('xb') as output:
                site.compose('exec', '-T', 'backup', 'cat', '/backups/latest.tar',
                             stdout=output, stderr=sp.DEVNULL)
        except sp.CalledProcessError:
            raise SystemExit('Could not read a completed web backup. Check its status in Heritage and try again.') from None
        unpack(archive, work)
        publish(archive, name)
    report(name)
    return name


def unpack(path, work):
    check(path.is_file() and not path.is_symlink(), 'Choose an ordinary, trusted backup file.')
    expected = set(PAYLOAD) | {'manifest.json'}
    try:
        with tarfile.open(path, 'r|') as archive:
            for item in archive:
                check(item.name in expected and item.isfile() and not item.issparse() and
                      0 < item.size <= path.stat().st_size and (item.name != 'manifest.json' or item.size <= 4096),
                      'Invalid backup entry.')
                expected.remove(item.name)
                with archive.extractfile(item) as src, (work / item.name).open('xb') as dest:
                    shutil.copyfileobj(src, dest)
        check(not expected, 'Incomplete backup.')
        metadata = json.loads((work / 'manifest.json').read_bytes())
        check(metadata['format'] == FORMAT and metadata['digests'] ==
              {name: digest(work / name) for name in PAYLOAD}, 'Backup integrity check failed.')
        files = validate_media(work / 'media.tar')
        with (work / 'database.dump').open('rb') as db:
            check(db.read(5) == b'PGDMP', 'Expected a PostgreSQL archive.')
        return files
    except (tarfile.TarError, EOFError, ValueError, TypeError, KeyError, AttributeError):
        raise SystemExit('The backup is damaged or unsupported.') from None


def restore(site, options, path, release, *, exact_source=None):
    check(not site.cfg and not site.folder.exists(), 'Restore requires a new installation name.')
    with tempfile.TemporaryDirectory(prefix='heritage-restore-') as folder:
        work = Path(folder)
        files = unpack(path, work)
        if exact_source is not None:
            check(digest(work / ARCHIVE) == exact_source,
                  'The backup source does not match the selected release.')
        # Use the current, reviewed application. Do not run the backed-up sources.
        receipt = release()
        if exact_source is not None:
            check(isinstance(receipt, dict) and receipt.get('version') == exact_source,
                  'The current source does not match the backup.')
        site.create(options, receipt, restoring=True)
        with site.stop_on_failure():
            site.compose('up', '-d', '--wait', '--wait-timeout', '120', 'db')
            check(site.sql("SELECT count(*) FROM pg_tables WHERE schemaname = 'public'") == '0',
                  'Restore requires a fresh, empty database.')
            with (work / 'database.dump').open('rb') as db:
                site.compose('exec', '-T', 'db', 'pg_restore', '--exit-on-error', '--single-transaction',
                             '--no-owner', '--no-privileges', '-U', 'heritage', '-d', 'heritage', stdin=db)
            required = media_references(site)
            check_references(required, files)
            with (work / 'media.tar').open('rb') as media:
                site.compose('run', '--rm', '-T', '--no-deps', '--entrypoint', 'tar',
                             'api', '-C', '/prod/data/media', '--no-same-owner', '--no-same-permissions',
                             '-xf', '-', stdin=media)
            if required:
                try:
                    site.compose('run', '--rm', '-T', '--no-deps', '--entrypoint', 'node',
                                 'api', '-e', CHECK_RESTORED_MEDIA, '/prod/data/media',
                                 input=json.dumps({p: files[p] for p in required}).encode())
                except sp.CalledProcessError:
                    raise SystemExit('Could not verify the restored media files.') from None
            site.sql('TRUNCATE "Session", "PasskeyChallenge", "Invitation"')
            site.up(restoring=True)
            site.update(restoring=False)
        print('Restored into an isolated installation. Sign in again to review your records and photos.')
