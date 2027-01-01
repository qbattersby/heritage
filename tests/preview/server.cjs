#!/usr/bin/env node
// A disposable, fictional preview. Serve compiled assets, never project or API paths.
const fs = require('node:fs');
const { createHash, randomUUID } = require('node:crypto');
const http = require('node:http');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { previewData } = require('./records.cjs');
const { portraitIds } = require('./meadow.cjs');
const viewerQueries = require('../../application/apps/heritage-api/src/auth/viewer-queries.json');

const host = '127.0.0.1';
const sourceArchive = 'heritage-source.tar.gz';
const ocrData = /^\/assets\/ocr-(?:core|eng|fra)\.bin$/;
const staticAsset = /^\/assets\/[\w.-]+\.(?:js|css|woff2?)$/;
const cover = /^\/assets\/(?:(?:morning-tree|loch-shiel)(?:-compact)?|archive-desk)-[\w-]{8}\.webp$/;
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json', '.bin': 'application/octet-stream',
  '.woff2': 'font/woff2', '.webp': 'image/webp', '.jpg': 'image/jpeg',
  '.txt': 'text/plain; charset=utf-8', '.gz': 'application/gzip' };
const rootFiles = new Set(['index.html', 'manifest.webmanifest', 'favicon.svg', 'favicon-16.png',
  'favicon-32.png', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png', 'og-image.svg', 'robots.txt', sourceArchive]);
const csp = "default-src 'none'; connect-src 'self'; worker-src 'self'; script-src 'self'; " +
  "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; manifest-src 'self'; " +
  "base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

// Select the last completed build. Earlier outputs can coexist and a build
// whose files changed after publication must not be selected automatically.
function previewDist(explicit, root = path.resolve(__dirname, '../../.build')) {
  if (explicit) return path.resolve(explicit);
  const simpleDirectory = folder => fs.lstatSync(folder, { throwIfNoEntry: false })?.isDirectory();
  const simpleFile = file => {
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    return stat?.isFile() && stat.nlink === 1;
  };
  const pointer = path.join(root, 'preview.json');
  if (simpleDirectory(root) && simpleFile(pointer)) {
    let build;
    try { build = JSON.parse(fs.readFileSync(pointer, 'utf8')); } catch { /* incomplete manifest */ }
    if (/^[a-f0-9]{64}$/.test(build?.sourceSha256) && build.directory === 'preview-' + build.sourceSha256.slice(0, 16) &&
        build.files?.['index.html'] && build.files[sourceArchive] === build.sourceSha256) {
      const dir = path.join(root, build.directory);
      const assets = path.join(dir, 'assets');
      if (simpleDirectory(dir) && simpleDirectory(assets)) {
        const entries = fs.readdirSync(dir).filter(name => name !== 'assets')
          .concat(fs.readdirSync(assets).map(name => 'assets/' + name));
        if (entries.length === Object.keys(build.files).length && entries.every(file => {
          const src = path.join(dir, file);
          return simpleFile(src) && createHash('sha256').update(fs.readFileSync(src)).digest('hex') === build.files[file];
        })) return dir;
      }
    }
  }
  throw Error('No verified browser build. Run npm run preview:build to prepare a separate local copy.');
}

// Resolve all allowed filenames before listening. Request input is only used
// as a Map key. Never follow links or expose backups, source maps or sidecars.
function loadAssets(dist, includeReference) {
  const files = new Map();
  const prefixes = includeReference ? ['', 'ref-'] : [''];
  for (const folder of ['', 'assets']) {
    const dir = path.join(dist, folder);
    if (!fs.lstatSync(dir).isDirectory()) throw Error('Expected a compiled client directory.');
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const name = entry.name;
      if (!entry.isFile() || (folder ? !/^[\w.-]+\.(?:js|css|bin|woff2|webp|png|svg)$/.test(name)
        || name.startsWith('.') : !rootFiles.has(name))) continue;
      const file = path.join(dir, name);
      if (fs.lstatSync(file).nlink !== 1) continue;
      files.set('/' + path.posix.join(folder, name), { type: types[path.extname(name)], data: fs.readFileSync(file) });
    }
  }
  if (!files.has('/index.html') || !files.has('/assets/heritage-theme-v1.js'))
    throw Error('Point --dist to a compiled Heritage client.');
  for (const name of ['harbour', 'meadow', 'letter']) {
    const ext = name === 'letter' ? '.svg' : '.webp';
    const image = { type: types[ext], data: fs.readFileSync(path.join(__dirname, name + ext)) };
    for (const prefix of prefixes) files.set('/api/media/' + prefix + name + '/file', image);
  }
  // The contact sheet and its viewports are exclusive to this local fixture.
  const sheet = fs.readFileSync(path.join(__dirname, 'portraits.jpg')).toString('base64');
  portraitIds.forEach((id, i) => {
    const view = [2 + (i % 3) * 418, 2 + Math.floor(i / 3) * 418, 414, 414].join(' ');
    const image = { type: types['.svg'], data: '<svg xmlns="http://www.w3.org/2000/svg" width="414" height="414" viewBox="' +
      view + '"><image width="1254" height="1254" href="data:image/jpeg;base64,' + sheet + '"/></svg>' };
    for (const prefix of prefixes) files.set('/api/media/' + prefix + 'portrait-' + id + '/file', image);
  });
  return files;
}

// The offline lesson is available at /guide on loopback only. Name the
// files explicitly so a request can never browse the documentation folder.
function loadLesson() {
  const files = new Map();
  const docs = path.resolve(__dirname, '../../docs');
  if (!fs.lstatSync(docs).isDirectory() || !fs.lstatSync(path.join(docs, 'screenshots')).isDirectory())
    throw Error('Expected a local lesson directory.');
  const illustrations = ['tree', 'person', 'library', 'practice', 'photo'].flatMap(name =>
    ['screenshots/' + name + '.jpg', 'screenshots/' + name + '-fr.jpg']);
  for (const name of ['lesson.html', 'lesson.css', 'lesson.js', ...illustrations]) {
    const file = path.join(docs, name);
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.nlink !== 1) throw Error('Expected a local lesson file.');
    files.set('/' + name, { type: types[path.extname(name)], data: fs.readFileSync(file) });
  }
  files.set('/guide', files.get('/lesson.html'));
  return files;
}

