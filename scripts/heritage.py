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


def require(condition, explanation):
    if not condition:
        raise SystemExit(explanation)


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
            cfg = json.loads(self.path.read_text())
            validate(cfg['settings'])
            secret_keys = SECRET_KEYS if 'storage' in cfg else SECRET_KEYS[:-1]
            require(re.fullmatch(f"heritage-{name}-[a-f0-9]{{10}}", cfg['project']) and
                    all(re.fullmatch('[a-f0-9]{64}', cfg['secrets'].get(k, '')) for k in secret_keys),
                    'Installation settings are incomplete.')
            self.cfg = cfg

    def create(self, options, receipt, restoring=False):
        require(not self.cfg, 'Use a new --instance name. No existing tree is replaced.')
        private(self.folder)
        project = 'heritage-' + self.name + '-' + secrets.token_hex(5)
        engine = self.engine_id()
        for command in (['ps', '-aq'], ['volume', 'ls', '-q'], ['network', 'ls', '-q']):
            require(not images.docker(*command, '--filter', f'label={PROJECT_LABEL}={project}'),
                    'A Docker project with this ID already exists.')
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
        cmd = ['docker', 'compose', '--env-file', os.devnull, '--project-name', cfg['project'],
               '-f', 'compose.yaml', '-f', f'deploy/{overlay}.yaml', *args]
        return sp.run(cmd, env=env, check=True, cwd=ROOT, **kwargs)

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
        print(f"Heritage {self.name}   {s['mode']}   {s['origin']}")
        print('Release', self.cfg['release']['version'][:20])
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
        images.verify(self.cfg['release'])
        self.compose('up', '-d', '--wait', '--wait-timeout', '180')
        if restoring:
            require({'api', 'app', 'db', 'backup'} <= self.running(), 'Some services did not start.')
            self.ready()
        else:
            require(self.status(), 'Some services did not start.')

    def resume(self, services):
        with self.stop_on_failure():
            self.verify_storage()
            require(json.loads(self.path.read_text()) == self.cfg,
                    'Installation settings changed during the backup. Check status before restarting services.')
            images.verify(self.cfg['release'])
            self.compose('up', '-d', '--no-deps', '--wait', '--wait-timeout', '120', *services)

    def active_containers(self):
        return images.docker('ps', '-q', '--filter', f'label={PROJECT_LABEL}={self.cfg["project"]}')

    def stop(self):
        self.verify_engine()
        containers = self.active_containers()
        if containers:
            images.docker('stop', *containers.splitlines())

    def rebuild(self):
        def check_stopped():
            self.verify_storage()
            require(not self.active_containers(), f'Stop this installation with ./heritage stop --instance {self.name} first.')
            for role in VOLUMES:
                require(not images.docker('ps', '-q', '--filter', f'volume={self.volume_name(role)}'),
                        f'A container is still using the {role} volume. Check the original storage.')

        check_stopped()
        files = snapshot()
        archive = source(files)
        version = self.cfg['release']['version']
        require(sha256(archive).hexdigest() == version,
                f'Source does not match this installation. Use the trusted release with source SHA-256 {version}.')
        token = secrets.token_hex(16)
        receipt = images.build(files, archive, rebuild=token)
        require(receipt['version'] == version and receipt.get('rebuild') == token, 'Unexpected rebuild receipt.')
        check_stopped()
        require(Installation(self.name).cfg == self.cfg and snapshot() == files,
                'Settings or source changed during the rebuild. The image receipt was not updated.')
        images.verify(receipt)
        self.update(release=receipt)
        print(f'Verified rebuilt images. The installation is stopped. Run ./heritage start --instance {self.name}.')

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
    archive = source(files)
    if current and sha256(archive).hexdigest() == current['version']:
        return current
    receipt = images.build(files, archive)
    images.verify(receipt)
    print(f"Verified {len(receipt['images'])} local images for", receipt['version'][:20])
    return receipt


def options(parser):
    parser.add_argument('--mode', choices=MODES, help='Localhost, HTTPS via host proxy, or HTTPS via existing Docker proxy network')
    parser.add_argument('--origin', help='Canonical HTTPS URL in proxy or network mode')
    parser.add_argument('--port', type=int, help=f'Loopback port, default {PORT}')
    parser.add_argument('--network', help='Existing dedicated Docker proxy network')
    parser.add_argument('--passkeys', choices=('on', 'off'), help='Offer passkeys, default on')
    parser.add_argument('--invites', choices=('on', 'off'), help='Allow new Viewer and Editor invitations, default on')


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
        ('configure', 'Change this installation’s address or security options'),
        ('recover', 'Reset an existing account password from this host and revoke sessions'),
        ('build', 'Verify or build the current source for this local Docker engine'),
        ('rebuild', 'Rebuild lost images for a stopped installation using its exact original source'),
        ('check', 'Validate the release inputs and Docker connection')):
        p = commands.add_parser(name, help=helptext)
        p.add_argument('--instance', default='main', help='Name for this isolated installation')
        if name == 'rebuild':
            p.description = ('Check the original Docker engine and release, then run ./heritage stop for this instance. '
                             'Rebuild verifies the source and volumes, builds fresh images and replaces only this '
                             'installation’s image receipt. Run ./heritage start separately when ready.')
        if name in ('start', 'restore', 'configure'):
            options(p)
        if name == 'restore':
            p.add_argument('file', type=Path, help='A trusted backup saved by ./heritage backup or ./heritage collect')
        if name == 'recover':
            p.add_argument('--remove-passkeys', action='store_true', help='Also revoke all passkeys for that account')
    return result


def main():
    args = parser().parse_args()
    os.umask(0o077)
    images.local_engine()
    command = args.command
    if command == 'check':
        files = snapshot()
        images.builder()
        print(f'Docker and Compose ready. {len(files)} files. Source SHA-256 {sha256(source(files)).hexdigest()}')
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
            preflight(config)
            restore(site, config, args.file, release)
            return
        if not site.cfg:
            require(command == 'start', 'No installation with this name. Start one with ./heritage start.')
            config = settings(args)
            preflight(config)
            site.create(config, release())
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
        images.verify(site.cfg['release'])
        if command == 'start':
            require(settings(args, site.cfg['settings']) == site.cfg['settings'],
                    'Use ./heritage configure to change an existing installation.')
            with site.stop_on_failure():
                site.up()
        elif command == 'recover':
            recover(site, args.remove_passkeys)
        else:
            from archives import backup
            if command == 'backup':
                backup(site)
            elif command == 'upgrade':
                new = release(current=site.cfg['release'])
                if new == site.cfg['release']:
                    print('Already on this release.')
                    return
                backup(site, handoff=lambda: site.update(release=new))
                with site.stop_on_failure():
                    site.up()
            elif command == 'configure':
                s = settings(args, site.cfg['settings'])
                if s == site.cfg['settings']:
                    site.status()
                    return
                if (s['mode'] == 'network' or site.cfg['settings']['mode'] == 'network' or
                        s['port'] != site.cfg['settings']['port']):
                    preflight(s)
                def switch():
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


if __name__ == '__main__':
    try:
        main()
    except (sp.CalledProcessError, FileNotFoundError, KeyError, ValueError, OSError) as exc:
        if isinstance(exc, sp.CalledProcessError):
            raise SystemExit(f"A local Docker command failed with status {exc.returncode}. No volumes were deleted.") from None
        raise SystemExit(f"Heritage could not complete this operation ({type(exc).__name__}). Check the files, settings and Docker context.") from None
