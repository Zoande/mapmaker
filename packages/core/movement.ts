import type { Point } from '../model/geometry.js';
import type { NormalizedGeography } from '../model/geography.js';
import type { Scenario } from '../model/scenario.js';
import type { Crossing } from './boundaries.js';
import { traceProtectedWaterway } from './islands.js';
import type { generalize } from './islands.js';
import type { partition as partitionMap } from './partition.js';
import type { Grid } from './grid.js';
import { components, distanceSteps } from './grid.js';
import { shortestPaths, tracePath, tracePortFrontiers } from './search.js';

export interface Route {
  id: string;
  type: 'road' | 'sea' | 'port';
  from: string;
  to: string;
  points: Point[];
  length: number;
  // Port approaches are land up to this point. Only the next one-cell
  // segment is an authorized land-to-water transition.
  shoreIndex?: number;
}
export interface Port {
  id: string;
  province: string;
  component: string;
  land: Point;
  water: Point;
}

function stepLength(grid: Grid, a: number, b: number) {
  if (Math.floor(a / grid.spec.columns) === Math.floor(b / grid.spec.columns)) return grid.dx;
  return a % grid.spec.columns === b % grid.spec.columns ? grid.dy : Math.hypot(grid.dx, grid.dy);
}

export function lineSamples(grid: Grid, a: Point, b: Point, consume: (point: Point) => boolean) {
  const dx = grid.deltaX(a[0], b[0]);
  const dy = b[1] - a[1];
  const along = (origin: number, delta: number, cell: number) => {
    if (!delta) return Infinity;
    const boundary = (delta > 0 ? Math.floor(origin / cell) + 1 : Math.ceil(origin / cell) - 1) * cell;
    return (boundary - origin) / delta;
  };
  const stepX = dx ? grid.dx / Math.abs(dx) : Infinity;
  const stepY = dy ? grid.dy / Math.abs(dy) : Infinity;
  let nextX = along(a[0], dx, grid.dx), nextY = along(a[1], dy, grid.dy);
  if (!consume(a) || !consume(b)) return false;
  for (let previous = 0; previous < 1;) {
    const next = Math.min(1, nextX, nextY);
    if (next - previous > 1e-12) {
      const t = (previous + next) / 2;
      if (!consume([a[0] + dx * t, a[1] + dy * t])) return false;
    }
    if (nextX <= next + 1e-12) nextX += stepX;
    if (nextY <= next + 1e-12) nextY += stepY;
    previous = next;
  }
  return true;
}

function shorten(grid: Grid, path: readonly number[], legal: (cell: number) => boolean, margin = 0) {
  if (path.length <= 1) return path.map(cell => grid.point(cell));
  const result = [grid.point(path[0])];
  for (let from = 0; from < path.length - 1;) {
    let end = from + 1;
    const a = grid.point(path[from]);
    // Bound look-ahead. Failed shortcuts leave the original legal cell path.
    for (let to = Math.min(path.length - 1, from + 55); to > end; to--) {
      const b = grid.point(path[to]);
      const safe = lineSamples(grid, a, b, point => {
        if (!legal(grid.at(point))) return false;
        if (!margin) return true;
        const [x, y] = point;
        return legal(grid.at([x + grid.dx * margin, y])) && legal(grid.at([x - grid.dx * margin, y]))
          && legal(grid.at([x, y + grid.dy * margin])) && legal(grid.at([x, y - grid.dy * margin]));
      });
      if (safe) { end = to; break; }
    }
    result.push(grid.point(path[end]));
    from = end;
  }
  return result;
}

function length(grid: Grid, points: readonly Point[]) {
  return points.slice(1).reduce((sum, point, i) => sum + grid.distance(points[i], point), 0);
}

interface Approach { cell: number; water: number; sea: number }
export interface StrategicPort { id: string; country: string; point: Point; searchRadius: number }

