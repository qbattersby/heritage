#!/usr/bin/env python3
"""Short, isolated native smoke test for the five Heritage release images."""
import argparse
import base64
import hashlib
import io
import json
import os
import re
import secrets
import struct
import subprocess
import sys
import tarfile
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(Path(__file__).resolve().parent))
import archives
import images
import pulled_images
import release_build
import release_oci

ORIGIN = "http://localhost:4387"


def _png_1x1():
    def chunk(kind, data):
        return (struct.pack(">I", len(data)) + kind + data +
                struct.pack(">I", zlib.crc32(kind + data) & 0xffffffff))
    ihdr = struct.pack(">IIBBBBB", 1, 1, 8, 6, 0, 0, 0)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) +
            chunk(b"IDAT", zlib.compress(b"\x00\xff\x00\x00\xff")) + chunk(b"IEND", b""))


UPLOAD_BYTES = _png_1x1()
_IDENT = r'(?:"(?:[^"]|"")*"|[^\s"]+)'
_TOC_DATA = re.compile(r'^\s*\d+;\s+\d+\s+\d+\s+TABLE DATA\s+(' + _IDENT + r')\s+(' + _IDENT + r')(?:\s+.*)?$')


def _ident(token):
    if len(token) >= 2 and token[0] == token[-1] == '"':
        return token[1:-1].replace('""', '"')
    return token


def check_dump_listing(text):
    """Accept only exact public Tree/Media TABLE DATA entries, with no excluded data."""
    if not isinstance(text, str):
        return False
    tables = set()
    for line in text.splitlines():
        match = _TOC_DATA.match(line)
        if match:
            tables.add((_ident(match.group(1)), _ident(match.group(2))))
    required = {("public", "Tree"), ("public", "Media")}
    excluded = {("public", "Session"), ("public", "PasskeyChallenge"), ("public", "Invitation")}
    return required <= tables and not (excluded & tables)


def need(condition, message):
    if not condition:
        raise SystemExit("Release smoke failed: " + message)


def local_images(arch, source, tag, commit):
    refs = {}
    for part in images.COMPONENTS:
        layout = ROOT / "out" / arch / part
        descriptor = release_oci.child(layout, part, arch, source, tag, commit)
        manifest = descriptor["digest"]
        config = json.loads(
            (layout / "blobs" / "sha256" / manifest.split(":", 1)[1]).read_bytes()
        )["config"]["digest"]
        ref = images.tag(part, source)
        need(images.inspect(part, source) is not None, f"local {part} image is missing")
        info = pulled_images._inspect(ref)
        need(info is not None, f"local {part} image is missing")
        need(info.get("Os") == "linux" and info.get("Architecture") == arch,
             f"local {part} image platform is unexpected")
        result = release_build.verify_local(info, manifest, config)
        need(result is not False, f"local {part} image did not verify")
        refs[part] = ref
    return refs


def staged_images(arch, tag, commit, source):
    lock = release_oci.load_lock()
    need(lock["tag"] == tag and lock["commit"] == commit
         and lock["archive"]["sha256"] == source, "image lock does not match the release")
    platform = f"linux/{arch}"
    refs = {}
    for part in images.COMPONENTS:
        image = lock["images"][part]
        ref = image["repository"] + "@" + image["platforms"][platform]["manifest"]
        pull = subprocess.run(["docker", "pull", "--platform", platform, ref],
                              capture_output=True, text=True)
        need(pull.returncode == 0, f"could not pull the staged {part} image")
        info = pulled_images._inspect(ref)
        need(info is not None, f"staged {part} image is missing after pull")
        pulled_images._check_image(part, info, lock, platform)
        refs[part] = ref
    return refs


