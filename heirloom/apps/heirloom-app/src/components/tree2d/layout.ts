// Modified 2026-12-28 for the family browser. AGPL-3.0-only.
// 2D generational layout of a family graph, in pixel coordinates.
// Ancestors sit at the top, descendants flow downward. The layout is fully
// automatic and deterministic. Partners share a row whenever the recorded
// relationships permit it. Only identifiers are needed in the worker.

import type { Sex } from '../../generated/graphql';

export interface TreePerson {
  id: string;
  firstName: string | null;
  lastName: string | null;
  sex: Sex;
  // Card extras (optional so callers can omit them)
  photoMediaId?: string | null;
  birthDate?: string | null;
  deceased?: boolean | null;
}

export interface TreeUnion {
  id: string;
  partnerIds: string[];
  childIds: string[];
  // Link styling: union type and whether it's dissolved (divorce/annulment)
  type?: 'MARRIAGE' | 'CIVIL_UNION' | 'PARTNERSHIP' | 'UNKNOWN' | null;
  dissolved?: boolean | null;
  // Verbatim start date (marriage / getting together), for the small label
  date?: string | null;
}

type Node = Pick<TreePerson, 'id'>;

export interface PersonBox {
  person: Node;
  x: number; // top-left
  y: number;
  w: number;
  h: number;
}

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface TreeLayout {
  boxes: PersonBox[];
  width: number;
  height: number;
  bounds: Bounds;
}

export const CARD_W = 124;
export const CARD_H = 194;
export const GAP_X = 56;
export const GEN_GAP = 80;
const PAD = 80;

// Order one generation left-to-right. Partners/remarriage stay adjacent as a
// chain (A – P – B), and the chains are then sorted by `keyOf` — a barycenter of
// each group's parent positions in the generation above — so a family's
// descendants stay under it and parent→child links stop crossing.
function orderGeneration(
  members: Node[],
  unions: TreeUnion[],
  keyOf: (id: string) => number,
): Node[] {
  const ids = new Set(members.map((m) => m.id));
  const byId = new Map(members.map((m) => [m.id, m]));
  const partners = new Map<string, Set<string>>();
  const add = (a: string, b: string) => {
    if (!partners.has(a)) partners.set(a, new Set());
    partners.get(a)!.add(b);
  };
  for (const union of unions) {
    const here = union.partnerIds.filter((id) => ids.has(id));
    for (const a of here) for (const b of here) if (a !== b) add(a, b);
  }
  const degree = (id: string) => partners.get(id)?.size ?? 0;

  const norm = (id: string) => {
    const k = keyOf(id);
    return Number.isNaN(k) ? Number.POSITIVE_INFINITY : k;
  };

  // Build one partner-chain starting from `start`, always stepping to the
  // remaining partner with the lowest key so the chain reads left-to-right.
  const visited = new Set<string>();
  const chainFrom = (start: string): Node[] => {
    const chain: Node[] = [];
    let cur: string | undefined = start;
    while (cur && !visited.has(cur)) {
      visited.add(cur);
      chain.push(byId.get(cur)!);
      cur = [...(partners.get(cur) ?? [])]
        .filter((p) => !visited.has(p))
        .sort((a, b) => norm(a) - norm(b) || degree(a) - degree(b))[0];
    }
    return chain;
  };

  // A group sits at the mean key of its keyed members (married-in members have
  // no parents → no key, and don't drag the group off its blood-relatives).
  const groupKey = (group: Node[]): number => {
    const ks = group.map((p) => keyOf(p.id)).filter((k) => !Number.isNaN(k));
    if (!ks.length) return Number.POSITIVE_INFINITY;
    return ks.reduce((s, k) => s + k, 0) / ks.length;
  };

  // Seed chains from the lowest-DEGREE endpoints first (leaves before hubs), so
  // a person with several spouses keeps ALL of them adjacent — starting on the
  // hub would capture only one wing and orphan the other spouse. Lower key
  // breaks ties so chains read left→right.
  const seeds = [...members].sort(
    (a, b) => degree(a.id) - degree(b.id) || norm(a.id) - norm(b.id),
  );
  const groups: Node[][] = [];
  for (const m of seeds) {
    if (!visited.has(m.id)) groups.push(chainFrom(m.id));
  }
  // Place groups left→right by the barycenter of their parents above.
  return groups.map(group => ({ group, key: groupKey(group) }))
    .sort((a, b) => a.key - b.key).flatMap(entry => entry.group);
}

