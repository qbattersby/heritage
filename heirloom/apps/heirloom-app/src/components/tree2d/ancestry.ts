/* Heirloom Family, 2026-12-27. AGPL-3.0-only. */
import type { FamilyIndex } from './directory';
import type { TreePerson, TreeUnion } from './layout';
import type { FanCamera } from './navigation';
import type { EvidenceAccess } from './research';

export type AncestorProps = {
  people: Map<string, TreePerson>;
  families: FamilyIndex;
  focusId: string;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onFocus: (id: string) => void;
  onGeneration: (n: number) => void;
  dialog: 'list' | 'options' | null;
  setDialog: (value: 'list' | 'options' | null) => void;
  maxGen: number;
  fanCameraRef: { current: FanCamera | null };
  evidence?: EvidenceAccess;
};

// The Ahnentafel number identifies this occurrence, including when someone
// appears on both sides of a tree. It never becomes a person identifier.
export type Ancestor = { slot: number; depth: number; person: TreePerson };

// Estimate a conservative width in em without synchronously measuring
// hundreds of SVG labels on each zoom frame. Allow full-width characters.
const glyphWidth = (c: string) => /[ijlIt f.,]/.test(c) ? .35 :
  /[MW@mw]|[^\u0000-\u024F]/u.test(c) ? 1.06 : /[A-Z]/.test(c) ? .76 : .64;
export const textUnits = (s: string) => Array.from(s).reduce((n, c) => n + glyphWidth(c), 0);
export function shorten(line: string, units: number) {
  if (textUnits(line) <= units) return line;
  let part = '';
  let left = units - glyphWidth('…');
  for (const c of line) {
    left -= glyphWidth(c);
    if (left < 0) break;
    part += c;
  }
  return part.trimEnd() + '…';
}

export function route(slot: number) {
  const path: number[] = [];
  for (let n = slot; n > 0; n = Math.floor(n / 2)) path.unshift(n);
  return path;
}

export function traceAncestors(
  people: Map<string, TreePerson>,
  families: FamilyIndex,
  focusId: string,
  maxGen: number,
  choices: Map<string, string>,
) {
  const slots = new Map<number, Ancestor>();
  const groups = new Map<TreePerson, TreeUnion[]>();
  const counts = new Map<string, number>();
  const root = people.get(focusId);
  let cycle = false;
  let extra = false;
  if (root) slots.set(1, { person: root, slot: 1, depth: 0 });
  // Map iteration visits appended slots in generation order. Never expand
  // outside this window, even for a dense pedigree or a circular import.
  for (const { person, slot, depth } of slots.values()) {
    counts.set(person.id, (counts.get(person.id) ?? 0) + 1);
    if (depth >= maxGen) continue;
    const candidates = families.parentGroups(person.id);
    const group = candidates.find(u => u.id === choices.get(person.id)) ?? candidates[0];
    if (!group) continue;
    if (candidates.length > 1) groups.set(person, candidates);
    const parents = [...new Set(group.partnerIds)].map(id => people.get(id)).filter(p => !!p);
    // Keep established positions where recorded. Neither position asserts
    // biological parentage. A single parent or a same-sex pair is valid.
    const left = parents.find(p => p.sex === 'MALE');
    const right = parents.find(p => p.sex === 'FEMALE');
    const other = parents.filter(p => p !== left && p !== right);
    const pair = [left ?? other.shift(), right ?? other.shift()];
    if (parents.length > 2) extra = true;
    pair.forEach((parent, i) => {
      if (!parent) return;
      if (route(slot).some(n => slots.get(n)?.person.id === parent.id)) {
        cycle = true;
        return;
      }
      const index = 2 * slot + i;
      slots.set(index, { slot: index, person: parent, depth: depth + 1 });
    });
  }
  const rows = Array.from({ length: maxGen + 1 }, () => [] as Ancestor[]);
  for (const entry of slots.values()) rows[entry.depth].push(entry);
  return { slots, rows, groups, counts, cycle, extra };
}
export type AncestorTree = ReturnType<typeof traceAncestors>;

