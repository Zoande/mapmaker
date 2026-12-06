import type { Point } from '../model/geometry.js';

interface Control { point: Point; label: number }
interface Entry extends Control { order: number }
interface Branch { entry: Entry; axis: 0 | 1; left?: Branch; right?: Branch }

/** Exact nearest-point lookup for dense control sets on a planar or periodic grid. */
export function nearestControlIndex(controls: readonly Control[], wrapWidth?: number) {
  const entries = controls.flatMap(({ point, label }, order): Entry[] => {
    const entry = { point, label, order };
    return wrapWidth === undefined ? [entry] : [entry,
      { ...entry, point: [point[0] - wrapWidth, point[1]] },
      { ...entry, point: [point[0] + wrapWidth, point[1]] }];
  });
  const build = (points: Entry[], axis: 0 | 1): Branch | undefined => {
    if (!points.length) return undefined;
    points.sort((a, b) => a.point[axis] - b.point[axis] || a.order - b.order);
    const middle = Math.floor(points.length / 2);
    const nextAxis = axis === 0 ? 1 : 0;
    return { entry: points[middle], axis, left: build(points.slice(0, middle), nextAxis),
      right: build(points.slice(middle + 1), nextAxis) };
  };
  const root = build(entries, 0);
  if (!root) throw new Error('A nearest control index needs at least one control');
  return (point: Point) => {
    let best = root.entry, squared = Infinity;
    const search = (branch: Branch | undefined) => {
      if (!branch) return;
      const { entry, axis, left, right } = branch;
      const dx = point[0] - entry.point[0], dy = point[1] - entry.point[1];
      const candidate = dx * dx + dy * dy;
      if (candidate < squared || candidate === squared && entry.order < best.order) {
        squared = candidate;
        best = entry;
      }
      const delta = axis === 0 ? dx : dy;
      search(delta < 0 ? left : right);
      if (delta * delta <= squared) search(delta < 0 ? right : left);
    };
    search(root);
    return { label: best.label, distance: Math.sqrt(squared) };
  };
}
