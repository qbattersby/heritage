"""Install, manage, and recover a self-hosted Heritage tree on this computer."""
import argparse
from contextlib import contextmanager
import fcntl
from getpass import getpass
from hashlib import sha256
import ipaddress
import json
import os
from pathlib import Path
import re
import secrets
import socket
import subprocess as sp
import sys
import tempfile
from urllib.parse import urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parent))
import images
import previous_release
import pulled_images
from release import ROOT, source, snapshot

STATE = ROOT / '.local'
MODES = ('local', 'proxy', 'network')
PORT = 4387
SLUG = r'[a-z][a-z0-9-]{0,29}'
SECRET_KEYS = ('APP_PASSWORD', 'DB_PASSWORD', 'SETUP_CODE', 'HERITAGE_BACKUP_TOKEN')
VOLUMES = ('database', 'media', 'backups')
PROJECT_LABEL = 'com.docker.compose.project'
VOLUME_LABEL = 'com.docker.compose.volume'
STORAGE_LABEL = 'org.heritage.storage'
DATABASE_RUNTIME_LABEL = 'org.heritage.database-runtime'
DATABASE_RUNTIME = 'alpine-pg18-v1'


def require(condition, explanation):
    if not condition:
        raise SystemExit(explanation)


def receipt_mode(receipt):
    require(isinstance(receipt, dict), 'Invalid image receipt.')
    mode = receipt.get('mode', 'build')
    require(mode in ('build', 'pull'), 'Unknown image receipt mode.')
    if mode == 'build':
        require(not any(key in receipt for key in ('platform', 'lock', 'lock_sha256')),
                'Build image receipt contains pull fields.')
    else:
        require('rebuild' not in receipt, 'Pull image receipt contains build fields.')
    return mode


def verify_images(receipt):
    if receipt_mode(receipt) == 'pull':
        return pulled_images.verify(receipt)
    return images.verify(receipt)


def same_selection(left, right):
    left_mode = receipt_mode(left)
    right_mode = receipt_mode(right)
    if left_mode != right_mode:
        return False
    if left_mode == 'pull':
        left_lock = pulled_images.validate(left)
        right_lock = pulled_images.validate(right)
        return (left['version'] == right['version']
                and left['platform'] == right['platform']
                and left['images'] == right['images']
                and left_lock == right_lock)
    return left == right


def unique_settings(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, 'Settings file contains duplicate keys.')
        result[key] = value
    return result


def read_settings(path):
    return json.loads(path.read_text(), object_pairs_hook=unique_settings)


def private(folder):
    require(not folder.is_symlink(), f"Refusing a linked directory at {folder}")
    folder.mkdir(mode=0o700, exist_ok=True)
    info = folder.stat()
    require(info.st_uid == os.getuid() and not info.st_mode & 0o077,
            f"{folder} must belong to you with permissions 0700.")
    return folder


