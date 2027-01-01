// Run against a disposable Heritage Docker installation with synthetic data only.
// Supply HERITAGE_URL, HERITAGE_SETUP_CODE, HERITAGE_TEST_EMAIL (.test), and HERITAGE_TEST_PASSWORD.
// After restoring its backup to a disposable installation, run again with --restored.
'use strict';

// Playwright debug logging may expose the test credentials and session headers.
delete process.env.DEBUG;
delete process.env.PWDEBUG;

const { chromium, request } = require('playwright');
const viewerQueries = require('../../application/apps/heritage-api/src/auth/viewer-queries.json');

const sharedName = 'Synthetic Garden Tree';
const privateName = 'Synthetic GEDCOM Tree';
const personName = 'Rowan Samplewood';
const mediaTitle = 'Synthetic 1-pixel portrait';
const sourceTitle = 'Synthetic registry';
const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZ1sAAAAASUVORK5CYII=', 'base64');
const gedcom = [
  '0 HEAD', '1 SOUR HERITAGE-TEST', '1 GEDC', '2 VERS 5.5.1', '1 CHAR UTF-8',
  '0 @I1@ INDI', '1 NAME River /Archive/', '1 SEX M', '1 FAMS @F1@',
  '1 BIRT', '2 DATE 14 MAR 1930', '2 SOUR @S1@', '3 PAGE Page 12',
  '0 @I2@ INDI', '1 NAME Sky /Archive/', '1 SEX F', '1 FAMS @F1@',
  '0 @F1@ FAM', '1 HUSB @I1@', '1 WIFE @I2@',
  '0 @S1@ SOUR', `1 TITL ${sourceTitle}`, '0 TRLR', '',
].join('\n');

let phase = 'configuration';

class CheckFailure extends Error {}

function check(condition, message) {
  if (!condition) throw new CheckFailure(message);
}

const button = (page, name) => page.getByRole('button', { name, exact: true });
const heading = (page, name) => page.getByRole('heading', { name, exact: true });
const treeLink = (page, name) => page.getByRole('link', { name, exact: true });

async function expectStatus(response, status, description) {
  check(response.status() === status, `${description} returned HTTP ${response.status()}, expected ${status}.`);
  return response;
}

async function gql(api, query, variables) {
  return api.post('/graphql', { data: { query, variables } });
}

async function data(api, query, variables) {
  const response = await expectStatus(await gql(api, query, variables), 200, 'GraphQL operation');
  const body = await response.json();
  check(body.data && !body.errors?.length, 'GraphQL operation returned errors or no data.');
  return body.data;
}

async function denied(api, query, variables, label) {
  const response = await gql(api, query, variables);
  if (response.status() === 403) return;
  const body = await (await expectStatus(response, 200, label)).json();
  check(!Object.values(body.data ?? {}).some(value => value != null), `${label} returned protected data.`);
  check(body.errors?.some(({ extensions, message }) =>
    extensions?.code === 'FORBIDDEN'
    || extensions?.originalError?.statusCode === 403
    || /access to this tree|read-only account|insufficient role/i.test(message)),
  `${label} did not return an authorization error.`);
}

async function createTree(page, name) {
  await button(page, 'New tree').click();
  await page.getByLabel('Tree name', { exact: true }).fill(name);
  await button(page, 'Create').click();
  const link = treeLink(page, name);
  await link.waitFor();
  const path = await link.getAttribute('href');
  check(/^\/trees\/[\w-]+$/.test(path), 'The new tree link is missing its tree ID.');
  return path;
}

async function credentials(page, email, password) {
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
}

async function recordTools(api, { sharedId, personId, filePath }, actor) {
  const bookmarks = `/api/trees/${sharedId}/bookmarks`;
  const endpoint = `/api/trees/${sharedId}/transcriptions/${filePath.split('/')[3]}`;
  if (actor) {
    await expectStatus(await api.post(bookmarks, { data: { actor, kind: 'person', id: personId, saved: true } }), 201, 'Bookmark');
    await expectStatus(await api.post(endpoint, { data: { actor, version: 0, language: 'eng', text: 'Folio 22' } }), 201, 'Shared transcription');
  }
  const marks = await expectStatus(await api.get(bookmarks), 200, 'Personal bookmarks');
  const scan = await expectStatus(await api.get(endpoint), 200, 'Saved transcription');
  check((await marks.json())[0]?.personId === personId && (await scan.json()).value?.text === 'Folio 22', 'Saved records missing.');
}

