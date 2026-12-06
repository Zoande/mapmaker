import type { Grid } from './grid.js';

interface Step { cell: number; score: number; label: number; parent: number }

class Frontier {
  private readonly items: Step[] = [];

  private less(a: Step, b: Step) {
    return a.score !== b.score ? a.score < b.score : a.label !== b.label ? a.label < b.label
      : a.cell !== b.cell ? a.cell < b.cell : a.parent < b.parent;
  }

  push(step: Step) {
    const { items } = this;
    let index = items.length;
    items.push(step);
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      if (!this.less(step, items[parent])) break;
      items[index] = items[parent];
      index = parent;
    }
    items[index] = step;
  }

  pop() {
    const { items } = this;
    if (!items.length) return undefined;
    const first = items[0], last = items.pop()!;
    if (!items.length) return first;
    let index = 0;
    for (let child = 1; child < items.length; child = index * 2 + 1) {
      if (child + 1 < items.length && this.less(items[child + 1], items[child])) child++;
      if (!this.less(items[child], last)) break;
      items[index] = items[child];
      index = child;
    }
    items[index] = last;
    return first;
  }
}

export function shortestPaths(
  grid: Grid, starts: readonly number[], cost: (a: number, b: number) => number, stop?: (cell: number) => boolean, diagonals = false,
) {
  const scores = new Float64Array(grid.size).fill(Infinity);
  const previous = new Int32Array(grid.size).fill(-1);
  const queue = new Frontier();
  for (const cell of starts) {
    scores[cell] = 0;
    queue.push({ cell, score: 0, label: 0, parent: -1 });
  }
  for (let step = queue.pop(); step; step = queue.pop()) {
    const { cell, score } = step;
    if (score !== scores[cell]) continue;
    if (stop?.(cell)) break;
    const relax = (next: number) => {
      const distance = score + cost(cell, next);
      if (distance >= scores[next]) return;
      scores[next] = distance;
      previous[next] = cell;
      queue.push({ cell: next, score: distance, label: 0, parent: cell });
    };
    grid.neighbors(cell, relax);
    if (diagonals) grid.diagonals(cell, (next, x, y) => {
      if (Number.isFinite(cost(cell, x)) && Number.isFinite(cost(cell, y))) relax(next);
    });
  }
  return { scores, previous };
}

export function tracePortFrontiers(
  grid: Grid, starts: readonly number[], cost: (a: number, b: number) => number,
) {
  const scores = new Float64Array(grid.size).fill(Infinity);
  const previous = new Int32Array(grid.size).fill(-1);
  const owner = new Int32Array(grid.size).fill(-1);
  const queue = new Frontier();
  for (const [label, cell] of starts.entries()) {
    if (owner[cell] >= 0) throw new Error('Two ports reuse one sea anchor');
    scores[cell] = 0;
    owner[cell] = label;
    queue.push({ cell, score: 0, label, parent: -1 });
  }
  for (let step = queue.pop(); step; step = queue.pop()) {
    const { cell, score, label } = step;
    if (score !== scores[cell] || label !== owner[cell]) continue;
    const relax = (next: number) => {
      const distance = score + cost(cell, next);
      if (distance >= scores[next]) return;
      scores[next] = distance;
      previous[next] = cell;
      owner[next] = label;
      queue.push({ cell: next, score: distance, label, parent: cell });
    };
    grid.neighbors(cell, relax);
    grid.diagonals(cell, (next, x, y) => {
      if (Number.isFinite(cost(cell, x)) && Number.isFinite(cost(cell, y))) relax(next);
    });
  }
  const crossings = new Map<number, { a: number; b: number; score: number }>();
  for (let cell = 0; cell < grid.size; cell++) {
    if (owner[cell] < 0) continue;
    const check = (next: number) => {
      if (owner[next] <= owner[cell]) return;
      const key = owner[cell] * starts.length + owner[next];
      const score = scores[cell] + scores[next] + (cost(cell, next) + cost(next, cell)) / 2;
      if (score < (crossings.get(key)?.score ?? Infinity)) crossings.set(key, { a: cell, b: next, score });
    };
    grid.neighbors(cell, check);
  }
  return [...crossings.values()].map(({ a, b, score }) => ({
    from: owner[a], to: owner[b], score, path: [...tracePath(previous, a), ...tracePath(previous, b).reverse()],
  }));
}

export function tracePath(previous: Int32Array, end: number): number[] {
  const cells = [];
  for (let current = end; current !== -1; current = previous[current]) cells.push(current);
  return cells.reverse();
}

