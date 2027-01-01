/* Heirloom Family, 2026-12-27. AGPL-3.0-only. */
import type { FamilyIndex } from './directory';
import type { TreePerson } from './layout';

type Step = { id: string; via?: 'parent' | 'partner' | 'child'; union?: string };

// Find one shortest path in the recorded family graph. Parent groups include
// every recorded link. No sex, assumed pedigree or genetic inference is used.
// A set per direction avoids revisiting each child list for a large family.
export function connection(people: ReadonlyMap<string, TreePerson>, families: FamilyIndex, from: string, to: string) {
  if (!people.has(from) || !people.has(to)) return [];
  const seen = new Map<string, { before?: string; step: Step }>([[from, { step: { id: from } }]]);
  const queue = [from];
  const parents = new Set<string>();
  const partners = new Set<string>();
  for (let n = 0; n < queue.length && !seen.has(to); n++) {
    const before = queue[n];
    const link = (ids: string[], via: Step['via'], union: string) => {
      for (const id of ids) {
        if (seen.has(id) || !people.has(id)) continue;
        seen.set(id, { before, step: { id, via, union } });
        queue.push(id);
      }
    };
    for (const u of families.parentGroups(before)) {
      if (parents.has(u.id)) continue;
      parents.add(u.id);
      link(u.partnerIds, 'parent', u.id);
    }
    for (const u of families.partnerGroups(before)) {
      if (partners.has(u.id)) continue;
      partners.add(u.id);
      link(u.childIds, 'child', u.id);
      link(u.partnerIds, 'partner', u.id);
    }
  }
  const route: Step[] = [];
  let node = seen.get(to);
  while (node) {
    route.push(node.step);
    node = node.before && seen.get(node.before) || undefined;
  }
  return route.reverse();
}
