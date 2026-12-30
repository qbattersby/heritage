// In-memory only, one set of tasks per fictional owner preview. No mailbox or storage.
const statuses = ['OPEN', 'ACTIVE', 'BLOCKED', 'DONE'];
const priorities = ['HIGH', 'NORMAL', 'LOW'];

function previewTasks() {
  const tasks = new Map();
  return async (req, treeId, records, user, json) => {
    if (user.role !== 'ADMIN' || !records.hasTree(treeId)) return json({}, 403);
    const search = req.url.split('?')[0].endsWith('/search');
    if (search || req.method === 'GET') {
      let words = [];
      const names = new Map();
      if (search) {
        if (req.method !== 'POST') return json({}, 405);
        try {
          let body = '';
          req.setEncoding('utf8');
          for await (const part of req) {
            body += part;
            if (body.length > 4096) return json({}, 413);
          }
          const { term } = JSON.parse(body);
          if (typeof term !== 'string' || !term.trim() || term.length > 160) return json({}, 400);
          words = term.toLowerCase().trim().split(/\s+/u);
          if (words.length > 8) words.push(words.splice(7).join(' '));
          const tree = records.request({ operationName: 'TreeCanvas', query: 'query TreeCanvas', variables: { id: treeId } }).data.tree;
          for (const p of tree.persons) names.set(p.id, [p.firstName, p.lastName]);
        } catch { return json({}, 400); }
      }
      const q = new URL(req.url, 'http://localhost').searchParams;
      const offset = Number(q.get('page')) * 25;
      const rows = [...tasks.values()].filter(row => row.treeId === treeId &&
        words.every(word => [row.question, row.collection, row.reference, row.notes, ...names.get(row.personId) ?? []]
          .some(field => field?.toLowerCase().includes(word))) &&
        (!q.has('person') || row.personId === q.get('person')) &&
        (!q.has('status') || row.status === q.get('status')) &&
        (!q.has('overdueBefore') || (row.dueDate && row.dueDate < q.get('overdueBefore') && row.status !== 'DONE')) &&
        (!q.has('outcome') || row.outcome === q.get('outcome')) &&
        (!q.has('priority') || row.priority === q.get('priority')) &&
        (!q.has('mine') || row.mine)).sort((a,b) => q.has('order')
          ? Number(a.status === 'DONE') - Number(b.status === 'DONE') ||
          (q.get('order') === 'due' && (a.dueDate ?? 'z').localeCompare(b.dueDate ?? 'z')) ||
          a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)
          : statuses.indexOf(a.status) - statuses.indexOf(b.status) ||
          priorities.indexOf(a.priority) - priorities.indexOf(b.priority) || b.updatedAt.localeCompare(a.updatedAt));
      return json({ tasks: rows.slice(offset, offset + 25), more: rows.length > offset + 25 });
    }
    if (req.method !== 'POST' || !/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')) return json({}, 400);
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 65536) return json({}, 413);
        chunks.push(chunk);
      }
      const input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const { id, personId, eventId, question, collection, reference, notes, status, priority, outcome, version } = input;
      const previous = tasks.get(id);
      if ((previous?.version ?? 0) !== version || (previous && (previous.treeId !== treeId || previous.personId !== personId)))
        return json({}, 409);
      const tree = records.request({ operationName: 'TreeResearch', query: 'query TreeResearch', variables: { id: treeId } }).data.tree;
      const person = tree.persons.find(p => p.id === personId);
      const families = records.request({ operationName: 'TreeCanvas', query: 'query TreeCanvas', variables: { id: treeId } }).data.tree.unions;
      const events = [...(person?.events ?? []), ...tree.unions.filter(u =>
        families.find(f => f.id === u.id)?.partners.some(p => p.id === personId)).flatMap(u => u.events)];
      if (typeof id !== 'string' || input.actor !== user.id || !person || (eventId && !events.some(e => e.id === eventId)) ||
        !statuses.includes(status) || !priorities.includes(priority) || !question.trim()) return json({}, 400);
      const dueDate = input.dueDate === undefined ? previous?.dueDate ?? null : input.dueDate;
      if (dueDate !== null && (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(dueDate)
          || new Date(dueDate).toISOString().slice(0, 10) !== dueDate)) return json({}, 400);
      const mine = input.assignment === 'mine';
      tasks.set(id, { id, treeId, dueDate, personId, eventId, question, collection, reference, notes, status, priority,
        createdAt: previous?.createdAt ?? new Date().toISOString(), outcome, version: version + 1, updatedAt: new Date().toISOString(), editor: user.displayName,
        mine, assigned: mine, assignee: mine ? user.displayName : null });
      return json({ id, version: version + 1 }, 201);
    } catch { return json({}, 400); }
  };
}

module.exports = { previewTasks };