interface Seed { cell: number; label: number; group: number; speed: number }
export function growRegions(
  grid: Grid, groups: Int32Array, seeds: readonly Seed[], footprint: number, resistance: ArrayLike<number>, diagonals = true,
  influence?: (label: number, cell: number) => number,
) {
  const labels = new Int32Array(grid.size);
  const locked = new Uint8Array(grid.size);
  const queue = new Frontier();
  const byLabel = new Map(seeds.map(seed => [seed.label, seed]));
  for (const seed of seeds) {
    if (!grid.fits(seed.cell, footprint, cell => groups[cell] === seed.group && !labels[cell])) {
      throw new Error('Overlapping or infeasible protected seed at ' + grid.point(seed.cell).join(', '));
    }
    grid.fits(seed.cell, footprint, cell => {
      labels[cell] = seed.label;
      locked[cell] = 1;
      queue.push({ cell, label: seed.label, score: grid.distance(grid.point(seed.cell), grid.point(cell)), parent: -1 });
      return true;
    });
  }
  for (let step = queue.pop(); step; step = queue.pop()) {
    const { cell, label, parent, score } = step;
    if (parent >= 0 && labels[cell]) continue;
    const seed = byLabel.get(label)!;
    labels[cell] = label;
    const push = (next: number, stepLength: number) => {
      if (labels[next] || groups[next] !== seed.group) return;
      const effort = stepLength * (resistance[cell] + resistance[next]) / 2 / seed.speed
        * (influence ? influence(label, next) : 1);
      queue.push({ cell: next, parent: cell, label, score: score + effort });
    };
    grid.neighbors(cell, next => push(next, Math.floor(next / grid.spec.columns) === Math.floor(cell / grid.spec.columns) ? grid.dx : grid.dy));
    if (diagonals) grid.diagonals(cell, (next, x, y) => {
      // The eventual winner retains a four-connected path to its seed.
      if (groups[x] === seed.group && groups[y] === seed.group && (labels[x] === label || labels[y] === label)) {
        push(next, Math.hypot(grid.dx, grid.dy));
      }
    });
  }
  for (let i = 0; i < grid.size; i++) {
    if (groups[i] && !labels[i]) throw new Error('Unallocated playable cell at ' + grid.point(i).join(', '));
  }
  return { labels, locked };
}

function canRemove(grid: Grid, labels: Int32Array, cell: number) {
  const adjacent: number[] = [];
  const label = labels[cell];
  grid.neighbors(cell, next => { if (labels[next] === label) adjacent.push(next); });
  if (adjacent.length <= 1) return adjacent.length === 1;
  const x = cell % grid.spec.columns, y = Math.floor(cell / grid.spec.columns);
  const allowed = new Set<number>();
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
    const index = grid.cell(x + i, y + j);
    if (index >= 0 && index !== cell && labels[index] === label) allowed.add(index);
  }
  const queue = [adjacent[0]];
  allowed.delete(adjacent[0]);
  for (let i = 0; i < queue.length; i++) {
    grid.neighbors(queue[i], next => {
      if (allowed.delete(next)) queue.push(next);
    });
  }
  return adjacent.every(neighbor => !allowed.has(neighbor));
}

export function rebalance(
  grid: Grid, labels: Int32Array, locked: Uint8Array, groups: Int32Array, target: readonly number[], passes: number,
) {
  const counts = new Int32Array(target.length);
  for (const label of labels) counts[label]++;
  const error = () => target.reduce((sum, cells, label) => label === 0 ? sum : sum + Math.abs(cells - counts[label]), 0);
  const history = [error()];
  for (let pass = 0; pass < passes; pass++) {
    let moves = 0;
    for (let i = 0; i < grid.size; i++) {
      const cell = pass % 2 ? grid.size - 1 - i : i;
      const owner = labels[cell];
      if (!owner || locked[cell] || counts[owner] - target[owner] <= Math.max(2, target[owner] * 0.045)) continue;
      const neighbors = new Map<number, number>();
      grid.neighbors(cell, next => {
        if (groups[next] === groups[cell]) neighbors.set(labels[next], (neighbors.get(labels[next]) ?? 0) + 1);
      });
      const stolen = [...neighbors.entries()].filter(([label, shared]) => label !== owner
        && shared >= Math.max(1, neighbors.get(owner) ?? 0)
        && counts[label] < target[label] - 1)
        .sort(([a], [b]) => (target[b] - counts[b]) / target[b] - (target[a] - counts[a]) / target[a] || a - b)[0]?.[0];
      if (stolen === undefined || !canRemove(grid, labels, cell)) continue;
      labels[cell] = stolen;
      counts[owner]--;
      counts[stolen]++;
      moves++;
    }
    history.push(error());
    if (!moves) break;
  }
  return history;
}