async function compareCanvas(api, id) {
  const standard = await data(api, viewerQueries.TreeCanvas, { id });
  const response = await expectStatus(await api.post(`/api/trees/${id}/canvas`), 200, 'Tree snapshot');
  check(response.headers()['cache-control'] === 'private, no-store', 'Snapshot could be cached.');
  check(require('node:util').isDeepStrictEqual((await response.json()).data, standard), 'Snapshot differs from GraphQL.');
}

async function readFixture(api) {
  const { trees } = await data(api, viewerQueries.Trees);
  const shared = trees.find(tree => tree.name === sharedName);
  const restricted = trees.find(tree => tree.name === privateName);
  check(trees.length === 2 && shared && restricted, 'The owner did not receive the two synthetic trees.');
  check(shared.persons.length === 1 && restricted.persons.length === 2, 'Synthetic person counts differ.');
  await compareCanvas(api, restricted.id);
  const personId = shared.persons[0].id;
  const { person } = await data(api, viewerQueries.PersonDetail, { id: personId });
  check(`${person.firstName} ${person.lastName}` === personName, 'The browser-created person is missing.');
  const media = person.media.find(item => item.title === mediaTitle);
  check(media?.mimeType === 'image/png', 'The media link or its MIME type is missing.');
  const filePath = `/api/media/${media.id}/file`;
  await compareMedia(api, filePath);

  const research = await expectStatus(await api.get(`/api/trees/${shared.id}/tasks`), 200, 'Owner task list');
  const { tasks } = await research.json();
  check(tasks.length === 1 && tasks[0].personId === personId && tasks[0].mine && tasks[0].version === 1
    && tasks[0].dueDate === '2028-02-29' && tasks[0].outcome === 'CONFLICT' && tasks[0].notes === 'Index and image differ.', 'The shared research task is missing or changed.');

  const { tree } = await data(api, viewerQueries.TreeCanvas, { id: restricted.id });
  const importedPerson = tree.persons.find(item => item.firstName === 'River' && item.lastName === 'Archive');
  check(importedPerson && tree.unions.length === 1 && tree.unions[0].partners.length === 2, 'The imported people and family are missing.');
  const privateUnionId = tree.unions[0].id;
  const { union } = await data(api, viewerQueries.UnionDetail, { id: privateUnionId });
  check(union.treeId === restricted.id && union.partners.length === 2, 'The imported family record is missing.');
  const { person: importedDetail } = await data(api, viewerQueries.PersonDetail, { id: importedPerson.id });
  check(importedDetail.events.some(event => event.type === 'BIRTH' &&
    event.citations.some(citation => citation.page === 'Page 12' && citation.source.title === sourceTitle)),
  'The imported birth citation is missing.');
  const exportPath = `/api/trees/${restricted.id}/gedcom`;
  const exported = await expectStatus(await api.get(exportPath), 200, 'Owner GEDCOM export');
  const contents = await exported.text();
  check(contents.includes('14 MAR 1930') && contents.includes(sourceTitle), 'The GEDCOM export is missing the birth date or source.');

  return { sharedId: shared.id, personId, filePath, importedPersonId: importedPerson.id, privateUnionId };
}

async function compareMedia(api, path) {
  const download = await expectStatus(await api.get(path), 200, 'Authenticated media download');
  check(download.headers()['content-type'] === 'image/png' && pixel.equals(await download.body()), 'The uploaded PNG differs from the downloaded bytes.');
  check(download.headers()['cache-control']?.includes('no-store'), 'The authenticated media response can be stored in a cache.');
}

async function checkRevoked(viewer, fixture) {
  const { sharedId, personId, filePath } = fixture;
  await expectStatus(await viewer.post(`/api/trees/${sharedId}/canvas`), 403, 'Revoked snapshot');
  await denied(viewer, viewerQueries.TreeCanvas, { id: sharedId }, 'Revoked tree read');
  await denied(viewer, viewerQueries.PersonDetail, { id: personId }, 'Revoked direct person read');
  await expectStatus(await viewer.get(filePath), 403, 'Revoked media download');
  await expectStatus(await viewer.get('/api/auth/me'), 200, 'Revoked member’s account');
  const { trees } = await data(viewer, viewerQueries.Trees);
  check(trees.length === 0, 'The revoked tree still appears in the member’s tree list.');
}

