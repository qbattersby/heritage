// Family browser, 2026-12-28. AGPL-3.0-only.
import { CARD_H, CARD_W, GEN_GAP, layoutTree, type Bounds, type TreeUnion } from './layout';

export const DETAIL = 0.55;
// A junction stays 44 CSS pixels tall at the last zoom step with live controls.
const TARGET = Math.ceil(44 / DETAIL);

export interface Graph {
  ids: string[];
  unions: TreeUnion[];
  collapsed: Set<string>;
  reveal: string | null;
}

// A worker sends back coordinates, never a second copy of the directory.
// Each line group contains [x1,y1,x2,y2] segments with one paint style.
export interface Geometry {
  bounds: Bounds;
  revealed: boolean;
  cards: Float64Array; // [index in ids, x, y], sorted by generation then x
  anchors: Float64Array; // [index in unions, x, y, hidden count]
  branchSide: Int8Array; // per original union: 0 below, -1 left, 1 right
  memberships: Uint32Array; // person offsets followed by visible union indices
  strokes: Uint32Array; // start/end of each union's segments and turns
  crossings: Uint32Array[]; // vertical by x, horizontal by y
  lines: Float64Array[];
  elbows: Float64Array[]; // by paint style, [x, y, signed dx, signed dy]
}

// Branch collapsing: hiding a union's descendants removes its children, their
// own unions' offspring, and every married-in partner along the way (spouses
// with an ancestry of their own stay visible in their blood branch).
function computeVisible(
  persons: {id: string}[],
  unions: TreeUnion[],
  collapsedIds: Set<string>,
  reveal?: string | null,
): {
  persons: {id: string}[];
  unions: TreeUnion[];
  hiddenByUnion: Map<string, number>;
  revealed: boolean;
} {
  const hasParents = new Set(unions.flatMap((u) => u.childIds));
  const unionsByPartner = new Map<string, TreeUnion[]>();
  for (const union of unions) {
    for (const id of union.partnerIds) {
      const list = unionsByPartner.get(id) ?? [];
      list.push(union);
      unionsByPartner.set(id, list);
    }
  }

  const descendantsOf = (start: string[]): Set<string> => {
    const found = new Set<string>();
    const queue = [...start];
    while (queue.length) {
      const id = queue.pop()!;
      if (found.has(id)) continue;
      found.add(id);
      for (const union of unionsByPartner.get(id) ?? []) {
        queue.push(...union.childIds);
        for (const partner of union.partnerIds) {
          if (partner !== id && !hasParents.has(partner)) queue.push(partner);
        }
      }
    }
    return found;
  };

  const hiddenByUnion = new Map<string, number>();
  const hidden = new Set<string>();
  let revealed = false;
  for (const union of unions) {
    if (!collapsedIds.has(union.id) || union.childIds.length === 0) continue;
    const branch = descendantsOf(union.childIds);
    if (reveal && branch.has(reveal)) { revealed = true; continue; }
    hiddenByUnion.set(union.id, branch.size);
    for (const id of branch) hidden.add(id);
  }
  if (hidden.size === 0) return { persons, unions, hiddenByUnion, revealed };

  const visibleUnions = unions.flatMap(union => {
    const partnerIds = union.partnerIds.filter(id => !hidden.has(id));
    const childIds = hiddenByUnion.has(union.id) ? [] : union.childIds.filter(id => !hidden.has(id));
    // A spouse can remain in their own branch after this household is
    // hidden. Do not turn that remnant into a new single-parent junction.
    if (!childIds.length && (!partnerIds.length || (partnerIds.length === 1 && union.partnerIds.length > 1))) return [];
    return [{ ...union, partnerIds, childIds }];
  });
  return {
    persons: persons.filter((p) => !hidden.has(p.id)),
    unions: visibleUnions,
    hiddenByUnion, revealed,
  };
}

