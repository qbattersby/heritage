/* Heirloom Family, 2026-12-28. AGPL-3.0-only. */
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../../../lib/i18n';
import type { Basemap, Outline, Point } from './geography';
import type { Group } from './records';

const world = 100000;
const maxScale = 2.2;
type Size = { w: number; h: number };
export type Position = Point & { scale: number };
type Mark = Point & { groups: Group[]; count: number; label?: string; left?: boolean };
type Bounds = [number, number, number, number];
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const minimum = ({ w, h }: Size) => Math.min(w / world, h * 1.4 / world);
const constrain = ({ x, y, scale }: Position, size: Size): Position => ({
  x: clamp(x, 0, world), y: clamp(y, 0, world), scale: clamp(scale, minimum(size), maxScale),
});

function fit(groups: Group[], size: Size): Position {
  const { w, h } = size;
  if (!groups.length) return { x: world / 2, y: world * .42, scale: Math.min(w, h * 1.8) / world };
  let left = world, top = world, right = 0, bottom = 0;
  for (const group of groups) {
    if (!group.match) continue;
    const { x, y } = group.match;
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x);
    bottom = Math.max(bottom, y);
  }
  // Protect the entire 44 px target, including in short landscape windows.
  const lo = h < 236 ? 83 : 29, hi = h < 99 ? 216 : h < 154 ? 168 : 86;
  const above = h >= 236 ? 78 : 29, below = h < 154 ? 29 : 83;
  const scale = Math.min(groups.some(g => g.level === 'country') ? .012 : groups.every(g => g.match?.area) ? .037 : .235,
    Math.max(32, w - lo - hi) / (right - left || 1),
    Math.max(5, h - above - below) / (bottom - top || 1));
  return { x: (left + right) / 2 + (hi - lo) / (2 * scale),
    y: (top + bottom) / 2 + (below - above) / (2 * scale), scale };
}

function screen(point: Point, view: Position, size: Size): Point {
  return { x: (point.x - view.x) * view.scale + size.w / 2, y: (point.y - view.y) * view.scale + size.h / 2 };
}
function zoom(view: Position, size: Size, factor: number, from: Point, to: Point = from): Position {
  const scale = clamp(view.scale * factor, minimum(size), maxScale);
  return {
    x: view.x + (from.x - size.w / 2) / view.scale - (to.x - size.w / 2) / scale,
    y: view.y + (from.y - size.h / 2) / view.scale - (to.y - size.h / 2) / scale,
    scale,
  };
}
const touches = (a: Bounds, b: Bounds) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];

// Input groups are ordered by event count. Largest places anchor the clusters.
// The spatial index keeps drag and pinch work proportional to visible places.
function cluster(groups: Group[], focus: string | null, view: Position, size: Size) {
  const step = 50;
  const grid = new Map<number, Mark>();
  const marks: Mark[] = [];
  const boxes: Bounds[] = [];
  const stride = Math.ceil(size.w / step) + 3;
  const pinned = focus && groups.find(g => g.id === focus);
  for (const group of pinned ? [pinned, ...groups.filter(g => g !== pinned)] : groups) {
    if (!group.match) continue;
    const { x, y } = screen(group.match, view, size);
    if (x < 0 || y < 0 || x > size.w || y > size.h) continue;
    const cell = Math.floor(y / step) * stride + Math.floor(x / step);
    let mark: Mark | undefined, nearest = Infinity;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      const nearby = grid.get(cell + a * stride + b);
      if (!nearby || Math.abs(nearby.x - x) >= step || Math.abs(nearby.y - y) >= step) continue;
      // Choose by distance, never by the grid cell under the pointer. Crossing
      // a cell boundary during a pan should leave the event totals unchanged.
      const distance = Math.round(Math.hypot(nearby.x - x, nearby.y - y) * 1000);
      if (distance < nearest || (distance === nearest && mark && nearby.groups[0].place < mark.groups[0].place)) {
        mark = nearby;
        nearest = distance;
      }
    }
    if (!mark) {
      mark = { x, y, groups: [], count: 0 };
      grid.set(cell, mark);
      marks.push(mark);
      boxes.push([x - 24, y - 24, x + 24, y + 24]);
    }
    mark.count += group.entries.length;
    mark.groups.push(group);
  }
  const excluded: Bounds[] = size.h < 154
    ? [[size.w - (size.h < 99 ? 192 : 146), 0, size.w, 54], [size.w - 58, size.h - 55, size.w, size.h]]
    : [[size.w - 66, 0, size.w, 154], [0, size.h - 58, size.w >= 480 && size.h >= 326 ? 308 : 210, size.h]];
  if (size.h >= 236) excluded.push([0, 0, Math.min(size.w - 68, 270), 56]);
  boxes.push(...excluded);
  for (const mark of marks) {
    if (mark.groups.length !== 1) continue;
    const name = mark.groups[0].place.split(',')[0];
    const width = Math.min(158, name.length * 8.8 + 17);
    for (const left of [false, true]) {
      const x = left ? mark.x - 25 - width : mark.x + 25;
      const box: Bounds = [x, mark.y - 15, x + width, mark.y + 15];
      if (x < 4 || box[2] > size.w - 4 || box[1] < 4 || box[3] > size.h - 4 || boxes.some(b => touches(box, b))) continue;
      mark.label = name;
      mark.left = left;
      boxes.push(box);
      break;
    }
  }
  return { marks, boxes };
}

