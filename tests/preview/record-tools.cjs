// Ephemeral fictional data only. No access to local research files.
module.exports = function recordTools() {
  const marks = new Map(), texts = new Map();
  return async (req, match, records, user, json) => {
    const [,tree, route, media] = match;
    if (user.role !== 'ADMIN' || !records.hasTree(tree)) return json({}, 403);
    const key = tree + '/' + media;
    if (req.method === 'GET') {
      if (route === 'bookmarks') return json([...(marks.get(tree)?.values() ?? [])].reverse());
      if (route === 'recent') {
        const { persons } = records.request({ operationName: 'TreeCanvas', query: 'query TreeCanvas', variables: { id: tree } }).data.tree;
        return json(persons.slice(0, 50).map(({ id }, n) => ({ id, updatedAt: new Date(Date.now() - n * 36000000) })));
      }
      return json({ value: texts.get(key) ?? null });
    }
    if (req.method !== 'POST' || !/^application\/json/i.test(req.headers['content-type'] ?? '')) return json({}, 400);
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        if ((size += chunk.length) > 90000) return json({}, 413);
        chunks.push(chunk);
      }
      const { actor, saved, kind, id, language, text, version } = JSON.parse(Buffer.concat(chunks));
      if (actor !== user.id) return json({}, 403);
      if (media) {
        if ((texts.get(key)?.version ?? 0) !== version) return json({}, 409);
        const value = { text, language, version: version + 1, editorName: user.displayName, updatedAt: new Date() };
        texts.set(key, value);
        return json({ value }, 201);
      }
      if (!['person', 'union', 'event'].includes(kind) || typeof id !== 'string') return json({}, 400);
      const list = marks.get(tree) ?? new Map();
      if (saved) list.set(kind + id, { [kind + 'Id']: id });
      else list.delete(kind + id);
      marks.set(tree, list);
      return json({ saved }, 201);
    } catch { return json({}, 400); }
  };
};
