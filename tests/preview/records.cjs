// Simulate only the operation names used by the compiled application. No
// GraphQL execution, account access, external requests or filesystem writes.
const { makeTree, blankPerson, blankEvent } = require('./meadow.cjs');

const viewerReads = new Set(Object.keys(require('../../application/apps/heritage-api/src/auth/viewer-queries.json')));
const byId = (rows, id) => rows.find(item => item.id === id);
const ref = ({ id, __typename }) => ({ id, __typename });
const relative = ({ id, firstName, lastName }) => ({ __typename: 'Person', id, firstName, lastName });
const events = tree => [...tree.persons, ...tree.unions].flatMap(row => row.events);
const hasChild = (u, id) => u.children.some(child => child.personId === id);
// The normal owner and guest previews mirror the API's first matching event.
const firstDate = (events, ...types) => events.find(event => types.includes(event.type))?.dateValue ?? null;

function cards(tree, guest, cardDate) {
  const persons = tree.persons.map(person => ({
    ...relative(person), sex: person.sex, photoMediaId: person.photoMediaId,
    birthDate: cardDate(person.events, 'BIRTH'),
    deceased: person.events.some(event => ['DEATH', 'BURIAL', 'CREMATION'].includes(event.type)),
  }));
  const unions = tree.unions.map(union => ({
    ...ref(union), type: union.type,
    date: cardDate(union.events, 'MARRIAGE', 'ENGAGEMENT'),
    dissolved: union.events.some(event => ['DIVORCE', 'ANNULMENT'].includes(event.type)),
    partners: union.partners.map(id => ({ id, __typename: 'Person' })),
    children: union.children.map(({ personId }) => ({
      __typename: 'ChildInUnion', person: { id: personId, __typename: 'Person' },
    })),
  }));
  return { ...ref(tree), name: tree.name, mySelfPersonId: guest ? null : tree.mySelfPersonId, persons, unions };
}

function unionRecord(tree, union) {
  const named = id => relative(byId(tree.persons, id));
  return { ...union, treeId: tree.id, partners: union.partners.map(named),
    children: union.children.map(child => ({ ...child, person: named(child.personId) })) };
}

function research({ id, events }) {
  return { id, events: events.map(({ id, type, dateValue, place, citations }) =>
    ({ id, type, dateValue, place, citations: citations.map(c => ({ id: c.id })) })) };
}

function read(trees, guest, op, id, cardDate) {
  if (op === 'Trees') return { trees: trees.map(({ __typename, id, name, description, createdAt, icon, color, persons }) =>
    ({ __typename, id, name, description, createdAt, icon, color, persons: persons.map(ref) })) };
  if (op === 'PersonDetail') {
    const tree = trees.find(t => byId(t.persons, id));
    if (!tree) return null;
    const person = byId(tree.persons, id);
    return { person: { ...person, treeId: tree.id,
      unions: tree.unions.filter(u => u.partners.includes(id)).map(u => unionRecord(tree, u)),
      parentUnions: tree.unions.filter(u => hasChild(u, id)).map(u => ({
        ...ref(u), partners: u.partners.map(pid => relative(byId(tree.persons, pid))),
      })),
    } };
  }
  if (op === 'UnionDetail') {
    const tree = trees.find(t => byId(t.unions, id));
    return tree && { union: unionRecord(tree, byId(tree.unions, id)) };
  }
  const tree = byId(trees, id);
  if (!tree) return null;
  if (op === 'TreeCanvas') return { tree: cards(tree, guest, cardDate) };
  if (op === 'TreeSources') return { tree: { ...ref(tree), sources: tree.sources } };
  if (op === 'TreeResearch' && !guest) return { tree: {
    id, persons: tree.persons.map(p => ({ ...research(p), birthName: p.birthName, nickname: p.nickname })),
    unions: tree.unions.map(research),
  } };
}

// Only approved scalar properties go into the temporary state. Never attach
// an upload, follow a link, or store a caller-provided object or file path.
function edit(record, input, keys) {
  const changes = {};
  for (const key of keys) {
    if (!Object.hasOwn(input, key)) continue;
    if (input[key] !== null && typeof input[key] !== 'string') return null;
    changes[key] = input[key];
  }
  if (!Object.keys(changes).length) return null;
  return Object.assign(record, changes);
}
const personFields = ['firstName', 'lastName', 'birthName', 'namePrefix', 'nameSuffix', 'nickname', 'sex', 'notes'];
const eventFields = ['type', 'description', 'dateValue', 'dateSort', 'place', 'notes'];
const sourceFields = ['title', 'author', 'repository', 'publication', 'notes'];
const treeFields = ['name', 'description', 'icon', 'color'];