export function layoutTree(
  persons: Node[],
  unions: TreeUnion[],
  alignPartners: boolean | 'all' = 'all',
): TreeLayout {
  // Persons that appear as a child of some union have ancestry in the tree.
  const hasParents = new Set<string>();
  const parentsOf = new Map<string, string[]>();
  for (const union of unions) {
    for (const childId of union.childIds) {
      hasParents.add(childId);
      const list = parentsOf.get(childId) ?? [];
      list.push(...union.partnerIds);
      parentsOf.set(childId, list);
    }
  }

  // Try whole households first: ancestors of a partner may be shallower by
  // several generations. Use the original, less restrictive grouping if
  // partners in different generations would make a cycle.
  const representative = new Map(persons.map(p => [p.id, p.id]));
  function group(id: string) {
    let root = id;
    while (representative.has(root) && representative.get(root) !== root)
      root = representative.get(root)!;
    if (root !== id) representative.set(id, root);
    return root;
  }
  if (alignPartners) for (const { partnerIds } of unions) {
    const free = partnerIds.filter(id => (alignPartners === 'all' || !hasParents.has(id)) && representative.has(id));
    for (let i = 1; i < free.length; i++) representative.set(group(free[i]), group(free[0]));
  }
  const rows = new Map(persons.map(p => [group(p.id), 0]));
  const incoming = new Map(rows);
  const outgoing = new Map<string, { id: string; distance: number }[]>();
  function link(from: string, to: string, distance: number) {
    const parent = group(from);
    const id = group(to);
    if (!rows.has(parent) || !rows.has(id)) return;
    const list = outgoing.get(parent) ?? [];
    list.push({ id, distance });
    outgoing.set(parent, list);
    incoming.set(id, incoming.get(id)! + 1);
  }
  for (const [child, parents] of parentsOf)
    for (const parent of parents) link(parent, child, 1);
  if (alignPartners === true) for (const { partnerIds } of unions) {
    const aligned = partnerIds.find(id => !hasParents.has(id) && representative.has(id));
    if (aligned) {
      for (const id of partnerIds) if (hasParents.has(id)) link(id, aligned, 0);
    }
  }
  const queue = [...rows.keys()].filter(id => !incoming.get(id));
  for (let i = 0; i < queue.length; i++) {
    const parent = queue[i];
    for (const { id, distance } of outgoing.get(parent) ?? []) {
      rows.set(id, Math.max(rows.get(id)!, rows.get(parent)! + distance));
      incoming.set(id, incoming.get(id)! - 1);
      if (!incoming.get(id)) queue.push(id);
    }
  }
  if (queue.length !== rows.size) {
    // A partner can have another union with a relative in a different
    // generation. Drop that cosmetic constraint before rejecting a cycle.
    if (alignPartners === 'all') return layoutTree(persons, unions, true);
    if (alignPartners) return layoutTree(persons, unions, false);
    throw new Error('Inconsistent ancestry');
  }
  if (alignPartners === 'all') {
    // A child at the end of a shallow branch can move with their siblings.
    // First align households with the earliest child who has descendants.
    // Then move terminal children down with their parents, keeping every
    // child below all recorded parent groups.
    for (let i = queue.length - 1; i >= 0; i--) {
      const children = outgoing.get(queue[i]);
      if (!children?.length) continue;
      let first = Infinity, last = 0;
      for (const child of children) {
        const row = rows.get(child.id)!;
        if (outgoing.has(child.id)) first = Math.min(first, row);
        last = Math.max(last, row);
      }
      rows.set(queue[i], Math.min(first, last) - 1);
    }
    for (const id of queue) {
      for (const child of outgoing.get(id) ?? [])
        rows.set(child.id, Math.max(rows.get(child.id)!, rows.get(id)! + 1));
    }
  }
  const generation = new Map(persons.map(p => [p.id, rows.get(group(p.id))!]));

  const byGeneration = new Map<number, Node[]>();
  for (const person of persons) {
    const gen = generation.get(person.id) ?? 0;
    const row = byGeneration.get(gen) ?? [];
    row.push(person);
    byGeneration.set(gen, row);
  }

  // Order generations top-down: each generation is sorted by the barycenter of
  // its parents' positions in the generation just placed above it, so children
  // line up under their parents and family branches don't cross.
  const orderedByGen = new Map<number, Node[]>();
  const indexInGen = new Map<string, number>();
  const personIndex = new Map(persons.map((p, i) => [p.id, i]));
  const byRow = new Map<number, TreeUnion[]>();
  for (const union of unions) {
    for (const gen of new Set(union.partnerIds.map(id => generation.get(id)))) {
      if (gen === undefined) continue;
      const list = byRow.get(gen) ?? [];
      list.push(union);
      byRow.set(gen, list);
    }
  }
  const sortedGens = [...byGeneration.keys()].sort((a, b) => a - b);
  for (const gen of sortedGens) {
    const members = byGeneration.get(gen) ?? [];
    const keyOf =
      gen === sortedGens[0]
        ? (id: string) => personIndex.get(id) ?? -1
        : (id: string) => {
            const placed = (parentsOf.get(id) ?? []).filter((pid) =>
              indexInGen.has(pid),
            );
            if (!placed.length) return Number.NaN;
            return (
              placed.reduce((s, pid) => s + (indexInGen.get(pid) ?? 0), 0) /
              placed.length
            );
          };
    const ordered = orderGeneration(members, byRow.get(gen) ?? [], keyOf);
    orderedByGen.set(gen, ordered);
    ordered.forEach((p, i) => indexInGen.set(p.id, i));
  }

  // X-coordinates by iterative barycenter: pull each node toward the mean of its
  // parents (top-down) then its children (bottom-up), re-packing each generation
  // to keep the crossing-minimising order and a one-card minimum gap. This
  // centres parents over their children instead of using a rigid grid.
  const SPACING = CARD_W + GAP_X;
  const childrenByParent = new Map<string, string[]>();
  for (const [childId, ps] of parentsOf) {
    for (const parentId of ps) {
      const list = childrenByParent.get(parentId) ?? [];
      list.push(childId);
      childrenByParent.set(parentId, list);
    }
  }

  const xById = new Map<string, number>();
  for (const gen of sortedGens) {
    (orderedByGen.get(gen) ?? []).forEach((p, i) =>
      xById.set(p.id, i * SPACING),
    );
  }
  const meanX = (ids: string[]): number | undefined => {
    const xs = ids
      .map((id) => xById.get(id))
      .filter((x): x is number => x !== undefined);
    return xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : undefined;
  };
  // Place a generation in its fixed order with a one-card minimum gap while
  // staying as close as possible (least squares) to each node's desired x, so a
  // couple/sibling block centres on its barycentre instead of drifting right.
  // Pool-adjacent-violators on y = x - i*SPACING (non-decreasing y ⇔ gap ≥ S).
  const place = (members: Node[]) => {
    const n = members.length;
    if (n === 0) return;
    const stack: { val: number; wt: number; len: number }[] = [];
    for (let i = 0; i < n; i++) {
      let val = (xById.get(members[i].id) ?? 0) - i * SPACING;
      let wt = 1;
      let len = 1;
      while (stack.length && stack[stack.length - 1].val >= val) {
        const top = stack.pop() as { val: number; wt: number; len: number };
        const total = top.wt + wt;
        val = (top.val * top.wt + val * wt) / total;
        wt = total;
        len = top.len + len;
      }
      stack.push({ val, wt, len });
    }
    let i = 0;
    for (const block of stack) {
      for (let k = 0; k < block.len; k++, i++) {
        xById.set(members[i].id, block.val + i * SPACING);
      }
    }
  };

  for (let pass = 0; pass < 8; pass++) {
    const down = pass % 2 === 0;
    const gens = down ? sortedGens : [...sortedGens].reverse();
    for (const gen of gens) {
      const members = orderedByGen.get(gen) ?? [];
      for (const person of members) {
        const desired = meanX(
          down
            ? (parentsOf.get(person.id) ?? [])
            : (childrenByParent.get(person.id) ?? []),
        );
        if (desired !== undefined) xById.set(person.id, desired);
      }
      place(members);
    }
  }

  const xs = [...xById.values()];
  const shift = PAD - (xs.length ? Math.min(...xs) : 0);

  const boxes: PersonBox[] = [];
  for (const gen of sortedGens) {
    const autoY = PAD + gen * (CARD_H + GEN_GAP);
    for (const person of orderedByGen.get(gen) ?? []) {
      boxes.push({
        person,
        x: (xById.get(person.id) ?? 0) + shift,
        y: autoY,
        w: CARD_W,
        h: CARD_H,
      });
    }
  }

  const bounds: Bounds =
    boxes.length === 0
      ? { minX: 0, minY: 0, maxX: PAD * 2, maxY: PAD * 2 }
      : {
          minX: Math.min(...boxes.map((b) => b.x)) - PAD,
          minY: Math.min(...boxes.map((b) => b.y)) - PAD,
          maxX: Math.max(...boxes.map((b) => b.x + b.w)) + PAD,
          maxY: Math.max(...boxes.map((b) => b.y + b.h)) + PAD,
        };

  return {
    boxes,
    width: bounds.maxX,
    height: bounds.maxY,
    bounds,
  };
}
