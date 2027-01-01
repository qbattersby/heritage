// Run against a disposable, initialized localhost installation with synthetic data only.
'use strict';

delete process.env.DEBUG;
delete process.env.PWDEBUG;

const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { chromium } = require('playwright');
const { Trees } = require('../../application/apps/heritage-api/src/auth/viewer-queries.json');

const base = process.env.HERITAGE_URL || process.argv[2];
const ownerEmail = process.env.HERITAGE_TEST_EMAIL;
const ownerPassword = process.env.HERITAGE_TEST_PASSWORD;
assert.match(base ?? '', /^http:\/\/localhost:\d+$/);
assert(ownerEmail?.endsWith('.test') && ownerPassword, 'Supply credentials for the synthetic .test owner.');
const adminPath = '/api/auth/administration';
const run = randomUUID().slice(0, 8);
const fixturePassword = 'synthetic fixture ' + randomUUID();
let phase = 'initialization';

function expectStatus(response, status, label) {
  if (response.status() !== status) {
    throw new StatusError(`${label} returned HTTP ${response.status()}, expected ${status}.`);
  }
  return response;
}

class StatusError extends Error {}

async function graphql(context, query, variables, label) {
  const response = expectStatus(await context.request.post('/graphql', {
    data: { query, variables },
  }), 200, label);
  const body = await response.json();
  assert(body.data && !body.errors?.length, label);
  return body.data;
}

async function login(context, email, password = fixturePassword, status = 201) {
  const send = () => context.request.post('/api/auth/login', { data: { email, password } });
  let response = await send();
  for (let attempt = 0; attempt < 3 && response.status() === 429; attempt++) {
    await delay(6_100);
    response = await send();
  }
  return expectStatus(response, status, 'Fixture sign-in status');
}

async function directory(context) {
  const response = expectStatus(await context.request.get(adminPath), 200, 'Administrator directory');
  assert.match(response.headers()['cache-control'] ?? '', /(?:^|,\s*)no-store(?:,|$)/);
  const overview = await response.json();
  assert.deepEqual(Object.keys(overview).sort(), ['currentUserId', 'trees', 'users']);
  for (const user of overview.users) {
    assert.deepEqual(Object.keys(user).sort(), ['displayName', 'email', 'id', 'memberships', 'role', 'suspendedAt']);
    for (const membership of user.memberships) assert.deepEqual(Object.keys(membership).sort(), ['role', 'treeId']);
  }
  for (const tree of overview.trees) assert.deepEqual(Object.keys(tree).sort(), ['id', 'name']);
  return overview;
}

async function invite(admin, treeId, role = 'VIEWER') {
  const result = expectStatus(await admin.request.post('/api/auth/invitations', {
    data: { treeId, role },
  }), 201, 'Create viewer invitation');
  return (await result.json()).token;
}

async function join(context, token, email, displayName) {
  const response = expectStatus(await context.request.post('/api/auth/invitations/' + token + '/accept', {
    data: { email, password: fixturePassword, displayName },
  }), 201, 'Join from an invitation');
  return (await response.json()).user;
}

async function siteAction(context, id, action, currentPassword) {
  return context.request.post(`${adminPath}/users/${id}/${action}`, {
    data: { currentPassword },
  });
}

async function treeAction(context, id, treeId, role, currentPassword) {
  return context.request.post(`${adminPath}/users/${id}/trees/${treeId}`, {
    data: { role, currentPassword },
  });
}

const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const heading = (scope, name) => scope.getByRole('heading', { name, exact: true });
const treeNames = async context => (await graphql(context, Trees, {}, 'Read assigned trees')).trees.map(tree => tree.name);

async function checkTreeRoles(page, tree, suspendedEmail, activeEmail, fr) {
  await page.goto('/trees/' + tree.id);
  await button(page, fr ? 'Menu de l’arbre' : 'Tree menu').click();
  await button(page.getByRole('dialog', { name: tree.name, exact: true }), fr ? 'Membres' : 'Members').click();
  const roles = page.getByRole('region', { name: fr ? 'Rôles individuels dans cet arbre' : 'Individual tree roles', exact: true });
  await roles.getByText(fr ? /Tous les administrateurs actifs ont accès à cet arbre/ : /All active administrators have access to this tree/).waitFor();
  const rows = roles.getByRole('listitem');
  const suspended = rows.filter({ hasText: suspendedEmail });
  const active = rows.filter({ hasText: activeEmail });
  const label = fr ? 'Compte suspendu' : 'Account suspended';
  await suspended.getByText(label, { exact: true }).waitFor();
  await active.getByText(activeEmail, { exact: true }).waitFor();
  assert.equal(await active.getByText(label, { exact: true }).count(), 0);
  assert.equal(await rows.count(), 2);
  assert(await roles.evaluate(element => element.scrollWidth <= element.clientWidth));
}