async function checkLocalEntry(browser, origin) {
  phase = 'SSH loopback entry and origin checks';
  const { port } = new URL(origin);
  const loopback = `http://127.0.0.1:${port}`;
  // Let the browser send its own Origin and Fetch Metadata headers.
  const context = await browser.newContext({ locale: 'en-CA', serviceWorkers: 'block' });
  try {
    const api = context.request;
    const forwarded = { 'X-Forwarded-Host': `localhost:${port}`, 'X-Forwarded-Proto': 'https' };
    for (const path of ['/', '/login', '/signup?lang=fr']) {
      const response = await api.get(loopback + path, { maxRedirects: 0 });
      await expectStatus(response, 302, 'Local entry');
      check(response.headers().location === origin + path, 'Wrong local address or port.');
    }
    const status = '/api/auth/status';
    await expectStatus(await api.get(loopback + status, { headers: forwarded, maxRedirects: 0 }), 403, 'Numeric API host');
    await expectStatus(await api.get(origin + status, { headers: { origin: loopback } }), 403, 'Foreign origin');
    await expectStatus(await api.get(origin + status, { headers: { 'Sec-Fetch-Site': 'cross-site' } }), 403, 'Cross-site status');
    await expectStatus(await api.post(origin + '/api/auth/logout'), 403, 'Missing write origin');
    await expectStatus(await api.post(loopback + '/api/auth/logout', {
      headers: { origin: loopback }, maxRedirects: 0,
    }), 403, 'Numeric write');
    const page = await context.newPage();
    await page.route('**/*', route => {
      const url = route.request().url();
      return url === loopback + '/signup' || new URL(url).origin === origin ? route.continue() : route.abort();
    });
    await page.goto(loopback + '/signup');
    check(page.url() === origin + '/signup', 'Signup did not switch to localhost.');
    await page.getByLabel('Setup code', { exact: true }).waitFor({ timeout: 10000 });
  } finally {
    await context.close();
  }
}