const pedigreeTypes = new Set(['BIRTH', 'ADOPTED', 'FOSTER', 'UNKNOWN']);
const sameMembers = (a, b) => a.length === b.length && a.every(id => b.includes(id));
const localId = id => typeof id === 'string' && /^[a-z0-9_-]{1,64}$/i.test(id);
const blankFamily = id => ({ __typename: 'Union', id, type: 'UNKNOWN', notes: null, partners: [], children: [], events: [] });

// Simulate the reviewed write as one change. Build only known scalar fields,
// validate first and preserve the family if an edit or retry is rejected.
function familyChange(trees, tree, op, input, next) {
  const { unionId, expectedPartners: parents, expectedChildren: kids, confirmedShared } = input;
  if (!localId(unionId) || typeof confirmedShared !== 'boolean' ||
    ![parents, kids].every(ids => Array.isArray(ids) && ids.every(localId)) ||
    new Set([...parents, ...kids]).size !== parents.length + kids.length) return null;
  const group = byId(tree.unions, unionId);
  const matches = (partners, children) => sameMembers(group?.partners ?? [], partners) &&
    sameMembers(group?.children.map(c => c.personId) ?? [], children);
  if (op === 'ReviseFamily') {
    if (!group || !matches(parents, kids)) return null;
    const { action, partnerId, childId } = input;
    if (action === 'DELETE_FAMILY' && confirmedShared && !partnerId && !childId) {
      tree.unions.splice(tree.unions.indexOf(group), 1);
    } else if (action === 'REMOVE_PARTNER' && confirmedShared && !childId && parents.includes(partnerId)) {
      group.partners = group.partners.filter(id => id !== partnerId);
    } else if (kids.includes(childId) && (action === 'REMOVE_PARENT' ? parents.includes(partnerId) :
      action === 'REMOVE_CHILD' && !partnerId)) {
      const [child] = group.children.splice(group.children.findIndex(c => c.personId === childId), 1);
      if (partnerId && parents.length > 1) {
        const split = blankFamily(next());
        split.partners = group.partners.filter(id => id !== partnerId);
        split.children.push(child);
        tree.unions.push(split);
      }
    } else return null;
    return true;
  }
  const { anchorId, personId, kind, newPerson, newFamily, pedigree, anchorPedigree, unionType, sex } = input;
  const addChild = kind === 'CHILD' || kind === 'SIBLING';
  const anchorChild = kind === 'PARENT' || kind === 'SIBLING';
  if (!['CHILD', 'PARENT', 'PARTNER', 'SIBLING'].includes(kind) || !localId(personId) ||
    typeof newPerson !== 'boolean' || typeof newFamily !== 'boolean' ||
    !byId(tree.persons, anchorId) || personId === anchorId || [...parents, ...kids].includes(personId) ||
    (newFamily ? parents.length || kids.length : !(anchorChild ? kids : parents).includes(anchorId)) ||
    (!addChild && (parents.length >= 2 || (!confirmedShared && kids.some(id => id !== anchorId)))) ||
    (addChild ? !pedigreeTypes.has(pedigree) : pedigree != null) ||
    (anchorChild && newFamily ? !pedigreeTypes.has(anchorPedigree) : anchorPedigree != null) ||
    (newFamily && kind === 'PARTNER' ? !['MARRIAGE', 'CIVIL_UNION', 'PARTNERSHIP', 'UNKNOWN'].includes(unionType) :
      unionType != null)) return null;
  const person = byId(tree.persons, personId);
  if (![input.firstName, input.lastName].every(name => name == null || typeof name === 'string')) return null;
  const first = input.firstName?.trim() || null, last = input.lastName?.trim() || null;
  if (newPerson ? !['MALE', 'FEMALE', 'NON_BINARY', 'UNKNOWN'].includes(sex) || (!first && !last) ||
    first?.length > 500 || last?.length > 200 : !person || first || last || sex) return null;
  const partners = [...parents], children = [...kids];
  if (newFamily) (anchorChild ? children : partners).push(anchorId);
  (addChild ? children : partners).push(personId);
  if (group && person && matches(partners, children)) {
    const linked = (id, type) => !type || group.children.some(c => c.personId === id && c.pedigree === type);
    return (!newPerson || (person.firstName === first && person.lastName === last && person.sex === sex)) &&
      (!newFamily || group.type === (unionType ?? 'UNKNOWN')) && linked(personId, pedigree) &&
      linked(anchorId, anchorPedigree) ? personId : null;
  }
  if (newFamily === !!group || !matches(parents, kids) ||
    trees.some(t => (newPerson && byId(t.persons, personId)) || (newFamily && byId(t.unions, unionId)))) return null;
  if (!newPerson) {
    const ancestors = new Set(addChild ? partners : [personId]);
    for (const id of ancestors) {
      if (addChild ? id === personId : children.includes(id)) return null;
      for (const u of tree.unions) if (hasChild(u, id)) u.partners.forEach(parent => ancestors.add(parent));
    }
  } else {
    const added = blankPerson(personId, first, last, sex);
    added.events.push(blankEvent(next(), 'BIRTH'));
    tree.persons.push(added);
  }
  const row = group ?? blankFamily(unionId);
  if (newFamily) {
    row.type = unionType ?? 'UNKNOWN';
    if (row.type !== 'UNKNOWN') row.events.push(blankEvent(next(), row.type === 'MARRIAGE' ? 'MARRIAGE' : 'ENGAGEMENT'));
    tree.unions.push(row);
  }
  row.partners = partners;
  if (anchorPedigree) row.children.push({ __typename: 'ChildInUnion', personId: anchorId, pedigree: anchorPedigree });
  if (pedigree) row.children.push({ __typename: 'ChildInUnion', personId, pedigree });
  return personId;
}

