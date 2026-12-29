// Administrative commands are deliberately outside the agent's tool list.
import { QueryError } from './research.mjs';
import { load, SnapshotError } from './schema.mjs';
import { createWorkspace, openWorkspace, restoreBackup } from './storage.mjs';

const usage = [
  'node workspace.mjs init DIRECTORY --demo [--backups NEW_DIRECTORY]',
  'node workspace.mjs init DIRECTORY --snapshot REVIEWED.json [--backups NEW_DIRECTORY]',
  'node workspace.mjs status DIRECTORY',
  'node workspace.mjs confirm DIRECTORY PREVIEW_ID',
  'node workspace.mjs restore BACKUP_FILE NEW_DIRECTORY',
  'Use absolute paths. Initialization and recovery create new directories only.',
].join('\n');

function counts({ data, origin, revision }, store) {
  console.log(JSON.stringify({ origin, revision, people: data.persons.length, familyGroups: data.unions.length,
    events: data.events.length, sources: data.sources.length, notes: data.notes.length,
    backupVerified: store?.backupVerified(revision) }));
}

const [op, path, ...args] = process.argv.slice(2);
let workspace;
try {
  if (op === 'init' && path) {
    let backups;
    if (args.at(-2) === '--backups') [, backups] = args.splice(-2);
    const { mode, ...data } = load(args);
    counts(createWorkspace(path, data, mode, backups));
  } else if (op === 'status' && path && !args.length) {
    workspace = openWorkspace(path, { readOnly: true });
    counts(workspace.read(), workspace);
  } else if (op === 'confirm' && path && args.length === 1) {
    workspace = openWorkspace(path, { readOnly: true });
    const { confirmApproval } = await import('./approval.mjs');
    await confirmApproval(path, args[0], () => workspace.head());
    console.log('Confirmed this preview only. Return to the same client to save it before expiry.');
  } else if (op === 'restore' && path && args.length === 1) {
    counts(restoreBackup(path, args[0]));
  } else {
    console.error(usage);
    if (op !== '--help') process.exitCode = 1;
  }
} catch (error) {
  console.error(error instanceof QueryError || error instanceof SnapshotError ? error.message :
    'Could not complete the operation. Check directory permissions, input format and arguments.\n' + usage);
  process.exitCode = 1;
} finally {
  workspace?.close();
}