API_JS = r'''
const http = require('node:http');
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
if (!process.version.startsWith('v22.')) throw new Error('api is not Node 22');
if (process.getuid() === 0) throw new Error('api runs as root');
const reader = require('/prod/dist/tree-read.cjs');
if (typeof reader.bootstrap !== 'function' || typeof reader.canvas !== 'function') throw new Error('tree reader missing');
const data = JSON.parse(fs.readFileSync(0, 'utf8'));
const host = new URL(data.origin).host;
function fail(m) { const e = new Error(m); e.expected = true; throw e; }
function check(c, m) { if (!c) fail(m); }
function request(method, urlPath, headers, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: 3000, method, path: urlPath,
      headers: { host, ...(headers || {}), ...(body ? { 'content-length': String(body.length) } : {}) } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', () => reject(new Error('request error')));
    req.setTimeout(15000, () => req.destroy(new Error('request error')));
    if (body) req.write(body);
    req.end();
  });
}
function json(r) { try { return JSON.parse(r.body.toString('utf8')); } catch { fail('invalid JSON response'); } }
(async () => {
  let r = await request('GET', '/api/auth/status');
  check(r.status === 200, 'status HTTP');
  let s = json(r);
  check(s.setupRequired === true && s.instance === 'main', 'initial status');
  check(s.passkeysEnabled === true && s.invitationsEnabled === true, 'initial options');
  const headers = { origin: data.origin, 'content-type': 'application/json' };
  r = await request('POST', '/api/auth/setup', headers,
    Buffer.from(JSON.stringify({ email: data.email, password: data.password, setupCode: data.setupCode })));
  check([200, 201].includes(r.status), 'setup HTTP');
  s = json(r);
  check(s.user && s.user.email === data.email && s.user.role === 'ADMIN', 'setup account');
  const setCookie = r.headers['set-cookie'];
  check(Array.isArray(setCookie) && setCookie.length && setCookie[0].includes('='), 'setup cookie');
  const cookie = setCookie[0].split(';')[0];
  r = await request('GET', '/api/auth/me', { cookie });
  s = json(r);
  check(r.status === 200 && s.email === data.email && s.role === 'ADMIN', 'session');
  const q = 'mutation CreateTree($input: CreateTreeInput!){createTree(input:$input){id name}}';
  r = await request('POST', '/graphql', { ...headers, cookie },
    Buffer.from(JSON.stringify({ query: q, variables: { input: { name: data.treeName } } })));
  check(r.status === 200, 'tree HTTP');
  s = json(r);
  check(!s.errors && s.data && s.data.createTree && typeof s.data.createTree.id === 'string', 'tree payload');
  const tree = s.data.createTree;
  check(tree.name === data.treeName, 'tree name');
  const boundary = '----heritage-smoke-' + data.boundary;
  const file = Buffer.from(data.fileBase64, 'base64');
  const multipart = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="treeId"\r\n\r\n${tree.id}\r\n`),
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="title"\r\n\r\nSmoke upload\r\n`),
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${data.fileName}"\r\nContent-Type: ${data.fileMime}\r\n\r\n`),
    file, Buffer.from(`\r\n--${boundary}--\r\n`)]);
  r = await request('POST', '/api/media/upload',
    { origin: data.origin, cookie, 'content-type': 'multipart/form-data; boundary=' + boundary }, multipart);
  check([200, 201].includes(r.status), 'upload HTTP');
  const media = json(r);
  check(media && typeof media.id === 'string' && typeof media.filePath === 'string', 'upload payload');
  check(media.treeId === tree.id && media.mimeType === data.fileMime, 'upload metadata');
  check(media.filePath === tree.id + '/' + media.id + '.png' &&
    /^[0-9a-f-]{36}\/[0-9a-f-]{36}\.png$/.test(media.filePath), 'upload path');
  r = await request('GET', '/api/media/' + media.id + '/file', { cookie });
  check(r.status === 200 && r.body.equals(file), 'download bytes');
  check((r.headers['content-type'] || '').startsWith(data.fileMime), 'download type');
  const root = '/prod/data/media';
  const extraDir = crypto.randomUUID();
  fs.mkdirSync(path.join(root, extraDir), { recursive: true });
  fs.writeFileSync(path.join(root, extraDir, crypto.randomUUID() + '.png'),
    Buffer.from('unreferenced smoke media'));
  fs.mkdirSync(path.join(root, 'tmp'), { recursive: true });
  fs.writeFileSync(path.join(root, 'tmp', 'smoke-unreferenced.tmp'), Buffer.from('temporary smoke upload'));
  r = await request('POST', '/api/auth/administration/backups', { ...headers, cookie },
    Buffer.from(JSON.stringify({ currentPassword: data.password })));
  check(r.status === 202, 'backup start HTTP');
  let state = null;
  for (let i = 0; i < 360; i++) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    r = await request('GET', '/api/auth/administration/backups', { cookie });
    check(r.status === 200, 'backup status HTTP');
    state = json(r).state;
    if (state === 'complete') break;
    check(state !== 'failed', 'backup failed');
  }
  check(state === 'complete', 'backup did not complete');
  process.stdout.write(JSON.stringify({ ok: true, treeId: tree.id, mediaId: media.id, filePath: media.filePath }));
})().catch((e) => {
  process.stdout.write(JSON.stringify({ ok: false, error: e && e.expected ? e.message : 'request error' }));
  process.exit(1);
});
'''

