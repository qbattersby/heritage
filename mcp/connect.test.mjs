// Fictional connector data in disposable private folders. No host calls or owner files.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync,
  readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { connect, parseConnector } from './connect.mjs';

const config = { origin: 'https://archive.example.test', treeId: 'meadow', token: 'f'.repeat(43) };
const next = { origin: 'https://archive.example.test', treeId: 'willow', token: 'g'.repeat(43) };

function temporary(t) {
  const folder = mkdtempSync(join(tmpdir(), 'heritage-connect-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
}

class Input extends PassThrough {
  constructor() {
    super();
    this.isTTY = true;
    this.isRaw = false;
  }
  setRawMode(value) {
    this.isRaw = value;
    return this;
  }
}

class Output {
  constructor() {
    this.isTTY = true;
    this.text = '';
  }
  write(chunk) {
    this.text += String(chunk);
    return true;
  }
}

async function waitFor(check) {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (check()) return;
    await new Promise(resolve => setImmediate(resolve));
  }
  throw Error('Timed out waiting for the hidden prompt.');
}

test('accepts only strict HTTPS connector JSON with hosted credentials', () => {
  assert.deepEqual(parseConnector(JSON.stringify(config)), config);
  assert.deepEqual(parseConnector(JSON.stringify(config, null, 2)), config);
  const bad = [
    { ...config, origin: 'http://archive.example.test' },
    { ...config, origin: 'https://archive.example.test/' },
    { ...config, origin: 'https://archive.example.test/path' },
    { ...config, origin: 'https://user@archive.example.test' },
    { ...config, origin: 'https://Archive.example.test' },
    { ...config, treeId: 'bad tree' },
    { ...config, treeId: '' },
    { ...config, token: 'f'.repeat(42) },
    { ...config, token: 'f'.repeat(44) },
    { ...config, token: 'f'.repeat(42) + '!' },
    { ...config, extra: true },
    { origin: config.origin, treeId: config.treeId },
    null,
    [],
    'not json',
    'x'.repeat(5000),
  ];
  for (const value of bad) {
    assert.throws(() => parseConnector(typeof value === 'string' ? value : JSON.stringify(value)), error => {
      assert.match(error.message, /No file was changed/);
      assert(!error.message.includes(config.token));
      assert(!error.message.includes(config.origin));
      return true;
    });
  }
});

test('saves a new owner-only connector privately and prints only the next command', async t => {
  const home = temporary(t);
  const input = new Input();
  const output = new Output();
  const pending = connect({ input, output, home });
  const text = JSON.stringify(config, null, 2);
  input.write(text.slice(0, 17));
  input.write(text.slice(17));
  await pending;
  const dir = join(home, '.heritage-mcp');
  const file = join(dir, 'connector.json');
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), config);
  assert.equal(lstatSync(dir).mode & 0o777, 0o700);
  const stat = lstatSync(file);
  assert.equal(stat.mode & 0o777, 0o600);
  assert.equal(stat.nlink, 1);
  assert.deepEqual(readdirSync(dir), ['connector.json']);
  assert.match(output.text, /node mcp\/config\.mjs --hosted/);
  assert(!output.text.includes(config.token));
  assert(!output.text.includes(config.origin));
});

test('requires explicit confirmation before atomically replacing an existing connector', async t => {
  const home = temporary(t);
  const dir = join(home, '.heritage-mcp');
  mkdirSync(dir, { mode: 0o700 });
  const file = join(dir, 'connector.json');
  writeFileSync(file, JSON.stringify(config), { mode: 0o600 });
  const original = lstatSync(file);
  {
    const input = new Input();
    const output = new Output();
    const pending = connect({ input, output, home });
    input.write(JSON.stringify(next, null, 2));
    await waitFor(() => output.text.includes('Type REPLACE'));
    input.write('no\n');
    await assert.rejects(pending, /Replacement not confirmed/);
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), config);
    assert.equal(lstatSync(file).ino, original.ino);
    assert(!output.text.includes(next.token));
    assert.deepEqual(readdirSync(dir), ['connector.json']);
  }
  {
    const input = new Input();
    const output = new Output();
    const pending = connect({ input, output, home });
    input.write(JSON.stringify(next, null, 2));
    await waitFor(() => output.text.includes('Type REPLACE'));
    input.write('REPLACE\n');
    await pending;
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), next);
    const stat = lstatSync(file);
    assert.equal(stat.mode & 0o777, 0o600);
    assert.equal(stat.nlink, 1);
    assert.notEqual(stat.ino, original.ino);
    assert.deepEqual(readdirSync(dir), ['connector.json']);
    assert.match(output.text, /node mcp\/config\.mjs --hosted/);
    assert(!output.text.includes(next.token));
  }
});