// Use the nearest recorded branch as a name when a grandparent is unknown.
export function lineRoots(tree: AncestorTree) {
  return tree.rows[1].flatMap(parent => {
    const grandparents = tree.rows[2].filter(g => Math.floor(g.slot / 2) === parent.slot);
    return grandparents.length ? grandparents : [parent];
  });
}

export function nextSlot(tree: AncestorTree, current: Ancestor, key: string, horizontal: boolean) {
  const { slot, depth } = current;
  if (key === 'Home') return 1;
  if (key === 'End') return [...tree.slots.keys()].at(-1);
  if (key === (horizontal ? 'ArrowLeft' : 'ArrowDown')) return Math.max(1, Math.floor(slot / 2));
  if (key === (horizontal ? 'ArrowRight' : 'ArrowUp')) {
    return [slot * 2, slot * 2 + 1].find(n => tree.slots.has(n)) ?? slot;
  }
  const forward = key === (horizontal ? 'ArrowDown' : 'ArrowRight');
  if (!forward && key !== (horizontal ? 'ArrowUp' : 'ArrowLeft')) return;
  const row = tree.rows[depth];
  const i = row.findIndex(entry => entry.slot === slot);
  return row[(i + (forward ? 1 : -1) + row.length) % row.length].slot;
}

// Assign a row to each known terminal branch. Its child sits midway between
// the recorded parents. Unknown sections take no space in the pedigree.
export function generationLayout(tree: AncestorTree) {
  const positions = new Map<number, number>();
  let leaves = 0;
  function place(n: number): number {
    const parents = [2 * n, 2 * n + 1].filter(i => tree.slots.has(i)).map(place);
    const row = parents.length ? (parents[0] + parents.at(-1)!) / 2 : leaves++;
    positions.set(n, row);
    return row;
  }
  place(1);
  return { positions, leaves, columns: tree.rows.filter(row => row.length).length };
}

export type ChartSize = { w: number; h: number };
export type ChartGeometry = ReturnType<typeof chartGeometry>;
export function chartGeometry(size: ChartSize, grid: ReturnType<typeof generationLayout>, horizontal: boolean) {
  // A wider arc fills a portrait screen. A shallow fan gives names more
  // room on a landscape phone, where height is the limiting dimension.
  const extra = Math.max(0, Math.min(Math.PI / 3, (1.85 - size.w / Math.max(1, size.h)) * .95));
  const radius = Math.max(1, Math.min((size.w - 16) / 2, (size.h - 18) / (1 + Math.sin(extra))));
  // Column widths and row pitches can compress independently. Scaling both
  // from the last row would hide the parents outside a dense pedigree.
  const width = horizontal ? Math.max(1, Math.min(grid.columns * 260, size.w)) : radius * 2 + 16;
  const rowPitch = width / grid.columns < 170 ? 142 : 104;
  const height = horizontal ? Math.max(1, Math.min(grid.leaves * rowPitch, size.h)) : radius * (1 + Math.sin(extra)) + 18;
  const start = horizontal ? Math.max(1, 85 * grid.columns / width) : 1;
  const maxWidth = horizontal ? grid.columns * 310 : Infinity;
  const maxHeight = horizontal ? Math.min(28000, grid.leaves * 148) : Infinity;
  return {
    width, height, extra, radius, start, maxWidth, maxHeight,
    // A short landscape view needs more than 12× to read the outer ring.
    maximum: horizontal ? Math.max(maxWidth / width, maxHeight / height) : Math.max(12, 4200 / radius),
    centre: horizontal && start > 1
      ? { x: 0, y: ((grid.positions.get(1) ?? 0) + .5) / grid.leaves }
      : { x: .5, y: .5 },
  };
}