async function install({ owner, viewer, guest, origin, setupCode, email, viewerEmail, password }) {
  phase = 'first-run setup';
  await expectStatus(await guest.post('/api/auth/setup', { data: { email, password } }), 403, 'Setup without a code');
  const ownerPage = await owner.newPage();
  await ownerPage.goto('/');
  await heading(ownerPage, 'Set up Heritage').waitFor();
  await ownerPage.getByLabel('Name (optional)', { exact: true }).fill('Synthetic Owner');
  await credentials(ownerPage, email, password);
  await ownerPage.getByLabel('Setup code', { exact: true }).fill(setupCode);
  await button(ownerPage, 'Create account').click();
  await heading(ownerPage, 'Your family trees').waitFor();
  const account = await expectStatus(await owner.request.get('/api/auth/me'), 200, 'Setup owner account');
  const { role, id: ownerId } = await account.json();
  check(role === 'ADMIN', 'Setup did not establish an owner account.');
  await expectStatus(await guest.post('/api/auth/setup', { data: { email: viewerEmail, password, setupCode } }), 403, 'Setup after initial owner');
  const status = await (await expectStatus(await guest.get('/api/auth/status'), 200, 'Completed setup status')).json();
  check(status.setupRequired === false, 'Setup remained open after owner creation.');

  phase = 'owner tree and person in the browser';
  const sharedPath = await createTree(ownerPage, sharedName);
  const privatePath = await createTree(ownerPage, privateName);
  const sharedId = sharedPath.split('/').at(-1);
  const privateId = privatePath.split('/').at(-1);
  await treeLink(ownerPage, sharedName).click();
  await button(ownerPage, 'Add a person').click();
  const form = ownerPage.getByRole('dialog', { name: 'Add a person', exact: true });
  await form.getByLabel('Given names (comma-separated)', { exact: true }).fill('Rowan');
  await form.getByLabel('Family name', { exact: true }).fill('Samplewood');
  await button(form, 'Create').click();
  await ownerPage.getByRole('dialog', { name: personName, exact: true }).waitFor();
  const { tree: sharedTree } = await data(owner.request, viewerQueries.TreeCanvas, { id: sharedId });
  check(sharedTree.persons.length === 1, 'The owner’s new person was not saved.');

  phase = 'owner research task';
  await expectStatus(await owner.request.post(`/api/trees/${sharedId}/tasks`, { data: {
    actor: ownerId, id: 'restore-check', personId: sharedTree.persons[0].id, eventId: null, version: 0,
    question: 'Which date is correct?', dueDate: '2028-02-29', collection: 'Synthetic register', reference: 'p. 4', assignment: 'mine',
    status: 'ACTIVE', priority: 'HIGH', outcome: 'CONFLICT', notes: 'Index and image differ.',
  } }), 201, 'Owner research task');

  phase = 'real multipart media upload and GEDCOM import';
  const upload = await expectStatus(await owner.request.post('/api/media/upload', {
    multipart: { treeId: sharedId, title: mediaTitle, file: { name: 'test.png', mimeType: 'image/png', buffer: pixel } },
  }), 201, 'Owner multipart upload');
  const media = await upload.json();
  const link = 'mutation AttachMedia($input:LinkMediaInput!){linkMedia(input:$input){id}}';
  await data(owner.request, link, { input: { mediaId: media.id, personId: sharedTree.persons[0].id } });
  const imported = await expectStatus(await owner.request.post(`/api/trees/${privateId}/gedcom/import`, {
    headers: { 'content-type': 'text/plain; charset=utf-8' }, data: gedcom,
  }), 201, 'Owner GEDCOM import');
  const counts = await imported.json();
  check(counts.persons === 2 && counts.unions === 1 && counts.sources === 1 && counts.citations === 1, 'GEDCOM import counts differ.');
  const fixture = await readFixture(owner.request);

  phase = 'browser-only printed text under the nginx worker policy';
  const scan = await owner.newPage();
  const snapshots = [];
  scan.on('response', r => { if (r.url().endsWith(sharedPath + '/canvas')) snapshots.push(r.status()); });
  try {
    await require('./check-ocr.cjs').checkReader(scan, origin + sharedPath, fixture.filePath);
  } finally { await scan.close(); }
  check(snapshots.includes(200), 'The signed-in browser did not load the fast snapshot.');
  await recordTools(owner.request, fixture, ownerId);

  phase = 'read-only invitation and viewer browser';
  const invitation = await expectStatus(await owner.request.post('/api/auth/invitations', {
    data: { treeId: sharedId, role: 'VIEWER' },
  }), 201, 'Read-only invitation');
  const invite = await invitation.json();
  check(invite.treeId === sharedId && invite.role === 'VIEWER' && /^[\w-]{32}$/.test(invite.token), 'The invitation is malformed.');
  check(invite.url === `${origin}/invite/${invite.token}`, 'The invitation did not use the configured Heritage origin.');
  const viewerPage = await viewer.newPage();
  await viewerPage.goto(`/invite/${invite.token}`);
  await heading(viewerPage, sharedName).waitFor();
  await credentials(viewerPage, viewerEmail, password);
  await button(viewerPage, 'Create account and join').click();
  await heading(viewerPage, sharedName).waitFor();
  await viewerPage.locator('.person-heading').getByText(personName, { exact: true }).waitFor();
  await button(viewerPage, 'Tree menu').click();
  const menu = viewerPage.getByRole('dialog', { name: sharedName, exact: true });
  await menu.waitFor();
  for (const name of ['Add a person', 'Members', 'Import a GEDCOM file']) {
    check(await button(menu, name).count() === 0, `The viewer menu exposed ${name}.`);
  }
  check(await menu.getByRole('link', { name: 'Export GEDCOM (.ged)', exact: true }).count() === 0, 'The viewer menu exposed GEDCOM export.');
  await button(menu, 'Close').click();
  await treeLink(viewerPage, 'Family trees').click();
  await treeLink(viewerPage, sharedName).waitFor();
  check(await treeLink(viewerPage, privateName).count() === 0, 'The private tree appeared in the viewer browser.');
  check(await button(viewerPage, 'New tree').count() === 0, 'The viewer browser offered to create a tree.');

  phase = 'viewer and unauthenticated access boundaries';
  await expectStatus(await guest.get(`/api/auth/invitations/${invite.token}`), 404, 'Consumed invitation');
  const memberAccount = await expectStatus(await viewer.request.get('/api/auth/me'), 200, 'Viewer account');
  const member = await memberAccount.json();
  check(member.role === 'MEMBER', 'The invited account did not have the member role.');
  const { trees } = await data(viewer.request, viewerQueries.Trees);
  check(trees.length === 1 && trees[0].id === sharedId, 'The viewer API received an unexpected tree list.');
  const { person } = await data(viewer.request, viewerQueries.PersonDetail, { id: fixture.personId });
  check(`${person.firstName} ${person.lastName}` === personName, 'The viewer could not read the shared person record.');
  await compareMedia(viewer.request, fixture.filePath);
  await expectStatus(await viewer.request.get(`/api/trees/${sharedId}/transcriptions/${media.id}`), 403, 'Viewer transcription');
  await expectStatus(await viewer.request.get(`/api/trees/${sharedId}/bookmarks`), 403, 'Viewer bookmarks');
  await expectStatus(await guest.get(fixture.filePath), 401, 'Unauthenticated media download');
  await expectStatus(await guest.get(`/api/trees/${sharedId}/tasks`), 401, 'Unauthenticated task list');
  await expectStatus(await viewer.request.get(`/api/trees/${sharedId}/tasks`), 403, 'Viewer task list');
  await expectStatus(await guest.get('/api/auth/me', {
    headers: { 'X-Family-Trusted-Tree': sharedId, 'X-Forwarded-User': email, 'X-Auth-Request-Email': email },
  }), 401, 'Request with identity headers but no session');
  await expectStatus(await owner.request.post(`/api/trees/${sharedId}/share`), 404, 'Public share creation route');
  await expectStatus(await guest.get(`/api/public/trees/${sharedId}`), 404, 'Public tree route');
  await compareCanvas(viewer.request, sharedId);
  await expectStatus(await guest.post(`/api/trees/${sharedId}/canvas`), 401, 'Anonymous snapshot');
  await expectStatus(await viewer.request.post(`/api/trees/${privateId}/canvas`, { data: { id: sharedId } }), 403, 'Foreign snapshot');
  await denied(viewer.request, viewerQueries.TreeCanvas, { id: privateId }, 'Foreign tree read');
  await denied(viewer.request, viewerQueries.PersonDetail, { id: fixture.importedPersonId }, 'Foreign direct person read');
  await denied(viewer.request, viewerQueries.UnionDetail, { id: fixture.privateUnionId }, 'Foreign direct union read');
  const rename = 'mutation Rename($id:ID!,$input:UpdateTreeInput!){updateTree(id:$id,input:$input){id name}}';
  for (const id of [sharedId, privateId]) {
    await denied(viewer.request, rename, { id, input: { name: 'Unexpected Viewer Edit' } }, 'Viewer tree write');
    await expectStatus(await viewer.request.get(`/api/trees/${id}/gedcom`), 403, 'Viewer GEDCOM export');
    await expectStatus(await viewer.request.post(`/api/trees/${id}/gedcom/import`, {
      headers: { 'content-type': 'text/plain; charset=utf-8' }, data: gedcom,
    }), 403, 'Viewer GEDCOM import');
  }

  phase = 'membership revocation';
  await expectStatus(await owner.request.delete(`/api/auth/members/${sharedId}/${member.id}`), 200, 'Member removal');
  await checkRevoked(viewer.request, fixture);
  await viewerPage.reload();
  await viewerPage.getByText('No tree yet.', { exact: true }).waitFor();
  await readFixture(owner.request);

  phase = 'owner logout and server-side session revocation';
  const cookies = await owner.cookies();
  const cookie = cookies.find(item => /^(?:__Host-)?heritage_/.test(item.name));
  check(cookie?.httpOnly && cookie.sameSite === 'Lax', 'The owner session did not use the expected cookie protections.');
  const headers = { cookie: `${cookie.name}=${cookie.value}` };
  await expectStatus(await guest.get('/api/auth/me', { headers }), 200, 'Existing cookie before logout');
  await ownerPage.goto('/trees');
  await heading(ownerPage, 'Your family trees').waitFor();
  await button(ownerPage, 'Open menu').click();
  await button(ownerPage, 'Sign out').click();
  await heading(ownerPage, 'Welcome back').waitFor();
  await expectStatus(await guest.get('/api/auth/me', { headers }), 401, 'Old cookie after logout');
}