export function routeMap(
  geography: ReturnType<typeof generalize>,
  partition: ReturnType<typeof partitionMap>,
  adjacency: readonly Crossing[],
  seaLinks: number,
  strategicPorts: readonly StrategicPort[] = [],
  seaRouting: 'pairwise' | 'frontier' = 'pairwise',
  seaCorridors: NonNullable<Scenario['seaCorridors']> = [],
  waterways: NonNullable<NormalizedGeography['waterways']> = [],
) {
  const { grid, land, retained, finalWater } = geography;
  const { labels, fields, provinces } = partition;
  const provinceAt = (cell: number) => provinces[labels[cell] - 1];
  const landPaths = shortestPaths(grid, provinces.map(province => province.anchor),
    (a, b) => labels[a] !== labels[b] ? Infinity : stepLength(grid, a, b) * (fields.resistance[a] + fields.resistance[b]) / 2, undefined, true);
  const routes: Route[] = [];
  for (const pair of adjacency) {
    const [a, b] = [provinces[pair.first - 1], provinces[pair.second - 1]];
    let winner: [number, number] | undefined;
    let score = Infinity;
    for (const [left, right] of pair.cells) {
      const distance = landPaths.scores[left] + landPaths.scores[right]
        + stepLength(grid, left, right) * (fields.resistance[left] + fields.resistance[right]);
      if (distance < score) { score = distance; winner = [left, right]; }
    }
    if (!winner) throw new Error('No land crossing for ' + a.id + ' / ' + b.id);
    const [left, right] = winner;
    const points = [
      ...shorten(grid, tracePath(landPaths.previous, left), cell => labels[cell] === pair.first, 0.23),
      ...shorten(grid, tracePath(landPaths.previous, right), cell => labels[cell] === pair.second, 0.23).reverse(),
    ];
    routes.push({ id: 'road-' + a.id + '-' + b.id, type: 'road', from: a.id, to: b.id, points, length: length(grid, points) });
  }

  const ocean = (cell: number) => cell >= 0 && !land[cell] && finalWater.ocean.has(finalWater.labels[cell]);
  const landSeeds = retained.flatMap(component => component.cells);
  const depth = distanceSteps(grid, landSeeds);
  const nav = new Uint8Array(grid.size);
  const approaches = new Int32Array(grid.size).fill(-1);
  const queue: number[] = [];
  const waterFootprint = geography.report.policy.minNavigableChannelWidth;
  for (let cell = 0; cell < grid.size; cell++) {
    if (!ocean(cell) || !grid.fits(cell, waterFootprint, ocean)) continue;
    nav[cell] = 1;
    approaches[cell] = cell;
    queue.push(cell);
  }
  let current = 0;
  const backfill = (cell: number) => {
    if (!ocean(cell) || approaches[cell] >= 0) return;
    approaches[cell] = current;
    queue.push(cell);
  };
  for (let i = 0; i < queue.length; i++) {
    current = queue[i];
    grid.neighbors(current, backfill);
  }

  type Site = Approach & { component: typeof retained[number]; cost: number; designation?: string };
  const chosen: Site[] = [];
  const coast: Site[] = [];
  // An isthmus can face disconnected navigable basins. Each needs its own
  // access through continental roads so its offshore provinces can be reached.
  const basins = seaRouting === 'frontier'
    ? waterFootprint === 1 ? finalWater.labels : components(grid, (a, b) => nav[a] === nav[b]).labels
    : undefined;
  const occupied = new Set<number>();
  for (const component of retained) {
    const bestApproaches = new Map<string, Site[]>();
    for (const cell of component.cells) {
      const p = provinceAt(cell);
      grid.neighbors(cell, water => {
        if (!ocean(water) || approaches[water] < 0) return;
        let sea = water, approach = 0;
        while (approaches[sea] !== sea && approach < 12) { sea = approaches[sea]; approach++; }
        if (!nav[sea]) return;
        const cost = landPaths.scores[cell] + approach * Math.min(grid.dx, grid.dy) * 2.2
          + (p.urban ? 0 : 2.2 * Math.min(grid.dx, grid.dy));
        const site = { cell, water, sea, component, cost };
        if (strategicPorts.length) coast.push(site);
        const key = basins ? p.country + ':' + basins[sea] : p.country;
        const candidates = bestApproaches.get(key) ?? [];
        if (!basins && cost < (candidates[0]?.cost ?? Infinity)) bestApproaches.set(key, [site]);
        if (basins) {
          candidates.push(site);
          bestApproaches.set(key, candidates);
        }
      });
    }
    if (!bestApproaches.size && component.shore.size) throw new Error('No navigable port for ' + component.id);
    const sites = [...bestApproaches.values()].map(candidates => {
      const site = candidates.sort((a, b) => a.cost - b.cost || a.cell - b.cell)
        .find(candidate => !basins || !occupied.has(candidate.sea));
      if (site) occupied.add(site.sea);
      return site;
    }).filter(site => site !== undefined);
    chosen.push(...sites.sort((a, b) => a.cost - b.cost || a.cell - b.cell));
  }
  for (const request of strategicPorts) {
    const nearest = coast.filter(site => provinceAt(site.cell).country === request.country)
      .map(site => ({ site, distance: grid.distance(request.point, grid.point(site.cell)) }))
      .sort((a, b) => a.distance - b.distance || a.site.cost - b.site.cost || a.site.cell - b.site.cell);
    if (!nearest.length || nearest[0].distance > request.searchRadius) {
      const closest = nearest.length ? ' (nearest approach ' + Math.round(nearest[0].distance) + ' map units away)' : '';
      throw new Error('Strategic port has no safe coastal approach: ' + request.id + closest);
    }
    const matches = nearest.filter(site => site.distance <= request.searchRadius);
    const match = matches.find(({ site }) => {
      const current = chosen.find(port => port.sea === site.sea);
      return !current || !current.designation && provinceAt(current.cell).country === request.country;
    })?.site;
    if (!match) throw new Error('Strategic port has no distinct water anchor: ' + request.id);
    const existing = chosen.find(port => port.sea === match.sea);
    if (existing) existing.designation = request.id;
    else chosen.push({ ...match, designation: request.id });
  }
  const ports: Port[] = [];
  for (const [i, approach] of chosen.entries()) {
    const { cell, water, sea, component } = approach;
    const id = 'port-' + (approach.designation ?? String(i + 1).padStart(3, '0'));
    const p = provinceAt(cell);
    const points = shorten(grid, tracePath(landPaths.previous, cell), next => labels[next] === p.label, 0.23);
    const shoreIndex = points.length - 1;
    let next = water;
    const waterPath = [next];
    while (next !== sea) { next = approaches[next]; waterPath.push(next); }
    points.push(...shorten(grid, waterPath, water => ocean(water), 0.17));
    ports.push({ id, province: p.id, component: component.id, land: grid.point(cell), water: grid.point(sea) });
    routes.push({ id: 'approach-' + id, type: 'port', from: p.id, to: id, points, length: length(grid, points), shoreIndex });
  }

  const oceanCost = (a: number, b: number) => nav[b]
    ? stepLength(grid, a, b) * (1 + 3 / Math.max(1, depth[b])) : Infinity;
  const seaEdges = seaRouting === 'frontier' ? tracePortFrontiers(grid, chosen.map(port => port.sea), oceanCost) : [];
  for (let from = 0; seaRouting === 'pairwise' && from < ports.length - 1; from++) {
    const targets = new Set(chosen.slice(from + 1).map(approach => approach.sea));
    const { scores, previous } = shortestPaths(grid, [chosen[from].sea], oceanCost, cell => { targets.delete(cell); return targets.size === 0; }, true);
    for (let to = from + 1; to < ports.length; to++) {
      const cell = chosen[to].sea;
      if (Number.isFinite(scores[cell])) seaEdges.push({ from, to, score: scores[cell], path: tracePath(previous, cell) });
    }
  }
  seaEdges.sort((a, b) => a.score - b.score || a.from - b.from || a.to - b.to);
  const linked = ports.map((_, i) => i);
  const find = (i: number) => {
    while (linked[i] !== i) { linked[i] = linked[linked[i]]; i = linked[i]; }
    return i;
  };
  const skipped: typeof seaEdges = [];
  const nearestSeaLinks = ports.map(() => [] as { to: number; length: number }[]);
  const add = ({ from, to, path, score }: typeof seaEdges[number], authoredPoints?: Point[]) => {
    const points = authoredPoints ?? shorten(grid, path, cell => nav[cell] === 1, 0.12);
    if (points.length < 2) throw new Error('Two ports reuse one sea anchor');
    routes.push({ id: 'sea-' + ports[from].id + '-' + ports[to].id, type: 'sea',
      from: ports[from].id, to: ports[to].id, points, length: length(grid, points) });
    nearestSeaLinks[from].push({ to, length: score });
    nearestSeaLinks[to].push({ to: from, length: score });
  };
  const forced = new Set<string>();
  const pairKey = (from: number, to: number) => `${Math.min(from, to)}:${Math.max(from, to)}`;
  for (const { waterway: id, fromPort, toPort } of seaCorridors) {
    const from = chosen.findIndex(port => port.designation === fromPort);
    const to = chosen.findIndex(port => port.designation === toPort);
    const waterway = waterways.find(feature => feature.id === id && feature.protected);
    if (!waterway || from < 0 || to < 0) throw new Error('Undefined protected waterway or strategic port for sea corridor ' + id);
    const path = traceProtectedWaterway(grid, land, waterway, waterFootprint);
    if (path.length < 2 || !path.every(cell => nav[cell])) throw new Error('Sea corridor ' + id + ' is outside the navigable water grid');
    const occupied = new Set(path);
    const pathToGate = (port: number, gate: number) => {
      const { scores, previous } = shortestPaths(grid, [chosen[port].sea], (a, b) =>
        b !== gate && occupied.has(b) ? Infinity : oceanCost(a, b), cell => cell === gate, true);
      if (!Number.isFinite(scores[gate])) throw new Error('No safe ' + id + ' corridor approach for ' + ports[port].id);
      return tracePath(previous, gate);
    };
    const before = pathToGate(from, path[0]);
    const after = pathToGate(to, path.at(-1)!).reverse();
    const legal = (cell: number) => nav[cell] === 1;
    const points = [...shorten(grid, before, legal, 0.12), ...shorten(grid, path, legal, 0.12).slice(1),
      ...shorten(grid, after, legal, 0.12).slice(1)];
    const combined = [...before, ...path.slice(1), ...after.slice(1)];
    const score = combined.slice(1).reduce((sum, cell, i) => sum + oceanCost(combined[i], cell), 0);
    add({ from, to, path: combined, score }, points);
    forced.add(pairKey(from, to));
    linked[find(from)] = find(to);
  }
  for (const edge of seaEdges) {
    if (forced.has(pairKey(edge.from, edge.to))) continue;
    if (find(edge.from) === find(edge.to)) { skipped.push(edge); continue; }
    linked[find(edge.from)] = find(edge.to);
    add(edge);
  }
  const traveled = (from: number, to: number) => {
    const distances = new Float64Array(ports.length).fill(Infinity);
    distances[from] = 0;
    for (let i = 0; i < ports.length - 1; i++) {
      for (const [id, neighbors] of nearestSeaLinks.entries()) {
        for (const link of neighbors) distances[link.to] = Math.min(distances[link.to], distances[id] + link.length);
      }
    }
    return distances[to];
  };
  let extra = 0;
  for (const edge of skipped) {
    if (extra >= seaLinks) break;
    if (traveled(edge.from, edge.to) > edge.score * 1.32) { add(edge); extra++; }
  }
  return { routes, ports, availableSeaPaths: seaEdges.length, alternateRoutes: extra, requiredCorridors: seaCorridors.length };
}