function createPreview({ dist, guest = false, workspace }) {
  const reviewing = workspace !== undefined;
  if (reviewing) guest = true;
  const files = loadAssets(dist, !reviewing);
  const lesson = loadLesson();
  const records = reviewing ? require('./workspace.cjs').openReview(workspace) : previewData(guest);
  const owner = { id: 'owner', role: 'ADMIN', email: 'preview@example.invalid', displayName: 'Local preview' };
  const viewer = { id: 'guest', role: 'MEMBER', email: 'guest@example.invalid', displayName: 'Guest',
    treeRoles: reviewing ? { sample: 'VIEWER' } : { sample: 'VIEWER', ancestry: 'VIEWER' } };
  const user = guest ? viewer : owner;
  const recordTools = require('./record-tools.cjs')();
  const tasks = require('./research-tasks.cjs').previewTasks();
  // Browsers share cookies across ports. Scope this marker to the actual
  // listener so signing out of one example does not sign out of another.
  const previewSession = 'heritage-preview-' + randomUUID();
  const server = http.createServer({ maxHeaderSize: 16384, requestTimeout: 10000 }, async (req, res) => {
    const address = host + ':' + server.address().port;
    const route = req.url;
    const send = (status, type, body, extra) => {
      res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': route === '/assets/ocr-worker.js' ?
          csp.replace("script-src 'self'", "script-src 'self' 'wasm-unsafe-eval'") : csp,
        'Cross-Origin-Resource-Policy': 'same-origin', 'Referrer-Policy': 'no-referrer', ...extra });
      res.end(body);
    };
    const json = (value, status = 200, headers) => send(status, 'application/json; charset=utf-8', JSON.stringify(value), headers);
    const unavailable = () => json({ message: 'Unavailable in the local preview.' }, 404);
    const signedOut = req.headers.cookie?.split(/;\s*/).includes(previewSession + '=out');

    if (req.headers.host !== address || (req.headers.origin && req.headers.origin !== 'http://' + address))
      return json({ message: 'This preview is local to one browser origin.' }, 403);
    const toolsPath = route.match(/^\/api\/trees\/([\w-]+)\/(bookmarks|recent|transcriptions\/([\w-]+))$/);
    if (toolsPath) {
      if (signedOut) return json({}, 401);
      if (guest || reviewing || (req.method === 'POST' && req.headers.origin !== 'http://' + address)) return json({}, 403);
      return recordTools(req, toolsPath, records, user, json);
    }
    const taskPath = route.match(/^\/api\/trees\/([\w-]+)\/tasks(?:\/search)?(?:\?.*)?$/);
    if (taskPath) {
      if (signedOut) return json({}, 401);
      if (req.method === 'POST' && req.headers.origin !== 'http://' + address) return json({}, 403);
      return tasks(req, taskPath[1], records, user, json);
    }
    const history = /^\/api\/trees\/([\w-]+)\/people\/([\w-]+)\/revisions(?:\?before=(\d+)|\/(\d+)\/undo)?$/.exec(route);
    if (history && req.method === (history[4] ? 'POST' : 'GET')) {
      if (signedOut || guest) return json({ message: 'Editor access required.' }, signedOut ? 401 : 403);
      if (!history[4]) {
        const { status, body } = records.revisions(...history.slice(1));
        return json(body || { message: 'Revision unavailable.' }, status);
      }
    }
    if (req.method === 'GET' || req.method === 'HEAD') {
      const guideAsset = lesson.get(route);
      if (guideAsset) return send(200, guideAsset.type, guideAsset.data);
      if (route === '/api/auth/status') return json({ setupRequired: false, passkeysEnabled: false, invitationsEnabled: false });
      if (route === '/api/auth/me') return signedOut ? json({ message: 'Sign in required.' }, 401) : json(user);
      if (signedOut && route.startsWith('/api/')) return json({ message: 'Sign in required.' }, 401);
      const usage = route.match(/^\/api\/trees\/([\w-]+)\/sources\/(?:usage|([\w-]+)\/citations)(?:\?(.*))?$/);
      if (usage) {
        const result = records.usage(usage[1], new URLSearchParams(usage[3]), usage[2]);
        return result ? json(result) : unavailable();
      }
      const sheet = route.match(/^\/api\/trees\/([\w-]+)\/families\/([\w-]+)\/sheet$/);
      if (sheet) {
        const family = records.sheet(sheet[1], sheet[2]);
        return family ? json(family) : unavailable();
      }
      if (route === '/api/auth/administration/backups') {
        if (guest) return json({ message: 'Administrator access required.' }, 403);
        return json({ message: 'Backups are unavailable in the local preview.' }, 503);
      }
      if (route === '/api/auth/administration') {
        if (guest) return json({ message: 'Administrator access required.' }, 403);
        const { data } = records.request({ operationName: 'Trees', query: viewerQueries.Trees });
        const trees = data.trees.map(({ id, name }) => ({ id, name }));
        return json({ currentUserId: owner.id, trees, users: [
          { ...owner, suspendedAt: null, memberships: [] },
          { id: viewer.id, email: viewer.email, displayName: viewer.displayName, role: viewer.role,
            suspendedAt: null, memberships: trees.filter(tree => viewer.treeRoles[tree.id])
              .map(tree => ({ treeId: tree.id, role: viewer.treeRoles[tree.id] })) },
        ] });
      }
      const tools = route.match(/^\/api\/auth\/(?:members|invitations\/pending)\/([\w-]+)$/);
      if (!guest && tools && records.hasTree(tools[1])) return json([]);
      const tree = route.match(/^\/trees\/([\w-]+)\/?$/);
      const app = ['/', '/account', '/administration', '/login', '/trees', '/trees/'].includes(route) || (tree && records.hasTree(tree[1]));
      if (guest && route.startsWith('/assets/') && !staticAsset.test(route) && !cover.test(route) && !ocrData.test(route)) return unavailable();
      const asset = files.get(app ? '/index.html' : route);
      if (asset) return send(200, asset.type, asset.data, route === '/' + sourceArchive ? {
        'Content-Disposition': 'attachment; filename="' + sourceArchive + '"',
      } : undefined);
      return unavailable();
    }
    if (req.method === 'POST' && route === '/api/auth/logout')
      return json({ ok: true }, 200, { 'Set-Cookie': previewSession + '=out; Path=/; HttpOnly; SameSite=Strict' });
    if (req.method !== 'POST' || (route !== '/graphql' && !history?.[4])) return unavailable();
    if (signedOut) return json({ errors: [{ message: 'Sign in required.' }] }, 401);
    if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? ''))
      return json({ message: 'Use a JSON request.' }, 415);
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 65536) return json({ message: 'Request too large.' }, 413);
        chunks.push(chunk);
      }
      const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (history?.[4]) {
        if (payload?.actor !== user.id) return json({ message: 'Sign in again.' }, 403);
        const { status } = records.revisions(...history.slice(1));
        return status === 204 ? send(204, 'text/plain', '') : json({ message: 'Revision unavailable.' }, status);
      }
      const { data, status, message } = records.request(payload);
      return data ? json({ data }) : json({ errors: [{ message }] }, status);
    } catch {
      return json({ errors: [{ message: 'Invalid local preview request.' }] }, 400);
    }
  });
  if (reviewing) server.once('close', records.close);
  return server;
}

if (require.main === module) {
  const { values } = parseArgs({ options: {
    dist: { type: 'string' },
    port: { type: 'string' }, guest: { type: 'boolean' }, workspace: { type: 'string' },
  } });
  const reviewing = values.workspace !== undefined;
  const port = Number(values.port ?? (reviewing ? 4180 : values.guest ? 4184 : 4183));
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Expected a port from 1 to 65535.');
  const server = createPreview({ dist: previewDist(values.dist), guest: values.guest, workspace: values.workspace });
  server.listen(port, host, () => {
    const role = reviewing ? 'workspace review' : values.guest ? 'guest' : 'owner';
    console.log('Heritage fictional preview · ' + role + ' · http://' + host + ':' + port + '/trees');
  });
}
module.exports = { createPreview, previewDist };
