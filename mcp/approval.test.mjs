// Heritage Family. AGPL-3.0-only. All approvals and terminal replies here are fictional.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  chmodSync, copyFileSync, existsSync, linkSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import readline from 'node:readline/promises';
import test from 'node:test';
import tty from 'node:tty';
import { confirmApproval, requestApproval } from './approval.mjs';
import { QueryError } from './research.mjs';

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'heirloom-approval-'));
  t.after(() => rmSync(directory, { force: true, recursive: true }));
  const previewId = randomUUID();
  const preview = {
    previewId, revision: 7, summary: 'Check the Montréal entry',
    diff: [{ op: 'update_event', id: 'birth-h', before: { place: 'Montréal' },
      after: { place: 'Montréal, Québec\n\u001b[2J\u009b\u202e\u2066\u061c\u2028' } }],
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  };
  const base = join(directory, '.approval-' + previewId);
  return { preview, directory, previewId, pending: base + '.json', marker: base + '.ok',
    phrase: 'APPROVE REVISION 7 ' + previewId.slice(0, 8) };
}

// Mock only the terminal devices, never the confirmation logic or the files.
function terminal(t, reply) {
  t.mock.method(tty, 'isatty', fd => fd === 0 || fd === 1);
  t.mock.method(readline, 'createInterface', () => ({ question: reply, close() {} }));
}

test('Explicit review displays the exact diff safely and approves only the matching request', async t => {
  const { directory, preview, previewId, pending, marker, phrase } = fixture(t);
  const history = join(directory, 'history.sqlite');
  writeFileSync(history, 'untouched', { mode: 0o600 });
  const review = requestApproval(directory, preview);
  assert.equal(review.approved(), false);
  assert.deepEqual(JSON.parse(readFileSync(pending)), preview);
  assert.equal(statSync(pending).mode & 0o777, 0o600);
  assert.throws(() => requestApproval(directory, preview), QueryError);
  let prompt;
  terminal(t, message => {
    prompt = message;
    return phrase;
  });
  await confirmApproval(directory, previewId, () => 7);
  assert.ok(prompt.includes(phrase));
  assert.ok(prompt.includes('Montréal'));
  assert.doesNotMatch(prompt, /[\u001b\u009b\u202e\u2066\u061c\u2028]/u);
  assert.deepEqual(JSON.parse(prompt.slice(prompt.indexOf('{'), prompt.lastIndexOf('}') + 1)), preview);
  assert.equal(statSync(marker).mode & 0o777, 0o600);
  assert.ok(review.approved());
  await assert.rejects(confirmApproval(directory, previewId, 7), QueryError);
  const other = fixture(t);
  const second = requestApproval(other.directory, other.preview);
  copyFileSync(marker, other.marker);
  assert.equal(second.approved(), false, 'A different preview cannot reuse a marker');
  second.discard();
  const saved = readFileSync(pending);
  writeFileSync(pending, JSON.stringify({ ...preview, diff: [{ op: 'substitution' }] }));
  assert.equal(review.approved(), false, 'A different diff with the same preview ID cannot reuse a marker');
  writeFileSync(pending, saved);
  review.discard();
  review.discard();
  assert.equal(review.approved(), false);
  assert.equal(existsSync(pending), false);
  assert.equal(existsSync(marker), false);
  assert.equal(readFileSync(history, 'utf8'), 'untouched');
});

test('A pipe with the right phrase and an interactive yes both fail closed', async t => {
  const { directory, preview, previewId, marker, phrase } = fixture(t);
  const review = requestApproval(directory, preview);
  const script = [
    "import { confirmApproval } from './approval.mjs';",
    'try { await confirmApproval(process.argv[1], process.argv[2], 7); }',
    'catch (error) { console.log(error.message); process.exitCode = 1; }',
  ].join('\n');
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', script, directory, previewId],
    { cwd: import.meta.dirname, input: phrase + '\n', encoding: 'utf8', timeout: 5000 });
  assert.equal(run.status, 1);
  assert.match(run.stdout, /interactive terminal/);
  assert.doesNotMatch(run.stdout + run.stderr, /Montréal|heirloom-approval-/);
  terminal(t, () => 'yes');
  await assert.rejects(confirmApproval(directory, previewId, 7), /cancelled/);
  assert.equal(review.approved(), false);
  assert.equal(existsSync(marker), false);
  review.discard();
});

test('Concurrent edits, replacement and expiry invalidate even a correctly typed response', async t => {
  const { directory, preview, previewId, marker, pending, phrase } = fixture(t);
  const review = requestApproval(directory, preview);
  let head = 7;
  let onPrompt = () => { head++; };
  terminal(t, () => { onPrompt(); return phrase; });
  await assert.rejects(confirmApproval(directory, previewId, 8), /working copy changed/);
  assert.equal(head, 7, 'A stale request was never shown for approval.');
  await assert.rejects(confirmApproval(directory, previewId, () => head), /working copy changed/);
  assert.equal(existsSync(marker), false);
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 120_000);
  await assert.rejects(confirmApproval(directory, previewId, 7), /expired/);
  assert.equal(review.approved(), false);
  assert.equal(existsSync(pending), false);
  assert.throws(() => requestApproval(directory, preview), /expired/);
  const renewed = requestApproval(directory, { ...preview, expiresAt: new Date(now + 180_000).toISOString() });
  onPrompt = () => renewed.discard();
  await assert.rejects(confirmApproval(directory, previewId, 7), QueryError);
  assert.equal(existsSync(marker), false);
});

test('Unsafe locations, links, permissive files and forged markers cannot grant permission', async t => {
  const { directory, preview, previewId, marker, pending, phrase } = fixture(t);
  const another = fixture(t);
  const linked = join(directory, 'link');
  symlinkSync(another.directory, linked);
  for (const location of ['relative', linked, directory + '/../' + directory.split('/').at(-1)])
    assert.throws(() => requestApproval(location, preview), QueryError);
  for (const bad of ['../history.sqlite', previewId + '/path', 'not-a-uuid'])
    assert.throws(() => requestApproval(directory, { ...preview, previewId: bad }), QueryError);
  assert.throws(() => requestApproval(directory, { ...preview, approved: true }), QueryError);
  chmodSync(directory, 0o755);
  assert.throws(() => requestApproval(directory, preview), QueryError);
  chmodSync(directory, 0o700);
  const target = join(directory, 'keep');
  writeFileSync(target, 'untouched', { mode: 0o600 });
  symlinkSync(target, pending);
  assert.throws(() => requestApproval(directory, preview), QueryError);
  rmSync(pending);
  symlinkSync(target, marker);
  assert.throws(() => requestApproval(directory, preview), QueryError);
  rmSync(marker);
  const review = requestApproval(directory, preview);
  terminal(t, () => phrase);
  chmodSync(pending, 0o644);
  await assert.rejects(confirmApproval(directory, previewId, 7), QueryError);
  chmodSync(pending, 0o600);
  linkSync(pending, join(directory, 'other-link'));
  await assert.rejects(confirmApproval(directory, previewId, 7), QueryError);
  rmSync(join(directory, 'other-link'));
  writeFileSync(marker, previewId, { mode: 0o600 });
  assert.equal(review.approved(), false);
  rmSync(marker);
  symlinkSync(target, marker);
  await assert.rejects(confirmApproval(directory, previewId, 7), QueryError);
  assert.equal(review.approved(), false);
  review.discard();
  assert.equal(readFileSync(target, 'utf8'), 'untouched');
});
