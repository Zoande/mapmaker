import type { Ring } from '../model/geometry.js';
import type { Grid } from './grid.js';

export interface Polygon { outer: Ring; holes: readonly Ring[] }

// The scanline uses a half-open fill rule so shared edges never paint twice.
// Polygon coordinates already use the primary extent, including seam fragments.
export function scanPolygon(grid: Grid, polygon: Polygon, write: (cell: number) => void): void {
  const { columns, rows } = grid.spec;
  const crossings: number[][] = Array.from({ length: rows }, () => []);
  for (const ring of [polygon.outer, ...polygon.holes]) {
    for (let i = 0; i < ring.length; i++) {
      const [ax, ay] = ring[i];
      const [bx, by] = ring[(i + 1) % ring.length];
      if (ay === by) continue;
      const start = Math.max(0, Math.ceil(Math.min(ay, by) / grid.dy - 0.5));
      const end = Math.min(rows, Math.ceil(Math.max(ay, by) / grid.dy - 0.5));
      for (let row = start; row < end; row++) {
        const y = (row + 0.5) * grid.dy;
        crossings[row].push(ax + (y - ay) * (bx - ax) / (by - ay));
      }
    }
  }
  for (let row = 0; row < rows; row++) {
    const x = crossings[row].sort((a, b) => a - b);
    if (x.length % 2 !== 0) throw new Error('Polygon has an invalid scanline crossing count');
    for (let i = 0; i < x.length; i += 2) {
      const start = Math.max(0, Math.ceil(x[i] / grid.dx - 0.5));
      const end = Math.min(columns, Math.ceil(x[i + 1] / grid.dx - 0.5));
      for (let column = start; column < end; column++) write(row * columns + column);
    }
  }
}