async function main() {
  const restored = process.argv[2] === '--restored';
  check(process.argv.length === (restored ? 3 : 2), 'Use no arguments for a first run, or --restored for a restored fixture.');
  const { HERITAGE_URL, HERITAGE_SETUP_CODE: setupCode, HERITAGE_TEST_EMAIL, HERITAGE_TEST_PASSWORD: password } = process.env;
  check(/^https?:\/\/localhost:\d+\/?$/.test(HERITAGE_URL ?? ''), 'Set HERITAGE_URL to an explicit localhost port.');
  const { origin } = new URL(HERITAGE_URL);
  const email = HERITAGE_TEST_EMAIL?.toLowerCase();
  check(/^[\w.+-]+@[\w.-]+\.test$/.test(email ?? ''), 'Supply a synthetic .test owner email.');
  check(password?.length >= 12 && password.length <= 200, 'Supply a test password between 12 and 200 characters.');
  check(restored || (setupCode?.length >= 24 && setupCode.length <= 128), 'Supply the disposable installation’s setup code.');
  const domain = email.split('@')[1];
  const viewerEmail = email === `fixture-viewer@${domain}` ? `fixture-viewer-alt@${domain}` : `fixture-viewer@${domain}`;
  const apiOptions = { baseURL: origin, extraHTTPHeaders: { origin }, maxRedirects: 0, timeout: 10000 };
  const guest = await request.newContext(apiOptions);
  let browser;
  let restoredOwner;
  let restoredViewer;
  try {
    phase = 'disposable fixture preflight';
    const status = await (await expectStatus(await guest.get('/api/auth/status'), 200, 'Heritage status')).json();
    check(status.setupRequired === !restored, restored ? 'The restored fixture has no owner.' : 'First-run checks require a fresh fixture with no owner.');
    if (restored) {
      phase = 'restored accounts, trees, media, GEDCOM and revoked access';
      restoredOwner = await request.newContext(apiOptions);
      restoredViewer = await request.newContext(apiOptions);
      await expectStatus(await restoredOwner.post('/api/auth/login', { data: { email, password } }), 201, 'Restored owner login');
      const fixture = await readFixture(restoredOwner);
      await recordTools(restoredOwner, fixture);
      await expectStatus(await restoredViewer.post('/api/auth/login', { data: { email: viewerEmail, password } }), 201, 'Restored viewer login');
      await checkRevoked(restoredViewer, fixture);
      await expectStatus(await guest.get(fixture.filePath), 401, 'Unauthenticated download after restore');
      console.log('Heritage restore passed: accounts, trees, people, families, citations, GEDCOM, research tasks, media bytes and revoked access.');
      return;
    }
    phase = 'local browser launch';
    browser = await chromium.launch(process.env.HERITAGE_CHROMIUM === 'bundled' ? {} : { channel: 'chrome' });
    if (origin.startsWith('http:')) await checkLocalEntry(browser, origin);
    const options = { ...apiOptions, locale: 'en-CA', serviceWorkers: 'block' };
    const owner = await browser.newContext(options);
    const viewer = await browser.newContext({ ...options, viewport: { width: 390, height: 809 } });
    for (const context of [owner, viewer]) {
      context.setDefaultTimeout(10000);
      await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    }
    await install({ owner, viewer, guest, origin, setupCode, email, viewerEmail, password });
    console.log('Heritage install passed: first setup, owner edits, viewer invitation, access restrictions, revocation and logout.');
  } finally {
    await browser?.close();
    await Promise.all([guest.dispose(), restoredOwner?.dispose(), restoredViewer?.dispose()]);
  }
}

main().catch(error => {
  // Playwright call logs and response bodies may include cookies, setup codes or invitation URLs.
  const message = error instanceof CheckFailure ? error.message : 'Browser or API step failed.';
  console.error(`Heritage install failed during ${phase}. ${message}`);
  process.exitCode = 1;
});
