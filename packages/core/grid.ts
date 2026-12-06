import type { Point } from '../model/geometry.js';

export const modulo = (value: number, period: number) => ((value % period) + period) % period;

export interface GridSpec {
  columns: number;
  rows: number;
  width: number;
  height: number;
  wrapX: boolean;
}

export class Grid {
  readonly size: number;
  readonly dx: number;
  readonly dy: number;

  constructor(readonly spec: GridSpec) {
    this.size = spec.columns * spec.rows;
    if (!Number.isSafeInteger(spec.columns) || !Number.isSafeInteger(spec.rows)
      || spec.columns < 3 || spec.rows < 3 || this.size > 16_000_000
      || !Number.isFinite(spec.width) || spec.width <= 0 || !Number.isFinite(spec.height) || spec.height <= 0) {
      throw new Error('Unsupported grid dimensions (minimum 3 × 3, maximum 16 million cells)');
    }
    this.dx = spec.width / spec.columns;
    this.dy = spec.height / spec.rows;
  }

  cell(x: number, y: number): number {
    const { columns, rows, wrapX } = this.spec;
    if (y < 0 || y >= rows) return -1;
    if (wrapX) x = modulo(x, columns);
    return x < 0 || x >= columns ? -1 : y * columns + x;
  }

  at([x, y]: Point): number {
    const { width, height, wrapX, columns, rows } = this.spec;
    if (y < 0 || y > height || !wrapX && (x < 0 || x > width)) return -1;
    const column = Math.floor((wrapX ? modulo(x, width) : x) / this.dx);
    return this.cell(Math.min(columns - 1, column), Math.min(rows - 1, Math.floor(y / this.dy)));
  }

  point(cell: number): Point {
    return [(cell % this.spec.columns + 0.5) * this.dx, (Math.floor(cell / this.spec.columns) + 0.5) * this.dy];
  }

  neighbors(cell: number, visit: (next: number) => void): void {
    const { columns, wrapX } = this.spec;
    const x = cell % columns;
    if (x > 0) visit(cell - 1);
    else if (wrapX) visit(cell + columns - 1);
    if (x < columns - 1) visit(cell + 1);
    else if (wrapX) visit(cell - columns + 1);
    if (cell >= columns) visit(cell - columns);
    if (cell + columns < this.size) visit(cell + columns);
  }

  diagonals(index: number, visit: (next: number, horizontal: number, vertical: number) => void): void {
    const x = index % this.spec.columns;
    const y = Math.floor(index / this.spec.columns);
    for (const dx of [-1, 1]) for (const dy of [-1, 1]) {
      const next = this.cell(x + dx, y + dy);
      if (next >= 0) visit(next, this.cell(x + dx, y), this.cell(x, y + dy));
    }
  }

  atBoundary(cell: number): boolean {
    const { columns, wrapX } = this.spec;
    return cell < columns || cell >= this.size - columns
      || !wrapX && (cell % columns === 0 || cell % columns === columns - 1);
  }

  // Map-unit X displacement on the shortest side of a periodic seam.
  deltaX(from: number, to: number): number {
    const dx = to - from;
    const { width } = this.spec;
    return this.spec.wrapX && Math.abs(dx) > width / 2 ? dx - Math.sign(dx) * width : dx;
  }

  distance(a: Point, b: Point): number {
    return Math.hypot(this.deltaX(a[0], b[0]), b[1] - a[1]);
  }

  // A square around the center must fit in the requested region at the
  // working resolution. The caller chooses its label/medium predicate.
  fits(cell: number, size: number, accepts: (neighbor: number) => boolean): boolean {
    const x = cell % this.spec.columns;
    const y = Math.floor(cell / this.spec.columns);
    const radius = (size - 1) / 2;
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        const neighbor = this.cell(x + dx, y + dy);
        if (neighbor < 0 || !accepts(neighbor)) return false;
      }
    }
    return true;
  }
}

export function components(grid: Grid, equivalent: (a: number, b: number) => boolean) {
  const labels = new Int32Array(grid.size).fill(-1);
  const groups: { cells: number[]; boundary: boolean }[] = [];
  for (let start = 0; start < grid.size; start++) {
    if (labels[start] !== -1) continue;
    const id = groups.length;
    const cells = [start];
    let boundary = false;
    labels[start] = id;
    const expand = (next: number) => {
      if (labels[next] !== -1 || !equivalent(start, next)) return;
      labels[next] = id;
      cells.push(next);
    };
    for (let head = 0; head < cells.length; head++) {
      const current = cells[head];
      boundary ||= grid.atBoundary(current);
      grid.neighbors(current, expand);
    }
    groups.push({ cells, boundary });
  }
  return { labels, groups };
}

export function distanceSteps(grid: Grid, seeds: Iterable<number>, passable: (cell: number) => boolean = () => true) {
  const steps = new Int32Array(grid.size).fill(-1);
  const queue = new Int32Array(grid.size);
  let length = 0;
  for (const cell of seeds) {
    if (steps[cell] !== -1) continue;
    steps[cell] = 0;
    queue[length++] = cell;
  }
  let current = 0;
  const expand = (next: number) => {
    if (steps[next] !== -1 || !passable(next)) return;
    steps[next] = steps[current] + 1;
    queue[length++] = next;
  };
  for (let i = 0; i < length; i++) {
    current = queue[i];
    grid.neighbors(current, expand);
  }
  return steps;
}
