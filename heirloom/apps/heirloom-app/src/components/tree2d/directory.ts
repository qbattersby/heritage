/* Modified 2026-12-27 for the private family browser. AGPL-3.0-only. */
import { useEffect, useMemo, useState } from 'react';
import type { Lang } from '../../lib/i18n';
import { computeKinships, kinshipLabel, type Kinship } from '../../lib/kinship';
import type { TreePerson, TreeUnion } from './layout';

export const normalize = (text: string) =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

type Search<T> = (query: string, limit: number, exclude?: ReadonlySet<string>) => T[];

// Index only the portion of the directory that was actually searched. For
// common names and an empty query, stop after one page plus the More sentinel.
export function createSearch<T extends { id: string }>(
  items: readonly T[],
  label: (item: T) => string,
): Search<T> {
  const keys: string[] = [];
  return (query, limit, exclude) => {
    const words = normalize(query.trim()).split(/\s+/).filter(Boolean);
    const matches: T[] = [];
    for (let i = 0; i < items.length && matches.length < limit; i++) {
      const item = items[i];
      if (exclude?.has(item.id)) continue;
      if (words.length) {
        const key = keys[i] ??= normalize(label(item));
        if (!words.every(word => key.includes(word))) continue;
      }
      matches.push(item);
    }
    return matches;
  };
}

type SearchPerson = Pick<TreePerson, 'id' | 'firstName' | 'lastName' | 'birthDate'>;
export function year(person: Pick<TreePerson, 'birthDate'>) {
  return person.birthDate?.match(/\b\d{4}\b/)?.[0] ?? '';
}

// The Finder and person picker share immutable arrays from Apollo. A new
// query result after an edit automatically starts a fresh index.
const indexes = new WeakMap<readonly SearchPerson[], Search<SearchPerson>>();
export function personSearch<T extends SearchPerson>(persons: readonly T[]): Search<T> {
  let search = indexes.get(persons);
  if (!search) {
    search = createSearch(persons, p => [p.firstName, p.lastName, year(p)].join(' '));
    indexes.set(persons, search);
  }
  return search as Search<T>;
}

type Groups = Map<string, TreeUnion[]>;
function indexFamilies(unions: TreeUnion[]) {
  const partner: Groups = new Map();
  const child: Groups = new Map();
  const order = new Map<TreeUnion, number>();
  const add = (map: Groups, id: string, union: TreeUnion) => {
    const existing = map.get(id);
    if (existing) existing.push(union);
    else map.set(id, [union]);
  };
  unions.forEach((union, i) => {
    order.set(union, i);
    for (const id of union.partnerIds) add(partner, id, union);
    for (const id of union.childIds) add(child, id, union);
  });
  return {
    // Child-only groups are valid in Family but cannot supply a Fan branch.
    partnerGroups: (id: string) => partner.get(id) ?? [],
    parentGroups: (id: string) => (child.get(id) ?? []).filter(u => u.partnerIds.length),
    forPerson(id: string) {
      const own = partner.get(id) ?? [];
      const origin = child.get(id) ?? [];
      const parentIds = new Set(origin.flatMap(u => u.partnerIds));
      const groups = new Set(origin);
      for (const parent of parentIds)
        for (const u of partner.get(parent) ?? []) groups.add(u);
      // Include half-siblings in their original order across all parent groups.
      const related = [...groups].sort((a, b) => order.get(a)! - order.get(b)!);
      const siblings = new Set(related.flatMap(u => u.childIds));
      siblings.delete(id);
      return { own, origin, parentIds, siblings };
    },
  };
}

export type FamilyIndex = ReturnType<typeof indexFamilies>;

// Preserve first-in-tree tie breaking and the cycle guard without recursing
// on the browser stack for deep imports.
function deepest(persons: TreePerson[], families: FamilyIndex) {
  const depth = new Map<string, number>();
  const start = (id: string) => {
    depth.set(id, 0);
    return { id, parents: families.parentGroups(id).flatMap(u => u.partnerIds), next: 0, value: 0 };
  };
  let best: string | null = null;
  let max = -1;
  for (const { id } of persons) {
    if (!depth.has(id)) {
      const stack = [start(id)];
      while (stack.length) {
        const current = stack[stack.length - 1];
        if (current.next === current.parents.length) {
          depth.set(current.id, current.value);
          stack.pop();
          continue;
        }
        const parent = current.parents[current.next];
        const value = depth.get(parent);
        if (value === undefined) stack.push(start(parent));
        else {
          current.value = Math.max(current.value, value + 1);
          current.next++;
        }
      }
    }
    const value = depth.get(id)!;
    if (value > max) {
      best = id;
      max = value;
    }
  }
  return best;
}

type Relationships = Map<string, Kinship>;
export function useRelationships(persons: TreePerson[], unions: TreeUnion[], selfId: string | null) {
  const job = useMemo(() => selfId && persons.length >= 500
    ? { key: Symbol(), selfId, persons, unions }
    : null, [selfId, persons, unions]);
  const direct = useMemo(() => selfId && !job
    ? computeKinships(selfId, persons, unions)
    : null, [selfId, persons, unions, job]);
  // Match completions to this revision without holding on to entire previous
  // directory snapshots after edits or a change of self link.
  const [finished, setFinished] = useState<{ key: symbol; result: Relationships }>();
  useEffect(() => {
    if (!job) return;
    let worker: Worker | undefined;
    let active = true;
    const stop = () => {
      if (!active) return;
      active = false;
      worker?.terminate();
    };
    const finish = (result: Relationships) => {
      if (!active) return;
      stop();
      setFinished({ key: job.key, result });
    };
    const fallback = () => {
      if (active) finish(computeKinships(job.selfId, job.persons, job.unions));
    };
    try {
      worker = new Worker(new URL('./kinship.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (event: MessageEvent<Relationships>) => finish(event.data);
      worker.onerror = event => {
        event.preventDefault();
        fallback();
      };
      worker.onmessageerror = fallback;
      // Only the relationship graph is needed, never names, dates or media.
      worker.postMessage({
        selfId: job.selfId,
        persons: job.persons.map(({ id }) => ({ id })),
        unions: job.unions.map(({ partnerIds, childIds }) => ({ partnerIds, childIds })),
      });
    } catch {
      fallback();
    }
    return stop;
  }, [job]);
  return job && finished?.key === job.key ? finished.result : direct;
}

export function useDirectory(persons: TreePerson[], unions: TreeUnion[], selfId: string | null, lang: Lang) {
  const people = useMemo(() => new Map(persons.map(p => [p.id, p])), [persons]);
  const families = useMemo(() => indexFamilies(unions), [unions]);
  const linked = selfId && people.has(selfId) ? selfId : null;
  const deepestId = useMemo(() => linked ? null : deepest(persons, families), [linked, persons, families]);
  const relationships = useRelationships(persons, unions, linked);
  const kinship = useMemo(() => {
    // Localize only the cards that are actually visible. Keep the owner's
    // own card and heading layout stable while the worker is running.
    const relations = relationships ?? new Map<string, Kinship>(linked ? [[linked, { kind: 'self' }]] : []);
    const labels = new Map<string, string>();
    return {
      size: relations.size,
      get(id: string) {
        const relation = relations.get(id);
        if (!relation) return undefined;
        if (!labels.has(id)) labels.set(id, kinshipLabel(relation, people.get(id)?.sex, lang));
        return labels.get(id);
      },
    };
  }, [relationships, linked, lang, people]);
  return { people, families, deepestId, kinship, linked, relationships, persons, unions, findPeople: personSearch(persons) };
}