type Point = { x: number; y: number };
type Span = { left: number; right: number; lane: number };
type Card = { index: number; x: number; row: number; column: number; stems: number; used: number };
type Row = {
  y: number;
  cards: Card[];
  controls: number[];
  padding: number;
  rails: Span[];
  bars: Span[];
  spacing: number;
};

// Intervals that do not overlap reuse the same line. Reserve extra vertical
// space only for rows that would otherwise merge different relationships.
function reserve(spans: Span[], left: number, right: number) {
  const span = { left: left - 2, right: right + 2, lane: 0 };
  spans.push(span);
  return span;
}

function assignLanes(spans: Span[]) {
  if (spans.length < 2) return spans.length;
  spans.sort((a, b) => a.left - b.left);
  const ends = [...spans].sort((a, b) => a.right - b.right);
  const free: number[] = [];
  let count = 0, next = 0;
  for (const span of spans) {
    while (next < ends.length && ends[next].right <= span.left) free.push(ends[next++].lane);
    span.lane = free.pop() ?? count++;
  }
  return count;
}

const busY = (row: Row, span: Span) => row.y - 16 - row.spacing * span.lane;

// Only exceptional cross-generation links need detours. Take the nearest
// gutter above each intervening card instead of crossing its portrait.
function route(rows: Row[], x: number, start: number, end: number) {
  const turns: { row: Row; span: Span; x: number }[] = [];
  const origin = x;
  for (let i = start; i < end; i++) {
    const row = rows[i];
    let lo = 0, hi = row.cards.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (row.cards[mid].x + CARD_W / 2 + 6 < x) lo = mid + 1;
      else hi = mid;
    }
    const card = row.cards[lo];
    if (!card || card.x - CARD_W / 2 - 6 > x) continue;
    const nx = card.x + (x < card.x ? -1 : 1) * (CARD_W / 2 + 16);
    turns.push({ row, span: reserve(row.bars, Math.min(x, nx), Math.max(x, nx)), x: nx });
    x = nx;
  }
  return { origin, x, turns };
}

function follow(path: ReturnType<typeof route>, y: number, lines: number[], elbows: number[]) {
  let x = path.origin;
  for (const turn of path.turns) {
    const ty = busY(turn.row, turn.span);
    const r = Math.min(9, Math.abs(turn.x - x) / 2);
    const dx = Math.sign(turn.x - x) * r;
    lines.push(x, y, x, ty - r, x + dx, ty, turn.x - dx, ty);
    elbows.push(x, ty, dx, -r, turn.x, ty, -dx, r);
    x = turn.x;
    y = ty + r;
  }
  return { x, y };
}

// Connect vertical stems to a horizontal bar. A rounded end cannot pass
// another stem, including an almost aligned parent or a shared endpoint.
function join(points: Point[], y: number, lines: number[], elbows: number[]) {
  points.sort((a, b) => a.x - b.x);
  const left = points[0].x, right = points[points.length - 1].x;
  const radius = Math.min(9, (right - left) / 2);
  const start = radius && Math.min(radius, points[1].x - left, Math.abs(points[0].y - y));
  const end = radius && Math.min(radius, right - points[points.length - 2].x, Math.abs(points[points.length - 1].y - y));
  if (left !== right) lines.push(left + start, y, right - end, y);
  for (const p of points) {
    const dx = p.x === left ? start : p.x === right ? -end : 0;
    const dy = Math.sign(p.y - y) * Math.abs(dx);
    lines.push(p.x, p.y, p.x, y + dy);
    if (dx) elbows.push(p.x, y, dx, dy);
  }
}

// Partner style, anchor offset, then four [start,end) ranges for partner
// lines, partner elbows, child lines and child elbows in the shared buffers.
const RANGE = 10;

