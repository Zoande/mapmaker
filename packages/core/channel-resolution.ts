import type { NormalizedGeography } from '../model/geography.js';
import type { Point } from '../model/geometry.js';
import { Grid } from './grid.js';
import { scanPolygon } from './scanline.js';
import { shortestPaths, tracePath } from './search.js';

function localGrid(grid: Grid, a: Point, b: Point, factor: number) {
  const pad = Math.max(grid.dx * 4, grid.dy * 4, grid.distance(a, b) * 0.22);
  const x = Math.max(0, Math.floor((Math.min(a[0], b[0]) - pad) / grid.dx));
  const y = Math.max(0, Math.floor((Math.min(a[1], b[1]) - pad) / grid.dy));
  const right = Math.min(grid.spec.columns, Math.ceil((Math.max(a[0], b[0]) + pad) / grid.dx));
  const bottom = Math.min(grid.spec.rows, Math.ceil((Math.max(a[1], b[1]) + pad) / grid.dy));
  const width = (right - x) * grid.dx, height = (bottom - y) * grid.dy;
  const fine = new Grid({ width, height, columns: (right - x) * factor, rows: (bottom - y) * factor, wrapX: false });
  const point = ([px, py]: Point): Point => [px - x * grid.dx, py - y * grid.dy];
  return { fine, point, x, y };
}

function pathExists(grid: Grid, source: Int32Array, start: number, end: number, a: Point, b: Point) {
  if (source[start] || source[end]) return false;
  const pad = Math.max(grid.dx * 4, grid.dy * 4, grid.distance(a, b) * 0.13);
  const left = Math.min(a[0], b[0]) - pad, right = Math.max(a[0], b[0]) + pad;
  const top = Math.min(a[1], b[1]) - pad, bottom = Math.max(a[1], b[1]) + pad;
  const pending = [start];
  const reached = new Set(pending);
  for (let cursor = 0; cursor < pending.length && !reached.has(end); cursor++) {
    grid.neighbors(pending[cursor], next => {
      if (source[next] || reached.has(next)) return;
      const [x, y] = grid.point(next);
      if (x < left || x > right || y < top || y > bottom) return;
      reached.add(next);
      pending.push(next);
    });
  }
  return reached.has(end);
}

export function resolveSubcellChannels(grid: Grid, source: Int32Array, geography: NormalizedGeography, factor: number, limit: number) {
  const corrections: { id: string; leg: number; clearedCells: number; sourceSampling: number }[] = [];
  if (!factor) return corrections;
  for (const feature of geography.waterways ?? []) {
    if (!feature.protected) continue;
    for (let leg = 1; leg < feature.points.length; leg++) {
      const a = feature.points[leg - 1], b = feature.points[leg];
      if (pathExists(grid, source, grid.at(a), grid.at(b), a, b)) continue;
      if (grid.spec.wrapX && Math.abs(a[0] - b[0]) > grid.spec.width / 2) {
        throw new Error('Subcell analysis at a periodic seam requires an explicit intermediate waypoint: ' + feature.id);
      }
      const { fine, point, x, y } = localGrid(grid, a, b, factor);
      const finerLand = new Uint8Array(fine.size);
      for (const land of geography.land) for (const polygon of land.polygons) {
        scanPolygon(fine, { outer: polygon.outer.map(point), holes: polygon.holes.map(ring => ring.map(point)) },
          cell => { finerLand[cell] = 1; });
      }
      const native = (cell: number) => grid.cell(x + Math.floor((cell % fine.spec.columns) / factor),
        y + Math.floor(Math.floor(cell / fine.spec.columns) / factor));
      const first = fine.at(point(a)), last = fine.at(point(b));
      if (finerLand[first] || finerLand[last]) throw new Error('Protected channel endpoint is on source land: ' + feature.id);
      const { scores, previous } = shortestPaths(fine, [first], (from, to) => finerLand[to] ? Infinity
        : native(from) === native(to) || !source[native(to)] ? 1 : 7, cell => cell === last);
      if (!Number.isFinite(scores[last])) throw new Error('No source-water passage at the finer resolution: ' + feature.id + ' leg ' + leg);
      const remove = new Set(tracePath(previous, last).map(native).filter(cell => source[cell]));
      if (remove.size > limit) {
        throw new Error('Protected channel ' + feature.id + ' needs ' + remove.size + ' native cells, beyond the allowed ' + limit);
      }
      for (const cell of remove) source[cell] = 0;
      corrections.push({ id: feature.id, leg, clearedCells: remove.size, sourceSampling: factor });
    }
  }
  return corrections;
}
