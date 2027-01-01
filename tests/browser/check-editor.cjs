// Run against a disposable localhost installation with a synthetic owner in place.
// Supply HERITAGE_URL, HERITAGE_TEST_EMAIL (.test), and HERITAGE_TEST_PASSWORD.
'use strict';

delete process.env.DEBUG;
delete process.env.PWDEBUG;

const { randomBytes } = require('node:crypto');
const { chromium } = require('playwright');
const queries = require('../../application/apps/heritage-api/src/auth/viewer-queries.json');

let phase = 'configuration';
class CheckFailure extends Error {}
const check = (condition, message) => { if (!condition) throw new CheckFailure(message); };
const button = (host, name) => host.getByRole('button', { name, exact: true });
const link = (host, name) => host.getByRole('link', { name, exact: true });
const field = (host, name) => host.getByLabel(name, { exact: true });
const heading = (host, name) => host.getByRole('heading', { name, exact: true });
const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZ1sAAAAASUVORK5CYII=', 'base64');

async function graphql(api, query, variables) {
  return api.post('/graphql', { data: { query, variables } });
}

async function read(api, query, variables) {
  const response = await graphql(api, query, variables);
  check(response.ok(), 'GraphQL request failed.');
  const result = await response.json();
  check(result.data && !result.errors?.length, 'GraphQL returned errors or no data.');
  return result.data;
}

async function denied(api, query, variables, label) {
  const response = await graphql(api, query, variables);
  if (response.status() === 403) return;
  check(response.status() === 200, `${label} returned HTTP ${response.status()}.`);
  const result = await response.json();
  check(result.errors?.some(({ extensions, message }) => extensions?.code === 'FORBIDDEN'
    || extensions?.originalError?.statusCode === 403 || /^Forbidden$|access to this tree|read-only account/i.test(message))
    && !Object.values(result.data ?? {}).some(value => value != null), `${label} did not fail authorization.`);
}

async function invite(page, tree, role, days) {
  phase = `open the administrator’s ${role} invitation form`;
  await page.goto(`/trees/${tree.id}`);
  await button(page, 'Tree menu').click();
  await button(page.getByRole('dialog', { name: tree.name, exact: true }), 'Members').click();
  const members = page.getByRole('dialog', { name: 'Members', exact: true });
  await heading(members, 'Invite someone to this tree').waitFor();
  await members.getByText(/information about living people/).waitFor();
  phase = `choose the ${role} invitation role and expiry`;
  const access = members.getByRole('combobox', { name: 'Tree access', exact: true });
  check(await access.inputValue() === 'VIEWER', 'The invitation form did not default to Viewer.');
  check(await field(members, 'Expires in (days)').inputValue() === '7', 'The invitation form did not default to seven days.');
  if (role === 'CONTRIBUTOR') await access.selectOption(role);
  if (days !== 7) await field(members, 'Expires in (days)').fill(String(days));
  phase = `submit and display the ${role} invitation`;
  const created = page.waitForResponse(response => new URL(response.url()).pathname === '/api/auth/invitations' && response.request().method() === 'POST');
  await button(members, 'Create invitation link').click();
  const response = await created;
  check(response.status() === 201, 'The invitation could not be created.');
  const result = await response.json();
  check(result.role === role && result.treeId === tree.id, 'The invitation role or scope differs from the selection.');
  check(Math.abs(Date.parse(result.expiresAt) - Date.now() - days * 86400000) < 60000, 'The invitation expiry differs from the selection.');
  await field(members, 'Invitation link').waitFor();
  check(await field(members, 'Invitation link').inputValue() === result.url, 'The displayed invitation differs from the created link.');
  return result;
}