// Index the strokes once, off the interaction path. A crossing may be in
// view even if every person at the ends of both lines is offscreen.
function crossingIndex(lines: number[][]) {
  const refs: number[][] = [[], []];
  // Pack a segment's index and paint group together. Group 5 contains
  // relationship status marks, which are protected separately.
  for (let kind = 0; kind < 5; kind++) {
    const line = lines[kind];
    for (let i = 0; i < line.length; i += 4) {
      const axis = line[i] === line[i + 2] ? 0 : 1;
      refs[axis].push(i / 4 * lines.length + kind);
    }
  }
  return refs.map((entries, axis) => {
    const at = (ref: number) => lines[ref % lines.length][4 * Math.floor(ref / lines.length) + axis];
    return new Uint32Array(entries.sort((a, b) => at(a) - at(b)));
  });
}

export function calculate(graph: Graph): Geometry {
  const { ids, unions, collapsed, reveal } = graph;
  const people = ids.map(id => ({ id }));
  const visible = collapsed.size ? computeVisible(people, unions, collapsed, reveal)
    : { persons: people, unions, revealed: false, hiddenByUnion: new Map<string, number>() };
  const { boxes, bounds } = layoutTree(visible.persons, visible.unions);
  const index = new Map(ids.map((id, i) => [id, i]));
  const unionIndex = new Map(unions.map((u, i) => [u.id, i]));
  const rows: Row[] = [];
  const byId = new Map<string, Card>();
  for (const box of boxes) {
    if (rows.at(-1)?.y !== box.y) rows.push({ y: box.y, cards: [], controls: [], rails: [], bars: [], padding: 0, spacing: 6 });
    const row = rows[rows.length - 1];
    const card = { index: index.get(box.person.id)!, x: box.x + CARD_W / 2,
      row: rows.length - 1, column: row.cards.length, stems: 0, used: 0 };
    byId.set(box.person.id, card);
    row.cards.push(card);
  }

  // Keep the direct gap between immediate neighbours. Repeated unions,
  // single parents and wider groups get separate stems below the cards.
  const claimed = new Set<Card>();
  const lookup = (ids: string[]) => ids.map(id => byId.get(id)).filter((p): p is Card => !!p);
  const connections = visible.unions.map(union => {
    const parents = lookup(union.partnerIds).sort((a, b) => a.row - b.row || a.x - b.x);
    const [a, b] = parents;
    const direct = parents.length === 2 && a.row === b.row && b.column === a.column + 1 && !claimed.has(a);
    if (direct) claimed.add(a);
    else for (const card of parents) card.stems++;
    const dashed = union.type === 'CIVIL_UNION' || union.type === 'PARTNERSHIP';
    const kind = union.dissolved ? dashed ? 4 : 3 : dashed ? 2 : 1;
    return { union, parents, direct, kind };
  });

  const branchSide = new Int8Array(unions.length);
  const work = connections.map(({ union, parents, direct, kind }) => {
    const i = unionIndex.get(union.id)!;
    const row = parents.at(-1)?.row ?? -1;
    const paths = direct ? [] : parents.map(card => {
      const offset = card.stems < 2 ? 0 : (card.used++ / (card.stems - 1) - .5) * (CARD_W - 40);
      return route(rows, card.x + offset, card.row + 1, row + 1);
    });
    const left = direct ? parents[0].x : paths.length ? Math.min(...paths.map(p => p.x)) : 0;
    const right = direct ? parents[1].x : paths.length ? Math.max(...paths.map(p => p.x)) : 0;
    const ax = (left + right) / 2;
    let rail: Span | undefined;
    if (parents.length && !direct) {
      const side = parents.length === 1 && ax < parents[0].x ? -1 : 1;
      branchSide[i] = side;
      const branch = unions[i].childIds.length ? ax + side * TARGET : ax;
      rail = reserve(rows[row].rails, Math.min(left, ax - TARGET / 2, branch - TARGET / 2),
        Math.max(right, ax + TARGET / 2, branch + TARGET / 2));
      bounds.minX = Math.min(bounds.minX, rail.left);
      bounds.maxX = Math.max(bounds.maxX, rail.right);
    } else if (direct && unions[i].childIds.length) rows[row].controls.push(ax);

    // A child can have another recorded family a generation further down.
    const groups = new Map<number, Card[]>();
    for (const child of lookup(union.childIds)) {
      const siblings = groups.get(child.row) ?? [];
      siblings.push(child);
      groups.set(child.row, siblings);
    }
    const branches = [...groups].map(([target, children]) => {
      const path = parents.length ? route(rows, ax, row + 1, target) : undefined;
      const xs = children.map(child => child.x);
      if (path) xs.push(path.x);
      const span = reserve(rows[target].bars, Math.min(...xs), Math.max(...xs));
      return { target, children, path, span };
    });
    return { i, kind, row, parents, direct, paths, ax, rail, branches };
  });

  const cards = new Float64Array(boxes.length * 3);
  let offset = 0, position = 0;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const rails = assignLanes(row.rails);
    const below = rows[i + 1];
    const bars = below ? assignLanes(below.bars) : 0;
    // Leave a full elbow between neighbouring branches where space allows.
    if (below) below.spacing = bars <= 4 ? 15 : 6;
    // Keep the stacked +/- above from touching a side-by-side pair below.
    row.controls.sort((a, b) => a - b);
    let next = 0;
    for (const rail of row.rails) {
      if (rail.lane) continue;
      while (next < row.controls.length && row.controls[next] + TARGET / 2 <= rail.left) next++;
      if (next < row.controls.length && row.controls[next] - TARGET / 2 < rail.right) {
        row.padding = Math.max(0, 1.5 * TARGET - CARD_H / 2);
        break;
      }
    }
    row.y += offset;
    for (const card of row.cards) {
      cards[position++] = card.index;
      cards[position++] = card.x - CARD_W / 2;
      cards[position++] = row.y;
    }
    const controls = row.padding + rails * TARGET;
    const last = rails ? controls - TARGET / 2 : 0;
    offset += Math.max(0, controls - GEN_GAP, last + 25 + (bars ? below.spacing * (bars - 1) : 0) - GEN_GAP);
  }
  bounds.maxY += offset;

  const anchors: number[] = [];
  const family = new Array<number[] | undefined>(ids.length);
  const strokes = new Uint32Array(unions.length * RANGE);
  let count = 0;
  const add = (card: Card, i: number) => {
    (family[card.index] ??= []).push(i);
    count++;
  };
  const lines: number[][] = [[], [], [], [], [], []];
  const elbows: number[][] = lines.map(() => []);
  for (const { i, kind, row, parents, direct, paths, ax, rail, branches } of work) {
    const base = i * RANGE;
    strokes[base] = kind;
    strokes[base + 1] = anchors.length;
    strokes[base + 2] = lines[kind].length;
    strokes[base + 4] = elbows[kind].length;
    strokes[base + 6] = lines[0].length;
    strokes[base + 8] = elbows[0].length;
    let ay = 0;
    if (parents.length) {
      if (parents.length > 1 || branches.length) for (const parent of parents) add(parent, i);
      const base = rows[row];
      if (direct) {
        ay = base.y + CARD_H / 2;
        lines[kind].push(parents[0].x + CARD_W / 2, ay, parents[1].x - CARD_W / 2, ay);
      } else {
        ay = base.y + CARD_H + base.padding + (rail!.lane + .5) * TARGET;
        const stems = paths.map((path, n) => follow(path, rows[parents[n].row].y + CARD_H, lines[kind], elbows[kind]));
        join(stems, ay, lines[kind], elbows[kind]);
      }
      anchors.push(i, ax, ay, visible.hiddenByUnion.get(unions[i].id) ?? 0);
      if (unions[i].dissolved) lines[5].push(ax-7, ay+6, ax-1, ay-6, ax+1, ay+6, ax+7, ay-6);
    }
    for (const { target, children, path, span } of branches) {
      if (parents.length) for (const child of children) add(child, i);
      const points = children.map(child => ({ x: child.x, y: rows[target].y }));
      if (path) points.push(follow(path, ay, lines[0], elbows[0]));
      if (points.length > 1) join(points, busY(rows[target], span), lines[0], elbows[0]);
    }
    strokes[base + 3] = lines[kind].length;
    strokes[base + 5] = elbows[kind].length;
    strokes[base + 7] = lines[0].length;
    strokes[base + 9] = elbows[0].length;
  }
  const memberships = new Uint32Array(ids.length + 1 + count);
  let start = ids.length + 1;
  for (let i = 0; i < family.length; i++) {
    memberships[i] = start;
    const entries = family[i];
    if (entries) {
      memberships.set(entries, start);
      start += entries.length;
    }
  }
  memberships[ids.length] = start;
  return { cards, bounds, branchSide, memberships, strokes, crossings: crossingIndex(lines),
    anchors: new Float64Array(anchors), revealed: visible.revealed,
    elbows: elbows.map(list => new Float64Array(list)), lines: lines.map(list => new Float64Array(list)) };
}

