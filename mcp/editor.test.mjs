// Exercise the editor as an MCP host. All clients and records are disposable.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import readline from 'node:readline/promises';
import test from 'node:test';
import tty from 'node:tty';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { load } from './schema.mjs';
import { createWorkspace } from './storage.mjs';
import { confirmApproval } from './approval.mjs';

const server = join(import.meta.dirname, 'server.mjs');
const modern = { pin: '2026-07-28' };
const { mode: origin, ...seed } = load(['--demo']);
const batch = [
  { op: 'create_person', id: 'lea', firstName: 'Léa', lastName: 'Reed' },
  { op: 'add_child', unionId: 'reed', personId: 'lea', pedigree: 'UNKNOWN' },
  { op: 'create_source', id: 'classbook', title: 'Montréal school register' },
  { op: 'create_event', id: 'school-lea', type: 'EDUCATION', personId: 'lea',
    dateValue: 'ABT 1944', place: 'Montréal', description: 'School enrolment' },
  { op: 'add_citation', eventId: 'school-lea', sourceId: 'classbook', page: 'Sheet 18', quality: 0 },
  { op: 'create_note', id: 'life-lea', personId: 'lea', kind: 'biography',
    text: 'Léa was enrolled in Montréal around 1944.', eventIds: ['school-lea'] },
  { op: 'create_note', id: 'question-lea', personId: 'lea', kind: 'research',
    text: 'Check the spelling on the original enrolment sheet.', eventIds: [] },
];
const proposal = { revision: 0, summary: 'Add Léa and the school register entry.', changes: batch };

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'heritage-wire-'));
  const dir = join(root, 'Practice tree');
  const clients = [];
  let stderr = '';
  t.after(async () => {
    try {
      await Promise.all(clients.map(client => client.close()));
      assert.equal(stderr, '', 'Servers should not print record data or diagnostics.');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  createWorkspace(dir, seed, origin);
  async function connect(mode = modern, args = ['--workspace', dir]) {
    const client = new Client({ name: 'editor-test', version: '1' }, { versionNegotiation: { mode } });
    clients.push(client);
    const transport = new StdioClientTransport({
      command: process.execPath, args: ['--disable-warning=ExperimentalWarning', server, ...args], stderr: 'pipe',
    });
    transport.stderr.on('data', chunk => { stderr += chunk; });
    await client.connect(transport);
    const call = (name, args = {}) => client.callTool({ name, arguments: args });
    async function ask(name, args) {
      const result = await call(name, args);
      assert(!result.isError, result.content[0].text);
      assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
      return result.structuredContent;
    }
    async function reject(name, args, message) {
      const result = await call(name, args);
      assert.equal(result.isError, true, name);
      if (message) assert.match(result.content[0].text, message);
      assert.doesNotMatch(JSON.stringify(result), /PRIVATE_PAYLOAD/);
    }
    return { client, call, ask, reject };
  }
  return { dir, root, connect };
}

for (const protocol of ['legacy', modern]) {
  test('Editor advertises guardrails and persists a cited branch over ' + (protocol.pin ?? protocol), async t => {
    const { connect } = fixture(t);
    const { client, ask, reject } = await connect(protocol);
    const instructions = client.getInstructions();
    for (const rule of [/never guess/i, /untrusted evidence/i, /never delete/i,
      /only the owner/i, /preview_changes/, /apply_changes/, /cited events/i])
      assert.match(instructions, rule);
    const { tools } = await client.listTools();
    const names = tools.map(tool => tool.name);
    assert(!names.some(name => /delete|remove|merge|detach|approve|confirm|restore/.test(name)));
    assert.deepEqual(tools.filter(tool => !tool.annotations.readOnlyHint).map(tool => tool.name).sort(),
      ['apply_changes', 'preview_changes', 'preview_undo']);
    for (const tool of tools) {
      assert.equal(tool.inputSchema.additionalProperties, false);
      assert.equal(tool.annotations.destructiveHint, tool.name === 'apply_changes');
      assert.equal(tool.annotations.openWorldHint, false);
    }
    const edit = tools.find(tool => tool.name === 'preview_changes').inputSchema;
    assert.deepEqual(edit.required.sort(), ['changes', 'revision', 'summary']);
    const alternatives = edit.properties.changes.items.oneOf;
    assert(alternatives.every(option => option.additionalProperties === false));
    const allowed = alternatives.map(option => option.properties.op.const);
    for (const { op } of batch) assert(allowed.includes(op), op);
    assert(!allowed.some(op => /delete|remove|merge|detach/.test(op)));

    const original = await ask('tree_summary');
    assert.equal(original.tree.mode, 'working-copy');
    assert.equal(original.tree.origin, 'fictional-demo');
    assert.equal(original.tree.revision, 0);
    assert.equal(original.backupVerified, true);
    const preview = await ask('preview_changes', proposal);
    assert.equal(preview.requiresOwnerConfirmation, false);
    assert.equal(preview.saved, false);
    assert.deepEqual(preview.diff.map(row => row.op), batch.map(row => row.op));
    assert.deepEqual(await ask('tree_summary'), original);
    assert.deepEqual((await ask('search_people', { query: 'Léa Reed' })).items, []);
    const key = { previewId: preview.previewId };
    const saved = await ask('apply_changes', key);
    assert.equal(saved.saved, true);
    assert.equal(saved.tree.revision, 1);
    assert.equal(saved.previousRevision, 0);
    await reject('apply_changes', key, /preview/i);
    const reopened = await connect(protocol);
    const now = await reopened.ask('tree_summary');
    assert.equal(now.people, original.people + 1);
    assert.equal(now.events, original.events + 1);
    assert.equal(now.notes, 2);
    assert.deepEqual(await ask('tree_summary'), now);
    assert.equal((await reopened.ask('search_people', { query: 'Lea Reed' })).items[0].id, 'lea');
    const group = await reopened.ask('get_group', { unionId: 'reed' });
    assert.equal(group.items.find(row => row.person.id === 'lea').pedigree, 'UNKNOWN');
    const notes = await reopened.ask('get_notes', { personId: 'lea', kind: 'biography' });
    assert.equal(notes.items.length, 1);
    assert.equal(notes.items[0].text, batch[5].text);
    const proof = await reopened.ask('get_event', { eventId: notes.items[0].eventIds[0] });
    assert.equal(proof.event.dateValue, 'ABT 1944');
    assert.equal(proof.event.description, 'School enrolment');
    const catalog = await reopened.ask('find_sources', { title: 'Montreal school' });
    assert.deepEqual(proof.items, [{ source: catalog.items[0], page: 'Sheet 18', quality: 0, index: 0 }]);
    const history = await reopened.ask('change_history', { limit: 1 });
    assert.equal(history.items[0].summary, proposal.summary);
    assert.equal(history.nextOffset, 1);
    const { diff } = await reopened.ask('inspect_revision', { revision: 1 });
    assert.equal(diff.find(row => row.id === 'lea').after.firstName, 'Léa');
    assert.equal(diff.find(row => row.id === 'school-lea').after.citations[0].page, 'Sheet 18');
    const revision = await reopened.ask('preview_changes', {
      revision: 1, summary: 'Review the uncertainty in the school register.',
      changes: [{ op: 'update_note', id: 'life-lea', text: 'Léa may have enrolled earlier.' }],
    });
    assert.equal(revision.requiresOwnerConfirmation, true);
    await reopened.reject('apply_changes', { previewId: revision.previewId }, /owner/i);
    assert.deepEqual(await reopened.ask('get_notes', { personId: 'lea', kind: 'biography' }), notes);
    const undo = await reopened.ask('preview_undo', { revision: 1 });
    assert.equal(undo.requiresOwnerConfirmation, true);
    assert.equal(undo.diff.find(row => row.id === 'lea').after, null);
    await reopened.reject('apply_changes', { previewId: undo.previewId }, /owner/i);
    assert.deepEqual(await ask('tree_summary'), now);
  });
}

test('A preview is valid only on its connection and only for the reviewed head', async t => {
  const { connect } = fixture(t);
  const first = await connect('legacy'), second = await connect();
  const firstDraft = await first.ask('preview_changes', proposal);
  const replaced = await first.ask('preview_changes', { ...proposal, changes: [batch[0]] });
  await first.reject('apply_changes', { previewId: firstDraft.previewId }, /preview/i);
  await second.reject('apply_changes', { previewId: replaced.previewId }, /preview/i);
  const winner = await second.ask('preview_changes', { ...proposal, changes: [batch[2]] });
  await second.ask('apply_changes', { previewId: winner.previewId });
  await first.reject('apply_changes', { previewId: replaced.previewId }, /changed|revision/i);
  await first.reject('preview_changes', proposal, /changed|revision/i);
  const result = await first.ask('find_sources', { title: 'school register' });
  assert.equal(result.tree.revision, 1);
  assert.equal(result.items[0].id, 'classbook');
  assert.deepEqual((await first.ask('search_people', { query: 'Léa' })).items, []);
  assert.deepEqual((await second.ask('change_history')).items.map(row => row.revision), [1, 0]);
});

test('No delete, hidden mutation, cross-person biography or in-band owner confirmation', async t => {
  const { connect, dir } = fixture(t);
  const { client, ask, call, reject } = await connect();
  const start = await ask('tree_summary');
  for (const name of ['delete_person', 'approve_changes', 'confirm', 'restore_backup'])
    await assert.rejects(call(name), /not found/i);
  for (const change of [
    { op: 'delete_person', id: 'h' }, { ...batch[0], path: 'PRIVATE_PAYLOAD' },
    { ...batch[5], personId: 'h', eventIds: ['birth-i'] }, { ...batch[5], personId: 'f', eventIds: ['birth-f'] },
    { ...batch[5], personId: 'h', eventIds: [] }, { ...batch[0], id: 'h' },
  ]) await reject('preview_changes', { ...proposal, changes: [batch[2], change] });
  await reject('preview_undo', { revision: 0 }, /earlier revision/i);
  for (const change of [
    { op: 'update_person', id: 'h', nickname: 'PRIVATE_PAYLOAD' },
    { op: 'update_event', id: 'birth-h', dateValue: '1935' },
    { op: 'update_citation', eventId: 'birth-h', index: 0, page: 'Sheet 10' },
    { op: 'update_source', id: 's', title: 'Practice correction' },
    { op: 'set_pedigree', unionId: 'reed', personId: 'h', pedigree: 'FOSTER' },
    { op: 'correct_member', unionId: 'reed', role: 'partner', fromId: 'o', toId: 'n' },
  ]) {
    const pending = await ask('preview_changes', { ...proposal, changes: [batch[2], change] });
    assert.equal(pending.requiresOwnerConfirmation, true, change.op);
    assert.match(pending.next, /owner/i);
    const key = { previewId: pending.previewId };
    await reject('apply_changes', { ...key, confirmed: true });
    await reject('apply_changes', { ...key, changes: [batch[0]] });
    await reject('apply_changes', key, /owner/i);
  }
  assert.deepEqual(await ask('tree_summary'), start);
  assert.deepEqual((await ask('change_history')).items.map(row => row.revision), [0]);
  assert.equal((await ask('get_person', { personId: 'h' })).person.nickname, 'Gus');
  assert.deepEqual((await ask('find_sources', { title: 'school register' })).items, []);
  const pending = () => readdirSync(dir).filter(name => name.startsWith('.approval-'));
  assert.equal(pending().length, 1, 'replacing a preview must retire its old confirmation request');
  await client.close();
  assert.deepEqual(pending(), [], 'closing the client must retire its unconfirmed preview');
});

test('A partner can inherit children and a marriage. Review identities before applying any contested facts.', async t => {
  const { connect } = fixture(t);
  const { ask, reject } = await connect();
  const partner = await ask('preview_changes', { ...proposal,
    changes: [{ op: 'add_partner', unionId: 'ancestors', personId: 'n' }] });
  assert.equal(partner.requiresOwnerConfirmation, true);
  const [details] = partner.context;
  assert.equal(details.memberChanges[0].after.name, 'Emery Alone');
  assert.equal(details.children.count, 2);
  assert.equal(details.sharedEvents.items[0].dateValue, '1956');
  assert.equal(details.sharedEvents.items[0].citations.count, 2);
  await reject('apply_changes', { previewId: partner.previewId }, /owner/);
  const date = await ask('preview_changes', { ...proposal,
    changes: [{ op: 'create_event', type: 'BIRTH', id: 'second-birth', personId: 'h', dateValue: '1929' }] });
  assert.equal(date.requiresOwnerConfirmation, true);
  assert.equal(date.context[0].person.birthDateConflict, true);
  assert.deepEqual(date.context[0].person.birthDates, ['14 MAR 1930', '1929']);
  await reject('apply_changes', { previewId: date.previewId }, /owner/);
  assert.equal((await ask('tree_summary')).tree.revision, 0);
});

test('Separate owner review applies the exact correction once and undo creates a new recovery point', async t => {
  const { connect, dir } = fixture(t);
  const { ask, reject } = await connect();
  const observer = await connect();
  const place = 'Practice Wharf?';
  const lookup = { query: place };
  assert.deepEqual((await observer.ask('list_places', lookup)).items, []);
  assert.deepEqual((await ask('list_places', lookup)).items, []);
  let addedPlaceId;
  let expected;
  // Model only the owner's terminal on disposable fictional data. The MCP
  // server is a separate process and cannot call this confirmation endpoint.
  t.mock.method(tty, 'isatty', fd => fd === 0 || fd === 1);
  t.mock.method(readline, 'createInterface', () => ({
    close() {},
    async question(message) {
      const record = JSON.parse(message.slice(message.indexOf('{'), message.lastIndexOf('}') + 1));
      assert.deepEqual(record.diff.changes, expected.diff);
      assert.deepEqual(record.diff.context, expected.context);
      assert.equal(record.diff.context[0].person.name, 'August Reed');
      assert.deepEqual(record.diff.context[0].person.birthDates, ['14 MAR 1930']);
      assert.match(message, /Meadow register/);
      return 'APPROVE REVISION ' + expected.revision + ' ' + expected.previewId.slice(0, 8);
    },
  }));
  const edits = [
    { op: 'update_citation', index: 0, eventId: 'birth-h', page: 'Corrected page 12, line 9' },
    { op: 'update_event', id: 'birth-h', place },
  ];
  for (const revision of [0, 1]) {
    expected = revision ? await ask('preview_undo', { revision }) :
      await ask('preview_changes', { revision, summary: 'Correct the practice page reference and place.', changes: edits });
    const { previewId } = expected;
    await reject('apply_changes', { previewId }, /owner/i);
    assert.equal((await ask('list_places', lookup)).items.length, revision);
    await confirmApproval(dir, previewId, revision);
    assert.equal((await ask('tree_summary')).tree.revision, revision);
    const saved = await ask('apply_changes', { previewId });
    assert.equal(saved.revision, revision + 1);
    await reject('apply_changes', { previewId }, /preview/i);
    const proof = await ask('get_event', { eventId: 'birth-h' });
    assert.equal(proof.items[0].page, revision ? 'Page 12, line 9' : edits[0].page);
    assert.equal(proof.event.place, revision ? 'Montréal, Québec, Canada' : place);
    const updated = await ask('list_places', lookup);
    assert.deepEqual(await observer.ask('list_places', lookup), updated);
    assert.equal(updated.tree.revision, revision + 1);
    if (!revision) {
      addedPlaceId = updated.items[0].placeId;
      assert.equal((await observer.ask('find_events', { placeId: addedPlaceId })).items[0].place, place);
    } else {
      assert.deepEqual(updated.items, []);
      await observer.reject('find_events', { placeId: addedPlaceId }, /Unknown place ID/);
    }
    assert.equal((await ask('tree_summary')).backupVerified, true);
  }
  assert.deepEqual((await ask('change_history')).items.map(row => row.revision), [2, 1, 0]);
  assert.equal(readdirSync(dir + '.backups').length, 3);
  assert.deepEqual(readdirSync(dir).filter(name => name.startsWith('.approval-')), []);
});

test('An unavailable backup prevents publication and leaves reads on the original revision', async t => {
  const { connect, root, dir } = fixture(t);
  const { ask, reject } = await connect();
  const start = await ask('tree_summary');
  const draft = await ask('preview_changes', proposal);
  const detached = join(root, 'detached');
  renameSync(dir + '.backups', detached);
  await reject('apply_changes', { previewId: draft.previewId }, /backup/i);
  const missing = { ...start, backupVerified: false };
  assert.deepEqual(await ask('tree_summary'), missing);
  assert.deepEqual(await (await connect()).ask('tree_summary'), missing);
  assert.deepEqual(readdirSync(detached), ['revision-00000000.heritage']);
});

test('Working copy instructions and tools never leak into read-only modes', async t => {
  const { connect, root } = fixture(t);
  const snapshot = join(root, 'synthetic.json');
  const bytes = JSON.stringify(seed);
  writeFileSync(snapshot, bytes);
  for (const args of [['--demo'], ['--snapshot', snapshot]]) {
    const { client, call } = await connect(modern, args);
    assert.match(client.getInstructions(), /read-only/i);
    const { tools } = await client.listTools();
    assert(tools.every(tool => tool.annotations.readOnlyHint));
    await assert.rejects(call('preview_changes', proposal), /not found/i);
    await assert.rejects(call('apply_changes'), /not found/i);
  }
  assert.equal(readFileSync(snapshot, 'utf8'), bytes);
});