// Match events.service.ts and dto/event.inputs.ts. Validate a copy before
// changing anything, including when an update changes only one field.
const personEvents = new Set(['BIRTH', 'BAPTISM', 'DEATH', 'BURIAL', 'CREMATION', 'OCCUPATION',
  'RESIDENCE', 'EDUCATION', 'EMIGRATION', 'IMMIGRATION', 'NATURALIZATION']);
const unionEvents = new Set(['MARRIAGE', 'MARRIAGE_BANNS', 'ENGAGEMENT', 'DIVORCE', 'ANNULMENT']);
function eventChange(owner, event, fields) {
  if (Object.keys(fields).some(key => !eventFields.includes(key))) return null;
  const candidate = edit({ ...event }, fields, eventFields);
  if (!candidate) return null;
  const allowed = owner.__typename === 'Union' ? unionEvents : personEvents;
  if (candidate.type === 'OTHER' ? !candidate.description : !allowed.has(candidate.type)) return null;
  for (const [name, max] of Object.entries({ description: 500, dateValue: 100, place: 500, notes: 20000 })) {
    if (candidate[name] && Array.from(candidate[name]).length > max) return null;
  }
  if (candidate.dateSort != null && !Number.isFinite(Date.parse(candidate.dateSort))) return null;
  return candidate;
}

