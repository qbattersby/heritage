"""Exercise a real web backup and isolated restores in a disposable checkout."""
import argparse
from contextlib import contextmanager
import json
import os
from pathlib import Path
import re
import secrets
import socket
import subprocess
import sys
import tarfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from release import ARCHIVE, ROOT, snapshot, source

STATE = ROOT / '.local'
ENV = {key: os.environ[key] for key in ('HOME', 'PATH', 'TMPDIR', 'USER', 'LANG') if key in os.environ}


def cli(*args):
    docker = {key: os.environ[key] for key in ('DOCKER_CONTEXT', 'DOCKER_HOST') if key in os.environ}
    subprocess.run(['./heritage', *args], cwd=ROOT, env={**ENV, **docker}, check=True)


@contextmanager
def installation(name, archive=None):
    folder = STATE / name
    if folder.exists() or folder.is_symlink():
        raise SystemExit('Refusing an existing installation.')
    with socket.socket() as listener:
        listener.bind(('127.0.0.1', 0))
        port = listener.getsockname()[1]
    command = ['start'] if archive is None else ['restore', archive]
    cli(*command, '--mode', 'local', '--instance', name, '--port', str(port))
    try:
        yield f'http://localhost:{port}'
    finally:
        # Only stop our own successful start or restore. Keep all volumes and files.
        cli('stop', '--instance', name)


def browser(name, origin, owner, *args, setup_code=None):
    env = {**ENV, **owner, 'HERITAGE_URL': origin, 'HERITAGE_CHROMIUM': 'bundled'}
    if setup_code is not None:
        env['HERITAGE_SETUP_CODE'] = setup_code
    label = ' '.join((name, *args))
    print(f'Checking {label}…', flush=True)
    result = subprocess.run(['node', f'tests/browser/check-{name}.cjs', *args], cwd=ROOT,
                            env=env, capture_output=True, text=True, timeout=300)
    if result.returncode:
        # Avoid printing Playwright call logs, cookies, invitation links or credentials.
        status = re.search(r'\bHTTP (\d{3})\b', result.stderr)
        detail = f' (HTTP {status[1]})' if status else ''
        raise SystemExit(f'Browser check failed: {label}{detail}.')
    print(f'Passed {label}.', flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--disposable', action='store_true', required=True,
                        help='Create test installations on a disposable local Docker engine.')
    parser.parse_args()
    if STATE.exists() or STATE.is_symlink():
        raise SystemExit('Refusing an existing .local path. Use a fresh disposable checkout.')
    cli('check')
    STATE.mkdir(mode=0o700, exist_ok=False)
    owner = {'HERITAGE_TEST_EMAIL': f'owner-{secrets.token_hex(8)}@heritage.test',
             'HERITAGE_TEST_PASSWORD': secrets.token_urlsafe(32)}
    name = 'check-' + secrets.token_hex(5)
    with installation(name) as origin:
        # Only use settings created by this run. Never request or log a real setup code.
        settings = STATE / name / 'settings.json'
        if settings.resolve(strict=True) != settings:
            raise SystemExit('Refusing linked fixture settings.')
        config = json.loads(settings.read_bytes())
        if config['settings']['origin'] != origin or config['settings']['mode'] != 'local':
            raise SystemExit('Unexpected fixture address or mode.')
        browser('install', origin, owner, setup_code=config['secrets']['SETUP_CODE'])
        browser('web-backup', origin, owner)
        cli('collect', '--instance', name)
        archive, = (STATE / name / 'backups').glob(f'heritage-{name}-web-*.tar')
        with tarfile.open(archive, 'r:') as backup:
            if backup.extractfile(ARCHIVE).read() != source(snapshot()):
                raise SystemExit('Web backup source differs from the checkout.')

    # Each flow gets a clean database and independent sign-in rate limits.
    for flow in ('passkey', 'admin', 'editor'):
        with installation(f'{name}-{flow}', archive) as origin:
            browser('install', origin, owner, '--restored')
            browser(flow, origin, owner)


if __name__ == '__main__':
    main()