async function addPerson(page, tree, firstName) {
  const menu = page.getByRole('dialog', { name: tree.name, exact: true });
  await button(page, 'Tree menu').click();
  for (const name of ['Members', 'Import a GEDCOM file']) {
    check(await button(menu, name).count() === 0, `The Editor menu exposed ${name}.`);
  }
  check(await link(menu, 'Export GEDCOM (.ged)').count() === 0, 'The Editor menu exposed GEDCOM export.');
  await button(menu, 'Add a person').click();
  const form = page.getByRole('dialog', { name: 'Add a person', exact: true });
  await field(form, 'Given names (comma-separated)').fill(firstName);
  await field(form, 'Family name').fill('Fixture');
  await button(form, 'Create').click();
  return page.getByRole('dialog', { name: `${firstName} Fixture`, exact: true });
}

async function uploadPortrait(page, editorForm, name) {
  const portrait = page.waitForResponse(response => new URL(response.url()).pathname === '/api/media/upload' && response.request().method() === 'POST');
  await editorForm.locator('input[type=file]').first().setInputFiles({ name, mimeType: 'image/png', buffer: pixel });
  const uploaded = await portrait;
  check(uploaded.status() === 201, 'The Editor portrait upload failed.');
  const media = await uploaded.json();
  await editorForm.locator(`img[src$="/${media.id}/file"]`).waitFor();
  return media;
}