@contextmanager
def lock():
    private(STATE)
    handle = os.open(STATE / '.lock', os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    try:
        try:
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise SystemExit("Another Heritage command is active.") from None
        yield
    finally:
        os.close(handle)


def save(path, data):
    require(not path.is_symlink(), "Refusing a linked settings file.")
    temp = tempfile.NamedTemporaryFile(mode='w', dir=path.parent, delete=False)
    try:
        with temp:
            json.dump(data, temp, indent=2)
            temp.flush()
            os.fsync(temp.fileno())
        os.replace(temp.name, path)
    except BaseException:
        Path(temp.name).unlink(missing_ok=True)
        raise


def validate(settings):
    port, mode, origin = (settings[k] for k in ('port', 'mode', 'origin'))
    require(isinstance(port, int) and 1024 <= port <= 65535, 'Choose a local port from 1024 to 65535.')
    require(mode in MODES, 'Choose local, proxy or network mode.')
    if mode == 'local':
        require(origin == f'http://localhost:{port}', 'Local installations use http://localhost and the selected port.')
    else:
        parsed = urlsplit(origin)
        host = parsed.hostname or ''
        expected = 'https://' + host
        if parsed.port and parsed.port != 443:
            expected += ':' + str(parsed.port)
        require(origin == expected and '.' in host and len(host) <= 253 and all(
            re.fullmatch(r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?', label) for label in host.split('.')),
            'Provide one lowercase HTTPS origin, such as https://tree.example.org, without a path or trailing slash.')
        try:
            ipaddress.ip_address(host)
        except ValueError:
            pass
        else:
            raise SystemExit("Use a DNS name for HTTPS and passkeys.")
    network = settings['network']
    if mode == 'network':
        require(re.fullmatch(r'[a-zA-Z0-9][a-zA-Z0-9_.-]{0,62}', network)
                and network not in ('bridge', 'host', 'none'), 'Supply a dedicated existing proxy network with --network.')
    else:
        require(not network, '--network is only for a Docker reverse proxy in network mode.')
    require(all(settings[key] in ('on', 'off') for key in ('passkeys', 'invites')), 'Invalid security options.')
    return settings


def settings(args, base=None):
    base = base or {}
    port = args.port if args.port is not None else base.get('port', PORT)
    mode = args.mode or base.get('mode', 'local')
    origin = args.origin if args.origin is not None else (
        f'http://localhost:{port}' if mode == 'local' else base.get('origin', ''))
    network = args.network if args.network is not None else (base.get('network', '') if mode == 'network' else '')
    return validate(dict(port=port, mode=mode, origin=origin, network=network,
                         passkeys=args.passkeys or base.get('passkeys', 'on'),
                         invites=args.invites or base.get('invites', 'on')))


def preflight(options):
    if options['mode'] == 'network':
        images.docker('network', 'inspect', options['network'], '--format', '{{.Name}}')
    else:
        with socket.socket() as s:
            try:
                s.bind(('127.0.0.1', options['port']))
            except OSError:
                raise SystemExit('Local port is unavailable. Choose a free port with --port.') from None


def read_lock_file(path):
    require(path is not None and path.is_file() and not path.is_symlink(),
            'Choose an ordinary, trusted image lock file.')
    return path.read_bytes()


def requested_mode(args, current=None):
    return args.images or current or 'build'


def lock_arguments(args, mode):
    if mode == 'build':
        require(args.image_lock is None and args.lock_sha256 is None,
                'Image lock options require --images pull.')
        return None, None
    require(args.image_lock is not None and args.lock_sha256 is not None,
            'Pulling images requires both --image-lock PATH and --lock-sha256 HEX.')
    return args.image_lock, args.lock_sha256


def build_images(files, archive, current=None):
    version = sha256(archive).hexdigest()
    if (current is not None and receipt_mode(current) == 'build'
            and current.get('version') == version):
        return current
    return images.build(files, archive)


def pull_images(archive, lock_path, lock_sha256):
    source_sha256 = sha256(archive).hexdigest()
    selection = pulled_images.plan(read_lock_file(lock_path), lock_sha256, source_sha256)
    receipt = pulled_images.acquire(selection)
    require(isinstance(receipt, dict) and receipt.get('mode') == 'pull'
            and receipt.get('version') == source_sha256, 'Unexpected pulled image receipt.')
    verify_images(receipt)
    return receipt


def image_labels(reference):
    try:
        result = images.run(['docker', 'image', 'inspect', reference], capture_output=True, text=True)
    except (OSError, ValueError, sp.SubprocessError):
        raise SystemExit('Could not inspect the Heritage database image.') from None
    if result.returncode:
        raise SystemExit('Could not inspect the Heritage database image.')
    try:
        info = json.loads(result.stdout)
    except (TypeError, ValueError):
        raise SystemExit('Could not read the Heritage database image.') from None
    require(isinstance(info, list) and len(info) == 1 and isinstance(info[0], dict),
            'Could not read the Heritage database image.')
    config = info[0].get('Config')
    labels = config.get('Labels') if isinstance(config, dict) else None
    return labels if isinstance(labels, dict) else {}


def database_image_reference(receipt):
    if receipt_mode(receipt) == 'pull':
        return pulled_images.references(receipt)['db']
    return images.tag('db', receipt['version'], receipt.get('rebuild', ''))


def verify_database_image(receipt):
    labels = image_labels(database_image_reference(receipt))
    require(labels.get(DATABASE_RUNTIME_LABEL) == DATABASE_RUNTIME,
            f'The database image is not the verified {DATABASE_RUNTIME} runtime.')


def parse_os_release(text):
    require(isinstance(text, str) and text.strip(),
            'Could not verify the database runtime from /etc/os-release.')
    values = {}
    for raw in text.splitlines():
        line = raw.strip()
        if not line or line.startswith('#'):
            continue
        require('=' in line, 'Could not verify the database runtime from /etc/os-release.')
        key, value = line.split('=', 1)
        key, value = key.strip(), value.strip()
        require(re.fullmatch(r'[A-Z0-9_]+', key),
                'Could not verify the database runtime from /etc/os-release.')
        if len(value) >= 2 and value[0] == value[-1] and value[0] in '"\'':
            value = value[1:-1]
        require(key not in values, 'Could not verify the database runtime from /etc/os-release.')
        values[key] = value
    require('ID' in values and re.fullmatch(r'[a-z0-9][a-z0-9._-]*', values['ID']),
            'Could not verify the database runtime from /etc/os-release.')
    return values['ID']


def live_database_os_id(site):
    try:
        result = site.compose('exec', '-T', 'db', 'cat', '/etc/os-release',
                              stdout=sp.PIPE, stderr=sp.DEVNULL, text=True)
    except (OSError, sp.SubprocessError):
        raise SystemExit('Could not verify the running database runtime from /etc/os-release.') from None
    output = getattr(result, 'stdout', None)
    return parse_os_release(output)


def legacy_database_message(site):
    return (f'This installation uses the legacy database runtime. Migrate it with '
            f'./heritage migrate-database --instance {site.name} --to NEW. '
            'The existing database volume and settings are not changed.')


def upgrade_database_runtime(site):
    live = live_database_os_id(site)
    if live == 'debian':
        raise SystemExit(legacy_database_message(site))
    require(live == 'alpine', f'Unrecognized database runtime {live}. Do not reuse this database volume.')
    label = image_labels(database_image_reference(site.cfg['release'])).get(DATABASE_RUNTIME_LABEL)
    require(label == DATABASE_RUNTIME,
            f'The current database image is not the verified {DATABASE_RUNTIME} runtime.')
    return DATABASE_RUNTIME


def require_legacy_runtime(site):
    live = live_database_os_id(site)
    if live == 'debian':
        return
    if live == 'alpine':
        raise SystemExit('This installation already uses the current database runtime. Use ./heritage upgrade.')
    raise SystemExit(f'Unrecognized database runtime {live}.')


def require_healthy_running(site):
    running = set(site.running())
    require({'api', 'app', 'db', 'backup'} <= running,
            f'Start this installation and check ./heritage status --instance {site.name} before migrating its database.')
    try:
        ready = site.ready()
    except (OSError, sp.SubprocessError, TypeError, ValueError):
        raise SystemExit('The running installation is not healthy. Check ./heritage status before migrating its database.') from None
    require(isinstance(ready, dict),
            'The running installation is not healthy. Check ./heritage status before migrating its database.')
    try:
        require(site.sql('SELECT 1') == '1',
                'The running database is not healthy. Check ./heritage status before migrating its database.')
    except (OSError, sp.SubprocessError):
        raise SystemExit('The running database is not healthy. Check ./heritage status before migrating its database.') from None


def verify_live_database(site):
    try:
        result = site.compose('ps', '-q', 'db', stdout=sp.PIPE, text=True)
    except (OSError, sp.SubprocessError):
        raise SystemExit('Could not verify the running database container.') from None
    output = getattr(result, 'stdout', None)
    containers = [line.strip() for line in output.splitlines() if line.strip()] if isinstance(output, str) else []
    require(len(containers) == 1, 'Could not verify the running database container.')
    try:
        image = images.docker('inspect', '--format', '{{.Image}}', containers[0])
    except (OSError, ValueError, sp.SubprocessError):
        raise SystemExit('Could not verify the running database image.') from None
    require(image == site.cfg['release']['images']['db'],
            'The running database does not match the saved image receipt. Check ./heritage status and rebuild if needed.')


class Installation:
    def __init__(self, name):
        require(re.fullmatch(SLUG, name), "Use a short lowercase installation name with letters, digits or dashes.")
        self.name = name
        self.folder = STATE / name
        self.path = self.folder / 'settings.json'
        self.cfg = None
        if self.folder.exists() or self.folder.is_symlink():
            private(self.folder)
        if self.path.is_symlink() or self.path.exists():
            info = self.path.lstat()
            require(not self.path.is_symlink() and self.path.is_file() and info.st_nlink == 1 and
                    info.st_uid == os.getuid() and not info.st_mode & 0o077, 'Protect settings.json with mode 0600.')
            cfg = read_settings(self.path)
            validate(cfg['settings'])
            secret_keys = SECRET_KEYS if 'storage' in cfg else SECRET_KEYS[:-1]
            require(re.fullmatch(f"heritage-{name}-[a-f0-9]{{10}}", cfg['project']) and
                    all(re.fullmatch('[a-f0-9]{64}', cfg['secrets'].get(k, '')) for k in secret_keys),
                    'Installation settings are incomplete.')
            previous_release.validate(cfg['release'])
            self.cfg = cfg

    def create(self, options, receipt, restoring=False):
        require(not self.cfg, 'Use a new --instance name. No existing tree is replaced.')
        expected = getattr(self, 'expected_engine', None)
        if expected is not None:
            require(self.engine_id() == expected,
                    'The Docker engine changed before creation. No data has been changed.')
        project = 'heritage-' + self.name + '-' + secrets.token_hex(5)
        for command in (['ps', '-aq'], ['volume', 'ls', '-q'], ['network', 'ls', '-q']):
            require(not images.docker(*command, '--filter', f'label={PROJECT_LABEL}={project}'),
                    'A Docker project with this ID already exists.')
        engine = self.engine_id()
        if expected is not None:
            require(engine == expected,
                    'The Docker engine changed during creation. No data has been changed.')
        private(self.folder)
        volumes = {role: secrets.token_hex(32) for role in VOLUMES}
        self.cfg = {'project': project, 'settings': options, 'release': receipt,
                    'secrets': {k: secrets.token_hex(32) for k in SECRET_KEYS},
                    'restoring': restoring, 'storage': {'engine': engine, 'volumes': volumes}}
        save(self.path, self.cfg)
        for role, token in volumes.items():
            images.docker('volume', 'create', '--driver', 'local',
                          '--label', f'{PROJECT_LABEL}={project}', '--label', f'{VOLUME_LABEL}={role}',
                          '--label', f'{STORAGE_LABEL}={token}', self.volume_name(role))
        self.verify_storage()

    def volume_name(self, role):
        return f"{self.cfg['project']}_{role}"

    @staticmethod
    def engine_id():
        engine = images.docker('info', '--format', '{{.ID}}')
        require(engine and engine != '<no value>', 'Could not identify this Docker engine.')
        return engine

    def verify_engine(self):
        storage = self.cfg.get('storage')
        require(isinstance(storage, dict) and isinstance(storage.get('engine'), str) and storage['engine'],
                'Installation has no verified Docker storage record. Recover a trusted backup into a new instance.')
        require(storage['engine'] == self.engine_id(),
                'This installation belongs to a different Docker engine. Select the original Docker context.')

    def verify_storage(self, roles=VOLUMES):
        self.verify_engine()
        volumes = self.cfg['storage'].get('volumes')
        require(isinstance(volumes, dict) and set(volumes) == set(VOLUMES)
                and all(isinstance(token, str) and re.fullmatch('[a-f0-9]{64}', token) for token in volumes.values())
                and len(set(volumes.values())) == len(VOLUMES),
                'Installation storage identities are incomplete. Recover a trusted backup into a new instance.')
        for role in roles:
            name = self.volume_name(role)
            try:
                labels = json.loads(images.docker('volume', 'inspect', '--format', '{{json .Labels}}', name)) or {}
            except sp.CalledProcessError:
                raise SystemExit(f'Could not inspect the {role} Docker volume. Check the original storage before restarting.') from None
            require(labels.get(PROJECT_LABEL) == self.cfg['project']
                    and labels.get(VOLUME_LABEL) == role and labels.get(STORAGE_LABEL) == volumes[role],
                    f'The {role} Docker volume has a different identity. Check the original storage before restarting.')

    def update(self, **changes):
        cfg = {**self.cfg, **changes}
        save(self.path, cfg)
        self.cfg = cfg

    def compose(self, *args, **kwargs):
        cfg = self.cfg
        s = cfg['settings']
        receipt = cfg['release']
        network = s['mode'] == 'network'
        overlay = 'network' if network else 'loopback'
        env = {k: v for k, v in os.environ.items() if not k.startswith(('COMPOSE_', 'HERITAGE_'))}
        env.update(cfg['secrets'], HERITAGE_PROJECT=cfg['project'], HERITAGE_INSTANCE=self.name, HERITAGE_PORT=str(s['port']),
                   HERITAGE_ORIGIN=s['origin'], HERITAGE_NETWORK=s['network'],
                   HERITAGE_PASSKEYS=s['passkeys'], HERITAGE_INVITES=s['invites'],
                   HERITAGE_BUILD=images.build_tag(receipt['version'], receipt.get('rebuild', '')),
                   HERITAGE_SOURCE=receipt['version'])
        files = ['compose.yaml', f'deploy/{overlay}.yaml']
        if receipt_mode(receipt) == 'pull':
            refs = pulled_images.references(receipt)
            require(isinstance(refs, dict) and set(refs) == set(images.COMPONENTS),
                    'Incomplete pulled image references.')
            env.update({f'HERITAGE_IMAGE_{part.upper()}': ref for part, ref in refs.items()})
            files.append('deploy/prebuilt.yaml')
        cmd = ['docker', 'compose', '--env-file', os.devnull, '--project-name', cfg['project']]
        for name in files:
            cmd += ['-f', name]
        return sp.run([*cmd, *args], env=env, check=True, cwd=ROOT, **kwargs)

    def running(self):
        lines = self.compose('ps', '--status', 'running', '--services', stdout=sp.PIPE, text=True)
        return set(lines.stdout.splitlines())

    def ready(self):
        output = self.compose('exec', '-T', 'api', 'node', '-e',
            """const origin=new URL(process.env.FRONTEND_URL);
require('http').get({host:'127.0.0.1',port:3000,headers:{host:origin.host},path:'/api/auth/status'},
  r=>{if(r.statusCode!==200)process.exit(1);r.pipe(process.stdout)});""", stdout=sp.PIPE)
        return json.loads(output.stdout)

    def status(self):
        s = self.cfg['settings']
        receipt = self.cfg['release']
        mode = receipt_mode(receipt)
        print(f"Heritage {self.name}   {s['mode']}   {s['origin']}")
        line = f"Release {receipt['version'][:20]}   Images {mode}"
        if mode == 'pull':
            line += f"   Source tag {pulled_images.validate(receipt)['tag']}"
        print(line)
        if s['mode'] == 'proxy':
            print(f"Reverse proxy target http://127.0.0.1:{s['port']}")
        elif s['mode'] == 'network':
            print(f"Reverse proxy target http://{self.cfg['project']}-web:8080 on {s['network']}")
        if self.cfg['restoring']:
            self.verify_engine()
            print('Restore is quarantined. Use ./heritage stop to stop remaining services, then retry in a fresh instance.')
            return False
        self.verify_storage()
        running = self.running()
        if not {'api', 'app', 'db'} <= running:
            print('Stopped or incomplete. Use ./heritage start for this instance.')
            return False
        if 'backup' not in running:
            print('The backup worker is stopped. Use ./heritage start for this instance.')
            return False
        result = self.ready()
        print('Passkeys', 'on' if result['passkeysEnabled'] else 'off',
              ' | Invitations', 'on' if result['invitationsEnabled'] else 'off')
        if result['setupRequired']:
            suffix = '' if self.name == 'main' else f' --instance {self.name}'
            print(f"On this host, run ./heritage setup-code{suffix} privately to get the owner setup code.")
            if s['mode'] == 'local':
                port = s['port']
                print("Using SSH? On your computer, replace user@server with your SSH destination and leave this running:")
                print(f"  ssh -o ExitOnForwardFailure=yes -N -L 127.0.0.1:{port}:127.0.0.1:{port} user@server")
                print("Use 127.0.0.1 in the tunnel command and localhost in the browser.")
            print(f"Open {s['origin']}/signup in your browser.")
        else:
            print(f"Sign in at {s['origin']}/login")
        return True

    def up(self, *, restoring=False):
        self.verify_storage()
        verify_images(self.cfg['release'])
        self.compose('up', '-d', '--wait', '--wait-timeout', '180')
        if restoring:
            require({'api', 'app', 'db', 'backup'} <= self.running(), 'Some services did not start.')
            self.ready()
        else:
            require(self.status(), 'Some services did not start.')

    def resume(self, services):
        with self.stop_on_failure():
            self.verify_storage()
            require(read_settings(self.path) == self.cfg,
                    'Installation settings changed during the backup. Check status before restarting services.')
            verify_images(self.cfg['release'])
            self.compose('up', '-d', '--no-deps', '--wait', '--wait-timeout', '120', *services)

    def active_containers(self):
        return images.docker('ps', '-q', '--filter', f'label={PROJECT_LABEL}={self.cfg["project"]}')

    def stop(self):
        self.verify_engine()
        containers = self.active_containers()
        if containers:
            images.docker('stop', *containers.splitlines())

    def check_stopped(self):
        self.verify_storage()
        require(not self.active_containers(), f'Stop this installation with ./heritage stop --instance {self.name} first.')
        for role in VOLUMES:
            require(not images.docker('ps', '-q', '--filter', f'volume={self.volume_name(role)}'),
                    f'A container is still using the {role} volume. Check the original storage.')

    def rebuild(self):
        require(receipt_mode(self.cfg['release']) == 'build',
                'This installation uses pulled images. Use ./heritage repull, or restore a trusted backup into a new '
                'instance. To switch to locally built images, run ./heritage upgrade --images build on a healthy '
                'running installation.')
        self.check_stopped()
        files = snapshot()
        archive = source(files)
        version = self.cfg['release']['version']
        require(sha256(archive).hexdigest() == version,
                f'Source does not match this installation. Use the trusted release with source SHA-256 {version}.')
        token = secrets.token_hex(16)
        receipt = images.build(files, archive, rebuild=token)
        require(receipt['version'] == version and receipt.get('rebuild') == token, 'Unexpected rebuild receipt.')
        self.check_stopped()
        require(Installation(self.name).cfg == self.cfg and snapshot() == files,
                'Settings or source changed during the rebuild. The image receipt was not updated.')
        verify_images(receipt)
        self.update(release=receipt)
        print(f'Verified rebuilt images. The installation is stopped. Run ./heritage start --instance {self.name}.')

    def repull(self):
        receipt = self.cfg['release']
        require(receipt_mode(receipt) == 'pull',
                'This installation uses locally built images. Use ./heritage rebuild instead.')
        self.check_stopped()
        files = snapshot()
        archive = source(files)
        require(sha256(archive).hexdigest() == receipt['version'],
                f'Source does not match this installation. Use the trusted release with source SHA-256 {receipt["version"]}.')
        new = pulled_images.acquire(receipt)
        require(new == receipt, 'Unexpected repull receipt.')
        self.check_stopped()
        require(Installation(self.name).cfg == self.cfg and snapshot() == files,
                'Settings or source changed during the repull. The image receipt was not updated.')
        verify_images(receipt)
        print(f'Verified pulled images. The installation is stopped. Run ./heritage start --instance {self.name}.')

    @contextmanager
    def stop_on_failure(self):
        try:
            yield
        except (Exception, SystemExit, KeyboardInterrupt):
            try:
                self.stop()
            except (OSError, sp.CalledProcessError, SystemExit):
                print('Could not stop all services after the failure. Run ./heritage stop on the original Docker engine.', file=sys.stderr)
            raise

    def sql(self, statement):
        return self.compose('exec', '-T', 'db', 'psql', '-X', '--no-psqlrc', '-v', 'ON_ERROR_STOP=1',
                            '-U', 'heritage', '-d', 'heritage', '-At', '-c', statement,
                            text=True, stdout=sp.PIPE).stdout.strip()


def release(current=None):
    files = snapshot()
    receipt = build_images(files, source(files), current)
    if receipt is current:
        return current
    verify_images(receipt)
    print(f"Verified {len(receipt['images'])} local images for", receipt['version'][:20])
    return receipt


def upgrade(site, args):
    upgrade_database_runtime(site)
    old = site.cfg['release']
    old_mode = receipt_mode(old)
    mode = requested_mode(args, old_mode)
    lock_path, lock_sha256 = lock_arguments(args, mode)
    files = snapshot()
    archive = source(files)
    if mode == 'pull':
        new = pull_images(archive, lock_path, lock_sha256)
    else:
        new = build_images(files, archive, old if old_mode == 'build' else None)
        verify_images(new)
    if same_selection(old, new):
        print('Already on this release.')
        return
    verify_database_image(new)

    def check_switch():
        site.verify_storage()
        require(Installation(site.name).cfg == site.cfg,
                'Settings changed during the upgrade. The release was not updated.')
        require(snapshot() == files,
                'Source changed during the upgrade. The release was not updated.')
        verify_images(old)
        verify_images(new)

    check_switch()

    def handoff(path):
        check_switch()
        previous_release.save_previous(path, old)
        site.update(release=new)

    from archives import backup
    backup(site, handoff=handoff)
    with site.stop_on_failure():
        site.up()


def migrate_database(site, args):
    target = Installation(args.to)
    require(not target.cfg and not target.folder.exists() and not target.folder.is_symlink(),
            'Choose a fresh --to installation name with no existing folder. No data has been changed.')
    old = site.cfg['release']
    site.verify_storage()
    verify_images(old)
    require_healthy_running(site)
    verify_live_database(site)
    require_legacy_runtime(site)
    mode = requested_mode(args)
    lock_path, lock_sha256 = lock_arguments(args, mode)
    files = snapshot()
    archive = source(files)
    source_sha256 = sha256(archive).hexdigest()
    if mode == 'pull':
        receipt = pull_images(archive, lock_path, lock_sha256)
    else:
        receipt = build_images(files, archive)
    require(isinstance(receipt, dict) and receipt.get('version') == source_sha256,
            'Migration images do not match the current source.')
    verify_images(receipt)
    verify_database_image(receipt)
    require(receipt['images']['db'] != old['images']['db'],
            'The destination database image does not change the database runtime.')

    def check_migration():
        require(not target.cfg and not target.folder.exists() and not target.folder.is_symlink(),
                'The destination installation changed during the migration. No data has been changed.')
        site.verify_storage()
        require(Installation(site.name).cfg == site.cfg,
                'Settings changed during the migration. No data has been changed.')
        require(snapshot() == files,
                'Source changed during the migration. No data has been changed.')
        verify_images(old)
        verify_images(receipt)
        verify_database_image(receipt)
        verify_live_database(site)
        require_legacy_runtime(site)

    check_migration()
    target.expected_engine = site.cfg['storage']['engine']
    from archives import migrate_database as run_migration
    run_migration(site, target, receipt)


def options(parser):
    parser.add_argument('--mode', choices=MODES, help='Localhost, HTTPS via host proxy, or HTTPS via existing Docker proxy network')
    parser.add_argument('--origin', help='Canonical HTTPS URL in proxy or network mode')
    parser.add_argument('--port', type=int, help=f'Loopback port, default {PORT}')
    parser.add_argument('--network', help='Existing dedicated Docker proxy network')
    parser.add_argument('--passkeys', choices=('on', 'off'), help='Offer passkeys, default on')
    parser.add_argument('--invites', choices=('on', 'off'), help='Allow new Viewer and Editor invitations, default on')


def selection_options(parser):
    parser.add_argument('--images', choices=('build', 'pull'), help='Use locally built images or verified prebuilt images from an authenticated lock')
    parser.add_argument('--image-lock', type=Path, help='Trusted image lock file for --images pull')
    parser.add_argument('--lock-sha256', metavar='HEX', help='Externally verified SHA-256 of the exact image lock bytes')


def parser():
    result = argparse.ArgumentParser(prog='./heritage', description=__doc__)
    commands = result.add_subparsers(dest='command', required=True)
    for name, helptext in (
        ('start', 'Build and start a private installation, or restart your existing one'),
        ('setup-code', 'Show the first-use code privately on this host'),
        ('status', 'Inspect this installation without displaying secrets'),
        ('stop', 'Stop services and retain all data'),
        ('backup', 'Save the database, uploaded files and matching application source'),
        ('collect', 'Collect the latest backup started by an administrator in Heritage'),
        ('restore', 'Restore a trusted backup to a new, isolated installation'),
        ('upgrade', 'Back up, then install the current checkout'),
        ('migrate-database', 'Migrate a legacy database into a fresh installation with the current runtime'),
        ('configure', 'Change this installation’s address or security options'),
        ('recover', 'Reset an existing account password from this host and revoke sessions'),
        ('build', 'Verify or build the current source for this local Docker engine'),
        ('rebuild', 'Rebuild lost images for a stopped installation using its exact original source'),
        ('repull', 'Download the saved verified images again for a stopped installation'),
        ('check', 'Validate the release inputs and Docker connection')):
        p = commands.add_parser(name, help=helptext)
        p.add_argument('--instance', default='main', help='Name for this isolated installation')
        if name == 'rebuild':
            p.description = ('Check the original Docker engine and release, then run ./heritage stop for this instance. '
                             'Rebuild verifies the source and volumes, builds fresh images and replaces only this '
                             'installation’s image receipt. Run ./heritage start separately when ready.')
        if name in ('check', 'start', 'restore', 'upgrade', 'migrate-database'):
            selection_options(p)
        if name == 'migrate-database':
            p.add_argument('--to', required=True, help='New isolated installation name for the migrated database')
        if name in ('start', 'restore', 'configure'):
            options(p)
        if name == 'restore':
            p.add_argument('file', type=Path, help='A trusted backup saved by ./heritage backup or ./heritage collect')
            p.add_argument('--previous-receipt', type=Path, help='Private prior image receipt saved beside a backup')
            p.add_argument('--receipt-sha256', metavar='HEX', help='Retained SHA-256 of the exact previous image receipt file')
        if name == 'recover':
            p.add_argument('--remove-passkeys', action='store_true', help='Also revoke all passkeys for that account')
    archive = commands.add_parser('archive', help='Owner-only archive connector setup, approval, revocation and record lookup')
    actions = archive.add_subparsers(dest='archive_action', required=True)
    for name, helptext in (
        ('setup', 'Choose an Editor and display a private connector JSON once'),
        ('approve', 'Review and authorize one pending archive preview'),
        ('revoke', 'Choose an archive grant and revoke it'),
        ('find', 'Find an existing personId or sourceId privately on this host')):
        p = actions.add_parser(name, help=helptext)
        p.add_argument('--instance', default='main', help='Name for this isolated installation')
        if name == 'approve':
            p.add_argument('preview_id', metavar='PREVIEW_ID', help='Preview ID shown by the connector')
    return result


def main():
    args = parser().parse_args()
    os.umask(0o077)
    images.local_engine()
    command = args.command
    if command == 'check':
        mode = requested_mode(args)
        lock_path, lock_sha256 = lock_arguments(args, mode)
        files = snapshot()
        source_sha256 = sha256(source(files)).hexdigest()
        if mode == 'pull':
            pulled_images.plan(read_lock_file(lock_path), lock_sha256, source_sha256)
            print(f'Docker, Compose and image lock ready. {len(files)} files. Source SHA-256 {source_sha256}')
        else:
            images.builder()
            print(f'Docker and Compose ready. {len(files)} files. Source SHA-256 {source_sha256}')
        return
    with lock():
        if command == 'build':
            release()
            return
        site = Installation(args.instance)
        if command == 'restore':
            from archives import restore
            require(not site.cfg, 'Restore requires a fresh --instance name. No data has been changed.')
            config = settings(args)
            previous_path = args.previous_receipt
            previous_sha256 = args.receipt_sha256
            require((previous_path is None) == (previous_sha256 is None),
                    'Restoring a previous receipt requires both --previous-receipt PATH and --receipt-sha256 HEX.')
            if previous_path is not None:
                require(args.images is None and args.image_lock is None and args.lock_sha256 is None,
                        'Previous receipt restore cannot be combined with image selection options.')
                site.expected_engine = site.engine_id()
                previous = previous_release.load(previous_path, previous_sha256)
                preflight(config)

                def verified():
                    verify_images(previous)
                    return previous

                restore(site, config, args.file, verified, exact_source=previous['version'])
                return
            mode = requested_mode(args)
            lock_path, lock_sha256 = lock_arguments(args, mode)
            site.expected_engine = site.engine_id()
            preflight(config)
            if mode == 'pull':
                def chosen():
                    return pull_images(source(snapshot()), lock_path, lock_sha256)

                restore(site, config, args.file, chosen)
            else:
                restore(site, config, args.file, release)
            return
        created = False
        if not site.cfg:
            require(command == 'start', 'No installation with this name. Start one with ./heritage start.')
            mode = requested_mode(args)
            lock_path, lock_sha256 = lock_arguments(args, mode)
            config = settings(args)
            site.expected_engine = site.engine_id()
            preflight(config)
            if mode == 'pull':
                receipt = pull_images(source(snapshot()), lock_path, lock_sha256)
            else:
                receipt = release()
            site.create(config, receipt)
            created = True
        if command == 'start' and not created:
            require(args.images is None and args.image_lock is None and args.lock_sha256 is None,
                    'Image selection options are only for a new installation or upgrade.')
        if command == 'stop':
            site.stop()
            print('Stopped. The database, media and backup volumes were retained.')
            return
        if command == 'status':
            require(site.status(), 'Services are not ready.')
            return
        require(not site.cfg['restoring'], 'Restore did not finish. Data is isolated. Retry in another fresh instance.')
        if command == 'rebuild':
            site.rebuild()
            return
        if command == 'repull':
            site.repull()
            return
        if command == 'collect':
            from archives import collect
            site.verify_storage(('backups',))
            collect(site)
            return
        site.verify_storage()
        if command == 'setup-code':
            require(sys.stdout.isatty(), 'Use a private interactive terminal to view the setup code.')
            require(site.ready()['setupRequired'], 'Already claimed. Use your password or a passkey.')
            print(site.cfg['secrets']['SETUP_CODE'])
            return
        verify_images(site.cfg['release'])
        if command == 'start':
            require(settings(args, site.cfg['settings']) == site.cfg['settings'],
                    'Use ./heritage configure to change an existing installation.')
            with site.stop_on_failure():
                site.up()
        elif command == 'recover':
            recover(site, args.remove_passkeys)
        elif command == 'migrate-database':
            migrate_database(site, args)
        elif command == 'archive':
            archive_owner(site, args)
        else:
            from archives import backup
            if command == 'backup':
                backup(site)
            elif command == 'upgrade':
                upgrade(site, args)
            elif command == 'configure':
                s = settings(args, site.cfg['settings'])
                if s == site.cfg['settings']:
                    site.status()
                    return
                if (s['mode'] == 'network' or site.cfg['settings']['mode'] == 'network' or
                        s['port'] != site.cfg['settings']['port']):
                    preflight(s)
                def switch(_backup_path):
                    site.verify_storage()
                    require(Installation(site.name).cfg == site.cfg,
                            'Settings changed during the configuration. The settings were not updated.')
                    site.sql('TRUNCATE "Session", "PasskeyChallenge", "Invitation"')
                    site.update(settings=s)

                backup(site, handoff=switch)
                print('Sessions and invitation links revoked. After a hostname change, sign in with your password and add a new passkey.')
                with site.stop_on_failure():
                    site.up()


def recover(site, remove_passkeys):
    require(sys.stdin.isatty() and sys.stdout.isatty(), 'Use a private interactive terminal for recovery.')
    email = input('Account email: ').strip().lower()
    password = getpass('New password (12 to 200 characters): ')
    require(12 <= len(password) <= 200 and password == getpass('Confirm password: '), 'Password length or confirmation did not match.')
    data = json.dumps({'email': email, 'password': password, 'removePasskeys': remove_passkeys}).encode()
    site.compose('exec', '-T', 'api', 'node', 'dist/recover.js', input=data)


def archive_owner(site, args):
    action = args.archive_action
    require(sys.stdin.isatty() and sys.stdout.isatty(),
            'Use a private interactive terminal for archive commands.')
    command = ['exec', 'api', 'node', 'dist/archive-owner.js', action]
    if action == 'approve':
        require(re.fullmatch(r'[A-Za-z0-9_-][A-Za-z0-9_.:-]{0,127}', args.preview_id) is not None,
                'Enter the full preview ID shown by the connector.')
        command.append(args.preview_id)
    try:
        site.compose(*command)
    except sp.CalledProcessError:
        raise SystemExit('Archive command did not complete. '
                         'Check that this installation is running and read the message above before retrying.') from None


if __name__ == '__main__':
    try:
        main()
    except (sp.CalledProcessError, FileNotFoundError, KeyError, ValueError, OSError) as exc:
        if isinstance(exc, sp.CalledProcessError):
            raise SystemExit(f"A local Docker command failed with status {exc.returncode}. No volumes were deleted.") from None
        raise SystemExit(f"Heritage could not complete this operation ({type(exc).__name__}). Check the files, settings and Docker context.") from None
