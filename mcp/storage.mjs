// Heritage Family. AGPL-3.0-only.
import { closeSync, mkdirSync, openSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { deflateSync, inflateSync } from 'node:zlib';
import { QueryError } from './research.mjs';
import { load, text, validateWorking } from './schema.mjs';
import { backupMatches, checkPrivate, fingerprint, newBackupDirectory, privatePath, readBackup, saveBackup } from './backup.mjs';

const require = createRequire(import.meta.url);
const maxBytes = 32 * 1024 * 1024;
// Incompressible input may grow slightly when encapsulated by zlib.
const maxCompressed = maxBytes + 1024 * 1024;
const origins = new Set(['fictional-demo', 'offline-snapshot']);
const summaryText = text(240);
const stale = 'The working copy changed. Read the latest revision and preview the change again.';
const invalid = 'Expected a private Heritage workspace owned by the current user.';

function connect(directory, create, readOnly) {
  const path = privatePath(directory);
  const file = join(path, 'history.sqlite');
  if (create) mkdirSync(path, { mode: 0o700 }); // Exclusive, even for an existing empty directory.
  checkPrivate(path, true);
  if (create) closeSync(openSync(file, 'wx', 0o600));
  checkPrivate(file, false);
  for (const suffix of ['-journal', '-wal', '-shm']) checkPrivate(file + suffix, false, true);
  // Keep the standalone read-only snapshot server independent of SQLite.
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(file, { readOnly, allowExtension: false });
  try {
    db.exec('PRAGMA busy_timeout=3000; PRAGMA trusted_schema=OFF; PRAGMA synchronous=FULL;');
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

function encode(record) {
  const data = validateWorking(record);
  const json = JSON.stringify(data);
  if (Buffer.byteLength(json) > maxBytes) throw new QueryError('The working copy exceeds 32 MiB.');
  return { data, bytes: deflateSync(json, { level: 3 }) };
}

function decode(bytes, treeId) {
  const json = inflateSync(bytes, { maxOutputLength: maxBytes });
  const data = validateWorking(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(json)));
  if (data.tree.id !== treeId) throw new QueryError(invalid);
  return data;
}

function append(db, meta, revision, bytes, summary, previous) {
  db.prepare('INSERT INTO revisions VALUES (?, ?, ?, ?)').run(revision, summary, new Date().toISOString(), bytes);
  saveBackup(meta, revision, bytes, previous);
}

export function createWorkspace(directory, record, origin, backupDirectory) {
  return initialize(directory, record, origin, backupDirectory);
}

function initialize(directory, record, origin, backupDirectory, restored) {
  if (!origins.has(origin)) throw new QueryError('Invalid workspace origin.');
  const { data, bytes } = encode(record);
  const seed = fingerprint(data);
  let db;
  try {
    const meta = { origin, treeId: data.tree.id, seed, backupDirectory: newBackupDirectory(directory, backupDirectory) };
    db = connect(directory, true, false);
    db.exec(`
      BEGIN IMMEDIATE;
      CREATE TABLE workspace (
        id INTEGER PRIMARY KEY CHECK (id = 1), origin TEXT NOT NULL, treeId TEXT NOT NULL,
        seed TEXT NOT NULL, backupDirectory TEXT NOT NULL
      ) STRICT;
      CREATE TABLE revisions (
        revision INTEGER PRIMARY KEY CHECK (revision >= 0),
        summary TEXT NOT NULL CHECK (length(summary) BETWEEN 1 AND 240),
        createdAt TEXT NOT NULL, data BLOB NOT NULL CHECK (length(data) BETWEEN 1 AND ${maxCompressed})
      ) STRICT;
      PRAGMA user_version=2;
    `);
    db.prepare('INSERT INTO workspace VALUES (1, ?, ?, ?, ?)').run(origin, data.tree.id, seed, meta.backupDirectory);
    const summary = origin === 'fictional-demo' ? 'Created a fictional working copy.' : 'Copied the reviewed snapshot.';
    append(db, meta, 0, bytes, summary);
    if (restored) append(db, meta, 1, encode(restored).bytes, 'Recovered a fictional tree from backup.', bytes);
    db.exec('COMMIT');
    return { revision: restored ? 1 : 0, origin, data: restored ?? data };
  } catch (error) {
    if (error instanceof QueryError) throw error;
    throw new QueryError('Could not create a working copy. Choose a new directory under an existing folder.');
  } finally {
    db?.close();
  }
}

// The first practice tree predates the source added for the Hints lesson,
// and earlier working copies stored the original format name. Keep each exact
// historical initial revision reproducible without touching saved edits.
export function practiceSeeds() {
  const { mode, ...fixture } = load(['--demo']);
  if (mode !== 'fictional-demo') throw new QueryError('Expected the fictional practice tree.');
  const current = validateWorking(fixture);
  const legacy = validateWorking({ ...current, format: 'heirloom-research/v1' });
  const legacyEarlier = { ...legacy, sources: legacy.sources.filter(source => source.id !== 'index') };
  const seeds = [current];
  const add = candidate => {
    const value = fingerprint(candidate);
    if (!seeds.some(seed => fingerprint(seed) === value)) seeds.push(candidate);
  };
  add(legacy);
  if (fingerprint(legacyEarlier) === 'f686b2efa12a8afc83664fbf94313328ccaffd9ac45b838ceb899f1e70eb0d4e')
    add(legacyEarlier);
  return seeds;
}

export function restoreBackup(absoluteBackupFile, newDirectory) {
  const { origin, treeId, seed, revision, bytes } = readBackup(absoluteBackupFile);
  let data;
  try {
    data = decode(bytes, treeId);
    if (!revision && fingerprint(data) !== seed) throw Error();
  } catch {
    throw new QueryError('The backup does not contain a valid working copy.');
  }
  // The browser checks the entire initial fixture. Preserve that check after
  // recovery by reconstructing it only for an exact match to a known demo.
  if (origin === 'fictional-demo' && revision && fingerprint(data) !== seed) {
    const demo = practiceSeeds().find(candidate => candidate.tree.id === treeId && fingerprint(candidate) === seed);
    if (demo) return initialize(newDirectory, demo, origin, undefined, data);
  }
  return initialize(newDirectory, data, origin);
}

export function openWorkspace(directory, { readOnly = false, origin: requiredOrigin } = {}) {
  let db;
  try {
    db = connect(directory, false, readOnly);
    if (db.prepare('PRAGMA user_version').get().user_version !== 2) throw new QueryError(invalid);
    const meta = db.prepare('SELECT origin, treeId, seed, backupDirectory FROM workspace WHERE id = 1').get();
    const { origin, treeId } = meta;
    if (!origins.has(origin) || (requiredOrigin !== undefined && origin !== requiredOrigin))
      throw new QueryError('This workspace has the wrong origin.');
    const latest = db.prepare('SELECT revision, data FROM revisions ORDER BY revision DESC LIMIT 1');
    const current = db.prepare('SELECT max(revision) AS revision FROM revisions');
    const specific = db.prepare('SELECT revision, data FROM revisions WHERE revision = ?');
    const prior = db.prepare(`
      SELECT head.revision, previous.data FROM revisions AS head
      LEFT JOIN revisions AS previous ON previous.revision = head.revision - 1
      ORDER BY head.revision DESC LIMIT 1`);
    const list = db.prepare(`
      SELECT revision, summary, createdAt FROM revisions ORDER BY revision DESC LIMIT ? OFFSET ?`);
    return {
      origin,
      backupVerified(revision) {
        const row = specific.get(revision);
        return !!row && backupMatches(meta, row.revision, row.data);
      },
      head() {
        const { revision } = current.get();
        if (!Number.isSafeInteger(revision)) throw new QueryError(invalid);
        return revision;
      },
      read(revision = undefined) {
        const row = revision === undefined ? latest.get()
          : Number.isSafeInteger(revision) && revision >= 0 && specific.get(revision);
        if (!row) throw new QueryError('No such revision in this workspace.');
        return { revision: row.revision, origin, data: decode(row.data, treeId) };
      },
      commit(expectedRevision, record, summary) {
        if (readOnly) throw new QueryError('This working copy was opened read-only.');
        if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw new QueryError(stale);
        const label = summaryText.safeParse(summary);
        if (!label.success) throw new QueryError('Provide a single-line summary of up to 240 characters.');
        const { data, bytes } = encode(record);
        if (data.tree.id !== treeId) throw new QueryError('Changes must belong to the open tree.');
        // Serialize only publication. The durable, verified recovery copy must
        // exist before SQLite commits the new head. A stale writer creates no file.
        db.exec('BEGIN IMMEDIATE');
        try {
          const head = latest.get();
          if (head.revision !== expectedRevision) throw new QueryError(stale);
          append(db, meta, expectedRevision + 1, bytes, label.data, head.data);
          db.exec('COMMIT');
        } catch (error) {
          if (db.isTransaction) db.exec('ROLLBACK');
          throw error;
        }
        return { revision: expectedRevision + 1, origin, data };
      },
      previous(expectedRevision) {
        const { revision, data } = prior.get();
        if (revision !== expectedRevision) throw new QueryError(stale);
        if (!revision) throw new QueryError('There is no earlier revision to restore.');
        return decode(data, treeId);
      },
      history({ offset = 0, limit = 5 } = {}) {
        if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 10)
          throw new QueryError('Use a nonnegative offset and a limit of 1 to 10.');
        const rows = list.all(limit + 1, offset);
        const items = rows.slice(0, limit).map(row => ({ ...row }));
        return { items, nextOffset: rows.length > limit ? offset + limit : null };
      },
      close() { db.close(); },
    };
  } catch (error) {
    db?.close();
    if (error instanceof QueryError) throw error;
    throw new QueryError(invalid);
  }
}
