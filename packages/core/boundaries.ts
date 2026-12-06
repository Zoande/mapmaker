import { isSimpleRing, ringContains, ringMeasurements } from '../model/geometry.js';
import type { Point } from '../model/geometry.js';
import type { Grid } from './grid.js';
import type { Polygon } from './scanline.js';
import { scanPolygon } from './scanline.js';

export interface SharedArc {
  left: number;
  right: number;
  points: Point[];
  seam: boolean;
}
interface Edge { u: number; v: number; left: number; right: number; seam: boolean }
export interface Crossing { first: number; second: number; cells: [number, number][]; length: number }

const keyOf = (a: number, b: number) => Math.min(a, b) + ':' + Math.max(a, b);

function boundaryEdges(grid: Grid, labels: Int32Array) {
  const { columns, rows, wrapX } = grid.spec;
  const stride = columns + 1;
  const edges: Edge[] = [];
  const adjacency = new Map<string, Crossing>();
  const get = (cell: number) => cell >= 0 ? labels[cell] : 0;
  const addPair = (a: number, b: number, length: number) => {
    const first = get(a), second = get(b);
    if (!first || !second || first === second) return;
    const key = keyOf(first, second);
    if (!adjacency.has(key)) adjacency.set(key, { first: Math.min(first, second), second: Math.max(first, second), cells: [], length: 0 });
    const pair = adjacency.get(key)!;
    pair.cells.push(first < second ? [a, b] : [b, a]);
    pair.length += length;
  };
  for (let y = 0; y <= rows; y++) {
    for (let x = 0; x < columns; x++) {
      const above = grid.cell(x, y - 1), below = grid.cell(x, y);
      const left = get(above), right = get(below);
      if (left === right) continue;
      const u = y * stride + x;
      edges.push({ u, v: u + 1, left, right, seam: false });
      addPair(above, below, grid.dx);
    }
  }
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x <= columns; x++) {
      // Vertical paths run down the map, so their right side faces west.
      const west = x === 0 ? -1 : grid.cell(x - 1, y);
      const east = x === columns ? -1 : grid.cell(x, y);
      const left = get(east), right = get(west);
      const seam = wrapX && (x === 0 || x === columns);
      if (left !== right) {
        const u = y * stride + x;
        edges.push({ u, v: u + stride, left, right, seam });
      }
      if (!seam) addPair(west, east, grid.dy);
      else if (x === 0) addPair(grid.cell(columns - 1, y), east, grid.dy);
    }
  }
  return { edges, adjacency };
}

function simplify(line: readonly Point[], closed: boolean) {
  const original = closed ? line.slice(0, -1) : line;
  const trimmed = original.filter(([x, y], i) => {
    if (!closed && (i === 0 || i === original.length - 1)) return true;
    const [ax, ay] = original[(i + original.length - 1) % original.length];
    const [bx, by] = original[(i + 1) % original.length];
    return Math.abs((x - ax) * (by - y) - (y - ay) * (bx - x)) > 1e-8;
  });
  return closed ? [...trimmed, trimmed[0]] : trimmed;
}

function arcsFromEdges(edges: Edge[], point: (vertex: number) => Point): SharedArc[] {
  const incident = new Map<number, number[]>();
  edges.forEach(({ u, v }, i) => {
    for (const vertex of [u, v]) {
      if (!incident.has(vertex)) incident.set(vertex, []);
      incident.get(vertex)!.push(i);
    }
  });
  const seen = new Uint8Array(edges.length);
  const arcs: SharedArc[] = [];
  const stop = (vertex: number, base: Edge) => {
    const links = incident.get(vertex)!;
    return links.length !== 2 || links.some(index =>
      edges[index].seam !== base.seam || keyOf(edges[index].left, edges[index].right) !== keyOf(base.left, base.right));
  };
  const walk = (i: number, start: number) => {
    const base = edges[i];
    let edge = base, from = start;
    const points = [point(start)];
    const left = start === base.u ? base.left : base.right;
    const right = start === base.u ? base.right : base.left;
    for (;;) {
      seen[i] = 1;
      const end = from === edge.u ? edge.v : edge.u;
      points.push(point(end));
      if (stop(end, base)) break;
      const next = incident.get(end)!.find(index => !seen[index]);
      if (next === undefined) break;
      i = next;
      edge = edges[next];
      from = end;
    }
    const closed = points[0] === points[points.length - 1];
    // Seam arcs remain geometrically split at the two canvas edges.
    arcs.push({ left, right, points: simplify(points, closed), seam: base.seam });
  };
  edges.forEach((edge, index) => {
    if (!seen[index] && (stop(edge.u, edge) || stop(edge.v, edge))) walk(index, stop(edge.u, edge) ? edge.u : edge.v);
  });
  edges.forEach((edge, index) => { if (!seen[index]) walk(index, edge.u); });
  return arcs;
}

