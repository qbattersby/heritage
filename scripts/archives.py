"""Consistent local backups. Never execute code from the backup on this host."""
import copy
from datetime import datetime, timezone
from hashlib import sha256
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import subprocess as sp
import sys
import tarfile
import tempfile

from release import ARCHIVE

PAYLOAD = ('database.dump', 'media.tar', ARCHIVE)
FORMAT = 'heritage-backup-v1'
MEDIA_PATH = re.compile(r'[0-9a-f-]{36}/[0-9a-f-]{36}(?:\.[a-z0-9]{1,10})?')
# The backup worker image copies only this module, release.py and its own worker.
# Any previous_release import stays lazy inside migrate_database.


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


TABLE_NAMES = """
SELECT COALESCE(json_agg(tablename), '[]'::json)
FROM pg_tables
WHERE schemaname = 'public'
  AND tablename NOT IN ('Session', 'PasskeyChallenge', 'Invitation')
"""


def table_counts(site):
    # The backup omits these tables, so they cannot be compared after restore.
    result = site.sql(TABLE_NAMES)
    try:
        tables = json.loads(result)
    except (ValueError, TypeError):
        raise SystemExit('Could not read the database table counts.') from None
    check(isinstance(tables, list) and tables and all(
        isinstance(name, str) and name and '\x00' not in name for name in tables)
        and len(set(tables)) == len(tables), 'The database table counts are invalid.')
    parts = []
    for index, table in enumerate(tables):
        quoted = '"' + table.replace('"', '""') + '"'
        parts.append(f'SELECT {index} AS i, count(*) AS c FROM public.{quoted}')
    rows = site.sql(' UNION ALL '.join(parts)).splitlines()
    counts = {}
    seen = set()
    for row in rows:
        try:
            index_text, count_text = row.split('|')
            index, count = int(index_text), int(count_text)
        except (ValueError, TypeError):
            raise SystemExit('The database table counts are invalid.') from None
        if (not 0 <= index < len(tables) or index in seen or count < 0
                or str(index) != index_text.strip() or str(count) != count_text.strip()):
            raise SystemExit('The database table counts are invalid.')
        seen.add(index)
        counts[tables[index]] = count
    check(len(seen) == len(tables), 'The database table counts are invalid.')
    return counts


ROLE_CHECK = """
SELECT current_user, rolcanlogin, rolsuper, rolcreatedb, rolcreaterole
FROM pg_roles
WHERE rolname = current_user
"""