async function exercise(owner, editor, origin, email, password) {
  const suffix = randomBytes(5).toString('hex');
  const editorEmail = `editor-${suffix}@heritage.test`;
  phase = 'sign in and create synthetic trees';
  check((await owner.request.post('/api/auth/login', { data: { email, password } })).status() === 201, 'Could not sign in as the synthetic owner.');
  const createTree = 'mutation CreateTree($input:CreateTreeInput!){createTree(input:$input){id name}}';
  const trees = [];
  for (const label of ['Shared Editing', 'Shared Reading', 'Private']) {
    const { createTree: tree } = await read(owner.request, createTree, { input: { name: `Editor Check ${label} ${suffix}` } });
    trees.push(tree);
  }
  const [editable, viewable, privateTree] = trees;
  const ownerPage = await owner.newPage();
  const page = await editor.newPage();

  const editing = await invite(ownerPage, editable, 'CONTRIBUTOR', 2);
  check(new URL(editing.url).origin === origin, 'The Editor invitation used an unexpected origin.');
  phase = 'redeem the single-use Editor invitation';
  await page.goto(`/invite/${editing.token}`);
  await heading(page, editable.name).waitFor();
  await page.getByText('Editor', { exact: true }).waitFor();
  await field(page, 'Email').fill(editorEmail);
  await field(page, 'Password').fill(password);
  await button(page, 'Create account and join').click();
  await page.waitForURL(`/trees/${editable.id}`);
  await page.locator('.family-crumb .tree-identity').filter({ hasText: /^Editor$/ }).waitFor();
  const consumed = await editor.request.get(`/api/auth/invitations/${editing.token}`);
  check(consumed.status() === 404, 'The consumed Editor invitation is still available.');

  const reading = await invite(ownerPage, viewable, 'VIEWER', 7);
  phase = 'join another tree as Viewer';
  await page.goto(`/invite/${reading.token}`);
  await heading(page, viewable.name).waitFor();
  await page.getByText('Viewer', { exact: true }).waitFor();
  await button(page, 'Join the tree').click();
  await page.waitForURL(`/trees/${viewable.id}`);
  await page.locator('.family-crumb .tree-identity').filter({ hasText: /^Read-only$/ }).waitFor();
  await button(page, 'Tree menu').click();
  const readerMenu = page.getByRole('dialog', { name: viewable.name, exact: true });
  await readerMenu.waitFor();
  check(await button(readerMenu, 'Add a person').count() === 0, 'The viewer tree exposed an editing action.');
  await button(readerMenu, 'Close').click();
  await link(page, 'Family trees').click();
  await page.locator('.tree-tile').filter({ has: link(page, editable.name) }).getByText('Editor', { exact: true }).waitFor();
  await page.locator('.tree-tile').filter({ has: link(page, viewable.name) }).getByText('Read-only', { exact: true }).waitFor();
  check(await link(page, privateTree.name).count() === 0, 'The private tree appeared in the Editor library.');
  check(await button(page, 'New tree').count() === 0, 'The Editor library offered to create a tree.');
  check(await button(page, 'Edit tree').count() === 0, 'The Editor library offered to edit tree settings.');
  const me = await (await editor.request.get('/api/auth/me')).json();
  check(me.role === 'MEMBER' && me.treeRoles?.[editable.id] === 'CONTRIBUTOR' && me.treeRoles?.[viewable.id] === 'VIEWER',
    'The session did not return the two expected roles.');

  phase = 'create and edit a person as Editor';
  await link(page, editable.name).click();
  const profile = await addPerson(page, editable, 'Rowan');
  await button(profile, 'Edit').click();
  const editorForm = page.locator('aside .record-editor');
  await editorForm.waitFor();
  check(await button(editorForm, 'Delete').count() === 0, 'The person editor exposed a delete action.');
  await field(editorForm, 'Given names (comma-separated)').fill('Rowan Updated');
  await field(editorForm, 'Given names (comma-separated)').press('Tab');
  await editorForm.getByText('Changes saved', { exact: true }).waitFor();
  phase = 'add and replace a portrait as Editor';
  const previousPortrait = await uploadPortrait(page, editorForm, 'initial-fixture.png');
  const media = await uploadPortrait(page, editorForm, 'updated-fixture.png');
  check(await button(editorForm, 'Remove photo').count() === 0, 'The person editor offered to remove a photo.');
  phase = 'add a child as Editor';
  await button(editorForm, 'Child').click();
  const relatives = editorForm.locator('.relative-editor');
  await button(relatives, 'Daughter').click();
  await field(relatives, 'Relative’s first names').fill('Avery');
  await relatives.getByRole('combobox', { name: 'Relationship', exact: true }).selectOption('BIRTH');
  await button(relatives, 'Save relationship').click();
  const childProfile = page.getByRole('dialog', { name: 'Avery', exact: true });
  await button(childProfile, 'Edit').click();
  await childProfile.locator('.record-editor').waitFor();
  check(await childProfile.getByRole('button', { name: /^(Remove|Detach)/ }).count() === 0, 'The Editor could remove a child’s family link.');
  await button(childProfile, 'Close').click();

  phase = 'create a source and load editor research';
  await button(page, 'Tree menu').click();
  const treeMenu = page.getByRole('dialog', { name: editable.name, exact: true });
  await button(treeMenu, 'Sources').click();
  const sources = page.getByRole('dialog', { name: 'Sources', exact: true });
  await button(sources, 'Add a source').click();
  await field(sources, 'Title').fill('Synthetic birth register');
  await button(sources, 'Save').click();
  await button(sources, 'Edit Synthetic birth register').waitFor();
  check(await button(sources, 'Delete Synthetic birth register').count() === 0, 'A source delete action appeared for the Editor.');
  await button(sources, 'Close').click();
  const research = page.waitForResponse(response => new URL(response.url()).pathname === '/graphql'
    && response.request().method() === 'POST' && response.request().postDataJSON().operationName === 'TreeResearch');
  await button(page, 'Tree menu').click();
  await button(treeMenu, 'Hints').click();
  const response = await research;
  const researchQuery = response.request().postDataJSON().query;
  const researched = await response.json();
  const code = researched.errors?.[0]?.extensions?.code;
  const errorCode = typeof code === 'string' && /^[A-Z_]+$/.test(code) ? `, ${code}` : '';
  check(response.ok() && researched.data?.tree && !researched.errors?.length,
    `The Editor could not read the research query (HTTP ${response.status()}${errorCode}).`);

  phase = 'verify stored changes and direct access restrictions';
  const { tree } = await read(owner.request, queries.TreeCanvas, { id: editable.id });
  const saved = tree.persons.find(person => person.firstName === 'Rowan Updated');
  const child = tree.persons.find(person => person.firstName === 'Avery');
  check(saved?.photoMediaId === media.id && child && tree.unions.some(union =>
    union.partners.some(person => person.id === saved.id) && union.children.some(entry => entry.person.id === child.id)),
  'The owner did not receive the updated person, portrait, and linked child.');
  phase = 'share research tasks with the owner and reject stale or unauthorized changes';
  const tasks = tree => `/api/trees/${tree.id}/tasks`;
  const draft = { actor: me.id, id: 'fixture-' + suffix, personId: saved.id, eventId: null, version: 0,
    question: 'Where was the child born?', collection: 'Synthetic register', reference: 'p. 32',
    status: 'ACTIVE', priority: 'NORMAL', assignment: 'mine', outcome: 'NEGATIVE', notes: 'Checked variant spellings.' };
  check((await editor.request.post(tasks(editable), { data: draft })).status() === 201, 'Editor could not save a task.');
  const shared = (await (await owner.request.get(tasks(editable))).json()).tasks[0];
  check(shared.question === draft.question && shared.assigned && !shared.mine && shared.outcome === 'NEGATIVE',
    'Task not shared with the owner.');
  const search = (tree, term) => editor.request.post(tasks(tree) + '/search?outcome=NEGATIVE', { data: { term } });
  const matches = await search(editable, 'Rowan VARIANT');
  check(matches.status() === 200 && (await matches.json()).tasks[0]?.id === draft.id, 'Search missed shared notes or the person.');
  check(!(await (await search(editable, '%')).json()).tasks.length, 'A literal percent matched unrelated tasks.');
  const ownerId = (await (await owner.request.get('/api/auth/me')).json()).id;
  const edit = { ...draft, actor: ownerId, assignment: 'keep', status: 'DONE', version: 1 };
  check((await owner.request.post(tasks(editable), { data: edit })).status() === 201, 'Owner task update failed.');
  check((await editor.request.post(tasks(editable), { data: { ...draft, version: 1 } })).status() === 409,
    'Editor overwrote another person’s changes.');
  check((await owner.request.post(tasks(privateTree), { data: { ...edit, id: 'foreign-' + suffix, version: 0, assignment: 'mine' } })).status() === 400,
    'Cross-tree person linkage was allowed.');
  for (const restricted of [viewable, privateTree]) {
    check((await search(restricted, 'variant')).status() === 403, 'Search leaked research outside the editable tree.');
    check((await editor.request.get(tasks(restricted))).status() === 403, 'The Editor could read tasks outside the editable tree.');
    check((await editor.request.post(tasks(restricted), { data: draft })).status() === 403, 'The Editor could write tasks outside the editable tree.');
  }
  const write = 'mutation CreatePerson($input:CreatePersonInput!){createPerson(input:$input){id}}';
  for (const restricted of [viewable, privateTree]) {
    await denied(editor.request, write, { input: { treeId: restricted.id, firstName: 'Unauthorized' } }, 'Person creation outside the editable tree');
    await denied(editor.request, researchQuery, { id: restricted.id }, 'Research outside the editable tree');
  }
  await denied(editor.request, queries.TreeCanvas, { id: privateTree.id }, 'Private tree read');
  await denied(editor.request, 'mutation DeletePerson($id:ID!){deletePerson(id:$id){id}}', { id: saved.id }, 'Editor person deletion');
  const update = 'mutation UpdatePerson($id:ID!,$input:UpdatePersonInput!){updatePerson(id:$id,input:$input){id}}';
  await denied(editor.request, update, { id: saved.id, input: { photoMediaId: null } }, 'Editor portrait removal');
  phase = 'check revision access and simultaneous undo on PostgreSQL';
  const path = (treeId) => `/api/trees/${treeId}/people/${saved.id}/revisions`;
  const revisions = await editor.request.get(path(editable.id));
  check(revisions.ok(), 'The Editor could not read corrections.');
  const { entries } = await revisions.json();
  const latest = entries[0];
  check(latest?.mine && latest.canUndo && latest.changes.some(c =>
    c.field === 'firstName' && c.before === 'Rowan' && c.after === 'Rowan Updated'), 'Missing identity correction.');
  for (const restricted of [viewable, privateTree]) {
    check((await editor.request.get(path(restricted.id))).status() === 403, 'History exposed outside an editable tree.');
    check((await editor.request.post(path(restricted.id) + `/${latest.id}/undo`, { data: { actor: me.id } })).status() === 403, 'Unscoped undo.');
  }
  const restore = path(editable.id) + `/${latest.id}/undo`;
  const ownerMe = await (await owner.request.get('/api/auth/me')).json();
  check((await owner.request.post(restore, { data: { actor: me.id } })).status() === 403, 'Undo accepted a stale account.');
  const attempts = await Promise.all([
    owner.request.post(restore, { data: { actor: ownerMe.id } }),
    editor.request.post(restore, { data: { actor: me.id } }),
  ]);
  check(attempts.map(r => r.status()).sort().join(',') === '204,409', 'Concurrent undo was not atomic.');
  const history = await (await owner.request.get(path(editable.id))).json();
  check(history.entries[0].undoOf === latest.id && !history.entries[1].canUndo, 'Missing inverse revision.');
  const restored = (await read(owner.request, queries.TreeCanvas, { id: editable.id })).tree.persons.find(p => p.id === saved.id);
  check(restored?.firstName === 'Rowan' && restored.photoMediaId === media.id, 'Undo failed to preserve the portrait.');
  check((await owner.request.get(`/api/media/${previousPortrait.id}/file`)).ok(), 'The Editor’s replacement removed the prior portrait file.');
  check((await editor.request.get(`/api/trees/${editable.id}/gedcom`)).status() === 403, 'The Editor exported GEDCOM.');
  check((await editor.request.post('/api/auth/invitations', { data: { role: 'VIEWER', treeId: editable.id } })).status() === 403,
    'The Editor could issue invitations.');
}

