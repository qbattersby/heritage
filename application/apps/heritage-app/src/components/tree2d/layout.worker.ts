// Family browser, 2026-12-28. AGPL-3.0-only.
import { calculate, type Graph } from './scene';

self.onmessage = ({ data }: MessageEvent<Graph>) => {
  try {
    const geometry = calculate(data);
    const arrays = [geometry.cards, geometry.anchors, geometry.branchSide, geometry.memberships,
      geometry.strokes, ...geometry.crossings, ...geometry.elbows, ...geometry.lines];
    self.postMessage(geometry, { transfer: arrays.map(a => a.buffer) });
  } catch {
    self.postMessage(null);
  }
};