function write(trees, op, args, next) {
  const { id, input = {} } = args;
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const tree = byId(trees, input.treeId ?? args.treeId);
  if (tree && (op === 'LinkRelative' || op === 'ReviseFamily')) return familyChange(trees, tree, op, input, next);
  if (op === 'UpdatePerson' || op === 'CreatePerson') {
    // Contact fields and uploads are intentionally outside the preview.
    // The app includes three null contact fields when adding an unlinked person.
    const extra = Object.keys(input).filter(key => !personFields.includes(key) && key !== 'treeId');
    if (extra.some(key => !['address', 'phone', 'email'].includes(key) || input[key] != null)) return null;
    const person = op === 'UpdatePerson' ? byId(trees.flatMap(t => t.persons), id) : tree && blankPerson(next(), null, null, 'UNKNOWN');
    if (!person || !edit(person, input, personFields)) return null;
    if (op === 'CreatePerson') tree.persons.push(person);
    const { media, events, ...result } = person;
    return result;
  }
  if (op === 'SetSelfPerson' && tree && (args.personId === null || byId(tree.persons, args.personId))) {
    tree.mySelfPersonId = args.personId;
    return true;
  }
  if (op === 'CreateTree' && input.name) {
    const fresh = edit({ __typename: 'Tree', id: next(), name: '', description: null, createdAt: new Date().toISOString(),
      color: null, icon: null, mySelfPersonId: null, sources: [], persons: [], unions: [] }, input, treeFields);
    if (fresh) trees.push(fresh);
    return fresh && { ...ref(fresh), name: fresh.name };
  }
  if (op === 'UpdateTree' && byId(trees, id)) {
    const item = edit(byId(trees, id), input, treeFields);
    return item && { ...ref(item), name: item.name };
  }
  if (op === 'CreateUnion' && tree) {
    const row = blankFamily(next());
    if (!edit(row, input, ['type', 'notes'])) return null;
    tree.unions.push(row);
    return ref(row);
  }
  if (op === 'UpdateUnion') {
    const row = byId(trees.flatMap(t => t.unions), id);
    return row && edit(row, input, ['type', 'notes']) && ref(row);
  }
  if (['AddUnionChild', 'AddUnionPartner', 'SetUnionChildPedigree'].includes(op)) {
    const { unionId, personId, pedigree } = op === 'AddUnionChild' ? input : args;
    const home = trees.find(t => byId(t.unions, unionId) && byId(t.persons, personId));
    if (!home) return null;
    const group = byId(home.unions, unionId);
    if (pedigree && !pedigreeTypes.has(pedigree)) return null;
    if (op === 'SetUnionChildPedigree') {
      const child = group.children.find(row => row.personId === personId);
      if (!child || !pedigree) return null;
      child.pedigree = pedigree;
    } else {
      if (group.partners.includes(personId) || hasChild(group, personId) ||
        (op === 'AddUnionPartner' && group.children.length)) return null;
      if (op === 'AddUnionPartner') group.partners.push(personId);
      else group.children.push({ __typename: 'ChildInUnion', personId, pedigree: pedigree || 'BIRTH' });
    }
    return ref(group);
  }
  if (op === 'CreateEvent') {
    const { personId, unionId, ...fields } = input;
    if ((personId != null) === (unionId != null)) return null;
    const owner = personId != null ? byId(trees.flatMap(t => t.persons), personId)
      : byId(trees.flatMap(t => t.unions), unionId);
    if (!owner) return null;
    const item = eventChange(owner, blankEvent(null, fields.type), fields);
    if (!item) return null;
    item.id = next();
    owner.events.push(item);
    return ref(item);
  }
  if (op === 'UpdateEvent') {
    const owner = trees.flatMap(t => [...t.persons, ...t.unions]).find(row => byId(row.events, id));
    if (!owner) return null;
    const event = byId(owner.events, id);
    const updated = eventChange(owner, event, input);
    if (!updated) return null;
    Object.assign(event, updated);
    return ref(event);
  }
  if (op === 'CreateSource' && tree && input.title) {
    const source = edit({ __typename: 'Source', id: next(), title: '', author: null, notes: null, publication: null,
      repository: null }, input, sourceFields);
    if (source) tree.sources.push(source);
    return source && ref(source);
  }
  if (op === 'UpdateSource') {
    const source = byId(trees.flatMap(t => t.sources), id);
    return source && edit(source, input, sourceFields) && ref(source);
  }
  if (op === 'CreateCitation') {
    const home = trees.find(t => byId(t.sources, input.sourceId) && byId(events(t), input.eventId));
    if (!home || (input.page != null && typeof input.page !== 'string') ||
      (input.quality != null && ![0, 1, 2, 3].includes(input.quality))) return null;
    const citation = { __typename: 'Citation', id: next(), page: input.page ?? null,
      quality: input.quality ?? null, source: byId(home.sources, input.sourceId) };
    byId(events(home), input.eventId).citations.push(citation);
    return ref(citation);
  }
}