async function main() {
  const { HERITAGE_URL, HERITAGE_TEST_EMAIL: email, HERITAGE_TEST_PASSWORD: password } = process.env;
  check(/^http:\/\/localhost:\d+\/?$/.test(HERITAGE_URL ?? ''), 'Supply an explicit localhost fixture URL.');
  check(/^[\w.+-]+@[\w.-]+\.test$/.test(email ?? ''), 'Supply a synthetic .test owner email.');
  check(password?.length >= 12 && password.length <= 200, 'Supply a synthetic password between 12 and 200 characters.');
  const { origin } = new URL(HERITAGE_URL);
  const browser = await chromium.launch(process.env.HERITAGE_CHROMIUM === 'bundled' ? {} : { channel: 'chrome' });
  try {
    const options = { baseURL: origin, extraHTTPHeaders: { origin }, locale: 'en-CA', serviceWorkers: 'block' };
    const owner = await browser.newContext(options);
    const editor = await browser.newContext({ ...options, viewport: { width: 390, height: 809 } });
    for (const context of [owner, editor]) {
      context.setDefaultTimeout(10000);
      await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    }
    await exercise(owner, editor, origin, email, password);
    console.log('Heritage Editor check passed: role-scoped invitation, mixed access, person and family edits, portrait, sources, research, and direct access restrictions.');
  } finally {
    await browser.close();
  }
}

main().catch(error => {
  // Browser diagnostics may contain synthetic credentials and invitation URLs.
  const message = error instanceof CheckFailure ? error.message : 'Browser or API step failed.';
  console.error(`Heritage Editor check failed during ${phase}. ${message}`);
  process.exitCode = 1;
});
