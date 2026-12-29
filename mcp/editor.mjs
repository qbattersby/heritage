// Heritage Family. AGPL-3.0-only.
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { changesSchema, applyChanges } from './changes.mjs';
import { requestApproval } from './approval.mjs';
import { reviewContext } from './context.mjs';
import { QueryError } from './research.mjs';
import { text } from './schema.mjs';

const revision = z.int().nonnegative().describe('Use tree.revision from your last read. Recheck if the tree changes.');
const previewId = z.uuid().describe('Exact ID of the latest preview on this connection.');
const correction = /^(update_|correct_member$|set_pedigree$)/;
const lifetime = 15 * 60 * 1000;
const stale = 'The working copy changed. Read the new revision, inspect the affected records and preview again.';

function needsReview(proposal) {
  return proposal.diff.some(({ op, effect, after }) => {
    if (correction.test(op)) return true;
    if (op === 'add_partner') return !!(effect.children || effect.sharedEvents);
    // An extra vital event does not replace the first one, but can make the
    // displayed date uncertain. Show the conflicting evidence to the owner.
    if (op !== 'create_event' || !['BIRTH', 'DEATH'].includes(after.type) || !after.dateValue) return false;
    return proposal.data.events.some(row => row.personId === after.personId && row.type === after.type &&
      row.dateValue && row.dateValue !== after.dateValue);
  });
}

// Show the actual changes even if the summary was inaccurate. For a large
// family or citation list return only the positions that changed.
function compare(before, after) {
  const diff = [];
  for (const collection of ['persons', 'unions', 'events', 'sources', 'notes']) {
    const taken = new Map(before[collection].map(row => [row.id, row]));
    for (const next of after[collection]) {
      const old = taken.get(next.id);
      if (!old) {
        diff.push({ collection, id: next.id, before: null, after: next });
        continue;
      }
      taken.delete(next.id);
      const fields = [];
      for (const field of new Set([...Object.keys(old), ...Object.keys(next)])) {
        const a = old[field], b = next[field];
        if (a === b) continue;
        if (Array.isArray(a) && Array.isArray(b)) {
          for (let index = 0; index < Math.max(a.length, b.length); index++) {
            if (!isDeepStrictEqual(a[index], b[index]))
              fields.push({ field, index, before: a[index] ?? null, after: b[index] ?? null });
          }
        } else fields.push({ field, before: a ?? null, after: b ?? null });
      }
      if (fields.length) diff.push({ collection, id: next.id, fields });
    }
    for (const row of taken.values()) diff.push({ collection, id: row.id, before: row, after: null });
  }
  if (Buffer.byteLength(JSON.stringify(diff)) > 64 * 1024)
    throw new QueryError('This revision exceeds the review limit. Inspect the local backups with the owner.');
  return diff;
}

export function registerEditor(register, workspace, directory, paging) {
  let pending, timer;
  function clear() {
    clearTimeout(timer);
    const prior = pending;
    pending = undefined;
    prior?.approval?.discard();
  }
  process.once('exit', clear);

  function preview({ revision, summary }, { data, diff }, before, needsOwner) {
    clear();
    const request = { revision, summary, diff, previewId: randomUUID(),
      expiresAt: new Date(Date.now() + lifetime).toISOString() };
    const context = reviewContext(before, data, diff);
    const approval = needsOwner ? requestApproval(directory, { ...request, diff: { context, changes: diff } }) : undefined;
    pending = { ...request, data, approval };
    timer = setTimeout(clear, lifetime).unref();
    return { ...request, context, saved: false, requiresOwnerConfirmation: needsOwner,
      next: needsOwner
        ? 'Stop and show the owner this exact diff. Only the owner may run the local confirm command. Never confirm on their behalf. Keep this connection open.'
        : 'Check every ID, relationship and citation. If the user authorized the change, call apply_changes with this previewId.' };
  }

  register('change_history', 'Review saved revisions',
    'List newest saves first, including restores. Verify a summary against inspect_revision.', paging,
    args => workspace.history(args));
  register('inspect_revision', 'Inspect a saved change',
    'Compare one saved revision with its predecessor. Revision zero is the initial copy.',
    { revision: z.int().positive() },
    args => ({ revision: args.revision,
      diff: compare(workspace.read(args.revision - 1).data, workspace.read(args.revision).data) }));

  register('preview_changes', 'Prepare a batch of edits',
    'Check 1–20 ordered record changes and return a diff without changing the tree. Use stable new IDs. Replaces the previous preview. Corrections require the owner to confirm locally.',
    { revision, summary: text(240).describe('Describe the evidence and reason in one sentence.'), changes: changesSchema },
    (args, current) => {
      if (args.revision !== current.revision) throw new QueryError(stale);
      const proposal = applyChanges(current.data, args.changes);
      // Don't accept a batch if its reverse would be too large to review.
      reviewContext(proposal.data, current.data, compare(proposal.data, current.data));
      return preview(args, proposal, current.data, needsReview(proposal));
    }, 'prepare');

  register('preview_undo', 'Review undoing the latest save',
    'Show the exact reversal of the latest revision. Requires separate local owner confirmation. Saved history is retained.',
    { revision }, (args, current) => {
      if (args.revision !== current.revision) throw new QueryError(stale);
      const data = workspace.previous(args.revision);
      const summary = 'Undo revision ' + args.revision + ' and return to revision ' + (args.revision - 1) + '.';
      return preview({ ...args, summary }, { data, diff: compare(current.data, data) }, current.data, true);
    }, 'prepare');

  register('apply_changes', 'Save the reviewed edits',
    'Save only the exact current preview. Checks the revision, required owner confirmation and automatic backup. Never approve your own corrections or retry blindly.',
    { previewId }, (args, current) => {
      if (!pending || pending.previewId !== args.previewId || Date.parse(pending.expiresAt) <= Date.now())
        throw new QueryError('No matching active preview on this connection. Preview the change again.');
      if (pending.revision !== current.revision) {
        clear();
        throw new QueryError(stale);
      }
      if (pending.approval && !pending.approval.approved())
        throw new QueryError('Local owner confirmation is still required. The agent must not provide it.');
      const { summary, data, revision } = pending;
      const saved = workspace.commit(revision, data, summary);
      clear();
      return { saved: true, revision: saved.revision, summary, previousRevision: revision,
        next: 'Read back the affected records. Use inspect_revision to check the exact result.' };
    }, 'save');
}
