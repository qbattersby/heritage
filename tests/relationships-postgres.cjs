// Exercise the compiled Nest service on a dedicated local, migrated PostgreSQL database.
// RELATION_TEST_DATABASE_URL=postgresql://...@127.0.0.1:PORT/relation_sandbox node tests/relationships-postgres.cjs /path/to/heritage-api/dist
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const { test } = require('node:test');

test('reviewed family changes are atomic, tree-scoped and safe to retry', async t => {
  const url = new URL(process.env.RELATION_TEST_DATABASE_URL);
  assert(['postgres:', 'postgresql:'].includes(url.protocol));
  assert.equal(url.hostname, '127.0.0.1');
  assert.equal(url.pathname, '/relation_sandbox');
  assert(!url.search && !url.hash);
  const dist = path.resolve(process.argv[2]);
  const { PrismaService } = require(path.join(dist, 'prisma/prisma.service.js'));
  const { FamilyLinksService } = require(path.join(dist, 'relationships/family-links.service.js'));
  const { RelationshipsService } = require(path.join(dist, 'relationships/relationships.service.js'));
  const db = new PrismaService({ getOrThrow: () => url.href });
  const service = new FamilyLinksService(db);
  const legacy = new RelationshipsService(db);

  const [treeId, otherTree, actor, viewer, alex, bo, cam, dee, eve, other, one, two] =
    Array.from({ length: 12 }, () => randomUUID());
  t.after(async () => {
    try {
      await db.tree.deleteMany({ where: { id: { in: [treeId, otherTree] } } });
      await db.user.deleteMany({ where: { id: { in: [actor, viewer] } } });
    } finally { await db.$disconnect(); }
  });
  await db.user.createMany({ data: [actor, viewer].map(id => ({
    id, email: id + '@example.invalid', role: id === actor ? 'ADMIN' : 'MEMBER', passwordHash: 'disabled',
  })) });
  await db.tree.createMany({ data: [treeId, otherTree].map(id => ({ id, name: 'Example' })) });
  await db.person.createMany({ data: [alex, bo, cam, dee, eve, other].map((id, i) => ({
    id, treeId: id === other ? otherTree : treeId, firstName: ['Alex', 'Bo', 'Cam', 'Dee', 'Eve', 'Other'][i],
  })) });
  for (const [id, partners] of [[one, [alex, bo]], [two, [alex, cam]]]) {
    await db.union.create({ data: { id, treeId, partners: { create: partners.map(personId => ({ personId })) } } });
  }
  const facts = async unionId => {
    const u = await db.union.findUniqueOrThrow({ where: { id: unionId }, include: { partners: true, children: true } });
    return { treeId: u.treeId, unionId, expectedPartners: u.partners.map(p => p.personId),
      expectedChildren: u.children.map(c => c.personId), confirmedShared: false };
  };
  const child = { ...await facts(two), anchorId: alex, kind: 'CHILD', newFamily: false, pedigree: 'ADOPTED',
    newPerson: true, personId: randomUUID(), firstName: 'Reed', sex: 'FEMALE' };
  await assert.rejects(service.link(viewer, child), /Relationship editing is unavailable/);
  for (const change of [
    { treeId: otherTree }, { anchorId: other }, { anchorId: bo }, { firstName: '   ' },
    { expectedChildren: [eve] }, { pedigree: null },
    { newPerson: false, firstName: null, sex: null, personId: other },
  ]) await assert.rejects(service.link(actor, { ...child, ...change }), /Review/);
  assert.equal(await db.person.count({ where: { treeId } }), 5);

  // Force the very last write to fail after creating a person, birth event,
  // new family and first parent. PostgreSQL must roll the entire action back.
  const broken = new FamilyLinksService({ $transaction: fn => db.$transaction(tx =>
    fn(new Proxy(tx, { get(target, key) {
      return key === 'childInUnion' ? { create() { throw Error('interrupted'); } } : target[key];
    } }))) });
  const solo = { ...child, newFamily: true, unionId: randomUUID(), expectedPartners: [] };
  await assert.rejects(broken.link(actor, solo), /interrupted/);
  assert.equal(await db.person.count({ where: { treeId } }), 5);
  assert.equal(await db.union.count({ where: { treeId } }), 2);

  // Concurrent double-click and retry after a lost response use the same IDs.
  assert.deepEqual(await Promise.all([service.link(actor, child), service.link(actor, child)]),
    [child.personId, child.personId]);
  assert.equal(await service.link(actor, child), child.personId);
  assert.equal(await db.person.count({ where: { treeId } }), 6);
  assert.equal(await db.event.count({ where: { personId: child.personId, type: 'BIRTH' } }), 1);
  assert.deepEqual((await facts(one)).expectedChildren, []);
  assert.deepEqual((await facts(two)).expectedChildren, [child.personId]);
  await assert.rejects(service.link(actor, { ...child, personId: randomUUID() }), /Review/);

  const sibling = { ...await facts(two), kind: 'SIBLING', anchorId: child.personId, personId: dee,
    newPerson: false, newFamily: false, pedigree: 'FOSTER' };
  await db.treeMembership.create({ data: { treeId, userId: viewer, role: 'VIEWER' } });
  await assert.rejects(service.link(viewer, sibling), /Relationship editing is unavailable/);
  await db.treeMembership.update({
    where: { userId_treeId: { treeId, userId: viewer } }, data: { role: 'CONTRIBUTOR' },
  });
  await assert.rejects(service.link(viewer, { ...sibling, treeId: otherTree }), /Relationship editing is unavailable/);
  await db.user.update({ where: { id: viewer }, data: { suspendedAt: new Date() } });
  await assert.rejects(service.link(viewer, sibling), /Relationship editing is unavailable/);
  await db.user.update({ where: { id: viewer }, data: { suspendedAt: null } });
  await service.link(viewer, sibling);
  const group = await facts(two);
  await assert.rejects(legacy.removePartner(two, alex), /Review/);
  await assert.rejects(legacy.delete(two), /Review/);
  await assert.rejects(service.revise(actor, { ...group, action: 'REMOVE_PARTNER', partnerId: alex }), /Review/);
  await assert.rejects(service.revise(viewer, { ...group, action: 'REMOVE_CHILD', childId: dee }), /Relationship editing is unavailable/);

  // Only this child moves to the remaining parent. Other siblings and the
  // original union retain both parents and their event/history links.
  await service.revise(actor, { ...group, action: 'REMOVE_PARENT', partnerId: alex, childId: child.personId });
  const remaining = await facts(two);
  assert.deepEqual(remaining.expectedPartners.sort(), [alex, cam].sort());
  assert.deepEqual(remaining.expectedChildren, [dee]);
  const links = id => db.childInUnion.findMany({ where: { personId: id } });
  const [moved] = await links(child.personId);
  assert.equal(moved.pedigree, 'ADOPTED');
  assert.equal((await links(dee))[0].pedigree, 'FOSTER');
  assert.deepEqual((await facts(moved.unionId)).expectedPartners, [cam]);
  await assert.rejects(service.revise(actor, { ...group, action: 'REMOVE_PARTNER', partnerId: alex,
    confirmedShared: true }), /Review/);

  // Cycle checks apply when an existing child is linked as a parent, too.
  const cycle = { ...solo, newPerson: false, sex: null, firstName: null, personId: cam, anchorId: child.personId };
  await assert.rejects(service.link(actor, cycle), /cycle/);
  await assert.rejects(service.link(actor, { ...cycle, kind: 'PARENT', anchorId: cam, personId: child.personId,
    pedigree: undefined, anchorPedigree: 'UNKNOWN' }), /cycle/);

  await service.revise(actor, { ...remaining, action: 'REMOVE_PARTNER', partnerId: alex, confirmedShared: true });
  const newSibling = { ...sibling, ...await facts(two), anchorId: dee, personId: eve, pedigree: 'UNKNOWN' };
  await service.link(actor, newSibling);
  const newParent = { ...await facts(two), kind: 'PARENT', anchorId: dee, personId: bo, newPerson: false, newFamily: false };
  await assert.rejects(service.link(actor, newParent), /Review/);
  await assert.rejects(legacy.addPartner(two, bo), /Review/);
  await service.link(actor, { ...newParent, confirmedShared: true });
  assert.deepEqual((await facts(two)).expectedPartners.sort(), [cam, bo].sort());
  assert.equal((await links(eve))[0].pedigree, 'UNKNOWN');
  assert.equal((await links(dee))[0].pedigree, 'FOSTER');
  const partner = { ...solo, kind: 'PARTNER', sex: 'NON_BINARY', personId: randomUUID(), firstName: 'Finn',
    pedigree: undefined, unionType: 'MARRIAGE' };
  await service.link(actor, partner);
  assert.equal(await db.event.count({ where: { unionId: partner.unionId, type: 'MARRIAGE' } }), 1);
  await service.revise(actor, { ...await facts(partner.unionId), action: 'DELETE_FAMILY', confirmedShared: true });
  assert.equal(await db.union.count({ where: { id: partner.unionId } }), 0);
});
