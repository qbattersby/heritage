// Local practice only. This client cannot edit other trees or a previous demo run.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { load, validateWorking } from './schema.mjs';
import { openWorkspace } from './storage.mjs';

// This invented exercise supplies a new record, rather than inferring a relative
// from the surname. The rest of the exercise uses citations already in the tree.
const page = {
  title: 'Meadow household register, 1934', page: 'Household 27, line 4',
  entry: 'Clara Reed, born in Montréal in 1934. Parents recorded as Ellis Reed and Nell Bell.',
};

async function run(directory) {
  const { mode, ...fixture } = load(['--demo']);
  const copy = openWorkspace(directory, { readOnly: true, origin: mode });
  try {
    assert.deepEqual(copy.read(), { revision: 0, data: validateWorking(fixture), origin: mode });
  } finally { copy.close(); }
  const client = new Client({ name: 'heirloom-practice-editor', version: '1.1.0' });
  const transport = new StdioClientTransport({ command: process.execPath, args: [
    fileURLToPath(new URL('./server.mjs', import.meta.url)), '--workspace', directory,
  ] });
  async function ask(name, args = {}) {
    const response = await client.callTool({ name, arguments: args });
    assert.equal(!!response.isError, false);
    return response.structuredContent;
  }
  try {
    await client.connect(transport);
    const { tree } = await ask('tree_summary');
    assert.equal(tree.origin, 'fictional-demo');
    assert.equal(tree.revision, 0);
    const relatives = await ask('get_group', { unionId: 'reed' });
    assert.deepEqual(relatives.partners.map(p => p.name), ['Ellis Reed', 'Nell Bell']);
    assert.equal((await ask('search_people', { query: 'Clara Reed' })).items.length, 0);
    const august = (await ask('search_people', { query: 'August Reed 1930' })).items[0];
    assert.equal(august.partnerExample.name, 'Émilie Porter');
    const evidence = ['birth-h', 'marriage-ancestors', 'post-h', 'lake-h'];
    for (const eventId of evidence) assert((await ask('get_event', { eventId })).items.length);
    console.log('Fictional exercise · ' + page.title + ' · ' + page.page + '\n' + page.entry);
    const draft = await ask('preview_changes', {
      revision: tree.revision, summary: 'Link Clara to the Reed family from household 27 and write August’s sourced biography.',
      changes: [
        { op: 'create_source', id: 'households-1934', title: page.title },
        { op: 'create_person', id: 'clara-reed', firstName: 'Clara', lastName: 'Reed' },
        { op: 'add_child', unionId: 'reed', personId: 'clara-reed', pedigree: 'UNKNOWN' },
        { op: 'create_event', id: 'clara-birth', type: 'BIRTH', personId: 'clara-reed', dateValue: '1934',
          place: 'Montréal', citations: [{ sourceId: 'households-1934', page: page.page }] },
        { op: 'create_note', id: 'august-life', kind: 'biography', personId: august.id, eventIds: evidence,
          text: 'August Reed was born in Montréal on 14 March 1930. He married Émilie Porter there in 1956. A Toronto directory lists his occupation in 1959. A postcard records his residence in Kingston in 1967.' },
        { op: 'create_note', id: 'august-address', kind: 'research', personId: august.id, eventIds: ['post-h', 'lake-h'],
          text: 'When did August move to Kingston? Check residential directories between 1959 and 1967. The Toronto entry records employment and does not establish his home address.' },
      ],
    });
    assert.equal(draft.requiresOwnerConfirmation, false);
    assert.equal(draft.diff.length, 6);
    assert.equal((await ask('tree_summary')).people, 28);
    console.log('\nPreview only · ' + draft.diff.map(item => item.op).join(', '));
    const saved = await ask('apply_changes', { previewId: draft.previewId });
    assert.equal(saved.revision, 1);
    const family = await ask('get_family', { personId: 'clara-reed' });
    assert(family.items.some(item => item.via === 'sibling' && item.person.id === august.id));
    const { items: [citation] } = await ask('get_event', { eventId: 'clara-birth' });
    assert.equal(citation.page, page.page);
    const notes = await ask('get_notes', { personId: august.id });
    assert.equal(notes.items.length, 2);
    const summary = await ask('tree_summary');
    console.log('Saved and verified revision ' + saved.revision + ' · ' + summary.people + ' people');
    console.log('Clara Reed · ' + citation.source.title + ' · ' + citation.page);
    console.log('August Reed · ' + notes.items.map(note => note.kind).join(' and ') + ' notes');
    console.log('In the workspace viewer, find Clara Reed or open Notes on August Reed’s 1930 profile.');
  } finally {
    await client.close();
  }
}

try {
  if (process.argv.length !== 3) throw Error();
  await run(process.argv[2]);
} catch {
  console.error('The exercise needs a fresh, unmodified fictional workspace and writable backup directory. Check status before retrying.');
  process.exitCode = 1;
}
