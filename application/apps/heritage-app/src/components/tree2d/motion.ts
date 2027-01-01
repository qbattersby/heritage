/* Movement belongs to the current interaction. Never delay a navigation, a
   read, a write, or the user's next gesture for an animation. AGPL-3.0-only. */
import type { Camera, Frame } from './viewport';

const easing = 'cubic-bezier(.21,.81,.29,1)';
function animate(element: Element, frames: Keyframe[], duration: number, id: string) {
  if (!element.animate || !window.matchMedia('(prefers-reduced-motion: no-preference)').matches) return;
  return element.animate(frames, { duration, easing, id });
}

// One composited layer already contains the photo cards and connector bitmap.
// Only deliberate camera jumps use this. Keep within the overscan buffer,
// even when a search crosses an entire tree in a single step.
export function glide(layer: HTMLElement, before: Camera, frame: Frame) {
  const { pad, width, height, x, y, scale } = frame;
  const ratio = before.scale / scale;
  const start = Math.max(.91, Math.min(1.12, ratio));
  const offset = (span: number, delta: number) => {
    const edge = Math.max(0, (span / 2 + pad) * start - span / 2 - 4);
    return Math.max(-edge, Math.min(edge, delta));
  };
  const dx = offset(width, before.x + (width / 2 - x) * ratio - width / 2);
  const dy = offset(height, before.y + (height / 2 - y) * ratio - height / 2);
  if (Math.hypot(dx, dy) < 2 && Math.abs(start - 1) < .01) return;
  const left = dx + width / 2 - (width / 2 + pad) * start;
  const top = dy + height / 2 - (height / 2 + pad) * start;
  return animate(layer, [
    { transform: 'translate3d(' + left + 'px,' + top + 'px,0) scale(' + start + ')' },
    { transform: layer.style.transform },
  ], Math.abs(start - 1) > .05 ? 190 : 270, 'heritage-recenter');
}

// Store geometry alone, scoped to one ephemeral navigation entry. An old
// origin is meaningless after a slow read, a rotation, or browser Back.
const origins = new WeakMap<object, { from: DOMRect; at: number; width: number }>();
export function rememberPortrait(visit: object, element?: Element | null) {
  if (!element) return;
  const from = element.getBoundingClientRect();
  if (from.width) origins.set(visit, { from, at: performance.now(), width: window.innerWidth });
}
export function openPortrait(visit: object, element?: Element | null) {
  const origin = origins.get(visit);
  if (!origin || !element || origin.width !== window.innerWidth || performance.now() - origin.at > 650) return;
  const { from } = origin;
  const to = element.getBoundingClientRect();
  if (!to.width) return;
  const dx = from.left + from.width / 2 - to.left - to.width / 2;
  const dy = from.top + from.height / 2 - to.top - to.height / 2;
  const distance = Math.hypot(dx, dy);
  const travel = Math.min(1, 360 / Math.max(distance, 1));
  const scale = Math.max(.3, Math.min(1, from.width / to.width));
  return animate(element, [
    { transform: 'translate(' + dx * travel + 'px,' + dy * travel + 'px) scale(' + scale + ')', opacity: travel },
    { transform: 'none', opacity: 1 },
  ], distance > 200 ? 320 : 245, 'heritage-portrait');
}

export function returnToTree(element: HTMLElement) {
  return animate(element, [{ opacity: .65, translate: '0 5px' }, { opacity: 1, translate: '0 0' }],
    190, 'heritage-return');
}

// Family is a scrolling diagram. Match the horizontal movement of its cards
// to the inspector opening and closing, without a second layout pass.
export function shiftFamily(element: HTMLElement, dx: number) {
  if (Math.abs(dx) < 2) return;
  return animate(element, [{ translate: dx + 'px 0' }, { translate: '0 0' }], 245, 'heritage-family');
}