function splitDiagonalContacts(grid: Grid, labels: Int32Array, original: readonly Edge[]) {
  const { columns, rows } = grid.spec;
  const stride = columns + 1;
  let nextVertex = stride * (rows + 1);
  const corners = new Map<number, Map<number, number>>();
  const points = new Map<number, Point>();
  const inserts: Edge[] = [];
  for (let y = 1; y < rows; y++) {
    for (let x = 1; x < columns; x++) {
      const cornersAround = [labels[(y - 1) * columns + x], labels[y * columns + x],
        labels[y * columns + x - 1], labels[(y - 1) * columns + x - 1]];
      if (cornersAround.some((label, i) => label === cornersAround[(i + 1) % 4])) continue;
      const repeats = [cornersAround[0], cornersAround[1]].filter((label, i) => label === cornersAround[i + 2]);
      if (!repeats.some(Boolean)) continue;
      // Give the microscopic diamond to an existing diagonal owner (water first).
      // This separates the repeated corners without inventing a foreign border pair.
      const owner = Math.min(...repeats);
      const vertex = y * stride + x;
      const compass = [vertex - stride, vertex + 1, vertex + stride, vertex - 1];
      const shifts = [[0, -0.2], [0.2, 0], [0, 0.2], [-0.2, 0]];
      const ports = shifts.map(([dx, dy]) => {
        const id = nextVertex++;
        points.set(id, [(x + dx) * grid.dx, (y + dy) * grid.dy]);
        return id;
      });
      corners.set(vertex, new Map(compass.map((endpoint, i) => [endpoint, ports[i]])));
      for (const [i, label] of cornersAround.entries()) {
        if (label !== owner) inserts.push({ u: ports[i], v: ports[(i + 1) % 4], left: label, right: owner, seam: false });
      }
    }
  }
  const edges = original.map(edge => ({
    ...edge,
    u: corners.get(edge.u)?.get(edge.v) ?? edge.u,
    v: corners.get(edge.v)?.get(edge.u) ?? edge.v,
  }));
  return { edges: [...edges, ...inserts], points };
}