def check_restored_role(site):
    result = site.sql(ROLE_CHECK)
    check(isinstance(result, str) and result.strip() == 'heritage|t|f|f|f',
          'The restored database role is not a safe heritage login role.')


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
        handed_off = False
        try:
            site.compose('stop', *services)
            with (work / 'database.dump').open('xb') as output:
                site.compose('exec', '-T', 'db', 'pg_dump', '-U', 'heritage', '-d', 'heritage',
                             '--format=custom', '--no-owner', '--no-acl', '--exclude-table-data=public."Session"',
                             '--exclude-table-data=public."PasskeyChallenge"', '--exclude-table-data=public."Invitation"',
                             '--exclude-table-data=public."ArchiveGrant"', '--exclude-table-data=public."ArchivePreview"',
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
                handed_off = True
        finally:
            if not handed_off and site.cfg is previous:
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


def restore(site, options, path, release, *, exact_source=None, archive_source=None,
            after_create=None, before_start=None):
    check(not site.cfg and not site.folder.exists(), 'Restore requires a new installation name.')
    with tempfile.TemporaryDirectory(prefix='heritage-restore-') as folder:
        work = Path(folder)
        files = unpack(path, work)
        if exact_source is not None:
            check(digest(work / ARCHIVE) == exact_source,
                  'The backup source does not match the selected release.')
        if archive_source is not None:
            check(digest(work / ARCHIVE) == archive_source,
                  'The backup source does not match the original release.')
        # Use the current, reviewed application. Do not run the backed-up sources.
        receipt = release()
        if exact_source is not None:
            check(isinstance(receipt, dict) and receipt.get('version') == exact_source,
                  'The current source does not match the backup.')
        site.create(options, receipt, restoring=True)
        with site.stop_on_failure():
            if after_create is not None:
                after_create(site)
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
            if before_start is not None:
                before_start(site)
            site.up(restoring=True)
            site.update(restoring=False)
        print('Restored into an isolated installation. Sign in again to review your records and photos.')


def _old_storage(cfg):
    storage = cfg.get('storage')
    check(isinstance(cfg.get('project'), str) and cfg['project'] and isinstance(storage, dict)
          and isinstance(storage.get('engine'), str) and storage['engine']
          and isinstance(storage.get('volumes'), dict) and storage['volumes']
          and all(isinstance(token, str) and token for token in storage['volumes'].values())
          and len(set(storage['volumes'].values())) == len(storage['volumes']),
          'The original installation has incomplete storage settings.')
    return storage


def _verify_distinct(old_cfg, old_storage, target):
    cfg = target.cfg
    check(isinstance(cfg, dict), 'The destination installation was not created.')
    storage = cfg.get('storage')
    check(isinstance(cfg.get('project'), str) and cfg['project'] and isinstance(storage, dict)
          and isinstance(storage.get('volumes'), dict),
          'The destination installation has incomplete storage settings.')
    check(cfg['project'] != old_cfg['project'] and storage.get('engine') == old_storage['engine'],
          'The destination installation must use distinct storage on the same Docker engine.')
    old_volumes = old_storage['volumes']
    new_volumes = storage['volumes']
    check(set(new_volumes) == set(old_volumes)
          and all(isinstance(token, str) and token for token in new_volumes.values())
          and len(set(new_volumes.values())) == len(new_volumes)
          and set(old_volumes.values()).isdisjoint(new_volumes.values()),
          'The destination installation must use distinct storage volumes.')
    old_names = {f"{old_cfg['project']}_{role}" for role in old_volumes}
    new_names = {f"{cfg['project']}_{role}" for role in new_volumes}
    check(old_names.isdisjoint(new_names),
          'The destination installation must use distinct storage volumes.')


def _rollback_instructions(site, target, archive, old_stopped, target_created, target_stopped):
    print('Migration did not finish after the completed backup.')
    if old_stopped:
        print(f'The original installation {site.name} is stopped with its storage and settings unchanged.')
    else:
        print(f'The original installation {site.name} could not be confirmed stopped. Stop it first:')
        print(f'  ./heritage stop --instance {site.name}')
    print(f'Backup: {archive}')
    sidecar = Path(str(archive) + '.receipt.json')
    receipt_sha256 = None
    try:
        if archive is not None and sidecar.is_file() and not sidecar.is_symlink():
            receipt_sha256 = digest(sidecar)
            print(f'Previous image receipt: {sidecar}')
            print(f'Image receipt SHA-256: {receipt_sha256}')
        else:
            print('The previous image receipt could not be read. Check the original installation privately.')
    except OSError:
        print('The previous image receipt could not be read. Check the original installation privately.')
    if target_created:
        if target_stopped:
            print(f'The destination installation {target.name} is stopped.')
        else:
            print(f'The destination installation {target.name} could not be confirmed stopped. '
                  f'Stop it before rollback:')
            print(f'  ./heritage stop --instance {target.name}')
    print('Rollback:')
    if target_stopped or not target_created:
        if old_stopped:
            if target_created:
                print(f'  ./heritage stop --instance {target.name}')
            print(f'  ./heritage start --instance {site.name}')
            if receipt_sha256 is not None:
                print('Or restore the backup into a fresh instance:')
                print(f'  ./heritage restore {archive} --instance <fresh-name> '
                      f'--previous-receipt {sidecar} --receipt-sha256 {receipt_sha256}')
        else:
            print('Do not start the original installation until its stop is confirmed.')
    else:
        print(f'Do not start the original installation while {target.name} may be running.')


def migrate_database(site, target, receipt):
    """Copy a verified running legacy database into a fresh current installation."""
    import previous_release

    check(isinstance(getattr(site, 'cfg', None), dict) and isinstance(site.cfg.get('release'), dict)
          and isinstance(site.cfg['release'].get('version'), str),
          'Start the original installation before migrating.')
    check(not getattr(target, 'cfg', None)
          and not getattr(target, 'folder', Path('.')).exists(),
          'Migration requires a fresh destination installation.')
    old = site.cfg['release']
    old_cfg = copy.deepcopy(site.cfg)
    old_storage = _old_storage(old_cfg)
    options = old_cfg.get('settings')
    check(isinstance(options, dict), 'The original installation settings are incomplete.')
    archive = None

    def handoff(path):
        nonlocal archive
        check(site.cfg == old_cfg, 'The original installation changed during the migration.')
        previous_release.save_previous(path, old)
        archive = path

    returned = backup(site, handoff=handoff)
    if returned is not None:
        archive = returned
    check(archive is not None, 'The migration backup was not published.')
    old_stop_ok = old_stopped = target_created = target_stopped = False
    restore_completed = False
    try:
        old_counts = table_counts(site)
        check(site.cfg == old_cfg, 'The original installation changed during the migration.')
        site.verify_engine()
        site.verify_storage()
        site.stop()
        old_stop_ok = True
        site.check_stopped()
        old_stopped = True
        check(site.cfg == old_cfg, 'The original installation changed during the migration.')
        target.expected_engine = old_storage['engine']

        def verify_destination(created):
            nonlocal target_created
            target_created = True
            _verify_distinct(old_cfg, old_storage, created)

        def verify_restored(created):
            check(table_counts(created) == old_counts,
                  'The restored database does not match the original data.')
            check_restored_role(created)

        restore(target, options, archive, lambda: receipt, archive_source=old['version'],
                after_create=verify_destination, before_start=verify_restored)
        restore_completed = True
        print(f'The original installation {site.name} remains stopped with its storage and settings.')
        return archive
    except BaseException:
        if not old_stop_ok:
            try:
                site.stop()
                old_stop_ok = True
            except (Exception, SystemExit, KeyboardInterrupt):
                print('Could not stop all original services after the failure. '
                      'Run ./heritage stop on the original Docker engine.', file=sys.stderr)
        if old_stop_ok and not old_stopped:
            try:
                site.check_stopped()
                old_stopped = True
            except (Exception, SystemExit, KeyboardInterrupt):
                old_stopped = False
        if target_created or isinstance(getattr(target, 'cfg', None), dict):
            target_created = True
            if restore_completed:
                try:
                    target.stop()
                except (Exception, SystemExit, KeyboardInterrupt):
                    print(f'Could not stop the destination installation {target.name}. '
                          f'Run ./heritage stop --instance {target.name} before rollback.', file=sys.stderr)
            try:
                target.check_stopped()
                target_stopped = True
            except (Exception, SystemExit, KeyboardInterrupt):
                try:
                    target.stop()
                    target.check_stopped()
                    target_stopped = True
                except (Exception, SystemExit, KeyboardInterrupt):
                    target_stopped = False
                    print(f'Could not confirm the destination installation {target.name} is stopped. '
                          f'Run ./heritage stop --instance {target.name} before rollback.', file=sys.stderr)
        _rollback_instructions(site, target, archive, old_stopped, target_created, target_stopped)
        raise
