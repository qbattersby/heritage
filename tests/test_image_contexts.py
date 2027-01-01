"""Check filtered image contexts and build arguments without Docker."""
from contextlib import contextmanager, redirect_stdout
from hashlib import sha256
import io
from pathlib import Path
import subprocess as sp
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import images
import release
import release_build

VERSION = 'a' * 64
REBUILD = 'b' * 32
ARCHIVE = b'original synthetic source archive\x00\x01\x02' * 17

FILES = {
    'README.md': b'Approved root file that is not copied into the image workspace.\n',
    'deploy/Dockerfile': b'FROM scratch\n',
    'deploy/init-db.sh': b'#!/bin/sh\nexit 0\n',
    'deploy/loopback.yaml': b'services: {}\n',
    'deploy/backup.Dockerfile': b'FROM scratch\n',
    'scripts/backup_service.py': b'print("backup")\n',
    'scripts/archives.py': b'print("archives")\n',
    'scripts/release.py': b'print("release")\n',
    'application/.dockerignore': b'node_modules\n',
    'application/LICENSE': b'Fixture license\n',
    'application/package.json': b'{}\n',
    'application/pnpm-workspace.yaml': b'packages: []\n',
    'application/pnpm-lock.yaml': b'lockfileVersion: 9\n',
    'application/apps/heritage-api/Dockerfile': b'FROM scratch AS runtime\nFROM scratch AS migrate\n',
    'application/apps/heritage-api/prisma/schema.prisma': b'datasource db {}\n',
    'application/apps/heritage-api/src/main.ts': b'export {};\n',
    'application/apps/heritage-app/Dockerfile': b'FROM scratch AS runtime\n',
    'application/apps/heritage-app/nginx.conf': b'server {}\n',
    'application/apps/heritage-app/local-entry.sh': b'#!/bin/sh\n',
}

HERITAGE_NAMES = {
    '.dockerignore',
    'LICENSE',
    'package.json',
    'pnpm-workspace.yaml',
    'pnpm-lock.yaml',
    'apps/heritage-api/Dockerfile',
    'apps/heritage-api/prisma/schema.prisma',
    'apps/heritage-api/src/main.ts',
    'apps/heritage-app/Dockerfile',
    'apps/heritage-app/nginx.conf',
    'apps/heritage-app/local-entry.sh',
}
FIXED_NAMES = {
    'Dockerfile',
    'init-db.sh',
    'backup.Dockerfile',
    'backup_service.py',
    'archives.py',
    'release.py',
    release.ARCHIVE,
}
FULL_NAMES = HERITAGE_NAMES | FIXED_NAMES
DB_NAMES = {'Dockerfile', 'init-db.sh'}
BACKUP_NAMES = {'backup.Dockerfile', 'backup_service.py', 'archives.py', 'release.py', release.ARCHIVE}
EXPECTED_CONTEXTS = {
    'db': DB_NAMES,
    'backup': BACKUP_NAMES,
    'api': FULL_NAMES,
    'migrate': FULL_NAMES,
    'app': FULL_NAMES,
}


def labels(args):
    return dict(value.split('=', 1) for flag, value in zip(args, args[1:]) if flag == '--label')


def argument(args, flag):
    return args[args.index(flag) + 1]


class ImageContextTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        checkout = self.root / 'checkout'
        checkout.mkdir()
        (checkout / 'stray-sentinel.txt').write_bytes(b'not an approved release file')
        (checkout / '.env').write_bytes(b'SECRET=fixture')
        self.work = self.root / 'work'
        release.workspace(self.work, FILES, ARCHIVE)

    def read_context(self, part):
        with images.context_stream(self.work, part) as stream:
            with tarfile.open(fileobj=stream, mode='r:gz') as tar:
                members = tar.getmembers()
                contents = {m.name: tar.extractfile(m).read() for m in members if m.isfile()}
        return [m.name for m in members], contents

    def test_synthetic_workspace_contains_only_approved_workspace_files(self):
        actual = {
            path.relative_to(self.work).as_posix()
            for path in self.work.rglob('*')
            if path.is_file()
        }
        self.assertEqual(actual, FULL_NAMES)
        for excluded in ('README.md', 'loopback.yaml', 'stray-sentinel.txt', '.env'):
            self.assertNotIn(excluded, actual)

    def test_component_contexts_match_exact_sets(self):
        for part, expected in EXPECTED_CONTEXTS.items():
            with self.subTest(part=part):
                names, contents = self.read_context(part)
                self.assertEqual(len(names), len(set(names)))
                self.assertEqual(set(names), expected)
                self.assertEqual(set(contents), expected)

    def test_contexts_have_no_checkout_paths_or_sentinels(self):
        for part in images.COMPONENTS:
            with self.subTest(part=part):
                names, _ = self.read_context(part)
                for name in names:
                    self.assertFalse(name.startswith('/'))
                    self.assertNotIn('..', Path(name).parts)
                    self.assertNotIn(str(self.root), name)
                    self.assertNotIn('stray-sentinel', name)
                    self.assertNotIn('.env', Path(name).parts)

    def test_release_blocks_legacy_and_new_backup_suffixes(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            names = ('backup.heirloom', 'backup.heritage', 'backup.HEIRLOOM', 'backup.HERITAGE')
            for name in names:
                (root / name).write_bytes(b'synthetic private backup')
            with patch.object(release, 'ROOT', root):
                for name in names:
                    with self.subTest(name=name), self.assertRaisesRegex(SystemExit, 'Unsafe path'):
                        release.checked(name)

    def test_allowlists_ignore_stray_files_in_workspace(self):
        (self.work / 'stray-sentinel.txt').write_bytes(b'stray')
        (self.work / 'apps' / 'stray-sentinel.txt').write_bytes(b'stray')
        for part in ('db', 'backup'):
            with self.subTest(part=part):
                names, _ = self.read_context(part)
                self.assertEqual(set(names), EXPECTED_CONTEXTS[part])

    def test_symlinks_are_not_followed_into_contexts(self):
        link = self.work / 'link-sentinel'
        link.symlink_to(self.root / 'checkout' / 'stray-sentinel.txt')
        for part in images.COMPONENTS:
            with self.subTest(part=part):
                names, _ = self.read_context(part)
                self.assertNotIn('link-sentinel', names)

    def test_archive_bytes_are_original_for_app_and_worker(self):
        for part in ('backup', 'app'):
            with self.subTest(part=part):
                names, contents = self.read_context(part)
                self.assertIn(release.ARCHIVE, names)
                self.assertEqual(contents[release.ARCHIVE], ARCHIVE)
        names, contents = self.read_context('db')
        self.assertNotIn(release.ARCHIVE, names)
        self.assertNotIn(release.ARCHIVE, contents)

    def test_component_stages_and_local_build_arguments(self):
        self.assertEqual(
            {part: stage for part, (_, stage) in images.COMPONENTS.items()},
            {'db': None, 'backup': None, 'api': 'runtime', 'migrate': 'migrate', 'app': 'runtime'},
        )
        for part, (recipe, stage) in images.COMPONENTS.items():
            with self.subTest(part=part):
                args = images.build_arguments(part, VERSION)
                self.assertEqual(argument(args, '--file'), recipe)
                self.assertEqual(argument(args, '--tag'), f'local/heritage-{part}:{VERSION[:20]}')
                self.assertEqual(argument(args, '--tag'), images.tag(part, VERSION))
                parsed = labels(args)
                self.assertEqual(parsed['org.heritage.source'], VERSION)
                self.assertEqual(parsed['org.heritage.component'], part)
                self.assertNotIn('org.heritage.rebuild', parsed)
                self.assertNotIn('--no-cache', args)
                self.assertNotIn('--push', args)
                self.assertNotIn('--cache-from', args)
                self.assertNotIn('--cache-to', args)
                self.assertFalse(any(key.startswith('org.opencontainers.image.') for key in parsed))
                if stage:
                    self.assertEqual(argument(args, '--target'), stage)
                else:
                    self.assertNotIn('--target', args)

    def test_rebuild_arguments_keep_rebuild_token_tag_and_no_cache(self):
        for part, (_, stage) in images.COMPONENTS.items():
            with self.subTest(part=part):
                args = images.build_arguments(part, VERSION, rebuild=REBUILD)
                self.assertEqual(argument(args, '--tag'),
                                 f'local/heritage-{part}:{VERSION[:20]}-{REBUILD}')
                self.assertEqual(argument(args, '--tag'), images.tag(part, VERSION, REBUILD))
                parsed = labels(args)
                self.assertEqual(parsed['org.heritage.rebuild'], REBUILD)
                self.assertEqual(parsed['org.heritage.source'], VERSION)
                self.assertEqual(parsed['org.heritage.component'], part)
                self.assertEqual(args.count('--no-cache'), 1)
                self.assertNotIn('--push', args)
                self.assertNotIn('--cache-from', args)
                self.assertNotIn('--cache-to', args)
                if stage:
                    self.assertEqual(argument(args, '--target'), stage)
                else:
                    self.assertNotIn('--target', args)

    def test_optional_oci_metadata_is_added_only_when_requested(self):
        supplied = {
            'source': 'https://example.invalid/heritage.git',
            'revision': 'c' * 40,
            'version': '2.3.4',
        }
        for part in images.COMPONENTS:
            with self.subTest(part=part):
                args = images.build_arguments(part, VERSION, oci=supplied)
                parsed = labels(args)
                self.assertEqual(parsed['org.opencontainers.image.source'], supplied['source'])
                self.assertEqual(parsed['org.opencontainers.image.revision'], supplied['revision'])
                self.assertEqual(parsed['org.opencontainers.image.version'], supplied['version'])
                self.assertEqual(parsed['org.heritage.source'], VERSION)
                self.assertEqual(parsed['org.heritage.component'], part)
                self.assertNotIn('org.opencontainers.image.licenses', parsed)
        partial = labels(images.build_arguments('app', VERSION, oci={'revision': supplied['revision']}))
        self.assertEqual(partial['org.opencontainers.image.revision'], supplied['revision'])
        self.assertNotIn('org.opencontainers.image.source', partial)
        self.assertNotIn('org.opencontainers.image.version', partial)
        for invalid in (
            {'licenses': 'AGPL-3.0-only'},
            {'source': ''},
            {'source': 'https://example.invalid/\nnext'},
            {'revision': 42},
            ['https://example.invalid/'],
        ):
            with self.subTest(invalid=invalid):
                with self.assertRaises(ValueError):
                    images.build_arguments('app', VERSION, oci=invalid)

    def test_unknown_component_is_rejected(self):
        with self.assertRaises(ValueError):
            images.build_arguments('unknown', VERSION)
        with self.assertRaises(ValueError):
            with images.context_stream(self.work, 'unknown'):
                pass

    def test_build_path_streams_exact_contexts_for_every_component(self):
        version = sha256(ARCHIVE).hexdigest()
        captured = []

        @contextmanager
        def temporary_builder(command):
            yield command + ['--builder', 'test-builder']

        def fake_run(args, **kwargs):
            self.assertTrue(args[-1] == '-')
            self.assertTrue(kwargs['check'])
            with tarfile.open(fileobj=kwargs['stdin'], mode='r:gz') as tar:
                names = tar.getnames()
                archive = tar.extractfile(release.ARCHIVE).read() if release.ARCHIVE in names else None
            captured.append((args, names, archive))
            return sp.CompletedProcess(args, 0)

        def fake_inspect(part, expected_version, rebuild=''):
            if not rebuild:
                return None
            return 'sha256:' + sha256(f'{part}:{expected_version}:{rebuild}'.encode()).hexdigest()

        with redirect_stdout(io.StringIO()), \
                patch.object(images, 'builder', return_value=['docker', 'buildx', 'build', '--load']), \
                patch.object(images, 'installation_builder', temporary_builder), \
                patch.object(images, 'inspect', side_effect=fake_inspect), \
                patch.object(images, 'run', side_effect=fake_run):
            receipt = images.build(FILES, ARCHIVE, rebuild=REBUILD)

        self.assertEqual(receipt['version'], version)
        self.assertEqual(receipt['rebuild'], REBUILD)
        self.assertEqual(set(receipt['images']), set(images.COMPONENTS))
        self.assertEqual(len(captured), len(images.COMPONENTS))
        for (args, names, archive), (part, (recipe, stage)) in zip(captured, images.COMPONENTS.items()):
            with self.subTest(part=part):
                self.assertEqual(args[:4], ['docker', 'buildx', 'build', '--load'])
                self.assertEqual(argument(args, '--builder'), 'test-builder')
                self.assertEqual(argument(args, '--file'), recipe)
                self.assertEqual(argument(args, '--tag'), images.tag(part, version, REBUILD))
                self.assertIn('--no-cache', args)
                parsed = labels(args)
                self.assertEqual(parsed['org.heritage.source'], version)
                self.assertEqual(parsed['org.heritage.component'], part)
                self.assertEqual(parsed['org.heritage.rebuild'], REBUILD)
                self.assertNotIn('--push', args)
                if stage:
                    self.assertEqual(argument(args, '--target'), stage)
                else:
                    self.assertNotIn('--target', args)
                self.assertEqual(set(names), EXPECTED_CONTEXTS[part])
                if release.ARCHIVE in EXPECTED_CONTEXTS[part]:
                    self.assertEqual(archive, ARCHIVE)

    def test_real_source_and_pins_fit_filtered_contexts(self):
        files = release.snapshot()
        pins = release_build._pinned_images(files)
        self.assertTrue(pins and all('@sha256:' in ref for ref in pins))
        with tempfile.TemporaryDirectory() as directory:
            work = Path(directory) / 'context'
            release.workspace(work, files, release.source(files))
            for part, (recipe, _stage) in images.COMPONENTS.items():
                with images.context_stream(work, part) as stream, tarfile.open(
                        fileobj=stream, mode='r:gz') as tar:
                    self.assertIn(recipe, {m.name for m in tar.getmembers() if m.isfile()})


class DockerfileHardeningTests(unittest.TestCase):
    def test_database_and_backup_drop_gosu_with_runtime_tools(self):
        root = Path(__file__).resolve().parents[1]
        alpine_postgres = ('postgres:18.7-alpine3.24@'
                           'sha256:35e905948140421ac0f2eb620a4c387d3d9de12d20e6654f14917dbd2851e0df')
        db = (root / 'deploy/Dockerfile').read_text()
        self.assertIn('FROM ' + alpine_postgres, db)
        self.assertIn('LABEL org.heritage.database-runtime="alpine-pg18-v1"', db)
        for text in (
            'ENV PGDATA=/var/lib/postgresql/18/docker',
            'apk upgrade --no-cache && apk add --no-cache su-exec || exit 1',
            'test "$(id -u postgres)" = 70',
            'test "$(id -g postgres)" = 70',
            'test "$PGDATA" = /var/lib/postgresql/18/docker',
            "test \"$(head -n 1 \"$entry\")\" = '#!/usr/bin/env bash'",
            'exec su-exec postgres "$BASH_SOURCE" "$@"',
            'test -e /usr/local/bin/gosu',
            'rm -f /usr/local/bin/gosu',
            'test ! -e /usr/local/bin/gosu',
            'if command -v gosu >/dev/null; then exit 1; fi',
            'COPY --chmod=755 init-db.sh /docker-entrypoint-initdb.d/01-heritage.sh',
            'bash -n "$entry"',
            'postgres --version',
        ):
            self.assertIn(text, db)
        for text in ('postgres:18.7-trixie', 'setpriv', 'apt-get', 'dpkg',
                     '--allow-untrusted', 'USER ', 'ENTRYPOINT ', 'CMD ', 'STOPSIGNAL'):
            self.assertNotIn(text, db)
        backup = (root / 'deploy/backup.Dockerfile').read_text()
        self.assertIn('FROM ' + alpine_postgres, backup)
        for text in ('apk upgrade --no-cache', 'apk add --no-cache python3 py3-psycopg', 'rm ',
                     'test ! -e /usr/local/bin/gosu', 'USER 1000:1000', 'import psycopg',
                     '/backups', '0700'):
            self.assertIn(text, backup)
        for text in ('apt-get', 'dpkg'):
            self.assertNotIn(text, backup)

    def test_database_guard_fails_closed_before_upstream_chown(self):
        db = (Path(__file__).resolve().parents[1] / 'deploy/Dockerfile').read_text()
        for text in (
            'pgdata="${PGDATA:-/var/lib/postgresql/18/docker}"',
            'if [ "$pgdata" != "/var/lib/postgresql/18/docker" ] || '
            '[ -L /var/lib/postgresql ] || [ -L /var/lib/postgresql/18 ] || '
            '[ -L "$pgdata" ]; then',
            'refuses unexpected or linked PGDATA',
            'stat -c %u:%g "$pgdata"',
            '"70:70"',
            'nonempty="$(find "$pgdata" -mindepth 1 -maxdepth 1 -print)"',
            r'find "$pgdata" \( ! -user postgres -o ! -group postgres \) -print',
            'if [ -L "$pgdata/.heritage-database-runtime" ] || '
            '[ ! -f "$pgdata/.heritage-database-runtime" ] || '
            '[ -L "$pgdata/PG_VERSION" ] || [ ! -f "$pgdata/PG_VERSION" ]; then',
            'refuses linked, missing or non-regular cluster marker or PG_VERSION',
            'if ! printf "%s\\n" "alpine-pg18-v1" | cmp -s - '
            '"$pgdata/.heritage-database-runtime" || ! printf "%s\\n" "18" | '
            'cmp -s - "$pgdata/PG_VERSION"; then',
            'refuses existing PGDATA not owned 70:70; not converting existing cluster',
            'refuses existing files not owned 70:70; not converting existing cluster',
            'refuses existing cluster without exact runtime marker and PG_VERSION 18; '
            'not converting existing cluster',
            'exec /usr/local/bin/docker-entrypoint.upstream.sh "$@"',
            'marker=/docker-entrypoint-initdb.d/02-heritage-runtime-marker.sh',
            "'chgrp postgres \"$PGDATA\"'",
            "'umask 077'",
            'sh -n "$marker"',
            'sh -n "$entry"',
            'stat -c %u:%g /usr/local/bin >/dev/null',
            'find /usr/local/bin -mindepth 1 -maxdepth 1 -print >/dev/null',
            r'find /usr/local/bin \( ! -user postgres -o ! -group postgres \) -print >/dev/null',
            "printf '%s\\n' 'alpine-pg18-v1' | cmp -s - \"$check\"",
            "printf '%s\\n' '18' | cmp -s - \"$check\"",
        ):
            self.assertIn(text, db)
        for text in ('marker=false', '[ "$marker" != true ]', 'cat "$pgdata',
                     '|| :', 'ls -A', '-print -quit'):
            self.assertNotIn(text, db)
        self.assertEqual(db.count('> "$PGDATA/.heritage-database-runtime"'), 1)
        self.assertEqual(db.count('chgrp postgres "$PGDATA"'), 1)
        chgrp = db.index("'chgrp postgres \"$PGDATA\"'")
        write = db.index('> "$PGDATA/.heritage-database-runtime"')
        self.assertLess(chgrp, write)
        guard = db.index('pgdata="${PGDATA:-/var/lib/postgresql/18/docker}"')
        upstream = db.index('exec /usr/local/bin/docker-entrypoint.upstream.sh "$@"')
        marker = db.index('marker=/docker-entrypoint-initdb.d/02-heritage-runtime-marker.sh')
        self.assertLess(guard, upstream)
        self.assertLess(upstream, marker)
        wrapper = db[db.index("'#!/usr/bin/env bash' \\"):upstream]
        for text in ('chown', 'chmod', 'chgrp'):
            self.assertNotIn(text, wrapper)

    def test_api_alpine_npm_removal_and_musl_runtime(self):
        api = (Path(__file__).resolve().parents[1] /
               'application/apps/heritage-api/Dockerfile').read_text()
        for text in ('FROM node:22-alpine3.24@sha256:', 'apk upgrade --no-cache',
                     'apk add --no-cache openssl ca-certificates'):
            self.assertIn(text, api)
        for text in ('bookworm', 'apt-get', 'dpkg'):
            self.assertNotIn(text, api)
        before, stripped = api.split('AS stripped-node', 1)
        stripped, finals = stripped.split('FROM stripped-node AS migrate', 1)
        for target in ('/usr/local/lib/node_modules/npm', '/usr/local/bin/npm',
                       '/usr/local/bin/npx'):
            self.assertNotIn(target, before)
        self.assertIn('rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm '
                      '/usr/local/bin/npx', stripped)
        self.assertIn('FROM stripped-node AS runtime', finals)
        self.assertEqual(finals.count('USER node'), 2)
        self.assertNotIn('build-base', finals)

    def test_app_final_nginx_and_unprivileged_check(self):
        app = (Path(__file__).resolve().parents[1] /
               'application/apps/heritage-app/Dockerfile').read_text()
        del_line, = [line for line in app.splitlines() if 'apk del' in line]
        self.assertIn('--no-network', del_line)
        self.assertTrue({'nginx-module-geoip', 'nginx-module-image-filter', 'nginx-module-njs',
                         'nginx-module-xslt', 'nginx'} <= set(del_line.split()))
        for text in ('USER root', 'apk upgrade --no-cache', "apk add --no-cache 'nginx>=1.30.9'",
                     'cp /etc/nginx/nginx.conf /tmp/', '/etc/nginx/nginx.conf.apk-new',
                     '/etc/nginx/conf.d/default.conf', '/dev/stdout', '/dev/stderr', '/tmp/'):
            self.assertIn(text, app)
        self.assertNotIn('--allow-untrusted', app)
        self.assertLess(max(app.index('USER 101:101'),
                            app.index('/etc/nginx/conf.d/default.conf')),
                        app.index('nginx -t'))


if __name__ == '__main__':
    unittest.main()