test('pasted credentials cannot also confirm replacement', async t => {
  const home = temporary(t);
  const dir = join(home, '.heritage-mcp');
  mkdirSync(dir, { mode: 0o700 });
  const file = join(dir, 'connector.json');
  writeFileSync(file, JSON.stringify(config), { mode: 0o600 });
  const input = new Input();
  const output = new Output();
  const pending = connect({ input, output, home });
  input.write(JSON.stringify(next) + '\nREPLACE\n');
  await assert.rejects(pending, /Invalid connector JSON/);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), config);
  assert(!output.text.includes(config.token));
  assert(!output.text.includes(next.token));
});

test('refuses links, hard links, unsafe modes and unsafe folders without changes', async t => {
  {
    const home = temporary(t);
    const dir = join(home, '.heritage-mcp');
    mkdirSync(dir, { mode: 0o700 });
    const real = join(temporary(t), 'real.json');
    writeFileSync(real, JSON.stringify(config), { mode: 0o600 });
    const link = join(dir, 'connector.json');
    symlinkSync(real, link);
    const input = new Input();
    const output = new Output();
    const pending = connect({ input, output, home });
    input.write(JSON.stringify(next));
    await assert.rejects(pending, /not a private owner-only regular file/);
    assert.equal(readFileSync(real, 'utf8'), JSON.stringify(config));
    assert(lstatSync(link).isSymbolicLink());
    assert(!output.text.includes(next.token));
  }
  {
    const home = temporary(t);
    const dir = join(home, '.heritage-mcp');
    mkdirSync(dir, { mode: 0o700 });
    const file = join(dir, 'connector.json');
    writeFileSync(file, JSON.stringify(config), { mode: 0o600 });
    const other = join(temporary(t), 'other.json');
    linkSync(file, other);
    const input = new Input();
    const output = new Output();
    const pending = connect({ input, output, home });
    input.write(JSON.stringify(next));
    await assert.rejects(pending, /not a private owner-only regular file/);
    assert.equal(readFileSync(file, 'utf8'), JSON.stringify(config));
    assert(!output.text.includes(next.token));
  }
  {
    const home = temporary(t);
    const dir = join(home, '.heritage-mcp');
    mkdirSync(dir, { mode: 0o700 });
    const file = join(dir, 'connector.json');
    writeFileSync(file, JSON.stringify(config), { mode: 0o600 });
    chmodSync(file, 0o644);
    const input = new Input();
    const output = new Output();
    const pending = connect({ input, output, home });
    input.write(JSON.stringify(next));
    await assert.rejects(pending, /not a private owner-only regular file/);
    assert.equal(readFileSync(file, 'utf8'), JSON.stringify(config));
    assert(!output.text.includes(next.token));
  }
  {
    const home = temporary(t);
    const target = temporary(t);
    symlinkSync(target, join(home, '.heritage-mcp'));
    const input = new Input();
    const output = new Output();
    const pending = connect({ input, output, home });
    input.write(JSON.stringify(next));
    await assert.rejects(pending, /private owner-only folder/);
    assert.deepEqual(readdirSync(target), []);
    assert(!output.text.includes(next.token));
  }
});

test('the command rejects arguments and non-interactive input without writing files or secrets', t => {
  const home = temporary(t);
  const script = join(import.meta.dirname, 'connect.mjs');
  const env = { ...process.env, HOME: home };
  for (const args of [[], ['unexpected']]) {
    const result = spawnSync(process.execPath, [script, ...args], {
      encoding: 'utf8', input: JSON.stringify(config), env, timeout: 5000,
    });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert(!result.stderr.includes(config.token));
    assert(!existsSync(join(home, '.heritage-mcp')));
  }
  const withArgument = spawnSync(process.execPath, [script, 'unexpected'], { encoding: 'utf8', env, timeout: 5000 });
  assert.match(withArgument.stderr, /no arguments/);
});