WORKER_PY = r'''
import base64, hashlib, json, os, subprocess, sys, psycopg
p = json.loads(sys.stdin.read())
path = p['path']; expected = base64.b64decode(p['bytes'])
assert os.getuid() == 1000, os.getuid()
assert open('/media/' + path, 'rb').read() == expected
try:
    open('/media/smoke-write-test', 'wb').close()
except OSError:
    pass
else:
    raise SystemExit('media mount writable')
with psycopg.connect(connect_timeout=8) as c:
    version, user = c.execute("SELECT current_setting('server_version'), current_user").fetchone()
assert version.split()[0] == '18.7' and user == 'heritage', (version, user)
assert b'18.7' in subprocess.run(['pg_dump', '--version'], stdout=subprocess.PIPE, check=True).stdout
dump = subprocess.run(['pg_dump', '--no-password', '--format=custom', '--no-owner', '--no-acl'],
                      stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, check=True).stdout
assert dump[:5] == b'PGDMP'
source = open('/worker/heritage-source.tar.gz', 'rb').read()
assert hashlib.sha256(source).hexdigest() == p['source_sha'] and len(source) == p['source_size']
print('ok')
'''

WEB_PY = r'''
import gzip, hashlib, http.client, json, re, sys
params = json.loads(sys.stdin.read()); source_sha, source_size = params['sha'], params['size']
def get(path, extra=None):
    conn = http.client.HTTPConnection('app', 8080, timeout=10)
    conn.request('GET', path, headers={'Host': 'localhost:4387', **(extra or {})})
    response = conn.getresponse(); body = response.read()
    headers = {k.lower(): v for k, v in response.getheaders()}
    status = response.status; conn.close(); return status, headers, body
status, headers, body = get('/')
assert status == 200 and b'<div id="root">' in body, status
assert headers.get('content-type', '').startswith('text/html')
csp = headers.get('content-security-policy', '')
assert "default-src 'none'" in csp and 'wasm-unsafe-eval' not in csp, csp
assert headers.get('x-content-type-options') == 'nosniff' and headers.get('x-frame-options') == 'DENY'
assets = list(set(re.findall(r'/assets/[A-Za-z0-9_.-]+-[A-Za-z0-9_-]{8}\.(?:js|css)', body.decode())))
assert assets, 'no hashed assets'
largest = (None, b'')
for path in assets:
    status, headers, data = get(path)
    assert status == 200 and 'immutable' in headers.get('cache-control', ''), (path, status)
    if len(data) > len(largest[1]):
        largest = (path, data)
status, headers, packed = get(largest[0], {'Accept-Encoding': 'gzip'})
assert status == 200 and headers.get('content-encoding') == 'gzip'
assert gzip.decompress(packed) == largest[1]
status, headers, _ = get('/assets/ocr-worker.js')
assert status == 200 and 'wasm-unsafe-eval' in headers.get('content-security-policy', '')
status, headers, body = get('/api/auth/status')
assert status == 200, status
state = json.loads(body)
assert state['setupRequired'] is False and state['instance'] == 'main' and state['passkeysEnabled'] is True, state
for path, code in (('/graphql', 405), ('/api/private', 404)):
    assert get(path)[0] == code, path
status, headers, body = get('/heritage-source.tar.gz')
assert status == 200 and hashlib.sha256(body).hexdigest() == source_sha and len(body) == source_size
conn = http.client.HTTPConnection('app', 8080, timeout=10)
conn.request('GET', '/', headers={'Host': '127.0.0.1:4387'})
response = conn.getresponse(); response.read()
assert response.status == 302 and response.getheader('Location') == 'http://localhost:4387/', response.status
conn.close()
print('ok')
'''