async function main() {
  const browser = await chromium.launch();
  try {
    const context = options => browser.newContext({
      baseURL: base, extraHTTPHeaders: { Origin: base }, locale: 'en-CA', reducedMotion: 'reduce', ...options,
    });
    const [owner, first, second, guest] = await Promise.all([context(), context(), context(), context()]);
    await login(owner, ownerEmail, ownerPassword);
    expectStatus(await guest.request.get(adminPath), 401, 'Anonymous denial');
    const original = await directory(owner);
    const ownerId = original.currentUserId;
    expectStatus(await owner.request.get(adminPath, {
      headers: { Origin: 'https://unrelated.example.test' },
    }), 403, 'Cross-origin directory request denied');

    const createTree = 'mutation SeedTree($input: CreateTreeInput!) { createTree(input: $input) { id name } }';
    const { createTree: reserved } = await graphql(owner, createTree, {
      input: { name: 'Admin reserved ' + run },
    }, 'Create reserved fixture tree');
    const { createTree: assigned } = await graphql(owner, createTree, {
      input: { name: 'Admin assigned ' + run },
    }, 'Create assigned fixture tree');

    phase = 'invited members and authorization';
    const firstName = 'Éloïse Sample ' + run;
    const firstEmail = 'eloise-' + run + '@example.test';
    const secondEmail = 'arden-' + run + '@example.test';
    const [firstUser, secondUser] = await Promise.all([
      invite(owner, assigned.id).then(token => join(first, token, firstEmail, firstName)),
      invite(owner, assigned.id).then(token => join(second, token, secondEmail, 'Arden Sample ' + run)),
    ]);
    assert.equal(firstUser.role, 'MEMBER');
    assert.equal(secondUser.role, 'MEMBER');
    expectStatus(await first.request.get(adminPath), 403, 'Member denial');
    expectStatus(await siteAction(first, secondUser.id, 'promote', fixturePassword), 403, 'Member cannot promote');
    const memberPage = await first.newPage();
    await memberPage.goto('/administration');
    await memberPage.waitForURL('**/trees');
    await button(memberPage, 'Open menu').click();
    assert.equal(await memberPage.getByRole('link', { name: 'People & access' }).count(), 0);
    await memberPage.close();
    expectStatus(await owner.request.post('/api/auth/invitations', {
      data: { treeId: assigned.id, role: 'ADMIN' },
    }), 400, 'Invitation cannot grant administrator');
    expectStatus(await siteAction(owner, ownerId, 'demote', ownerPassword), 409, 'Administrator cannot demote own account');
    expectStatus(await siteAction(owner, ownerId, 'suspend', ownerPassword), 409, 'Administrator cannot suspend own account');
    expectStatus(await siteAction(owner, ownerId, 'revoke-sessions', ownerPassword), 409, 'Administrator cannot sign out own account');

    phase = 'keyboard, searchable directory and tree roles';
    const page = await owner.newPage();
    await page.goto('/administration');
    await heading(page, 'People & access').waitFor();
    await page.getByRole('region', { name: 'Accounts', exact: true }).getByText('Administrator · Your account', { exact: true }).waitFor();
    await page.getByLabel('Search accounts').fill('Eloise Sample ' + run);
    const row = page.getByRole('button', { name: new RegExp(firstName) });
    await row.focus();
    await page.keyboard.press('Enter');
    await heading(page, firstName).waitFor();
    assert.equal(await heading(page, firstName).evaluate(element => element === document.activeElement), true);
    const selected = page.getByRole('region', { name: firstName });
    const roleChange = button(selected, 'Change role · ' + assigned.name);
    await roleChange.click();
    let modal = page.getByRole('dialog', { name: 'Change role' });
    await modal.getByRole('combobox', { name: /^Role/ }).selectOption('CONTRIBUTOR');
    await page.keyboard.press('Escape');
    await modal.waitFor({ state: 'hidden' });
    assert.equal(await roleChange.evaluate(element => element === document.activeElement), true);

    await roleChange.click();
    modal = page.getByRole('dialog', { name: 'Change role' });
    await modal.getByRole('combobox', { name: /^Role/ }).selectOption('CONTRIBUTOR');
    await modal.getByLabel('Current password').fill('invalid fixture password');
    await button(modal, 'Save tree role').click();
    await modal.getByText('Check your current password and try again.').waitFor();
    await modal.getByLabel('Current password').fill(ownerPassword);
    await button(modal, 'Save tree role').click();
    const assignedRoles = selected.getByRole('list');
    await assignedRoles.getByText('Editor', { exact: true }).waitFor();
    assert.deepEqual(await treeNames(first), [assigned.name]);
    expectStatus(await treeAction(owner, firstUser.id, reserved.id, 'VIEWER'), 400, 'A tree grant needs the current password');

    await selected.getByRole('combobox', { name: /^Tree/ }).selectOption(reserved.id);
    await button(selected, 'Add tree access').click();
    modal = page.getByRole('dialog', { name: 'Grant tree access' });
    await modal.getByLabel('Current password').fill(ownerPassword);
    await button(modal, 'Grant tree access').click();
    await assignedRoles.getByText(reserved.name, { exact: true }).waitFor();
    assert((await treeNames(first)).includes(reserved.name));
    await button(selected, 'Remove access · ' + reserved.name).click();
    modal = page.getByRole('dialog', { name: 'Remove access' });
    assert.equal(await modal.getByLabel('Current password').count(), 0);
    await button(modal, 'Remove access').click();
    await assignedRoles.getByText(reserved.name, { exact: true }).waitFor({ state: 'hidden' });
    assert.deepEqual(await treeNames(first), [assigned.name]);

    phase = 'promotion, profile links, demotion and outstanding invitations';
    await button(selected, 'Promote to administrator').click();
    modal = page.getByRole('dialog', { name: 'Promote to administrator' });
    await modal.getByLabel('Current password').fill(ownerPassword);
    await button(modal, 'Promote to administrator').click();
    await button(selected, 'Change to member').waitFor();
    expectStatus(await first.request.get('/api/auth/me'), 401, 'Pre-promotion session was revoked');
    await login(first, firstEmail);
    await directory(first);

    const { createPerson: person } = await graphql(first,
      'mutation SeedPerson($input: CreatePersonInput!) { createPerson(input: $input) { id } }',
      { input: { treeId: reserved.id, firstName: 'Example', lastName: 'Reserved' } }, 'Create kinship fixture profile');
    await graphql(first,
      'mutation LinkProfile($treeId: ID!, $personId: ID) { setSelfPerson(treeId: $treeId, personId: $personId) }',
      { treeId: reserved.id, personId: person.id }, 'Set administrator kinship link');
    const pendingDemotion = await invite(first, assigned.id);
    expectStatus(await siteAction(owner, firstUser.id, 'demote', ownerPassword), 200, 'Demote member');
    expectStatus(await guest.request.get('/api/auth/invitations/' + pendingDemotion), 404, 'Demotion revokes invitations');
    expectStatus(await first.request.get(adminPath), 401, 'Demotion revokes sessions');
    await login(first, firstEmail);
    assert.deepEqual(await treeNames(first), [assigned.name], 'A kinship link cannot grant access after demotion');
    const afterDemotion = (await directory(owner)).users.find(user => user.id === firstUser.id);
    assert.deepEqual(afterDemotion.memberships, [{ treeId: assigned.id, role: 'CONTRIBUTOR' }]);

    phase = 'suspension, reactivation and all-device sign-out';
    expectStatus(await siteAction(owner, firstUser.id, 'promote', ownerPassword), 200, 'Promote fixture again');
    await login(first, firstEmail);
    const pendingSuspension = await invite(first, assigned.id);
    expectStatus(await siteAction(owner, firstUser.id, 'suspend', ownerPassword), 200, 'Suspend fixture');
    expectStatus(await guest.request.get('/api/auth/invitations/' + pendingSuspension), 404, 'Suspension revokes invitations');
    expectStatus(await first.request.get('/api/auth/me'), 401, 'Suspended session is invalid');
    await login(first, firstEmail, fixturePassword, 401);
    expectStatus(await siteAction(owner, firstUser.id, 'reactivate', ownerPassword), 200, 'Reactivate fixture');
    const otherDevice = await context();
    await Promise.all([login(first, firstEmail), login(otherDevice, firstEmail)]);
    await directory(first);
    expectStatus(await siteAction(owner, firstUser.id, 'revoke-sessions', ownerPassword), 200, 'Administrator revokes sessions');
    expectStatus(await first.request.get('/api/auth/me'), 401, 'First session revoked');
    expectStatus(await otherDevice.request.get('/api/auth/me'), 401, 'Second session revoked');
    await login(first, firstEmail);

    phase = 'simultaneous demotions and transactional actor revalidation';
    expectStatus(await siteAction(owner, secondUser.id, 'promote', ownerPassword), 200, 'Promote a third active administrator');
    await login(second, secondEmail);
    const active = await directory(owner);
    for (const id of [ownerId, firstUser.id, secondUser.id]) {
      assert(active.users.some(user => user.id === id && user.role === 'ADMIN' && !user.suspendedAt));
    }
    const results = await Promise.all([
      siteAction(first, secondUser.id, 'demote', fixturePassword),
      siteAction(second, firstUser.id, 'demote', fixturePassword),
    ]);
    assert.deepEqual(results.map(result => result.status()).sort(), [200, 401]);
    const final = await directory(owner);
    assert.equal(final.users.filter(user => [firstUser.id, secondUser.id].includes(user.id) && user.role === 'ADMIN').length, 1);

    phase = 'individual tree roles and retained suspended assignments';
    const remainingAdmin = final.users.find(user => [firstUser.id, secondUser.id].includes(user.id) && user.role === 'ADMIN');
    expectStatus(await siteAction(owner, remainingAdmin.id, 'demote', ownerPassword), 200, 'Demote remaining synthetic administrator');
    expectStatus(await siteAction(owner, firstUser.id, 'suspend', ownerPassword), 200, 'Suspend test editor');
    const roles = await expectStatus(await owner.request.get('/api/auth/members/' + assigned.id), 200, 'Individual tree roles').json();
    assert.equal(roles.length, 2);
    assert.equal(roles.find(role => role.userId === firstUser.id)?.suspended, true);
    assert.equal(roles.find(role => role.userId === secondUser.id)?.suspended, false);
    assert(roles.every(role => !('suspendedAt' in role)));
    const rolesPage = await owner.newPage();
    await checkTreeRoles(rolesPage, assigned, firstEmail, secondEmail, false);
    await rolesPage.close();

    phase = 'French mobile and dark appearance';
    await page.setViewportSize({ width: 375, height: 800 });
    await button(page, 'Open menu').click();
    await page.getByLabel('Appearance', { exact: true }).selectOption('dark');
    await page.getByLabel('Language', { exact: true }).selectOption('fr');
    await button(page, 'Fermer').click();
    await heading(page, 'Personnes et accès').waitFor();
    assert.equal(await page.locator('html').evaluate(element => element.classList.contains('dark')), true);
    await page.getByLabel('Rechercher des comptes').fill(firstEmail);
    await page.getByRole('button', { name: new RegExp(firstName) }).click();
    await heading(page, 'Accès aux arbres').waitFor();
    assert.equal(await page.locator('main').evaluate(element => element.scrollWidth <= element.clientWidth), true);
    await checkTreeRoles(page, assigned, firstEmail, secondEmail, true);

    phase = 'synthetic fixture cleanup';
    expectStatus(await siteAction(owner, secondUser.id, 'suspend', ownerPassword), 200, 'Suspend test viewer');
    for (const { id } of [assigned, reserved]) {
      await graphql(owner, 'mutation CleanTree($id: ID!) { deleteTree(id: $id) { id } }', { id }, 'Clean up synthetic tree');
    }
    console.log('Administration browser and API checks passed. Account search, access changes, session and invitation revocation, concurrent demotions, and French mobile layout verified.');
  } finally {
    await browser.close();
  }
}

main().catch(error => {
  // Keep browser diagnostic excerpts and complete endpoint URLs out of test logs.
  const location = error.stack?.match(/check-admin\.cjs:(\d+):\d+/)?.[1];
  const detail = error instanceof StatusError ? error.message : `${error.name}${location ? ` at line ${location}` : ''}`;
  console.error(`Administration check failed during ${phase}. ${detail}`);
  process.exitCode = 1;
});