const vectors = new WeakMap<Outline, Path2D>();
function path(outline: Outline) {
  const previous = vectors.get(outline);
  if (previous) return previous;
  const result = new Path2D();
  for (const row of outline[4]) {
    let x = row[0], y = row[1];
    result.moveTo(x, y);
    for (let i = 2; i < row.length; i += 2) result.lineTo(x += row[i], y += row[i + 1]);
  }
  vectors.set(outline, result);
  return result;
}

function paint(node: HTMLCanvasElement, base: Basemap, view: Position, size: Size, reserved: Bounds[], fr: boolean) {
  const ratio = Math.min(devicePixelRatio || 1, 2);
  const { w, h } = size;
  const { scale } = view;
  const width = Math.round(w * ratio), height = Math.round(h * ratio);
  if (node.width !== width) node.width = width;
  if (node.height !== height) node.height = height;
  const context = node.getContext('2d');
  if (!context) return;
  const ctx = context;
  const sheet = getComputedStyle(node);
  const color = (key: string) => sheet.getPropertyValue('--atlas-' + key).trim();
  const [land, lines, lakes, captions, rivers] = base;
  const rect: Bounds = [view.x - w / (2 * scale), view.y - h / (2 * scale), view.x + w / (2 * scale), view.y + h / (2 * scale)];
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.save();
  ctx.scale(scale, scale);
  ctx.translate(-rect[0], -rect[1]);
  function layer(shapes: Outline[], fill: string, stroke: string, line: number) {
    ctx.lineWidth = line / scale;
    ctx.lineJoin = 'round';
    ctx.fillStyle = fill || 'transparent';
    ctx.strokeStyle = stroke;
    for (const shape of shapes) {
      if (shape[0] > rect[2] || shape[1] > rect[3] || shape[2] < rect[0] || shape[3] < rect[1] ||
        (shape[2] - shape[0] + shape[3] - shape[1]) * scale < 1.5) continue;
      const outline = path(shape);
      if (fill) ctx.fill(outline, 'evenodd');
      ctx.stroke(outline);
    }
  }
  layer(land, color('land'), color('edge'), .85);
  if (scale > .011) layer(lines, '', color('border'), .75);
  if (scale > .024) layer(rivers, '', color('river'), .85);
  layer(lakes, color('water'), color('edge'), .65);
  ctx.restore();

  const zoomLevel = Math.log2(world * scale / 256);
  const taken = reserved.slice();
  // Approximate distance at the latitude of the centre of the viewport.
  if (w > 335 && h >= 196) {
    const kmPerPixel = 40075 / (world * scale * Math.cosh(Math.PI * (1 - view.y * 2 / world)));
    const magnitude = Math.pow(10, Math.floor(Math.log10(88 * kmPerPixel)));
    const km = magnitude * (88 * kmPerPixel / magnitude >= 5 ? 5 : 88 * kmPerPixel / magnitude >= 2 ? 2 : 1);
    const length = km / kmPerPixel;
    const bar: Bounds = [w - 120, h - 49, w, h];
    if (!taken.some(box => touches(bar, box))) {
      taken.push(bar);
      const label = km < 1 ? Math.round(km * 1000) + ' m' : Math.round(km) + ' km';
      ctx.save();
      ctx.fillStyle = color('land');
      ctx.globalAlpha = .92;
      ctx.beginPath();
      ctx.roundRect(w - 114, h - 45, 104, 35, 7);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.font = '550 12px system-ui';
      ctx.fillStyle = color('country');
      ctx.textAlign = 'right';
      ctx.fillText(label, w - 18, h - 29);
      ctx.strokeStyle = color('country');
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(w - 18 - length, h - 24);
      ctx.lineTo(w - 18 - length, h - 19);
      ctx.lineTo(w - 18, h - 19);
      ctx.lineTo(w - 18, h - 24);
      ctx.stroke();
      ctx.restore();
    }
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 3;
  ctx.strokeStyle = color('land');
  for (const entry of captions) {
    if (zoomLevel < entry[0] - .55 || entry[2] < rect[0] || entry[3] < rect[1] ||
      entry[2] > rect[2] || entry[3] > rect[3]) continue;
    const [, kind, x, y, en, french] = entry;
    const pt = screen({ x, y }, view, size);
    const large = kind === 'country';
    const name = fr ? french : en;
    const label = large ? name.toLocaleUpperCase(fr ? 'fr' : 'en') : name;
    ctx.font = large ? '600 12px system-ui' : '500 13px system-ui';
    const radius = ctx.measureText(label).width / 2;
    const box: Bounds = [pt.x - radius - 8, pt.y - 14, pt.x + radius + 8, pt.y + 14];
    if (box[0] < 0 || box[1] < 0 || box[2] > w || box[3] > h || taken.some(b => touches(b, box))) continue;
    taken.push(box);
    ctx.fillStyle = color(large ? 'country' : 'caption');
    ctx.strokeText(label, pt.x, pt.y);
    ctx.fillText(label, pt.x, pt.y);
  }
}

type Props = {
  base: Basemap;
  groups: Group[];
  regional: boolean;
  focus: string | null;
  initial: Position | null;
  onMove(view: Position | null): void;
  onChoose(places: string[]): void;
  onInfo(): void;
  onReset?: () => void;
};

export default function PlacesMap({ base, groups, regional, focus, initial, onMove, onChoose, onInfo, onReset }: Props) {
  const fr = useI18n().lang === 'fr';
  const surface = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState<Size>({ w: 1, h: 1 });
  const [position, setPosition] = useState<Position | null>(initial);
  const [appearance, setAppearance] = useState(0);
  const view = useMemo(() => position ? constrain(position, size) : fit(groups, size), [groups, size, position]);
  const state = useRef(view);
  const frame = useRef<number | null>(null);
  const fingers = useRef(new Map<number, Point>());
  const origin = useRef<Point | null>(null);
  const moved = useRef(false);
  const { marks, boxes } = useMemo(() => cluster(groups, focus, view, size), [groups, focus, view, size]);
  const total = useMemo(() => groups.reduce((sum, group) => sum + group.entries.length, 0), [groups]);
  const mid = { x: size.w / 2, y: size.h / 2 };
  const number = (n: number) => n.toLocaleString(fr ? 'fr-CA' : 'en-CA');
  const numEvents = (n: number) => number(n) + (fr ? n === 1 ? ' événement' : ' événements' : n === 1 ? ' event' : ' events');
  const numPlaces = (n: number) => number(n) + (regional
    ? fr ? n === 1 ? ' région' : ' régions' : n === 1 ? ' region' : ' regions'
    : fr ? n === 1 ? ' lieu' : ' lieux' : n === 1 ? ' place' : ' places');
  const latest = useRef(onMove);
  useLayoutEffect(() => { latest.current = onMove; });
  useLayoutEffect(() => {
    const box = surface.current!;
    const measure = () => setSize({ w: box.clientWidth || 1, h: box.clientHeight || 1 });
    const resize = new ResizeObserver(measure);
    measure();
    resize.observe(box);
    const theme = new MutationObserver(() => setAppearance(v => v + 1));
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      theme.disconnect();
      resize.disconnect();
    };
  }, []);
  useLayoutEffect(() => {
    if (frame.current === null) state.current = view;
    if (paper.current) paint(paper.current, base, view, size, boxes, fr);
  }, [base, boxes, fr, size, view, appearance]);

  function move(next: Position | null) {
    const pose = next && constrain(next, size);
    state.current = pose ?? fit(groups, size);
    latest.current(pose);
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => { frame.current = null; setPosition(pose); });
  }
  function point(event: { clientX: number; clientY: number }) {
    const rect = surface.current!.getBoundingClientRect();
    return { x: event.clientX - rect.x, y: event.clientY - rect.y };
  }

  useLayoutEffect(() => {
    const box = surface.current!;
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey || event.target instanceof Element && event.target.closest('.atlas-controls')) return;
      event.preventDefault();
      move(zoom(state.current, size, Math.exp(-clamp(event.deltaY * (event.deltaMode ? 16 : 1), -160, 160) / 320), point(event)));
    };
    box.addEventListener('wheel', wheel, { passive: false });
    return () => box.removeEventListener('wheel', wheel);
  });

  function pointerMove(event: React.PointerEvent<HTMLDivElement>) {
    const touch = fingers.current;
    const last = touch.get(event.pointerId);
    if (!last) return;
    const next = point(event), start = origin.current;
    if (!moved.current && touch.size === 1 && start && Math.hypot(next.x - start.x, next.y - start.y) < 5) return;
    moved.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    touch.set(event.pointerId, next);
    const second = [...touch].find(([id]) => id !== event.pointerId)?.[1];
    if (second) {
      const middle = (p: Point) => ({ x: (p.x + second.x) / 2, y: (p.y + second.y) / 2 });
      const distance = (p: Point) => Math.max(1, Math.hypot(p.x - second.x, p.y - second.y));
      move(zoom(state.current, size, distance(next) / distance(last), middle(last), middle(next)));
    } else move(zoom(state.current, size, 1, last, next));
  }
  function done(event: React.PointerEvent) { fingers.current.delete(event.pointerId); }
  function mapKeys(event: React.KeyboardEvent) {
    if (event.target !== event.currentTarget) {
      const buttons = Array.from(surface.current!.querySelectorAll<HTMLButtonElement>('.atlas-pin'));
      const from = buttons.indexOf(event.target as HTMLButtonElement);
      if (from < 0 || !event.key.startsWith('Arrow')) return;
      event.preventDefault();
      const vertical = event.key === 'ArrowUp' || event.key === 'ArrowDown';
      const direction = event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 1;
      const current = marks[from];
      let distance = Infinity, target = -1;
      marks.forEach((mark, index) => {
        const dx = mark.x - current.x, dy = mark.y - current.y;
        const along = direction * (vertical ? dy : dx);
        const cost = along + 2 * Math.abs(vertical ? dx : dy);
        if (along > 0 && cost < distance) { target = index; distance = cost; }
      });
      if (target >= 0) buttons[target].focus({ preventScroll: true });
      return;
    }
    const current = state.current;
    const step = 64 / current.scale;
    switch (event.key) {
      case 'ArrowLeft': move({ ...current, x: current.x - step }); break;
      case 'ArrowRight': move({ ...current, x: current.x + step }); break;
      case 'ArrowUp': move({ ...current, y: current.y - step }); break;
      case 'ArrowDown': move({ ...current, y: current.y + step }); break;
      case '+': case '=': move(zoom(current, size, 1.65, mid)); break;
      case '-': move(zoom(current, size, 1 / 1.65, mid)); break;
      case '0': case 'Home': move(null); break;
      default: return;
    }
    event.preventDefault();
  }

  return (
    <div className="atlas-map" ref={surface} role="group" tabIndex={0}
      aria-label={fr ? 'Carte des événements. Flèches pour déplacer, plus et moins pour zoomer, zéro pour ajuster.'
        : 'Event map. Arrow keys pan, plus and minus zoom, zero fits all places.'}
      onKeyDown={mapKeys}
      onPointerDown={e => {
        if (e.button !== 0 || (e.target as Element).closest('.atlas-controls,.atlas-credit')) return;
        const pt = point(e);
        if (!fingers.current.size) { origin.current = pt; moved.current = false; }
        fingers.current.set(e.pointerId, pt);
        if (fingers.current.size > 1) moved.current = true;
        const pin = (e.target as Element).closest('.atlas-pin');
        (pin ?? e.currentTarget).setPointerCapture(e.pointerId);
      }}
      onPointerMove={pointerMove} onPointerCancel={done} onPointerUp={done}
      onLostPointerCapture={e => {
        // A pinch beginning on a marker transfers capture to the map. A
        // bubbled loss from that marker is not the end of the gesture.
        if (e.target === e.currentTarget) done(e);
      }}>
      <canvas aria-hidden="true" ref={paper} />
      <div className="atlas-total" data-drill={!!onReset || undefined}>{numPlaces(groups.length)} <span>·</span> {numEvents(total)}</div>
      {onReset && <button className="atlas-reset" type="button" onClick={onReset}
        aria-label={fr ? 'Voir tous les lieux sur la carte' : 'Show all places on map'}>
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.7" fill="none" strokeLinecap="round" strokeLinejoin="round">
          <path d="M20 12H4m7-7-7 7 7 7" />
        </svg>
        {fr ? 'Tous les lieux' : 'All places'}
      </button>}
      <div className="atlas-controls">
        <button type="button" aria-label={fr ? 'Agrandir la carte' : 'Zoom in on map'} disabled={view.scale >= maxScale}
          onClick={() => move(zoom(state.current, size, 1.65, mid))}>+</button>
        <button type="button" aria-label={fr ? 'Réduire la carte' : 'Zoom out on map'} disabled={view.scale <= minimum(size)}
          onClick={() => move(zoom(state.current, size, 1 / 1.65, mid))}>−</button>
        <button type="button" aria-label={fr ? 'Ajuster la carte' : 'Fit places'} title={fr ? 'Ajuster' : 'Fit places'} onClick={() => move(null)}>
          <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <path d="M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5"/><circle cx="12" cy="12" r="3"/>
          </svg>
        </button>
      </div>
      <button type="button" className="atlas-credit" onClick={onInfo}>
        <svg aria-hidden="true" width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6">
          <circle cx="10" cy="10" r="8"/><path d="M10 6v2m0 1v6"/>
        </svg>
        <span>
          {fr ? 'Lieux approximatifs' : 'Approximate locations'}
          <small aria-hidden="true">GeoNames · Natural Earth · {fr ? 'RNCan' : 'NRCan'} · ONS</small>
        </span>
      </button>
      {marks.map(({ x, y, groups: group, count, label, left }, index) => (
        <button type="button" tabIndex={index === 0 ? 0 : -1} key={group[0].id} className="atlas-pin"
          aria-description={fr ? 'Utilisez les flèches pour changer de point.' : 'Use arrow keys to move between markers.'}
          data-cluster={group.length > 1 || undefined}
          aria-pressed={!!focus && group.some(g => g.id === focus)}
          aria-label={(group.length === 1 ? group[0].place : numPlaces(group.length) + ' · ' + group[0].place) + ' · ' + numEvents(count)}
          style={{ left: x, top: y }}
          onClick={event => {
            if (event.detail && moved.current) return;
            onChoose(group.map(g => g.id));
          }}>
          <strong data-large={count >= 10000 || undefined}>{count}</strong>
          {label && <span aria-hidden="true" data-left={left || undefined}>{label}</span>}
        </button>
      ))}
    </div>
  );
}