def verify_backup(compose, archive_data, media_path, source, size):
    with tarfile.open(fileobj=io.BytesIO(archive_data), mode="r:") as outer:
        members = outer.getmembers()
        need(len(members) == 4 and {m.name for m in members} == {"manifest.json", *archives.PAYLOAD}
             and all(m.isfile() and not m.issym() and not m.islnk() for m in members),
             "backup archive entries are unexpected")
        payload = {m.name: outer.extractfile(m).read() for m in members}
    manifest = json.loads(payload["manifest.json"].decode("utf-8"))
    need(isinstance(manifest, dict) and manifest.get("format") == archives.FORMAT
         and isinstance(manifest.get("created"), str) and bool(manifest["created"]),
         "backup manifest is invalid")
    digests = manifest.get("digests")
    need(isinstance(digests, dict) and set(digests) == set(archives.PAYLOAD), "backup manifest digests are wrong")
    for name in archives.PAYLOAD:
        need(digests.get(name) == hashlib.sha256(payload[name]).hexdigest(), f"backup digest mismatch for {name}")
    source_bytes = payload["heritage-source.tar.gz"]
    need(hashlib.sha256(source_bytes).hexdigest() == source and len(source_bytes) == size,
         "backup source archive differs from the release")
    db_dump = payload["database.dump"]
    need(db_dump[:5] == b"PGDMP", "backup database dump is not a PostgreSQL archive")
    with tarfile.open(fileobj=io.BytesIO(payload["media.tar"]), mode="r:") as media:
        entries = media.getmembers()
        need(len(entries) == 1 and entries[0].name == media_path and entries[0].isfile()
             and not entries[0].issym() and not entries[0].islnk()
             and media.extractfile(entries[0]).read() == UPLOAD_BYTES,
             "backup media archive is unexpected")
    listing = compose("exec", "-T", "backup", "pg_restore", "--list",
                      input=db_dump, binary=True)
    need(check_dump_listing(listing.stdout.decode("utf-8", "replace")),
         "backup database dump has unexpected table data")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("local", "staged"))
    parser.add_argument("arch", choices=("amd64", "arm64"))
    args = parser.parse_args(argv)
    tag = os.environ.get("GITHUB_REF_NAME", "")
    commit = os.environ.get("GITHUB_SHA", "")
    need(re.fullmatch(r"v(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)", tag)
         and re.fullmatch(r"[0-9a-f]{40}", commit),
         "GITHUB_REF_NAME and GITHUB_SHA must name a stable release and commit")
    archive = ROOT / "out" / f"heritage-{tag}.tar.gz"
    need(not archive.is_symlink() and archive.is_file(), f"missing out/heritage-{tag}.tar.gz")
    data = archive.read_bytes()
    source, size = hashlib.sha256(data).hexdigest(), len(data)
    need(pulled_images._daemon_platform() == f"linux/{args.arch}",
         f"Docker engine is not native linux/{args.arch}")
    refs = (local_images(args.arch, source, tag, commit) if args.mode == "local"
            else staged_images(args.arch, tag, commit, source))

    run_id = secrets.token_hex(8)
    project = "heritage-smoke-" + run_id
    smoke_label = "org.heritage.smoke=" + run_id
    app_password, db_password = secrets.token_hex(24), secrets.token_hex(24)
    setup_code, backup_token = secrets.token_hex(32), secrets.token_hex(32)
    env = {key: value for key, value in os.environ.items()
           if not key.startswith(("COMPOSE_", "HERITAGE_"))}
    env.update({
        "HERITAGE_PROJECT": project, "HERITAGE_BUILD": images.build_tag(source),
        "HERITAGE_ORIGIN": ORIGIN, "HERITAGE_SOURCE": source, "HERITAGE_INSTANCE": "main",
        "HERITAGE_PASSKEYS": "on", "HERITAGE_INVITES": "on",
        "APP_PASSWORD": app_password, "DB_PASSWORD": db_password,
        "SETUP_CODE": setup_code, "HERITAGE_BACKUP_TOKEN": backup_token,
    })
    for part, ref in refs.items():
        env["HERITAGE_IMAGE_" + part.upper()] = ref
    base = ["docker", "compose", "--env-file", os.devnull, "-p", project,
            "-f", "compose.yaml", "-f", "deploy/prebuilt.yaml"]

    def compose(*command, input=None, binary=False, check=True):
        result = subprocess.run([*base, *command], cwd=ROOT, env=env, input=input,
                                capture_output=True, text=not binary)
        if check and result.returncode:
            raise SystemExit("Release smoke failed: docker compose " +
                             command[0] + f" failed (status {result.returncode})")
        return result

    def psql(sql, user="postgres"):
        return compose("exec", "-T", "db", "psql", "-X", "-q", "-At", "--no-psqlrc",
                       "-v", "ON_ERROR_STOP=1", "-U", user, "-d", "heritage",
                       "-c", sql).stdout.strip()

    created, errors = [], []
    started = False
    try:
        def preflight(command, label):
            result = subprocess.run(command, capture_output=True, text=True)
            need(result.returncode == 0, f"could not check {label}")
            return result.stdout.strip()

        need(not preflight(
            ["docker", "ps", "-aq", "--filter", f"label=com.docker.compose.project={project}"],
            "project containers"), "smoke project already has containers")
        need(not preflight(
            ["docker", "network", "ls", "-q", "--filter", f"label=com.docker.compose.project={project}"],
            "project networks"), "smoke project already has networks")
        volume_names = {f"{project}_{role}" for role in ("database", "media", "backups")}
        existing = set(preflight(["docker", "volume", "ls", "-q"], "volumes").splitlines())
        need(not (existing & volume_names), "smoke volume name already exists")
        for name in sorted(volume_names):
            result = subprocess.run(["docker", "volume", "create", "--label", smoke_label, name],
                                    capture_output=True, text=True)
            need(result.returncode == 0, "could not create an ephemeral volume")
            created.append(name)
            inspected = subprocess.run(
                ["docker", "volume", "inspect", "--format", '{{index .Labels "org.heritage.smoke"}}',
                 name], capture_output=True, text=True)
            need(inspected.returncode == 0 and inspected.stdout.strip() == run_id,
                 f"volume {name} is missing its creation label")

        started = True
        compose("up", "--no-build", "--pull", "never", "--wait", "--wait-timeout", "180", "db")
        need(re.match(r"^18\.7(?:\s|$)", psql("SHOW server_version")) is not None,
             "PostgreSQL is not version 18.7")
        need(psql("SELECT pg_get_userbyid(nspowner) FROM pg_namespace WHERE nspname='public'")
             == "heritage", "public schema is not owned by heritage")
        need(psql("SELECT rolcanlogin, rolsuper, rolcreatedb, rolcreaterole FROM pg_roles "
                  "WHERE rolname='heritage'") == "t|f|f|f", "heritage role attributes are unexpected")
        psql("CREATE TABLE smoke_owner_check(id int PRIMARY KEY, note text)", "heritage")
        psql("INSERT INTO smoke_owner_check VALUES (1, 'persist')", "heritage")
        need(psql("SELECT pg_get_userbyid(relowner) FROM pg_class "
                  "WHERE oid='public.smoke_owner_check'::regclass", "heritage") == "heritage",
             "heritage cannot own its table")
        compose("restart", "db")
        compose("up", "--no-build", "--pull", "never", "--wait", "--wait-timeout", "180", "db")
        need(psql("SELECT note FROM smoke_owner_check WHERE id=1", "heritage") == "persist",
             "synthetic data did not survive the PostgreSQL restart")
        need(psql("SELECT pg_get_userbyid(nspowner) FROM pg_namespace WHERE nspname='public'")
             == "heritage", "schema ownership changed after restart")
        psql("DROP TABLE smoke_owner_check", "heritage")

        compose("up", "--no-build", "--pull", "never", "--wait", "--wait-timeout", "180")
        expected = sorted(p.name for p in
                          (ROOT / "application/apps/heritage-api/prisma/migrations").iterdir() if p.is_dir())
        applied = sorted(line for line in psql(
            'SELECT "migration_name" FROM "_prisma_migrations" WHERE "finished_at" IS NOT NULL '
            'AND "rolled_back_at" IS NULL ORDER BY "migration_name"').splitlines() if line)
        need(applied == expected, "applied migrations do not match the checkout")
        need(psql("SELECT count(*) FROM pg_tables WHERE schemaname='public' AND tableowner <> 'heritage'")
             == "0", "migrated tables are not owned by heritage")
        need(psql("SELECT count(*) FROM pg_tables WHERE schemaname='public' "
                  "AND tablename IN ('Tree','Media','EvidenceClaim')") == "3",
             "expected migrated tables are missing")

        api_payload = {
            "origin": ORIGIN, "email": f"smoke-{secrets.token_hex(6)}@heritage.test",
            "password": secrets.token_hex(16), "setupCode": setup_code, "treeName": "Smoke Tree",
            "boundary": secrets.token_hex(8), "fileName": "smoke.png", "fileMime": "image/png",
            "fileBase64": base64.b64encode(UPLOAD_BYTES).decode("ascii"),
        }
        api_result = json.loads(compose("exec", "-T", "api", "node", "-e", API_JS,
                                       input=json.dumps(api_payload)).stdout)
        need(api_result.get("ok") is True and
             re.fullmatch(r"[0-9a-f-]{36}/[0-9a-f-]{36}\.png", api_result.get("filePath", "")),
             "API tree or upload smoke failed")
        media_path = api_result["filePath"]

        app_uid = compose("exec", "-T", "app", "id", "-u").stdout.strip()
        need(app_uid.isdigit() and app_uid != "0", "web container is running as root")
        worker_input = json.dumps({
            "path": media_path, "bytes": base64.b64encode(UPLOAD_BYTES).decode("ascii"),
            "source_sha": source, "source_size": size,
        })
        need(compose("exec", "-T", "backup", "python3", "-IB", "-c", WORKER_PY,
                     input=worker_input).stdout.strip() == "ok", "backup worker checks failed")
        need(compose("exec", "-T", "backup", "python3", "-IB", "-c", WEB_PY,
                     input=json.dumps({"sha": source, "size": size})).stdout.strip() == "ok",
             "web checks failed")
        archive_bytes = compose("exec", "-T", "backup", "cat", "/backups/latest.tar", binary=True).stdout
        verify_backup(compose, archive_bytes, media_path, source, size)
    finally:
        if started:
            down = subprocess.run([*base, "down"], cwd=ROOT, env=env,
                                  capture_output=True, text=True)
            if down.returncode:
                errors.append("compose down")
        for volume in created:
            inspected = subprocess.run(
                ["docker", "volume", "inspect", "--format", '{{index .Labels "org.heritage.smoke"}}',
                 volume], capture_output=True, text=True)
            if inspected.returncode != 0 or inspected.stdout.strip() != run_id:
                errors.append(volume)
                continue
            if subprocess.run(["docker", "volume", "rm", volume],
                              capture_output=True).returncode:
                errors.append(volume)
        if errors:
            print("Release smoke cleanup failed: " + ", ".join(errors), file=sys.stderr)
    if errors:
        return 1
    print(f"Release smoke passed ({args.mode}, {args.arch})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
