// Heritage Family. AGPL-3.0-only.
import { createHash, randomUUID } from 'node:crypto';
import { closeSync, constants, fstatSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync,
  readSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, extname, isAbsolute, join, normalize, sep } from 'node:path';
import { z } from 'zod';
import { QueryError } from './research.mjs';
import { id } from './schema.mjs';

const invalid = 'Expected a private Heritage workspace owned by the current user.';
const invalidBackup = 'Expected a complete and verified Heritage backup in a private directory.';
const heritageFormat = 'heritage-backup/v1';
const legacyFormat = 'heirloom-backup/v1';
const heritageExtension = '.heritage';
const legacyExtension = '.heirloom';
// A filename and its embedded format must agree. Legacy files keep their exact
// original names and headers so existing revisions restore and verify as-is.
const formats = new Map([[heritageExtension, heritageFormat], [legacyExtension, legacyFormat]]);
const header = z.strictObject({
  format: z.enum([heritageFormat, legacyFormat]), origin: z.enum(['fictional-demo', 'offline-snapshot']),
  treeId: id, seed: z.string().regex(/^[a-f0-9]{64}$/), revision: z.int().nonnegative(),
});
const digest = bytes => createHash('sha256').update(bytes).digest();
export const fingerprint = data => digest(JSON.stringify(data)).toString('hex');
const name = (revision, extension = heritageExtension) =>
  'revision-' + String(revision).padStart(8, '0') + extension;

// No tool argument can select a file. macOS places its standard temporary
// directories under /private. Reject other redirects, including in parents.
export function privatePath(directory) {
  if (typeof directory !== 'string' || !isAbsolute(directory) || directory.split(sep).includes('..'))
    throw new QueryError('Use an absolute workspace directory without parent traversal.');
  const path = normalize(directory).replace(/\/+$/, '');
  if (!path) throw new QueryError(invalid);
  const parent = dirname(path);
  const canonical = process.platform === 'darwin' && /^\/(tmp|var)(\/|$)/.test(parent)
    ? '/private' + parent : parent;
  if (realpathSync.native(parent) !== canonical) throw new QueryError(invalid);
  return path;
}

export function checkPrivate(path, directory, optional = false) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (optional && !stat) return;
  if (!stat || stat.uid !== process.getuid() || (stat.mode & 0o077) ||
      (directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1))
    throw new QueryError(invalid);
}

export function newBackupDirectory(workspace, requested) {
  const path = privatePath(workspace);
  const backup = privatePath(requested === undefined ? path + '.backups' : requested);
  if (path === backup || lstatSync(path, { throwIfNoEntry: false }) || lstatSync(backup, { throwIfNoEntry: false }))
    throw new QueryError('Choose new, separate directories for the workspace and its backups.');
  mkdirSync(backup, { mode: 0o700 });
  checkPrivate(backup, true);
  return backup;
}

function readFile(path) {
  checkPrivate(dirname(path), true);
  checkPrivate(path, false);
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    // A 32 MiB snapshot can grow slightly under deflate. Bound the actual
    // read as well as the later decompression, even for a damaged archive.
    if (!stat.isFile() || stat.size < 34 || stat.size > 33 * 1024 * 1024 + 1024) throw Error();
    const bytes = Buffer.alloc(stat.size + 1);
    let count = 0;
    while (count < bytes.length) {
      const n = readSync(fd, bytes, count, bytes.length - count, null);
      if (!n) break;
      count += n;
    }
    if (count !== stat.size) throw Error();
    return bytes.subarray(0, count);
  } finally {
    closeSync(fd);
  }
}

// The digest covers both provenance and the compressed tree. It detects file
// damage and does not authenticate the author of an externally supplied file.
function archive({ origin, treeId, seed }, revision, bytes, format = heritageFormat) {
  const meta = { format, origin, treeId, seed, revision };
  const body = Buffer.concat([Buffer.from(JSON.stringify(meta) + '\n'), bytes]);
  return Buffer.concat([digest(body), body]);
}

export function readBackup(path) {
  try {
    const file = privatePath(path);
    const format = formats.get(extname(file));
    if (!format) throw Error();
    const bytes = readFile(file);
    const body = bytes.subarray(32);
    if (!digest(body).equals(bytes.subarray(0, 32))) throw Error();
    const end = body.indexOf(10);
    if (end < 1 || end > 512) throw Error();
    const meta = header.parse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body.subarray(0, end))));
    if (meta.format !== format) throw Error();
    return { ...meta, bytes: body.subarray(end + 1) };
  } catch {
    throw new QueryError(invalidBackup);
  }
}

export function backupMatches(meta, revision, bytes) {
  try {
    const dir = privatePath(meta.backupDirectory);
    const found = [];
    for (const [extension, format] of formats) {
      const path = join(dir, name(revision, extension));
      if (lstatSync(path, { throwIfNoEntry: false })) found.push({ path, format });
    }
    // Two names for one revision are ambiguous and never treated as a match,
    // even if one of them happens to contain valid bytes.
    if (found.length !== 1) return false;
    const [{ path, format }] = found;
    return readFile(path).equals(archive(meta, revision, bytes, format));
  } catch {
    return false;
  }
}

export function saveBackup(meta, revision, bytes, previous) {
  try {
    const dir = privatePath(meta.backupDirectory);
    checkPrivate(dir, true);
    // A missing disk, swapped folder, or damaged current backup must never
    // silently turn into a new series on a different volume.
    if (revision && !backupMatches(meta, revision - 1, previous)) throw Error();
    // One revision owns one filename. An existing legacy or new-format copy
    // blocks publication instead of creating a second file for the same revision.
    for (const extension of formats.keys()) {
      if (lstatSync(join(dir, name(revision, extension)), { throwIfNoEntry: false })) throw Error();
    }
    const file = join(dir, name(revision, heritageExtension));
    const temp = join(dir, '.' + randomUUID() + '.tmp');
    const contents = archive(meta, revision, bytes, heritageFormat);
    const fd = openSync(temp, 'wx', 0o600);
    try {
      try {
        writeFileSync(fd, contents);
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      if (!readFile(temp).equals(contents)) throw Error();
      linkSync(temp, file); // Atomic publication. Never replace another revision.
    } finally {
      unlinkSync(temp);
    }
    const parent = openSync(dir, 'r');
    try { fsyncSync(parent); } finally { closeSync(parent); }
  } catch {
    throw new QueryError('Could not save and verify the backup. No change was committed. Check the backup directory.');
  }
}
