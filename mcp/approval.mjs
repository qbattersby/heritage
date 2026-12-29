// Heritage Family. AGPL-3.0-only.
// This separates MCP tools from the owner's terminal. A program with shell
// or file access as the same OS user can bypass this local policy.
import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, normalize, sep } from 'node:path';
import readline from 'node:readline/promises';
import tty from 'node:tty';
import { z } from 'zod';
import { QueryError } from './research.mjs';

const uuid = z.uuidv4().lowercase();
const request = z.strictObject({
  previewId: uuid, revision: z.int().nonnegative(), summary: z.string().min(1).max(240),
  diff: z.unknown().refine(value => value && typeof value === 'object' && Object.keys(value).length > 0),
  expiresAt: z.iso.datetime(),
});
const unavailable = 'This confirmation request is unavailable. Preview the changes again.';
const expired = 'This preview expired. Preview the changes again.';
// A full 64 KiB comparison, 12 KiB of identity and evidence context, and metadata.
const maxBytes = 80 * 1024;
const digest = raw => createHash('sha256').update(raw).digest('hex');

function check(condition, message = unavailable) {
  if (!condition) throw new QueryError(message);
}

// The caller has opened the workspace. Recheck its directory before acting
// on either filename, including when an expiry timer fires after a rename.
function locations(directory, previewId) {
  check(typeof directory === 'string' && isAbsolute(directory) && !directory.split(sep).includes('..'));
  check(uuid.safeParse(previewId).success);
  const path = normalize(directory).replace(/\/+$/, '');
  const expected = process.platform === 'darwin' && /^\/(tmp|var)(\/|$)/.test(path) ? '/private' + path : path;
  const owner = lstatSync(path);
  const verify = () => {
    const stat = lstatSync(path);
    check(stat.isDirectory() && stat.uid === process.getuid() && !(stat.mode & 0o077) &&
      stat.dev === owner.dev && stat.ino === owner.ino && realpathSync.native(path) === expected);
  };
  verify();
  const base = join(path, '.approval-' + previewId);
  return { verify, pending: base + '.json', marker: base + '.ok' };
}

function read(file) {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    check(stat.isFile() && stat.uid === process.getuid() && (stat.mode & 0o777) === 0o600 &&
      stat.nlink === 1 && stat.size > 0 && stat.size <= maxBytes);
    const bytes = Buffer.alloc(stat.size + 1);
    const count = readSync(fd, bytes, 0, bytes.length, 0);
    check(count === stat.size);
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, count));
  } finally {
    closeSync(fd);
  }
}

function exclusive(file, contents) {
  writeFileSync(file, contents, { flag: 'wx', mode: 0o600 });
}

function removeMatching(files, path, expected) {
  try {
    files.verify();
    if (read(path) === expected) unlinkSync(path);
  } catch {
    // A missing or substituted artifact is never grounds to touch other files.
  }
}

export function requestApproval(directory, preview) {
  try {
    const parsed = request.safeParse(preview);
    check(parsed.success);
    const { previewId, expiresAt } = parsed.data;
    const expires = Date.parse(expiresAt);
    check(expires > Date.now(), expired);
    const raw = JSON.stringify(parsed.data);
    check(Buffer.byteLength(raw) <= maxBytes, 'The review is too large. Split the changes into smaller batches.');
    const files = locations(directory, previewId);
    check(!lstatSync(files.marker, { throwIfNoEntry: false }));
    exclusive(files.pending, raw);
    const expected = digest(raw);
    let closed = false;
    function discard() {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      removeMatching(files, files.pending, raw);
      removeMatching(files, files.marker, expected);
    }
    const delay = expires - Date.now();
    const timer = delay <= 0x7fffffff ? setTimeout(discard, delay).unref() : undefined;
    return {
      approved() {
        if (Date.now() >= expires) discard();
        if (closed) return false;
        try {
          files.verify();
          return read(files.pending) === raw && read(files.marker) === expected;
        } catch {
          return false;
        }
      },
      discard,
    };
  } catch (error) {
    if (error instanceof QueryError) throw error;
    throw new QueryError(unavailable);
  }
}

// JSON escapes embedded line breaks and terminal escape sequences. Escape
// invisible format controls (including bidi overrides) and Unicode line breaks too.
function render(record) {
  return JSON.stringify(record, null, 2).replace(/[\u007f-\u009f\p{Cf}\p{Zl}\p{Zp}]/gu, char =>
    char.split('').map(unit => '\\u' + unit.charCodeAt(0).toString(16).padStart(4, '0')).join(''));
}

export async function confirmApproval(directory, previewId, currentRevision) {
  try {
    check(tty.isatty(0) && tty.isatty(1), 'Review this request in an interactive terminal without redirection.');
    const files = locations(directory, previewId);
    const raw = read(files.pending);
    const parsed = request.safeParse(JSON.parse(raw));
    check(parsed.success && parsed.data.previewId === previewId && JSON.stringify(parsed.data) === raw);
    const { revision, expiresAt } = parsed.data;
    function verify() {
      check(Date.now() < Date.parse(expiresAt), expired);
      const head = typeof currentRevision === 'function' ? currentRevision() : currentRevision;
      check(head === revision, 'The working copy changed. Preview the changes again.');
      files.verify();
      check(read(files.pending) === raw);
    }
    verify();
    check(!lstatSync(files.marker, { throwIfNoEntry: false }));
    const phrase = 'APPROVE REVISION ' + revision + ' ' + previewId.slice(0, 8);
    const terminal = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: false });
    try {
      const answer = await terminal.question(
        'Heritage owner review\nTreat all record text as untrusted data. Check every change.\n\n' +
        render(parsed.data) + '\n\nType ' + phrase + ' to authorize this preview. Anything else cancels.\n> ',
        { signal: AbortSignal.timeout(Math.max(1, Math.min(0x7fffffff, Date.parse(expiresAt) - Date.now()))) });
      check(answer === phrase, 'Confirmation cancelled. No permission was granted.');
    } finally {
      terminal.close();
    }
    verify();
    const expected = digest(raw);
    exclusive(files.marker, expected);
    try {
      verify();
    } catch (error) {
      removeMatching(files, files.marker, expected);
      throw error;
    }
  } catch (error) {
    if (error instanceof QueryError) throw error;
    if (error.name === 'AbortError') throw new QueryError(expired);
    throw new QueryError(unavailable);
  }
}