function previewData(guest, trees = [makeTree(false), makeTree(true)], cardDate = firstDate) {
  let serial = 0;
  const history = [];
  function record(personId, target, prior, undoOf = null) {
    const event = target.__typename === 'Event';
    const changes = (event ? eventFields : personFields).filter(key => prior[key] !== target[key])
      .map(field => ({ field, before: prior[field] ?? null, after: target[field] ?? null }));
    if (changes.length) history.unshift({ id: history.length + 1, personId, eventId: event ? target.id : null,
      eventType: event ? target.type : null, actorName: 'Preview', actorRef: 'owner', mine: true, undoOf,
      createdAt: new Date().toISOString(), changes });
  }
  return {
    usage(treeId, params, sourceId) {
      const tree = byId(trees, treeId);
      if (!tree || (sourceId && !byId(tree.sources, sourceId))) return null;
      const counts = new Map((params.get('ids') || '').split(',').map(id => [id, 0]));
      const matches = [];
      const name = ({ firstName, lastName }) => ({ firstName, lastName });
      for (const row of [...tree.persons, ...tree.unions]) {
        for (const event of row.events) for (const citation of event.citations) {
          const key = citation.source.id;
          if (counts.has(key)) counts.set(key, counts.get(key) + 1);
          if (key !== sourceId || citation.id <= (params.get('after') || '')) continue;
          const union = row.__typename === 'Union';
          matches.push({ id: citation.id, page: citation.page, eventId: event.id, type: event.type, dateValue: event.dateValue,
            personId: union ? null : row.id, unionId: union ? row.id : null,
            names: union ? row.partners.map(id => name(byId(tree.persons, id))) : [name(row)] });
        }
      }
      matches.sort((a, b) => a.id < b.id ? -1 : 1);
      return sourceId ? { entries: matches.slice(0, 30), more: matches.length > 30 } :
        Array.from(counts, ([id, count]) => ({ id, count }));
    },
    sheet(treeId, id) {
      const tree = byId(trees, treeId);
      const union = tree && byId(tree.unions, id);
      if (!union) return null;
      const event = ({ id, type, dateValue, dateSort, place, citations }) => ({
        id, type, dateValue, dateSort, place,
        citations: citations.map(({ id, page, quality, source: { id: key, title, author, publication, repository } }) =>
          ({ id, page, quality, source: { id: key, title, author, publication, repository } })),
      });
      const member = id => {
        const { firstName, lastName, birthName, namePrefix, nameSuffix, events } = byId(tree.persons, id);
        return { id, firstName, lastName, birthName, namePrefix, nameSuffix,
          events: events.filter(e => ['BIRTH', 'DEATH'].includes(e.type)).map(event) };
      };
      return { id, type: union.type,
        events: union.events.map(e => ({ ...event(e), description: e.description })),
        partners: union.partners.map(id => ({ person: member(id) })),
        children: union.children.map(c => ({ person: member(c.personId), pedigree: c.pedigree })) };
    },
    revisions(treeId, personId, before, undo) {
      const person = byId(byId(trees, treeId)?.persons || [], personId);
      if (!person) return { status: 404 };
      const all = history.filter(item => item.personId === person.id);
      const latest = row => all.find(item => item.eventId === row.eventId) === row;
      if (!undo) {
        const rows = all.filter(row => !before || row.id < +before);
        return { status: 200, body: { more: rows.length > 20, entries: rows.slice(0, 20)
          .map(row => ({ ...row, canUndo: latest(row) })) } };
      }
      const row = all.find(item => item.id === +undo);
      if (!row) return { status: 404 };
      const target = row.eventId ? byId(person.events, row.eventId) : person;
      if (!target || !latest(row) || row.changes.some(c => (target[c.field] ?? null) !== c.after))
        return { status: 409 };
      const prior = { ...target };
      for (const change of row.changes) target[change.field] = change.before;
      record(personId, target, prior, row.id);
      return { status: 204 };
    },
    hasTree: id => !!byId(trees, id),
    request({ operationName: op, variables = {}, query }) {
      if (typeof op !== 'string' || !variables || typeof variables !== 'object' || Array.isArray(variables))
        return { status: 400, message: 'Expected a named request with variables.' };
      const reading = viewerReads.has(op) || op === 'TreeResearch';
      if (guest && !viewerReads.has(op)) return { status: 403, message: 'This preview is read-only.' };
      if (typeof query !== 'string' || !query.trimStart().startsWith((reading ? 'query ' : 'mutation ') + op))
        return { status: 400, message: 'Unexpected preview request.' };
      if (reading) {
        const data = read(trees, guest, op, variables.id, cardDate);
        return data ? { data } : { status: 404, message: 'Record unavailable.' };
      }
      const owner = op === 'UpdatePerson' || op === 'UpdateEvent' ? trees.flatMap(t => t.persons)
        .find(row => op === 'UpdatePerson' ? row.id === variables.id : byId(row.events, variables.id)) : null;
      const target = owner && (op === 'UpdatePerson' ? owner : byId(owner.events, variables.id));
      const prior = target && { ...target };
      const result = write(trees, op, variables, () => 'local-' + (++serial));
      if (!result) return { status: 400, message: 'This change is unavailable in the local preview.' };
      if (target) record(owner.id, target, prior);
      return { data: { [op[0].toLowerCase() + op.slice(1)]: result } };
    },
  };
}
module.exports = { previewData };
