import { connectedGroups, distribution, histogram } from '../analysis/statistics.js';
import { ringMeasurements, samePoint } from '../model/geometry.js';
import type { Point } from '../model/geometry.js';
import { canonicalJson, sha256 } from '../model/serialization.js';
import type { World } from '../model/world.js';
import { boundaries, paintPolygons } from './boundaries.js';
import { components, Grid } from './grid.js';
import { hydrography, verifyChannels } from './islands.js';
import { lineSamples } from './movement.js';

export function worldGrid(world: World, columns = world.manifest.resolution.width, rows = world.manifest.resolution.height) {
  return new Grid({ ...world.manifest.extent, columns, rows, wrapX: world.manifest.topology === 'periodic-x' });
}

const key = (a: string, b: string) => a < b ? a + ':' + b : b + ':' + a;
function validate(condition: unknown, detail: string): asserts condition {
  if (!condition) throw new Error(detail);
}

export function paintWorld(world: World, grid: Grid) {
  return paintPolygons(grid, [[], ...world.provinces.map(p => p.geometry)]);
}

export function validateWorld(world: World) {
  const grid = worldGrid(world);
  const labels = paintWorld(world, grid);
  validate(sha256(Buffer.from(Uint8Array.from(labels, value => Number(value !== 0)))) === world.inputs.landMask,
    'Polygon coverage differs from the generalized playable land');
  const expectedArcs = boundaries(grid, labels, world.provinces.length).arcs.map(arc => ({
    ...arc, left: arc.left ? world.provinces[arc.left - 1].id : null,
    right: arc.right ? world.provinces[arc.right - 1].id : null,
  }));
  validate(canonicalJson(expectedArcs) === canonicalJson(world.arcs), 'Saved shared arcs differ from the polygon topology');
  const provinceById = new Map(world.provinces.map((province, index) => [province.id, { province, label: index + 1 }]));
  const countryById = new Map(world.countries.map(country => [country.id, country]));
  validate(provinceById.size === world.provinces.length && countryById.size === world.countries.length, 'Duplicate country or province ID');
  const topology = components(grid, (a, b) => labels[a] === labels[b]);
  const labelGroups = histogram(topology.groups.map(group => labels[group.cells[0]]));
  const mapNeighbors = new Map<string, number>();
  for (let cell = 0; cell < grid.size; cell++) {
    if (!labels[cell]) continue;
    grid.neighbors(cell, next => {
      if (next <= cell || !labels[next] || labels[next] === labels[cell]) return;
      const pair = key(world.provinces[labels[cell] - 1].id, world.provinces[labels[next] - 1].id);
      const length = Math.floor(cell / grid.spec.columns) === Math.floor(next / grid.spec.columns) ? grid.dy : grid.dx;
      mapNeighbors.set(pair, (mapNeighbors.get(pair) ?? 0) + length);
    });
  }
  const knownAdjacency = new Set<string>();
  for (const pair of world.adjacency) {
    const identity = key(pair.a, pair.b);
    validate(!knownAdjacency.has(identity) && Math.abs((mapNeighbors.get(identity) ?? 0) - pair.length) < 1e-6,
      'Adjacency differs from positive-length shared boundary for ' + identity);
    knownAdjacency.add(identity);
  }
  validate(mapNeighbors.size === knownAdjacency.size, 'Missing positive-length land adjacency');
  for (const [id, { province, label }] of provinceById) {
    validate(countryById.has(province.owner), 'Unknown province owner on ' + id);
    validate(labelGroups[label] === 1, 'Province has disconnected land: ' + id);
    validate(grid.fits(grid.at(province.anchor), world.provinceFootprint, cell => labels[cell] === label),
      'Province anchor lacks a valid footprint: ' + id);
    validate(province.urban === (province.terrain === 'urban'), 'Settlement and terrain disagree on ' + id);
  }
  for (const country of world.countries) {
    const provinces = world.provinces.filter(province => province.owner === country.id);
    validate(provinces.length === country.provinceQuota && provinces.filter(p => p.urban).length === country.urbanQuota,
      'Province or urban quota failed for ' + country.id);
    validate(provinceById.get(country.capital)?.province.owner === country.id, 'Invalid capital for ' + country.id);
  }

  const water = hydrography(grid, labels, world.navigableWater);
  const ocean = (cell: number) => cell >= 0 && !labels[cell] && water.ocean.has(water.labels[cell]);
  const channels = verifyChannels(grid, labels, { waterways: world.waterways }, world.waterFootprint);
  const ports = new Map(world.ports.map(port => [port.id, port]));
  validate(ports.size === world.ports.length, 'Duplicate port ID');
  for (const port of ports.values()) {
    validate(!provinceById.has(port.id) && provinceById.has(port.province) &&
      labels[grid.at(port.land)] === provinceById.get(port.province)?.label && grid.fits(grid.at(port.water), world.waterFootprint, ocean),
    'Invalid land or water side at ' + port.id);
  }
  const nodes = [...world.provinces.map(p => ({ id: p.id, point: p.anchor })), ...world.ports.map(p => ({ id: p.id, point: p.water }))];
  const byId = new Map(nodes.map((node, id) => [node.id, { id, point: node.point }]));
  const links: number[][] = nodes.map(() => []);
  const landRoutes = new Set<string>();
  const portRoutes = new Set<string>();
  const routeIds = new Set<string>();
  for (const route of world.routes) {
    const { from, to, points } = route;
    const a = byId.get(from);
    const b = byId.get(to);
    validate(a && b && a.id !== b.id && samePoint(a.point, points[0]) && samePoint(b.point, points.at(-1)!) && !routeIds.has(route.id),
      'Invalid movement endpoints or duplicated ID on ' + route.id);
    routeIds.add(route.id);
    links[a.id].push(b.id); links[b.id].push(a.id);
    const walk = (section: readonly Point[], accepts: (cell: number) => boolean, detail: string) => {
      for (let i = 1; i < section.length; i++) {
        validate(lineSamples(grid, section[i - 1], section[i], p => accepts(grid.at(p))),
          detail + ' at ' + route.id + ' leg ' + i);
      }
    };
    const walkedLength = points.slice(1).reduce((sum, p, i) => sum + grid.distance(points[i], p), 0);
    validate(Math.abs(walkedLength - route.length) < 1e-6, 'Route length differs on ' + route.id);
    if (route.type === 'road') {
      const pair = key(from, to);
      validate(knownAdjacency.has(pair) && !landRoutes.has(pair), 'Invalid or duplicate road on ' + route.id);
      landRoutes.add(pair);
      const own = provinceById.get(from)!.label, other = provinceById.get(to)!.label;
      walk(points, cell => labels[cell] === own || labels[cell] === other, 'Road leaves its two provinces');
    } else if (route.type === 'sea') {
      validate(ports.has(from) && ports.has(to), 'Sea route must connect ports: ' + route.id);
      const sea = (cell: number) => ocean(cell) && grid.fits(cell, world.waterFootprint, ocean);
      walk(points, sea, 'Sea lane lacks navigable water clearance');
    } else {
      const port = ports.get(to);
      const label = provinceById.get(from)?.label;
      const shore = route.shoreIndex;
      validate(port && label && port.province === from && !portRoutes.has(to) && shore !== undefined && shore < points.length - 1
        && samePoint(points[shore], port.land) && ocean(grid.at(points[shore + 1]))
        && grid.distance(points[shore], points[shore + 1]) <= Math.max(grid.dx, grid.dy) + 1e-8,
      'Uncontrolled port crossing: ' + route.id);
      portRoutes.add(to);
      walk(points.slice(0, shore + 1), cell => labels[cell] === label, 'Port approach crosses another land province');
      walk(points.slice(shore + 1), ocean, 'Port seaward approach leaves open water');
    }
  }
  validate(landRoutes.size === knownAdjacency.size && portRoutes.size === ports.size, 'A border or port lacks its movement route');
  const combined = connectedGroups(nodes.keys(), id => links[id]);
  validate(combined.groups.length === 1, 'Combined road and sea graph has ' + combined.groups.length + ' components'
    + combined.groups.map(group => ' · ' + group.length + ' nodes near ' + nodes[group[0]].id).join(''));

  const geometry = world.provinces.map(province => {
    let area = 0, perimeter = 0, vertices = 0;
    for (const polygon of province.geometry) {
      const measurements = ringMeasurements(polygon.outer);
      area += measurements.area;
      perimeter += measurements.perimeter;
      vertices += polygon.outer.length;
      for (const hole of polygon.holes) {
        const measured = ringMeasurements(hole);
        area -= measured.area;
        perimeter += measured.perimeter;
        vertices += hole.length;
      }
    }
    return { area, compactness: 4 * Math.PI * area / perimeter ** 2, vertices };
  });
  return {
    status: 'passed' as const, provinceCount: provinceById.size, countryCount: countryById.size, portCount: ports.size,
    adjacencyPairs: knownAdjacency.size, riverAndStraitChecks: channels, routeCounts: histogram(world.routes.map(route => route.type)),
    combinedComponents: combined.groups.length,
    compactness: distribution(geometry.map(row => row.compactness)),
    area: distribution(geometry.map(row => row.area)),
    boundaryVertices: distribution(geometry.map(row => row.vertices)),
    roadLength: distribution(world.routes.filter(route => route.type === 'road').map(route => route.length)),
    seaLength: distribution(world.routes.filter(route => route.type === 'sea').map(route => route.length)),
    countryQuotas: world.countries.map(country => ({ id: country.id, provinces: country.provinceQuota, cities: country.urbanQuota })),
  };
}
