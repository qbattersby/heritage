"""Compile the API from a temporary release workspace and run its isolated tests."""
import os
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from release import ROOT, snapshot, source, workspace


def main():
    files = snapshot()
    env = {key: os.environ[key] for key in ('HOME', 'PATH', 'TMPDIR', 'USER', 'LANG') if key in os.environ}
    env['CI'] = 'true'
    with TemporaryDirectory(prefix='heritage-api-') as directory:
        project = Path(directory).resolve() / 'application'
        workspace(project, files, source(files))
        # env uses execvp so npm's shebang-free pnpm shim works with --ignore-scripts on Linux.
        pnpm = ['env', 'pnpm', '--filter', 'heritage-api']
        subprocess.run([*pnpm, 'install', '--ignore-scripts', '--frozen-lockfile'],
                       cwd=project, env=env, check=True)
        subprocess.run([*pnpm, 'exec', 'prisma', 'generate'], cwd=project, check=True,
                       env={**env, 'DATABASE_URL': 'postgresql://localhost:1/unused'})
        subprocess.run([*pnpm, 'build'], cwd=project, env=env, check=True)
        api = project / 'apps/heritage-api'
        shutil.copyfile(api / 'tree-read.cjs', api / 'dist/tree-read.cjs')
        tests = [ROOT / 'tests' / f'{name}.test.cjs' for name in ('auth-races', 'record-access', 'person-revisions', 'gedcom', 'research-tasks')]
        subprocess.run(['node', '--test', *tests], cwd=api, env=env, check=True)


if __name__ == '__main__':
    main()
