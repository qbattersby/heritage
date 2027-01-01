"""Build the fictional preview from an isolated copy of the release sources."""
from hashlib import sha256
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory

# Python's isolated mode omits the script's own directory.
sys.path.insert(0, str(Path(__file__).resolve().parent))
from release import ARCHIVE, ROOT, snapshot, source, workspace


def inventory(folder):
    files = {}
    if folder.is_symlink() or not folder.is_dir():
        raise SystemExit(f'Expected a build directory: {folder}')
    for path in sorted(folder.rglob('*')):
        if path.is_symlink() or (not path.is_dir() and not path.is_file()):
            raise SystemExit(f'Unexpected build entry: {path}')
        if path.is_file():
            files[path.relative_to(folder).as_posix()] = sha256(path.read_bytes()).hexdigest()
    return files


def publish(staged, target, files):
    if not (target.exists() or target.is_symlink()):
        try:
            staged.rename(target)
            return
        except OSError:
            if not target.exists():
                raise
    if inventory(target) != files:
        raise SystemExit(f'Existing build differs. Move it aside and retry: {target}')


def main():
    source_files = snapshot()
    archive = source(source_files)
    digest = sha256(archive).hexdigest()
    env = {name: os.environ[name] for name in ('HOME', 'PATH', 'TMPDIR', 'USER', 'LANG') if name in os.environ}
    env['CI'] = 'true'
    build = ROOT / '.build'
    if build.is_symlink():
        raise SystemExit('Refusing a linked build directory')
    build.mkdir(mode=0o700, exist_ok=True)

    with TemporaryDirectory(prefix='heritage-client-') as temp, TemporaryDirectory(dir=build) as output:
        project = Path(temp).resolve() / 'application'
        workspace(project, source_files, archive)
        # env uses execvp so npm's shebang-free pnpm shim works with --ignore-scripts on Linux.
        for args in [('install', '--ignore-scripts', '--frozen-lockfile'), ('build',)]:
            subprocess.run(['env', 'pnpm', '--filter', 'heritage-app', *args], cwd=project, env=env, check=True)

        app = project / 'apps/heritage-app'
        dist = app / 'dist'
        if not (dist / 'index.html').is_file() or not (dist / 'assets').is_dir():
            raise SystemExit('The client build did not produce its entry and assets')
        (dist / ARCHIVE).write_bytes(archive)
        files = inventory(dist)
        graphql = (app / 'node_modules/graphql').resolve(strict=True)
        if not graphql.is_relative_to(project):
            raise SystemExit('Expected a GraphQL package inside the build workspace')

        staging = Path(output)
        shutil.copytree(graphql, staging / 'graphql')
        publish(staging / 'graphql', build / 'graphql', inventory(staging / 'graphql'))
        name = 'preview-' + digest[:16]
        shutil.copytree(dist, staging / name)
        publish(staging / name, build / name, files)
        pointer = staging / 'preview.json'
        pointer.write_text(json.dumps({'directory': name, 'sourceSha256': digest, 'files': files}, indent=2) + '\n')
        pointer.replace(build / pointer.name)

    print(f'Verified preview: .build/{name}\nSource SHA-256: {digest}')


if __name__ == '__main__':
    main()
