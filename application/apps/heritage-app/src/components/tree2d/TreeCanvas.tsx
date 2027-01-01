/* Modified 2026-12-28 for the private family browser. AGPL-3.0-only. */
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { displayName } from '../../lib/genealogy';
import { icons } from '../../lib/icons';
import { useI18n } from '../../lib/i18n';
import { useNotify } from '../../lib/notify';
import { useTheme } from '../../lib/theme';
import { CARD_H, CARD_W, GAP_X, GEN_GAP, type TreePerson, type TreeUnion } from './layout';
import {
  DETAIL, draw, familyPaths, fitScale, railInset, useScene, verticalScale, visibleItems, windowCards,
  type Camera, type Frame, type Scene, type Size,
} from './viewport';

import { CardFace } from './PersonCard';
import { glide } from './motion';

const fullName = (person: TreePerson): string => displayName(person) || '—';

// Keep the controls out of the bottom generation. This is based on the
// actual stage after the inspector opens, independent of the window size.
const sideRail = (size: Size) => railInset(size) > 0;
const usableHeight = (size: Size) => size.height - (!sideRail(size) && size.height >= 420 ? 64 : 0);
// Preserve the same world point at the visual centre when rotating or
// returning from another chart. The toolbar moves out of that space.
const midpointX = (size: Size) => (size.width + railInset(size)) / 2;
const midpointY = (size: Size) => usableHeight(size) / 2;

// The worker sorts [person, x, y] triples by generation, then by x.
// Include the two nearest cards on either side where space permits. Actual
// gaps can be larger than GAP_X when two families share a generation.
function framedCamera(cards: Scene['cards'], i: number, size: Size): Camera {
  const x = cards[i + 1], y = cards[i + 2];
  let span = 3 * CARD_W + 2 * GAP_X;
  for (const j of [i - 6, i - 3, i + 3, i + 6]) {
    if (cards[j + 2] === y) span = Math.max(span, 2 * Math.abs(cards[j + 1] - x) + CARD_W);
  }
  const width = size.width - railInset(size) - 24;
  const height = usableHeight(size) - 28;
  // Keep detail readable even on a phone or a very wide generation.
  const scale = Math.max(.76, Math.min(1, height / (3 * CARD_H + 2 * GEN_GAP), width / span));
  return { scale, x: midpointX(size) - (x + CARD_W / 2) * scale,
    y: midpointY(size) - (y + CARD_H / 2) * scale };
}

const collapsedPrefix = 'heritage-collapsed-';
const legacyCollapsedPrefix = 'heirloom-collapsed-';
function collapsedKey(treeId: string): string {
  return collapsedPrefix + treeId;
}
function legacyCollapsedKey(treeId: string): string {
  return legacyCollapsedPrefix + treeId;
}
function readCollapsed(treeId: string): Set<string> {
  try {
    const stored = localStorage.getItem(collapsedKey(treeId));
    const raw = stored !== null ? stored : localStorage.getItem(legacyCollapsedKey(treeId));
    if (raw) {
      const ids: string[] = JSON.parse(raw);
      return new Set(ids);
    }
  } catch { /* corrupt preference: start expanded */ }
  return new Set<string>();
}
function saveCollapsed(treeId: string, ids: Set<string>): void {
  try { localStorage.setItem(collapsedKey(treeId), JSON.stringify([...ids])); }
  catch { /* session only */ }
}

type Interaction =
  | { kind: 'pan'; sx: number; sy: number; ox: number; oy: number; moved: boolean }
  | { kind: 'marquee'; sx: number; sy: number }
  // Two-finger pinch: anchor the world point under the initial midpoint (wx,wy)
  // and scale relative to the initial finger distance.
  | { kind: 'pinch'; startDist: number; startScale: number; wx: number; wy: number };

type Anchor = { i: number; x: number; y: number };
type Input = {
  cameraRef?: { current: Camera | null };
  roster?: TreePerson[];
  persons: TreePerson[];
  unions: TreeUnion[];
  selectedId: string | null;
  selectedUnionId: string | null;
  onSelect: (id: string | null) => void;
  onSelectUnion: (id: string) => void;
  isAdmin: boolean;
  onRemovePersons: (ids: string[]) => Promise<void>;
  // Public share view: pan/zoom + tap-to-inspect only, no editing gestures.
  readOnly?: boolean;
  // Builds a profile-picture URL from a media id (differs on the public view).
  mediaUrl?: (mediaId: string) => string;
  // Localised kinship label per person id, relative to the viewer ("moi").
  kinship?: Pick<ReadonlyMap<string, string>, 'get'>;
  selfId?: string | null;
  // Person the initial view centres on at a readable zoom (fit-all on a large
  // family shrinks every card to an unreadable speck).
  focusId?: string | null;
  focusRequest?: number;
  // Persists collapsed branches per tree in the browser.
  treeId?: string;
};

