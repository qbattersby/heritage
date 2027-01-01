// Fictional connector. Replace fetch before starting stdio; no network or accounts.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const server = join(import.meta.dirname, 'hosted.mjs');
const config = { origin: 'https://archive.example.test', treeId: 'meadow', token: 'f'.repeat(43) };
const previewId = 'a6018b3a-ee74-4f7b-822c-b622c063e621';
const input = { archive: 'demo', personKey: 'record-7-2', names: { firstName: 'Ada' }, create: true,
  event: { type: 'BIRTH', dateValue: 'ABT 1881' }, source: { key: 'book', title: 'Fictional register', page: '7' } };

function temporary(t) {
  const folder = mkdtempSync(join(tmpdir(), 'archive-connector-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
}

test('the setup agent can print the hosted entry without a connector file or token', t => {
  const home = temporary(t);
  const result = spawnSync(process.execPath, [join(import.meta.dirname, 'config.mjs'), '--hosted'],
    { encoding: 'utf8', env: { HOME: home } });
  assert.equal(result.status, 0);
  assert.deepEqual(JSON.parse(result.stdout), { mcpServers: {
    'heritage-hosted-archive': { command: process.execPath, args: [server, join(home, '.heritage-mcp', 'connector.json')] },
  } });
});

test('hosted connector pins the endpoint, limits disclosure and handles an uncertain save over stdio', async t => {
  const file = join(temporary(t), 'connector.json');
  writeFileSync(file, JSON.stringify(config), { mode: 0o600 });
  const mock = `
    const {origin, token} = ${JSON.stringify(config)};
    const previewId = ${JSON.stringify(previewId)};
    let saved = false;
    globalThis.fetch = async (url, request) => {
      const op = url.split('/').at(-1);
      if (url !== origin + '/api/auth/archive/meadow/' + op || request.redirect !== 'error' ||
          request.credentials !== 'omit' || request.method !== 'POST' || request.headers.origin !== origin ||
          request.headers['x-heritage-archive'] !== token) throw Error('wrong transport');
      const body = JSON.parse(request.body);
      if (op === 'connection' && !Object.keys(body).length) return Response.json({
        status: 'connected', treeId: 'meadow', expiresAt: '2030-01-01T00:00:00.000Z',
      });
      if (op === 'preview') {
        if (body.personKey === 'private') return Response.json({status:'pending', token});
        if (body.archive !== 'demo' || body.source.page !== '7') throw Error();
        return Response.json({status:'pending', previewId, expiresAt:'2030-01-01T00:00:00.000Z', changes:['createPerson']});
      }
      if (Object.keys(body).length !== 1 || body.previewId !== previewId) throw Error();
      if (op === 'apply' && !saved) { saved = true; throw Error(token); }
      if (saved && (op === 'status' || op === 'apply')) return Response.json({
        status:'applied', previewId, personId:'p', sourceId:'s', eventId:'e', citationId:'c'
      });
      return Response.json({token}, {status:403});
    };
  `;
  const client = new Client({ name: 'fiction', version: '1' });
  const transport = new StdioClientTransport({ command: process.execPath, stderr: 'pipe',
    args: ['--import', 'data:text/javascript;base64,' + Buffer.from(mock).toString('base64'), server, file] });
  let log = '';
  transport.stderr.on('data', chunk => { log += chunk; });
  t.after(async () => { await client.close(); assert.equal(log, ''); });
  await client.connect(transport);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(t => t.name).sort(), ['apply_archive_upsert', 'get_archive_connection', 'get_archive_upsert_status', 'preview_archive_upsert']);
  assert(tools.every(t => t.annotations.openWorldHint && t.inputSchema.additionalProperties === false));
  const call = (name, args) => client.callTool({ name, arguments: args });
  assert.equal(tools.find(t => t.name === 'get_archive_connection').annotations.readOnlyHint, true);
  assert.equal((await call('get_archive_connection', {})).structuredContent.status, 'connected');
  assert((await call('get_archive_connection', { treeId: 'other' })).isError);
  const guide = await client.getPrompt({ name: 'archive_research' });
  assert.match(guide.messages[0].content.text, /get_archive_connection/);
  assert.match(guide.messages[0].content.text, /Never open credentials/);
  assert(!JSON.stringify(guide).includes(config.token));
  const preview = args => call('preview_archive_upsert', args);
  for (const extra of [{ treeId: 'other' }, { url: 'https://other.test' }, { names: { phone: '555' } }]) {
    assert((await preview({ ...input, ...extra })).isError);
  }
  const leaked = await preview({ ...input, personKey: 'private' });
  assert(leaked.isError && !JSON.stringify(leaked).includes(config.token));
  const pending = await preview(input);
  assert.equal(pending.structuredContent?.previewId, previewId, pending.content[0].text);
  const uncertain = await call('apply_archive_upsert', { previewId });
  assert(uncertain.isError && !JSON.stringify(uncertain).includes(config.token));
  const status = await call('get_archive_upsert_status', { previewId });
  assert.equal(status.structuredContent?.personId, 'p');
  assert.equal(status.structuredContent?.treeId, 'meadow');
  assert.deepEqual((await call('apply_archive_upsert', { previewId })).structuredContent, status.structuredContent);
});

test('unsafe connector files and origins fail closed without printing credentials or paths', t => {
  const dir = temporary(t);
  const file = join(dir, 'private.json');
  writeFileSync(file, JSON.stringify(config), { mode: 0o600 });
  const link = join(dir, 'link');
  symlinkSync(file, link);
  const insecure = join(dir, 'insecure.json');
  writeFileSync(insecure, JSON.stringify({ ...config, origin: 'http://archive.example.test' }), { mode: 0o600 });
  for (const path of [link, insecure, 'relative']) {
    const result = spawnSync(process.execPath, [server, path], { encoding: 'utf8', timeout: 5000 });
    assert.equal(result.status, 1);
    assert(!result.stderr.includes(dir) && !result.stderr.includes(config.token));
    assert.equal(result.stdout, '');
  }
});
