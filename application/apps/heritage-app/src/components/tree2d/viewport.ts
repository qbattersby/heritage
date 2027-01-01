// Family browser, 2026-12-28. AGPL-3.0-only.
import { useEffect, useMemo, useState } from 'react';
import { CARD_H, CARD_W, type Bounds, type TreePerson, type TreeUnion } from './layout';
import { calculate, DETAIL, traceFamily, type Geometry } from './scene';

export type Camera = {
  x: number; y: number; scale: number;
  // A bookmark can outlive a resize or a branch reflow.
  saved?: { width: number; height: number; fx?: number; fy?: number; sy: number };
};
export type Size = { width: number; height: number };
export type Frame = Camera & Size & { pad: number; sy: number };
export { DETAIL };

export type Scene = Geometry & {
  byId: Map<string, number>;
  rows: { y: number; start: number; end: number }[];
};
const cache = new WeakMap<TreePerson[], { unions: TreeUnion[]; key: string; reveal: string | null; scene: Scene }>();

function indexScene(geometry: Geometry, persons: TreePerson[]): Scene {
  const { cards } = geometry;
  const byId = new Map<string, number>();
  const rows: Scene['rows'] = [];
  for (let i = 0; i < cards.length; i += 3) {
    byId.set(persons[cards[i]].id, i);
    const y = cards[i + 2];
    if (rows.at(-1)?.y !== y) rows.push({ y, start: i, end: i });
    rows[rows.length - 1].end = i + 3;
  }
  return { ...geometry, byId, rows };
}