export function TreeCanvas(props: Input) {
  const { lang } = useI18n();
  const fr = lang === 'fr';
  const [collapsed, setCollapsed] = useState<Set<string>>(() =>
    props.treeId ? readCollapsed(props.treeId) : new Set<string>());
  const [collapseAt, setCollapseAt] = useState<string | null>(null);
  const request = JSON.stringify([props.focusId, props.focusRequest]);
  const reveal = collapsed.size && collapseAt !== request ? props.focusId ?? null : null;
  const anchor = useRef<Anchor | null>(null);
  const restore = useRef<number | 'region' | null>(null);
  function revealFocus() {
    if (props.cameraRef) props.cameraRef.current = null;
    restore.current = 'region';
    setCollapseAt(null);
  }
  const { scene, retry } = useScene(props.roster ?? props.persons, props.unions, collapsed, reveal);
  function toggle(id: string, hidden: number, point: Anchor) {
    anchor.current = point;
    restore.current = point.i;
    const next = new Set(collapsed);
    if (hidden) next.delete(id);
    else next.add(id);
    setCollapseAt(request);
    setCollapsed(next);
    if (props.treeId) saveCollapsed(props.treeId, next);
  }

  if (!scene) return (
    <div className="grid h-full place-items-center p-4 text-center" role="status">
      {scene === null ? <div>
        <p>{fr ? 'Impossible de placer les branches. La vue Famille reste disponible.' :
          'Could not arrange the branches. You can still browse in Family.'}</p>
        <button className="family-primary mt-3" onClick={retry}>{fr ? 'Réessayer' : 'Retry'}</button>
      </div> : <span>{fr ? 'Disposition des branches…' : 'Arranging branches…'}</span>}
    </div>
  );
  return <Surface {...props} scene={scene} toggle={toggle} anchor={anchor} restore={restore} revealFocus={revealFocus} />;
}

type TraceControl = {
  point(id?: string): void;
  focus(id?: string): void;
};

// Only repaint the small path overlay when the pointer moves from one card
// to another. A hover must never cause the visible people to render again.
function FamilyTrace({ ref, scene, frame, selectedId }: {
  ref: React.Ref<TraceControl>; scene: Scene; frame: Frame; selectedId: string | null;
}) {
  const [pointed, point] = useState<string>();
  const [tabbed, focus] = useState<string>();
  useImperativeHandle(ref, () => ({ point, focus }), []);
  const active = tabbed ?? selectedId ?? pointed;
  const links = useMemo(() => active ? familyPaths(scene, frame, active) : null, [scene, frame, active]);
  if (!links) return null;
  return <svg className="tree-family-trace" aria-hidden="true" key={active} fill="none"
    stroke="var(--teal)" strokeLinecap="round" strokeLinejoin="round" strokeWidth={Math.max(2.8, 3.4 * frame.scale)}>
    {links.solid && <path d={links.solid} />}
    {links.dashed && <path d={links.dashed} strokeDasharray={6 * frame.scale + ' ' + 5 * frame.scale} />}
  </svg>;
}

