/* Heirloom Family, 2026-12-27. AGPL-3.0-only. */
import { useEffectEvent, useLayoutEffect, useRef, useState, type PointerEvent, type RefObject } from 'react';
import { useI18n } from '../../lib/i18n';
import { Icon } from '../Header';

type Point = { x: number; y: number };
type View = Point & { zoom: number };
const fit: View = { x: 0, y: 0, zoom: 1 };
const limit = 8;
const constrain = (value: number, slack: number) => slack <= 0 ? 0 : Math.min(slack, Math.max(-slack, value));

export function PhotoStage({ image, src, title, turn, closeButton, onLoaded }: {
  image: RefObject<HTMLImageElement | null>; src: string; title: string; turn?: (step: number) => void; closeButton: RefObject<HTMLButtonElement | null>;
  onLoaded(): void;
}) {
  const fr = useI18n().lang === 'fr';
  const [status, setStatus] = useState<'loading' | 'failed' | 'ready'>('loading');
  const [view, setView] = useState(fit);
  const canvas = useRef<HTMLDivElement>(null);
  const fitButton = useRef<HTMLButtonElement>(null);
  const points = useRef(new Map<number, Point>());
  const swipe = useRef<Point | null>(null);
  const tap = useRef<Point | null>(null);
  const ready = status === 'ready';

  // Constrain the actual contained image, excluding letterbox space. Anchor
  // the point under a wheel or pinch while permitting a two-finger pan.
  function change(factor: number, from?: Point, to = from) {
    const img = image.current;
    if (!img?.naturalWidth || !canvas.current) return;
    const { left, top, width, height } = canvas.current.getBoundingClientRect();
    const scale = Math.min(width / img.naturalWidth, height / img.naturalHeight);
    const w = img.naturalWidth * scale, h = img.naturalHeight * scale;
    const x = from ? from.x - left - width / 2 : 0;
    const y = from ? from.y - top - height / 2 : 0;
    const dx = to && from ? to.x - from.x : 0;
    const dy = to && from ? to.y - from.y : 0;
    setView(old => {
      const zoom = Math.max(1, Math.min(limit, old.zoom * factor));
      if (zoom === 1) return fit;
      return {
        zoom,
        x: constrain(x + dx + (old.x - x) * zoom / old.zoom, (w * zoom - width) / 2),
        y: constrain(y + dy + (old.y - y) * zoom / old.zoom, (h * zoom - height) / 2),
      };
    });
  }

  const resize = useEffectEvent(() => change(1));
  const wheel = useEffectEvent((event: WheelEvent) => {
    if (!event.deltaY || event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
    event.preventDefault();
    const delta = event.deltaY * (event.deltaMode === 0 ? 1 : 32);
    change(Math.exp(Math.max(-.45, Math.min(.45, -delta * (event.ctrlKey ? .01 : .002)))),
      { x: event.clientX, y: event.clientY });
  });
  const shortcut = useEffectEvent((event: KeyboardEvent) => {
    if (event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLSelectElement) return;
    if (!ready || event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
    if (event.key === '+' || event.key === '=') change(1.5);
    else if (event.key === '-') change(1 / 1.5);
    else if (event.key === '0') setView(fit);
    else return;
    event.preventDefault();
  });
  useLayoutEffect(() => {
    const el = canvas.current!;
    const modal = el.closest('dialog')!;
    const observe = new ResizeObserver(() => resize());
    observe.observe(el);
    const scroll = (event: WheelEvent) => wheel(event);
    const key = (event: KeyboardEvent) => shortcut(event);
    el.addEventListener('wheel', scroll, { passive: false });
    modal.addEventListener('keydown', key);
    return () => {
      observe.disconnect();
      el.removeEventListener('wheel', scroll);
      modal.removeEventListener('keydown', key);
    };
  }, []);
  useLayoutEffect(() => {
    setView(fit);
    setStatus('loading');
    points.current.clear();
    swipe.current = null;
    tap.current = null;
  }, [src]);
  // Retry is removed when a request starts. At either zoom limit the
  // corresponding button becomes disabled. Keep the next key in the viewer.
  useLayoutEffect(() => {
    const modal = canvas.current?.closest('dialog');
    const active = document.activeElement;
    if (modal?.open && (!modal.contains(active) || active?.matches(':disabled'))) {
      (ready ? fitButton : closeButton).current?.focus({ preventScroll: true });
    }
  }, [src, ready, status, view.zoom, closeButton]);

  function fingers() {
    const [a, b] = points.current.values();
    return b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.hypot(a.x - b.x, a.y - b.y) }
      : { ...a, distance: 0 };
  }
  function down(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || points.current.size >= 2 || (e.target as Element).closest('button')) return;
    const point = { x: e.clientX, y: e.clientY };
    points.current.set(e.pointerId, point);
    tap.current = ready && points.current.size === 1 ? point : null;
    swipe.current = points.current.size === 1 && view.zoom === 1 && e.pointerType === 'touch' ? point : null;
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function drag(e: PointerEvent<HTMLDivElement>) {
    if (!points.current.has(e.pointerId)) return;
    if (tap.current && Math.hypot(e.clientX - tap.current.x, e.clientY - tap.current.y) > 6) tap.current = null;
    const before = fingers();
    points.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const after = fingers();
    if (before.distance || view.zoom > 1) change(before.distance ? after.distance / before.distance : 1, before, after);
  }
  function end(e: PointerEvent<HTMLDivElement>) {
    if (!points.current.delete(e.pointerId)) return;
    const start = swipe.current;
    swipe.current = null;
    if (!start || e.type !== 'pointerup') return;
    const dx = e.clientX - start.x;
    if (Math.abs(dx) > Math.max(44, Math.abs(e.clientY - start.y) * 1.5)) turn?.(dx > 0 ? -1 : 1);
  }
  const previous = fr ? 'Photo précédente' : 'Previous photo';
  const next = fr ? 'Photo suivante' : 'Next photo';
  const larger = fr ? 'Agrandir' : 'Zoom in';
  const smaller = fr ? 'Réduire' : 'Zoom out';
  return <>
    <div ref={canvas} className="photo-stage" data-zoom={view.zoom} data-ready={ready || undefined}
      onPointerDown={down} onPointerMove={drag} onPointerUp={end} onPointerCancel={end}
      onLostPointerCapture={e => { if (e.target === e.currentTarget) end(e); }}
      onClick={e => {
        const start = tap.current;
        tap.current = null;
        if (!ready || !start || e.detail > 1 || Math.hypot(e.clientX - start.x, e.clientY - start.y) > 6) return;
        if (view.zoom > 1) setView(fit);
        else change(2.5, { x: e.clientX, y: e.clientY });
      }}>
      {status === 'failed' ? <div className="photo-error" role="status">
        <p>{fr ? 'Impossible de charger cette photo.' : 'Could not load this photo.'}</p>
        <button type="button" onClick={() => setStatus('loading')}>{fr ? 'Réessayer' : 'Try again'}</button>
      </div> : <>
        {!ready && <span role="status">{fr ? 'Chargement…' : 'Loading photo…'}</span>}
        <img key={src} ref={image} src={src} alt={title} draggable={false}
          style={{ transform: 'translate3d(' + view.x + 'px,' + view.y + 'px,0) scale(' + view.zoom + ')' }}
          onLoad={() => { setStatus('ready'); onLoaded(); }} onError={() => setStatus('failed')} />
      </>}
    </div>
    <footer>
      {turn && <button type="button" aria-label={previous} title={previous} onClick={() => turn(-1)}>
        <Icon name="left" /><span>{fr ? 'Précédente' : 'Previous'}</span>
      </button>}
      <div className="photo-zoom">
        <button type="button" aria-label={smaller} title={smaller} disabled={!ready || view.zoom <= 1}
          onClick={() => change(1 / 1.5)}>−</button>
        <button ref={fitButton} type="button" disabled={!ready} onClick={() => setView(fit)}>{fr ? 'Ajuster' : 'Fit'}</button>
        <button type="button" aria-label={larger} title={larger} disabled={!ready || view.zoom >= limit}
          onClick={() => change(1.5)}>+</button>
      </div>
      {turn && <button className="photo-next" type="button" aria-label={next} title={next} onClick={() => turn(1)}>
        <span>{fr ? 'Suivante' : 'Next'}</span><Icon name="left" />
      </button>}
    </footer>
  </>;
}