// One entry per immutable directory, reclaimed with the tree. No relayout on
// pan, profile preview, or finding a person when all branches are expanded.
export function useScene(persons: TreePerson[], unions: TreeUnion[], collapsed: Set<string>, reveal: string | null) {
  const [attempt, retry] = useState(0);
  const input = useMemo(() => ({
    persons, unions, collapsed, reveal, key: JSON.stringify([...collapsed]),
  }), [persons, unions, collapsed, reveal, attempt]);
  const [result, setResult] = useState<{ input: typeof input; scene: Scene | null }>();
  const cached = cache.get(persons);
  const hit = cached?.unions === unions && cached.key === input.key &&
    (cached.reveal === reveal || (!cached.scene.revealed && (!reveal || cached.scene.byId.has(reveal))))
    ? cached.scene : undefined;
  useEffect(() => {
    if (hit) return;
    let worker: Worker | undefined;
    let active = true;
    const graph = {
      ids: persons.map(p => p.id),
      unions: unions.map(({ id, partnerIds, childIds, type, dissolved }) => ({ id, partnerIds, childIds, type, dissolved })),
      collapsed, reveal,
    };
    const done = (data: Geometry | null) => {
      if (!active) return;
      active = false;
      worker?.terminate();
      const scene = data && indexScene(data, persons);
      if (scene) cache.set(persons, { unions, key: input.key, reveal, scene });
      setResult({ input, scene });
    };
    const fallback = () => {
      if (!active) return;
      try { done(calculate(graph)); } catch { done(null); }
    };
    if (persons.length < 400 || typeof Worker === 'undefined') {
      fallback();
      return;
    }
    try {
      worker = new Worker(new URL('./layout.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = event => done(event.data);
      worker.onerror = event => { event.preventDefault(); fallback(); };
      worker.onmessageerror = fallback;
      worker.postMessage(graph);
    } catch { fallback(); }
    return () => { active = false; worker?.terminate(); };
  }, [input, hit, persons, unions, collapsed, reveal]);
  return {
    scene: hit ?? (result?.input === input ? result.scene : undefined),
    retry: () => retry(n => n + 1),
  };
}

// Extra row spacing in the overview keeps an extremely wide family from
// becoming a single horizontal line. Detail is always at its natural ratio.
export function verticalScale(scale: number, size: Size, bounds: Bounds) {
  return Math.max(scale, Math.min(.14, (size.height - (size.height < 205 ? 86 : 132)) / (bounds.maxY - bounds.minY)));
}
// Width of the vertical toolbar including its margin. At smaller sizes
// the controls move below the chart and use no horizontal space.
export const railInset = (size: Size) => size.width >= 850 && size.height >= 440 ? 72 : 0;
export function fitScale(size: Size, bounds: Bounds) {
  return Math.max(0.000001, Math.min(1.1, (size.width - railInset(size) - 40) / (bounds.maxX - bounds.minX),
    (size.height - (size.height < 205 ? 86 : 132)) / (bounds.maxY - bounds.minY)));
}

export function windowCards(scene: Scene, left: number, top: number, right: number, bottom: number) {
  const found: number[] = [];
  for (const row of scene.rows) {
    if (row.y > bottom) break;
    if (row.y + CARD_H < top) continue;
    let lo = row.start, hi = row.end;
    while (lo < hi) {
      const mid = lo + Math.floor((hi - lo) / 6) * 3;
      if (scene.cards[mid + 1] + CARD_W < left) lo = mid + 3;
      else hi = mid;
    }
    for (let i = lo; i < row.end && scene.cards[i + 1] <= right; i += 3) found.push(i);
  }
  return found;
}

export function visibleItems(scene: Scene, frame: Frame) {
  const { scale, sy, pad, width, height, x, y } = frame;
  const left = (-pad - x) / scale, right = (width + pad - x) / scale;
  const top = (-pad - y) / sy, bottom = (height + pad - y) / sy;
  const cards = windowCards(scene, left, top, right, bottom);
  const anchors: number[] = [];
  if (scale >= DETAIL) {
    const points = scene.anchors;
    const reach = 66 / scale;
    for (let i = 0; i < points.length; i += 4) {
      if (points[i+1] >= left - reach && points[i+1] <= right + reach &&
          points[i+2] >= top - reach && points[i+2] <= bottom + reach) anchors.push(i);
    }
  }
  return { cards, anchors, left, top };
}

// A tiny SVG layer tracks the same oversized, translated frame as the
// canvas. Moving from one card to another never repaints the whole tree.
export function familyPaths(scene: Scene, frame: Frame, personId?: string | null) {
  const card = personId ? scene.byId.get(personId) : undefined;
  if (card === undefined || frame.scale < DETAIL) return null;
  const { width, height, pad, scale, sy } = frame;
  const left = frame.x + pad, top = frame.y + pad;
  const low = [(-left-8)/scale, (-top-8)/sy];
  const high = [(width + 2*pad - left + 8)/scale, (height + 2*pad - top + 8)/sy];
  const point = (x: number, y: number) => Math.round((x*scale + left)*100)/100 + ' ' + Math.round((y*sy + top)*100)/100;
  const paths = ['', ''];
  const dash = (kind: number) => kind === 2 || kind === 4 ? 1 : 0;
  traceFamily(scene, scene.cards[card], low, high, (kind, x1, y1, x2, y2) => {
    paths[dash(kind)] += 'M' + point(x1, y1) + 'L' + point(x2, y2);
  }, (kind, x, y, dx, dy) => {
    paths[dash(kind)] += 'M' + point(x + dx, y) + 'Q' + point(x, y) + ' ' + point(x, y + dy);
  });
  return paths[0] || paths[1] ? { solid: paths[0], dashed: paths[1] } : null;
}

// The canvas is sized to the screen plus a short runway in each direction.
// Clip the segments, not just their endpoints: a line can cross the entire
// screen with both people outside it.
export function draw(canvas: HTMLCanvasElement, scene: Scene, frame: Frame, items: number[],
  focus: string | null, selected: Set<string>, people: TreePerson[]) {
  const { x, y, scale, sy, pad } = frame;
  const w = frame.width + 2 * pad, h = frame.height + 2 * pad;
  const ratio = Math.min(devicePixelRatio || 1, 2, 4096 / w, 4096 / h, Math.sqrt(8e6 / (w*h)));
  const cw = Math.round(w * ratio), ch = Math.round(h * ratio);
  if (canvas.width !== cw) canvas.width = cw;
  if (canvas.height !== ch) canvas.height = ch;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(cw / w, 0, 0, ch / h, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const style = getComputedStyle(canvas);
  const teal = style.getPropertyValue('--teal').trim();
  const muted = style.getPropertyValue('--muted').trim();
  const marriage = style.getPropertyValue('--marriage').trim();
  const edge = style.getPropertyValue('--node').trim();
  const left = x + pad, top = y + pad;
  const overview = scale < DETAIL;
  ctx.lineCap = 'round';
  scene.lines.forEach((line, kind) => {
    if (!line.length || (kind === 5 && overview)) return;
    ctx.strokeStyle = kind === 1 || kind === 2 ? marriage : kind >= 3 ? muted : edge;
    ctx.globalAlpha = overview ? .48 : kind === 5 ? 1 : .8;
    ctx.lineWidth = Math.max(.65, (kind === 1 || kind === 2 ? 2.5 : 2) * scale);
    ctx.setLineDash((kind === 2 || kind === 4) && !overview ? [6*scale, 5*scale] : []);
    ctx.beginPath();
    // A small break at crossings prevents an unrelated branch from
    // reading as another parent. Preserve the actual T joins at both ends.
    const stems = kind === 0 && !overview ? new Path2D() : undefined;
    const columns = stems && new Map<number, { y: number; step: number }[]>();
    for (let i = 0; i < line.length; i += 4) {
      const ax = line[i] * scale + left, bx = line[i+2] * scale + left;
      const ay = line[i+1] * sy + top, by = line[i+3] * sy + top;
      if ((ax < -4 && bx < -4) || (ax > w+4 && bx > w+4) ||
          (ay < -4 && by < -4) || (ay > h+4 && by > h+4)) continue;
      if (stems && columns && ax === bx) {
        const y1 = Math.max(-4, Math.min(ay, by)), y2 = Math.min(h+4, Math.max(ay, by));
        stems.moveTo(ax, y1);
        stems.lineTo(ax, y2);
        const column = columns.get(ax) ?? [];
        column.push({ y: y1, step: 1 }, { y: y2, step: -1 });
        columns.set(ax, column);
        continue;
      }
      ctx.moveTo(Math.max(-4, Math.min(w+4, ax)), Math.max(-4, Math.min(h+4, ay)));
      ctx.lineTo(Math.max(-4, Math.min(w+4, bx)), Math.max(-4, Math.min(h+4, by)));
    }
    const corners = scene.elbows[kind];
    if (corners.length) {
      for (let i = 0; i < corners.length; i += 4) {
        const x = corners[i] * scale + left, y = corners[i + 1] * sy + top;
        if (x < -24 || y < -24 || x > w + 24 || y > h + 24) continue;
        ctx.moveTo(x + corners[i + 2] * scale, y);
        ctx.quadraticCurveTo(x, y, x, y + corners[i + 3] * sy);
      }
    }
    ctx.stroke();
    if (stems && columns?.size) {
      ctx.beginPath();
      for (const [x, ends] of columns) {
        // One parent's stem can continue beyond a sibling bar to the next
        // generation. Keep every real endpoint, including those in the middle.
        let depth = 0, previous = 0;
        ends.sort((a, b) => a.y - b.y);
        for (const { y, step } of ends) {
          if (depth && y - previous > 8 * scale) {
            ctx.moveTo(x, previous + 3 * scale);
            ctx.lineTo(x, y - 3 * scale);
          }
          previous = y;
          depth += step;
        }
      }
      ctx.save();
      ctx.globalCompositeOperation = 'destination-out';
      ctx.lineCap = 'butt';
      ctx.globalAlpha = 1;
      ctx.lineWidth = 9 * scale;
      ctx.stroke();
      ctx.restore();
      ctx.stroke(stems);
    }
  });
  ctx.globalAlpha = 1;
  if (!overview) return;
  const focusIndex = focus ? scene.byId.get(focus) : undefined;
  const cards = scene.cards;
  const width = Math.max(1, CARD_W * scale), height = Math.max(2, CARD_H * sy);
  ctx.fillStyle = muted;
  for (const i of items) {
    if (selected.size) ctx.fillStyle = selected.has(people[cards[i]].id) ? teal : muted;
    ctx.fillRect(cards[i+1]*scale + left, cards[i+2]*sy + top, width, height);
  }
  if (focusIndex !== undefined) {
    ctx.beginPath();
    ctx.fillStyle = teal;
    ctx.strokeStyle = style.getPropertyValue('--panel').trim();
    ctx.lineWidth = 2;
    ctx.setLineDash([]);
    ctx.arc((cards[focusIndex+1]+CARD_W/2)*scale + left, (cards[focusIndex+2]+CARD_H/2)*sy + top, 6, 0, 2*Math.PI);
    ctx.fill();
    ctx.stroke();
  }
}