function Surface({
  scene, toggle, anchor, restore, revealFocus, persons, unions, selectedId, selectedUnionId,
  onSelect, onSelectUnion, isAdmin, onRemovePersons, readOnly = false,
  mediaUrl = (id: string) => '/api/media/' + id + '/file',
  kinship, focusId = null, focusRequest, cameraRef,
}: Input & {
  scene: Scene;
  toggle(id: string, hidden: number, anchor: Anchor): void;
  anchor: { current: Anchor | null };
  restore: { current: number | 'region' | null };
  revealFocus(): void;
}) {
  const { t, lang } = useI18n();
  const { confirm } = useNotify();
  const { dark } = useTheme();
  const fr = lang === 'fr';
  const { cards, anchors, bounds } = scene;
  const focusIndex = focusId ? scene.byId.get(focusId) : undefined;
  const fx = focusIndex === undefined ? undefined : cards[focusIndex + 1];
  const fy = focusIndex === undefined ? undefined : cards[focusIndex + 2];
  const viewportRef = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const camera = useRef<Camera>({ x: 0, y: 0, scale: 1 });
  const automaticCenter = useRef<number | undefined>(undefined);
  const size = useRef<Size>({ width: 0, height: 0 });
  const buffer = useRef<Frame | null>(null);
  const [frame, setFrame] = useState<Frame | null>(null);
  const focusedControl = useRef<Element | null>(null);
  const trace = useRef<TraceControl>(null);
  const pending = useRef(0);
  const settle = useRef(0);
  const previousCamera = useRef<Camera | null>(null);
  const flight = useRef<Animation | undefined>(undefined);
  const [mode, setMode] = useState<'pan' | 'select'>('pan');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [marquee, setMarquee] = useState<{x: number; y: number; w: number; h: number} | null>(null);
  const [removing, setRemoving] = useState(false);
  const interaction = useRef<Interaction | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pressedControl = useRef<HTMLButtonElement | null>(null);
  const pressedCardId = useRef<string | null>(null);

  const redraw = useCallback(() => {
    const { width, height } = size.current;
    const pad = Math.min(320, Math.max(96, Math.round(Math.min(width, height) * .45)));
    const tr = camera.current;
    setFrame({ ...tr, width, height, pad, sy: verticalScale(tr.scale, size.current, bounds) });
  }, [bounds]);

  // Move just one composited layer on a gesture. Recycle its contents only
  // when approaching the buffer edge, changing detail, or settling a zoom.
  const position = useCallback(() => {
    const el = layer.current, f = buffer.current, tr = camera.current;
    if (!el || !f) return;
    const kx = tr.scale / f.scale, ky = verticalScale(tr.scale, size.current, bounds) / f.sy;
    const dx = tr.x - (f.x + f.pad) * kx, dy = tr.y - (f.y + f.pad) * ky;
    el.style.transform = 'translate3d(' + dx + 'px,' + dy + 'px,0) scale(' + kx + ',' + ky + ')';
    const margin = f.pad * .22;
    if (dx > -margin || dy > -margin ||
        dx + (f.width + 2*f.pad) * kx < f.width + margin ||
        dy + (f.height + 2*f.pad) * ky < f.height + margin ||
        (f.scale < DETAIL) !== (tr.scale < DETAIL) || kx > 1.35 || kx < .75) redraw();
  }, [bounds, redraw]);
  const move = useCallback((next: Camera, immediate = false, centerIndex?: number) => {
    flight.current?.cancel();
    flight.current = undefined;
    const zoomed = camera.current.scale !== next.scale;
    camera.current = next;
    // A pan, zoom or restored bookmark takes priority over automatic framing.
    automaticCenter.current = centerIndex;
    if (cameraRef) cameraRef.current = { ...next, saved: {
      ...size.current, fx, fy, sy: verticalScale(next.scale, size.current, bounds),
    } };
    if (next.scale < DETAIL && zoomed) {
      setMode('pan');
      setSelectedIds(previous => previous.size ? new Set() : previous);
      if (interaction.current?.kind === 'marquee') {
        interaction.current = null;
        setMarquee(null);
      }
    }
    if (immediate) {
      window.clearTimeout(settle.current);
      redraw();
    } else {
      if (!pending.current) pending.current = requestAnimationFrame(() => {
        pending.current = 0;
        position();
      });
      if (zoomed) {
        window.clearTimeout(settle.current);
        settle.current = window.setTimeout(redraw, 115);
      }
    }
  }, [cameraRef, position, redraw, fx, fy, bounds]);

  // A dock can shrink the drawing surface after a card has been tapped.
  // Resolve against the new camera and dimensions, also on device rotation.
  const selectedCard = useRef(selectedId);
  const inspectorChange = useRef(-Infinity);
  const keepVisible = useCallback((tr: Camera) => {
    const index = selectedCard.current ? scene.byId.get(selectedCard.current) : undefined;
    if (index === undefined || tr.scale < DETAIL) return tr;
    const { width, height } = size.current;
    const left = tr.x + cards[index+1] * tr.scale, top = tr.y + cards[index+2] * tr.scale;
    const rail = sideRail(size.current);
    const bottom = !rail && height >= CARD_H * tr.scale + 88 ? 76 : 12;
    const inside = (value: number, start: number, limit: number) => Math.max(start, Math.min(value, limit)) - value;
    const dx = inside(left, railInset(size.current) + (rail ? 10 : 12), width - 12 - CARD_W * tr.scale);
    const dy = inside(top, 12, height - bottom - CARD_H * tr.scale);
    return dx || dy ? { ...tr, x: tr.x + dx, y: tr.y + dy } : tr;
  }, [scene, cards]);

  const fit = useCallback(() => {
    const s = size.current, scale = fitScale(s, bounds);
    const sy = verticalScale(scale, s, bounds);
    move({
      scale, x: midpointX(s) - (bounds.maxX + bounds.minX) * scale / 2,
      y: (s.height - (bounds.maxY + bounds.minY) * sy) / 2 - (scale < DETAIL ? 14 : 0),
    }, true);
  }, [bounds, move]);

  const centerOn = useCallback((id: string) => {
    const i = scene.byId.get(id);
    if (i === undefined) return false;
    previousCamera.current = buffer.current ? camera.current : null;
    move(framedCamera(cards, i, size.current), true, i);
    return true;
  }, [scene, cards, move]);

  useLayoutEffect(() => {
    const el = viewportRef.current!;
    size.current = { width: el.clientWidth, height: el.clientHeight };
    const point = anchor.current;
    anchor.current = null;
    const saved = cameraRef?.current;
    if (point && saved) {
      let found = false;
      for (let i = 0; i < anchors.length; i += 4) {
        if (anchors[i] !== point.i) continue;
        move({ scale: saved.scale, x: point.x - anchors[i+1] * saved.scale,
          y: point.y - anchors[i+2] * verticalScale(saved.scale, size.current, bounds) }, true);
        found = true;
        break;
      }
      if (!found) fit();
    } else if (saved?.saved) {
      const { scale, saved: prev } = saved;
      const s = size.current;
      const movedX = fx !== undefined && prev.fx !== undefined ? prev.fx - fx : 0;
      const movedY = fy !== undefined && prev.fy !== undefined ? prev.fy - fy : 0;
      if (scale < DETAIL && scale <= fitScale(prev, bounds) + 1e-8) fit();
      else move({ scale, x: saved.x + midpointX(s) - midpointX(prev) + movedX * scale,
        y: midpointY(s) - ((midpointY(prev) - saved.y) / prev.sy - movedY) * verticalScale(scale, s, bounds) }, true);
    } else if (saved) move(saved, true);
    else if (!focusId || !centerOn(focusId)) fit();

    const observer = new ResizeObserver(() => {
      const { clientWidth: width, clientHeight: height } = el;
      const prev = size.current;
      if (!width || !height || (prev.width === width && prev.height === height)) return;
      const tr = camera.current;
      size.current = { width, height };
      if (tr.scale <= fitScale(prev, bounds) && tr.scale < DETAIL) fit();
      else {
        const sy = verticalScale(tr.scale, prev, bounds);
        // Animate a panel opening or closing. Device and window resizes
        // should track the viewport directly.
        if (performance.now() - inspectorChange.current < 120 && !interaction.current) {
          previousCamera.current = tr;
          inspectorChange.current = -Infinity;
        }
        const center = interaction.current ? undefined : automaticCenter.current;
        const next = center !== undefined ? framedCamera(cards, center, size.current) :
          { ...tr, x: tr.x + midpointX(size.current) - midpointX(prev),
            y: midpointY(size.current) - (midpointY(prev) - tr.y) * verticalScale(tr.scale, size.current, bounds) / sy };
        move(keepVisible(next), true, center);
      }
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(pending.current);
      pending.current = 0;
      window.clearTimeout(settle.current);
    };
  }, [cameraRef, focusId, focusRequest, centerOn, fit, move, anchors, anchor, bounds, cards, fx, fy, keepVisible]);

  useLayoutEffect(() => {
    if (!!selectedCard.current !== !!selectedId) inspectorChange.current = performance.now();
    selectedCard.current = selectedId;
    const tr = keepVisible(camera.current);
    if (tr !== camera.current) move(tr, true);
  }, [selectedId, keepVisible, move]);

  useLayoutEffect(() => {
    const bitmap = canvas.current;
    return () => {
      if (bitmap) bitmap.width = bitmap.height = 1;
    };
  }, [!!frame]);

  const items = useMemo(() => frame ? visibleItems(scene, frame) : null, [scene, frame]);
  useLayoutEffect(() => {
    buffer.current = frame;
    position();
    if (frame && layer.current && previousCamera.current) {
      flight.current = glide(layer.current, previousCamera.current, frame);
      previousCamera.current = null;
    }
    return () => flight.current?.cancel();
  }, [position, frame]);
  useLayoutEffect(() => {
    if (focusedControl.current && !focusedControl.current.isConnected && document.activeElement === document.body)
      viewportRef.current?.focus({ preventScroll: true });
    if (restore.current === null || !frame) return;
    const control = layer.current?.querySelector<HTMLButtonElement>('[data-branch="' + restore.current + '"]');
    (control ?? viewportRef.current)?.focus({ preventScroll: true });
    restore.current = null;
  }, [frame, restore]);
  useEffect(() => {
    if (canvas.current && frame && items)
      draw(canvas.current, scene, frame, items.cards, focusId, selectedIds, persons);
  }, [frame, items, scene, dark, focusId, selectedIds, persons]);

  const zoomAt = useCallback((factor: number, anchorX?: number, anchorY?: number) => {
    const tr = camera.current;
    const x = anchorX ?? midpointX(size.current);
    const y = anchorY ?? midpointY(size.current);
    // Wheel and pinch already have their own continuous input.
    const step = anchorX === undefined;
    if (step) previousCamera.current = tr;
    const scale = Math.min(2.4, Math.max(Math.min(.15, fitScale(size.current, bounds)), tr.scale * factor));
    const sy = verticalScale(scale, size.current, bounds);
    move({ scale, x: x - (x - tr.x) * scale / tr.scale,
      y: y - (y - tr.y) * sy / verticalScale(tr.scale, size.current, bounds) }, step);
  }, [bounds, move]);

  useLayoutEffect(() => {
    const el = viewportRef.current!;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = el.getBoundingClientRect();
      const delta = event.deltaY * (event.deltaMode === 0 ? 1 : 32);
      zoomAt(Math.exp(Math.max(-.45, Math.min(.45, -delta * (event.ctrlKey ? .01 : .002)))),
        event.clientX - rect.left, event.clientY - rect.top);
    };
    const touchmove = (event: TouchEvent) => event.preventDefault();
    el.addEventListener('wheel', wheel, { passive: false });
    el.addEventListener('touchmove', touchmove, { passive: false });
    return () => {
      el.removeEventListener('wheel', wheel);
      el.removeEventListener('touchmove', touchmove);
    };
  }, [zoomAt]);

  const point = useCallback((event: Pick<PointerEvent, 'clientX' | 'clientY'>) => {
    const rect = viewportRef.current!.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }, []);
  function onPointerDown(event: React.PointerEvent) {
    if (event.button !== 0) return;
    flight.current?.cancel();
    trace.current?.point(undefined);
    const { x: sx, y: sy } = point(event);
    const tr = camera.current;
    pressedControl.current = (event.target as HTMLElement).closest<HTMLButtonElement>('button');
    pressedCardId.current = (event.target as HTMLElement).closest<HTMLElement>('[data-person-id]')?.dataset.personId ?? null;
    pointers.current.set(event.pointerId, { x: sx, y: sy });
    event.currentTarget.setPointerCapture(event.pointerId);
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      setMarquee(null);
      interaction.current = {
        kind: 'pinch', startDist: Math.hypot(a.x - b.x, a.y - b.y) || 1,
        startScale: tr.scale, wx: ((a.x + b.x) / 2 - tr.x) / tr.scale,
        wy: ((a.y + b.y) / 2 - tr.y) / verticalScale(tr.scale, size.current, bounds),
      };
    } else if (pointers.current.size === 1) {
      if (!readOnly && tr.scale >= DETAIL && (mode === 'select' || event.shiftKey)) {
        interaction.current = { kind: 'marquee', sx, sy };
        setMarquee({ x: sx, y: sy, w: 0, h: 0 });
      } else interaction.current = { kind: 'pan', sx: event.clientX, sy: event.clientY, ox: tr.x, oy: tr.y, moved: false };
    }
  }
  const onPointerMove = useCallback((event: PointerEvent) => {
    const it = interaction.current;
    if (!it || !pointers.current.has(event.pointerId)) return;
    // Pointer capture owns this gesture. Keep continuous movement out of
    // React's delegated event path, including drags that start on a button.
    event.stopPropagation();
    if (it.kind === 'pan') {
      const dx = event.clientX - it.sx, dy = event.clientY - it.sy;
      if (Math.hypot(dx, dy) > 3) it.moved = true;
      if (it.moved) move({ ...camera.current, x: it.ox + dx, y: it.oy + dy });
      if (event.pointerType !== 'mouse') pointers.current.set(event.pointerId, point(event));
      return;
    }
    const p = point(event);
    pointers.current.set(event.pointerId, p);
    if (it.kind === 'pinch') {
      if (pointers.current.size < 2) return;
      const [a, b] = [...pointers.current.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      const scale = Math.min(2.4, Math.max(Math.min(.15, fitScale(size.current, bounds)), it.startScale * dist / it.startDist));
      move({ scale, x: (a.x + b.x) / 2 - it.wx * scale,
        y: (a.y + b.y) / 2 - it.wy * verticalScale(scale, size.current, bounds) });
    } else {
      setMarquee({ x: Math.min(it.sx, p.x), y: Math.min(it.sy, p.y),
        w: Math.abs(p.x - it.sx), h: Math.abs(p.y - it.sy) });
    }
  }, [move, bounds, point]);
  useLayoutEffect(() => {
    const target = viewportRef.current!;
    target.addEventListener('pointermove', onPointerMove, { passive: true });
    return () => target.removeEventListener('pointermove', onPointerMove);
  }, [onPointerMove]);
  function onPointerUp(event: React.PointerEvent) {
    if (!pointers.current.delete(event.pointerId)) return;
    const it = interaction.current;
    if (pointers.current.size < 2) interaction.current = null;
    const tr = camera.current;
    const sy = verticalScale(tr.scale, size.current, bounds);
    if (it?.kind === 'pinch' && pointers.current.size === 1) {
      const [p] = pointers.current.values();
      const rect = event.currentTarget.getBoundingClientRect();
      interaction.current = { kind: 'pan', sx: p.x + rect.left, sy: p.y + rect.top,
        ox: tr.x, oy: tr.y, moved: true };
    } else if (it?.kind === 'marquee' && tr.scale >= DETAIL) {
      const p = point(event);
      const sel = new Set<string>();
      if (Math.abs(p.x - it.sx) > 4 || Math.abs(p.y - it.sy) > 4) {
        const left = (Math.min(p.x, it.sx) - tr.x) / tr.scale;
        const right = (Math.max(p.x, it.sx) - tr.x) / tr.scale;
        const top = (Math.min(p.y, it.sy) - tr.y) / sy;
        const bottom = (Math.max(p.y, it.sy) - tr.y) / sy;
        for (const i of windowCards(scene, left, top, right, bottom)) {
          const cx = cards[i+1] + CARD_W / 2, cy = cards[i+2] + CARD_H / 2;
          if (cx >= left && cx <= right && cy >= top && cy <= bottom) sel.add(persons[cards[i]].id);
        }
      }
      setMarquee(null);
      setSelectedIds(sel);
      onSelect(null);
    } else if (it?.kind === 'pan' && !it.moved) {
      setSelectedIds(new Set());
      if (tr.scale < DETAIL) {
        // The overview is a map, never a destructive or ambiguous selection.
        const p = point(event);
        let closest = -1, distance = Infinity;
        for (let i = 0; i < cards.length; i += 3) {
          const dx = (cards[i+1] + CARD_W / 2) * tr.scale + tr.x - p.x;
          const dy = (cards[i+2] + CARD_H / 2) * sy + tr.y - p.y;
          if (dx*dx + dy*dy < distance) { closest = i; distance = dx*dx + dy*dy; }
        }
        if (closest >= 0) centerOn(persons[cards[closest]].id);
      } else if (pressedControl.current?.isConnected) pressedControl.current.click();
      else onSelect(pressedCardId.current);
    }
  }
  function onPointerCancel(event: React.PointerEvent) {
    if (!pointers.current.delete(event.pointerId)) return;
    interaction.current = null;
    setMarquee(null);
  }

  function recenter() {
    if (focusId && !centerOn(focusId)) revealFocus();
  }
  function keyboard(e: React.KeyboardEvent) {
    if (e.ctrlKey || e.altKey || e.metaKey || e.defaultPrevented) return;
    const tr = camera.current;
    switch (e.key) {
      case 'ArrowLeft': move({ ...tr, x: tr.x + 110 }); break;
      case 'ArrowRight': move({ ...tr, x: tr.x - 110 }); break;
      case 'ArrowDown': move({ ...tr, y: tr.y - 110 }); break;
      case 'ArrowUp': move({ ...tr, y: tr.y + 110 }); break;
      case '+': case '=': zoomAt(1.4); break;
      case '-': zoomAt(1/1.4); break;
      case '0': fit(); break;
      case 'Home': recenter(); break;
      default: return;
    }
    e.preventDefault();
  }
  function showFocused(e: React.FocusEvent) {
    focusedControl.current = e.target;
    if (!layer.current?.contains(e.target) || !e.target.matches(':focus-visible')) return;
    const r = e.target.getBoundingClientRect(), v = viewportRef.current!.getBoundingClientRect();
    trace.current?.focus(e.target.getAttribute('data-person-id') ?? undefined);
    const rail = sideRail(size.current);
    const dx = Math.max(0, v.left + railInset(size.current) + 10 - r.left) - Math.max(0, r.right - v.right + 10);
    const dy = Math.max(0, v.top + 10 - r.top) - Math.max(0, r.bottom - v.bottom + (rail ? 10 : 72));
    const tr = camera.current;
    if (dx || dy) move({ ...tr, x: tr.x + dx, y: tr.y + dy });
  }
  const removeSelected = () => {
    const ids = [...selectedIds];
    if (!ids.length) return;
    void confirm(
      t('confirmRemoveSelected').replace('{n}', String(ids.length)),
      { danger: true },
    ).then(async (ok) => {
      if (!ok) return;
      setRemoving(true);
      try {
        await onRemovePersons(ids);
        setSelectedIds(new Set());
      } finally {
        setRemoving(false);
      }
    });
  };

  const rail = frame && sideRail(frame);
  const zoomActions = rail ? ['plus', 'minus'] as const : ['minus', 'plus'] as const;
  const toolButton = (active: boolean) =>
    `grid size-8 place-items-center rounded-full text-sm transition ${
      active
        ? 'bg-amber-600 text-white'
        : 'text-stone-500 hover:bg-stone-100 dark:text-stone-300 dark:hover:bg-stone-700'
    }`;

  return (
    <div
      ref={viewportRef}
      className={`relative h-full w-full touch-none select-none overflow-clip ${
        mode === 'select' ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'
      }`}
      role="region" tabIndex={0} data-tree-viewport data-rail={rail || undefined}
      aria-label={fr ? 'Arbre. Flèches pour déplacer, plus ou moins pour zoomer.' : 'Tree. Arrow keys to pan, plus or minus to zoom.'}
      onKeyDown={keyboard}
      onFocusCapture={showFocused}
      onBlurCapture={e => {
        trace.current?.focus(undefined);
        if (e.relatedTarget) focusedControl.current = null;
      }}
      onLostPointerCapture={onPointerCancel}
      // Guaranteed non-selection for the whole canvas: on iOS a touch drag over
      // the cards otherwise starts a text selection that kills the gesture.
      style={{
        userSelect: 'none',
        WebkitUserSelect: 'none',
        WebkitTouchCallout: 'none',
      }}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
    >
      {frame && items && (
        <div
          ref={layer}
          className="absolute left-0 top-0 origin-top-left"
          style={{ width: frame.width + 2 * frame.pad, height: frame.height + 2 * frame.pad,
            willChange: 'transform', contain: 'strict' }}
        >
          <canvas ref={canvas} aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full" />
          {mode === 'pan' && frame.scale >= DETAIL &&
            <FamilyTrace ref={trace} scene={scene} frame={frame} selectedId={selectedId} />}
          {frame.scale >= DETAIL && (
            <div className="tree-world absolute left-0 top-0 origin-top-left" data-compact={frame.scale < .8 || undefined}
              style={{ transform: 'scale(' + frame.scale + ')' }}>
              {items.anchors.map(i => {
                const index = anchors[i], ax = anchors[i+1], ay = anchors[i+2], hidden = anchors[i+3];
                const union = unions[index];
                const partners = union.partnerIds.map(id => {
                  const p = scene.byId.get(id);
                  return p === undefined ? '' : fullName(persons[cards[p]]);
                }).filter(Boolean).join(' · ');
                const year = union.date?.match(/\d{4}/)?.[0];
                const selected = union.id === selectedUnionId;
                const side = scene.branchSide[index];
                const title = hidden ? t('expandBranch') : t('collapseBranch');
                // The diagram scales in world units. Keep both union
                // targets one finger wide even on the last readable zoom step.
                return <div key={union.id} className="tree-junction absolute" style={{
                  left: ax - items.left, top: ay - items.top,
                  transform: 'scale(' + 1 / frame.scale + ')', transformOrigin: '0 0',
                }}>
                  <button type="button" aria-label={t('unionLabel')} aria-description={partners} title={partners || t('unionLabel')}
                    onClick={e => { if (!e.detail) onSelectUnion(union.id); }}
                    className="absolute grid place-items-center rounded-full"
                    style={{ width: 44, height: 44, left: -22, top: -22 }}>
                    <span className="union-point" data-selected={selected || undefined} data-former={union.dissolved || undefined} />
                  </button>
                  {year && <span className="union-date pointer-events-none absolute top-2 -translate-x-1/2 text-xs font-semibold"
                    style={{ color: 'var(--muted)' }}>{year}</span>}
                  {union.childIds.length > 0 && <button type="button"
                    title={title} aria-label={title} data-branch={index}
                    aria-description={hidden ? partners + ' · +' + hidden : partners}
                    onClick={event => {
                      if (event.detail) return;
                      const tr = camera.current;
                      toggle(union.id, hidden, { i: index, x: ax * tr.scale + tr.x, y: ay * tr.scale + tr.y });
                    }}
                    style={{ left: side * 44, top: side ? -22 : 22, transform: 'translateX(-50%)' }}
                    className="tree-collapse absolute grid place-items-center">
                    <span className="rounded-full px-1.5 font-bold shadow-sm ring-1 ring-stone-300" style={{
                      background: hidden ? 'var(--teal)' : 'var(--panel)',
                      color: hidden ? 'var(--on-action)' : 'var(--muted)' }}>
                      {hidden ? '+' + hidden : '−'}
                    </span>
                  </button>}
                </div>;
              })}
              {items.cards.map(i => {
                const person = persons[cards[i]], x = cards[i+1] - items.left, y = cards[i+2] - items.top;
                const isSingle = person.id === selectedId;
                const inMarquee = selectedIds.has(person.id);
                return (
                  <div
                    key={person.id}
                    role="button"
                    tabIndex={0}
                    data-person-id={person.id}
                    onPointerEnter={e => {
                      if (e.pointerType === 'mouse' && !e.buttons && !interaction.current) trace.current?.point(person.id);
                    }}
                    onPointerLeave={() => trace.current?.point(undefined)}
                    aria-pressed={isSingle || inMarquee}
                    onClick={e => { if (e.detail === 0) onSelect(person.id); }}
                    aria-current={person.id === focusId ? true : undefined}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        onSelect(person.id);
                      }
                    }}
                    style={{
                      left: x,
                      top: y,
                      width: CARD_W,
                      height: CARD_H,
                      WebkitTouchCallout: 'none',
                    }}
                    className="absolute person-card touch-none select-none"
                    data-multi={inMarquee || undefined}
                  >
                    <CardFace person={person} mediaUrl={mediaUrl} relation={kinship?.get(person.id)} />
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
      {frame && frame.height >= 205 && frame.scale < DETAIL && mode === 'pan' && (
        <div className="pointer-events-none absolute inset-x-0 top-2 flex justify-center">
          <span className="rounded-lg px-3 py-1 text-sm font-medium" style={{ background: 'var(--panel)', color: 'var(--ink)' }}>
            {fr ? 'Touchez une branche pour l’agrandir' : 'Select a branch to zoom in'}
          </span>
        </div>
      )}
      {marquee && (
        <div
          className="pointer-events-none absolute z-10 rounded border-2 border-amber-400 bg-amber-400/10"
          style={{
            left: marquee.x,
            top: marquee.y,
            width: marquee.w,
            height: marquee.h,
          }}
        />
      )}

      {/* Toolbar */}
      {!selectedIds.size && <div
        onPointerDown={(event) => event.stopPropagation()}
        className="tree-toolbar absolute bottom-4 left-4 z-20 flex items-center gap-1 rounded-full bg-white/90 p-1 shadow-sm ring-1 ring-stone-200 backdrop-blur dark:bg-stone-800/90 dark:ring-stone-700"
      >
        {zoomActions.map(action => {
          const label = action === 'minus' ? (fr ? 'Zoom arrière' : 'Zoom out') : (fr ? 'Zoom avant' : 'Zoom in');
          return <button type="button" className={toolButton(false)} key={action} title={label} aria-label={label}
            onClick={() => zoomAt(action === 'plus' ? 1.45 : 1/1.45)}>
            <FontAwesomeIcon icon={icons[action]} />
          </button>;
        })}
        {frame && <span className="tree-scale" aria-label={fr ? 'Zoom' : 'Zoom level'}>
          {frame.scale < .01 ? '<1' : Math.round(frame.scale * 100)}%
        </span>}
        <button
          type="button"
          data-tool="pan" onClick={() => setMode('pan')}
          className={toolButton(mode === 'pan')}
          aria-pressed={mode === 'pan'}
          title={t('panMode')}
          aria-label={t('panMode')}
        >
          <FontAwesomeIcon icon={icons.pan} />
        </button>
        {!readOnly && (
          <button
            type="button"
            disabled={!frame || frame.scale < DETAIL}
            onClick={() => setMode('select')}
            className={toolButton(mode === 'select')}
            aria-pressed={mode === 'select'}
            title={t('selectMode')}
            aria-label={t('selectMode')}
          >
            <FontAwesomeIcon icon={icons.marquee} />
          </button>
        )}
        {focusId && (
          <button
            type="button"
            onClick={recenter}
            className={toolButton(false)}
            title={lang === 'fr' ? 'Centrer sur la personne' : 'Center on person'}
            aria-label={lang === 'fr' ? 'Centrer sur la personne' : 'Center on person'}
          >
            <FontAwesomeIcon icon={icons.user} />
          </button>
        )}
        <button
          type="button"
          onClick={fit}
          className={toolButton(false)}
          title={fr ? 'Afficher tout l’arbre' : 'Fit whole tree'}
          aria-label={fr ? 'Afficher tout l’arbre' : 'Fit whole tree'}
        >
          <span className="text-xs font-semibold">{fr ? 'Tout' : 'Fit'}</span>
        </button>
      </div>}

      {/* Bulk action bar */}
      {selectedIds.size > 0 && (
        <div
          onPointerDown={(event) => event.stopPropagation()}
          className="tree-selection absolute bottom-4 left-1/2 z-20 flex -translate-x-1/2 items-center gap-3 rounded-full bg-white/95 px-4 py-2 text-sm shadow-lg ring-1 ring-stone-200 backdrop-blur dark:bg-stone-800/95 dark:ring-stone-700"
        >
          <span className="font-medium text-stone-700 dark:text-stone-200">
            {selectedIds.size} {t('selectedCount')}
          </span>
          <button
            type="button"
            onClick={() => setSelectedIds(new Set())}
            className="text-stone-500 transition hover:text-stone-800 dark:text-stone-400 dark:hover:text-stone-100"
          >
            {t('deselect')}
          </button>
          {isAdmin && (
            <button
              type="button"
              disabled={removing}
              onClick={removeSelected}
              className="font-medium text-red-600 transition hover:text-red-700 disabled:opacity-50 dark:text-red-400"
            >
              <FontAwesomeIcon icon={icons.trash} className="mr-1" />
              {t('removeSelected')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