// Emit just the visible portions of this person's recorded households.
// The base drawing remains untouched. A narrow gap in the accent preserves
// unrelated crossing branches and the marks for a dissolved relationship.
export function traceFamily(scene: Geometry, person: number, low: number[], high: number[],
  line: (style: number, x1: number, y1: number, x2: number, y2: number) => void,
  curve: (style: number, x: number, y: number, dx: number, dy: number) => void) {
  const { memberships, strokes, anchors, lines, elbows, crossings } = scene;
  for (let p = memberships[person]; p < memberships[person + 1]; p++) {
    const base = memberships[p] * RANGE;
    const partner = strokes[base], anchor = strokes[base + 1];
    for (const kind of [partner, 0]) {
      const group = base + (kind ? 2 : 6);
      const segments = lines[kind], turns = elbows[kind];
      for (let i = strokes[group]; i < strokes[group + 1]; i += 4) {
        const axis = segments[i] === segments[i + 2] ? 1 : 0;
        const fixed = segments[i + 1 - axis];
        if (fixed < low[1-axis] || fixed > high[1-axis]) continue;
        const a = segments[i + axis], b = segments[i + 2 + axis];
        let start = Math.max(Math.min(a,b), low[axis]);
        const end = Math.min(Math.max(a,b), high[axis]);
        if (start >= end) continue;
        const refs = crossings[axis];
        const at = (ref: number) => lines[ref % lines.length][4 * Math.floor(ref / lines.length) + axis];
        let lo = 0, hi = refs.length;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if (at(refs[mid]) < start) lo = mid + 1;
          else hi = mid;
        }
        const holes: number[] = [];
        for (let n = lo; n < refs.length; n++) {
          const ref = refs[n], pos = at(ref);
          if (pos > end) break;
          const other = ref % lines.length, j = 4 * Math.floor(ref / lines.length);
          // Child stems already take priority over horizontal sibling bars.
          if (axis === 1 && other === 0 && kind === 0) continue;
          if (other === partner && j >= strokes[base+2] && j < strokes[base+3]) continue;
          if (!other && j >= strokes[base+6] && j < strokes[base+7]) continue;
          const from = lines[other][j + 1 - axis], to = lines[other][j + 3 - axis];
          if (fixed > Math.min(from,to) + 2 && fixed < Math.max(from,to) - 2) holes.push(pos);
        }
        if (kind >= 3 && fixed === anchors[anchor + 2 - axis]) {
          const mark = anchors[anchor + 1 + axis];
          if (mark >= start && mark <= end) holes.push(mark - 4, mark, mark + 4);
        }
        for (const stop of [...holes.sort((a,b) => a-b), end + 5]) {
          if (stop - 5 > start) {
            if (axis) line(kind, fixed, start, fixed, stop - 5);
            else line(kind, start, fixed, stop - 5, fixed);
          }
          start = Math.max(start, stop + 5);
        }
      }
      for (let i = strokes[group + 2]; i < strokes[group + 3]; i += 4) {
        const x = turns[i], y = turns[i+1];
        if (x >= low[0]-10 && x <= high[0]+10 && y >= low[1]-10 && y <= high[1]+10)
          curve(kind, x, y, turns[i+2], turns[i+3]);
      }
    }
  }
}