function vectorize(grid: Grid, edges: Edge[], provinceCount: number, soften: boolean,
  fixedPoints: ReadonlyMap<number, Point> = new Map(),
) {
  const stride = grid.spec.columns + 1;
  const incident = new Map<number, number[]>();
  edges.forEach(({ u, v }) => {
    for (const [a, b] of [[u, v], [v, u]]) {
      if (!incident.has(a)) incident.set(a, []);
      incident.get(a)!.push(b);
    }
  });
  const at = (vertex: number): Point => fixedPoints.get(vertex) ?? [(vertex % stride) * grid.dx, Math.floor(vertex / stride) * grid.dy];
  const vertices = new Map<number, Point>();
  for (const [vertex, adjacent] of incident) {
    const [x, y] = at(vertex);
    if (!soften || fixedPoints.has(vertex) || adjacent.length !== 2 || vertex % stride === 0 || vertex % stride === stride - 1
        || vertex < stride || vertex >= grid.spec.rows * stride) {
      vertices.set(vertex, [x, y]);
    } else {
      const [a, b] = adjacent.map(at);
      vertices.set(vertex, [x + (a[0] + b[0] - 2 * x) * 0.22, y + (a[1] + b[1] - 2 * y) * 0.22]);
    }
  }
  const ringsByProvince = Array.from({ length: provinceCount + 1 }, () => new Map<number, number[]>());
  for (const { u, v, left, right } of edges) {
    for (const [owner, a, b] of [[right, u, v], [left, v, u]]) {
      if (!owner) continue;
      const byVertex = ringsByProvince[owner];
      if (!byVertex.has(a)) byVertex.set(a, []);
      byVertex.get(a)!.push(b);
    }
  }
  const point = (vertex: number) => vertices.get(vertex)!;
  const direction = (from: number, to: number) => to - from === 1 ? 0
    : to - from === stride ? 1 : to - from === -1 ? 2 : 3;
  const turn = [1, 0, 3, 2];
  const shape = ringsByProvince.map((from, owner): Polygon[] => {
    const exteriors: { outer: Point[]; holes: Point[][] }[] = [];
    const holes: Point[][] = [];
    for (const [start, arcs] of from) {
      while (arcs.length) {
        let a = start, b = arcs.pop()!;
        const route = [point(start)];
        let area = 0;
        while (b !== start) {
          route.push(point(b));
          const [x, y] = point(a), [nx, ny] = point(b);
          area += x * ny - nx * y;
          const previous = direction(a, b);
          const outgoing = from.get(b);
          if (!outgoing?.length) throw new Error('Unclosed boundary for province ' + owner);
          outgoing.sort((u, v) => turn[(direction(b, v) - previous + 4) % 4] - turn[(direction(b, u) - previous + 4) % 4]);
          a = b;
          b = outgoing.pop()!;
        }
        const [x, y] = point(a), [nx, ny] = point(start);
        area += x * ny - nx * y;
        const ring = simplify([...route, route[0]], true).slice(0, -1);
        if (ring.length < 3 || !isSimpleRing(ring)) throw new Error('Non-simple province boundary for province ' + owner);
        if (area > 0) exteriors.push({ outer: ring, holes: [] });
        else holes.push(ring);
      }
    }
    for (const hole of holes) {
      const parent = exteriors.filter(p => ringContains(p.outer, hole[0]))
        .sort((a, b) => ringMeasurements(a.outer).area - ringMeasurements(b.outer).area)[0];
      if (!parent) throw new Error('Unassigned hole for province ' + owner);
      parent.holes.push(hole);
    }
    return exteriors;
  });
  return { shape, arcs: arcsFromEdges(edges, point) };
}

export function paintPolygons(grid: Grid, shape: readonly (readonly Polygon[])[]) {
  const raster = new Int32Array(grid.size);
  shape.forEach((polygons, label) => {
    for (const polygon of polygons) scanPolygon(grid, polygon, cell => {
      if (raster[cell] !== 0) throw new Error('Generated polygons overlap at ' + grid.point(cell).join(', '));
      raster[cell] = label;
    });
  });
  return raster;
}

export function boundaries(grid: Grid, labels: Int32Array, provinceCount: number) {
  const { edges, adjacency } = boundaryEdges(grid, labels);
  const check = (soften: boolean, cornerSplit?: ReturnType<typeof splitDiagonalContacts>) => {
    const vector = vectorize(grid, cornerSplit?.edges ?? edges, provinceCount, soften, cornerSplit?.points);
    const painted = paintPolygons(grid, vector.shape);
    const mismatch = painted.findIndex((value, i) => value !== labels[i]);
    if (mismatch >= 0) throw new Error('Vector geometry changed working-grid coverage at ' + grid.point(mismatch).join(', '));
    return vector;
  };
  let fallback: string | null = null;
  let vector: ReturnType<typeof check>;
  try {
    vector = check(true);
  } catch (error) {
    fallback = error instanceof Error ? error.message : String(error);
    try {
      vector = check(false);
    } catch (error) {
      const split = splitDiagonalContacts(grid, labels, edges);
      if (!split.points.size) throw error;
      try {
        vector = check(true, split);
      } catch {
        vector = check(false, split);
      }
      fallback += '; resolved ' + split.points.size / 4 + ' diagonal junctions';
    }
  }
  return { ...vector, adjacency: [...adjacency.values()].sort((a, b) => a.first - b.first || a.second - b.second), fallback };
}
