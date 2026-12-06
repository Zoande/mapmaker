import { canonicalJson, sha256 } from '../model/serialization.js';
import type { Point } from '../model/geometry.js';
import type { World } from '../model/world.js';
import { paintWorld, validateWorld, worldGrid } from '../core/world-validation.js';
import { lineSamples } from '../core/movement.js';
import { authoredResourcePotential } from './ironfronts-resources.js';
import type { ResourceProfile } from './ironfronts-resources.js';

const terrain = { plains: 10, hills: 11, mountains: 12, forest: 13, urban: 14 } as const;
const friendly = { plains: 'Plains', hills: 'Hills', mountains: 'Mountain', forest: 'Forest', urban: 'Urban' } as const;
const lengthBetween = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
interface Node {
  node_id: number;
  kind: 'province_center' | 'path_vertex' | 'sea_point';
  x: number;
  y: number;
  degree: number;
  location_id: number;
  location_name: string;
}

export function exportIronfronts(world: World, fieldWidth = 1024, profile?: ResourceProfile) {
  validateWorld(world);
  const wrapX = world.manifest.topology === 'periodic-x';
  if (!Number.isInteger(fieldWidth) || fieldWidth < 256 || fieldWidth > 2048) {
    throw new Error('Ironfronts surface width must be an integer between 256 and 2048');
  }
  for (const country of world.countries) {
    if (country.role === 'major' && country.urbanQuota !== 5) throw new Error('Ironfronts major powers need five cities: ' + country.id);
  }
  const { width, height } = world.manifest.extent;
  const idWidth = fieldWidth * 2;
  const high = worldGrid(world, idWidth, Math.round(idWidth * height / width));
  const low = worldGrid(world, fieldWidth, Math.round(fieldWidth * height / width));
  const highRaster = paintWorld(world, high);
  const lowRaster = Int32Array.from({ length: low.size }, (_, index) => highRaster[high.at(low.point(index))]);
  const lookup = new Map(world.provinces.map((province, index) => [province.id, index + 1]));
  for (const p of world.provinces) {
    const label = lookup.get(p.id)!;
    if (!high.fits(high.at(p.anchor), 3, cell => highRaster[cell] === label)
      || !low.fits(low.at(p.anchor), 3, cell => lowRaster[cell] === label)) {
      throw new Error('Province anchor fails one of the two Ironfronts raster footprints: ' + p.id);
    }
  }
  for (const route of world.routes) {
    for (let i = 1; i < route.points.length; i++) {
      if (route.type === 'port' && i === route.shoreIndex! + 1) continue;
      const road = route.type === 'road' || route.type === 'port' && i <= route.shoreIndex!;
      const first = lookup.get(route.from);
      const second = route.type === 'road' ? lookup.get(route.to) : first;
      for (const [grid, raster] of [[high, highRaster], [low, lowRaster]] as const) {
        const safe = lineSamples(grid, route.points[i - 1], route.points[i], point => {
          const value = raster[grid.at(point)];
          return road ? value === first || value === second : value === 0;
        });
        if (!safe) throw new Error('Ironfronts raster route mask failed for ' + route.id + ' leg ' + i);
      }
    }
  }

  const sorted = [...world.provinces].sort((a, b) => a.id.localeCompare(b.id, 'en'));
  const countryOrder = [...world.countries].sort((a, b) => a.id.localeCompare(b.id, 'en'));
  const ids = new Map(sorted.map((province, id) => [province.id, id]));
  const owners = new Map(countryOrder.map((country, id) => [country.id, id + 1]));
  const names = new Map(sorted.map(p => [p.id, p.name]));
  const political = new Map(sorted.map(p => [p.id, p.owner]));
  const sourceHash = sha256(canonicalJson(world));
  const variant = profile ? '-r' + sha256(canonicalJson(profile)).slice(0, 8) : '';
  const mapId = 'mapmaker-' + world.manifest.profile + variant + '-' + sourceHash.slice(0, 12);
  const potential = profile ? authoredResourcePotential(world, profile) : undefined;
  const byCoordinate = new Map<string, Node>();
  const nodes: Node[] = [];
  const node = (point: Point, kind: Node['kind'], location: number, name: string) => {
    const key = point.join(',');
    const existing = byCoordinate.get(key);
    if (existing) return existing;
    const record = { node_id: nodes.length, kind, x: point[0], y: point[1], degree: 0, location_id: location, location_name: name };
    nodes.push(record);
    byCoordinate.set(key, record);
    return record;
  };
  for (const province of sorted) node(province.anchor, 'province_center', ids.get(province.id)!, province.name);
  for (const port of world.ports) node(port.water, 'sea_point', -1, names.get(port.province) + ' Approach');
  const segments = [];
  const canonicalRoads = [];
  for (const route of world.routes) {
    if (route.type === 'road') canonicalRoads.push({ a: ids.get(route.from), b: ids.get(route.to), points: route.points });
    for (let i = 1; i < route.points.length; i++) {
      const first = route.points[i - 1], second = route.points[i];
      const portLand = route.type === 'port' && i <= route.shoreIndex!;
      const transition = route.type === 'port' && i === route.shoreIndex! + 1;
      const isLand = route.type === 'road' || portLand;
      const location = ids.get(route.from) ?? -1;
      const a = node(first, isLand || transition ? 'path_vertex' : 'sea_point', isLand ? location : -1, '');
      const b = node(second, isLand ? 'path_vertex' : 'sea_point', isLand ? location : -1, '');
      if (a === b) throw new Error('Collapsed route segment for ' + route.id);
      a.degree++;
      b.degree++;
      segments.push({
        segment_id: segments.length, node_a: a.node_id, node_b: b.node_id,
        location_id: isLand ? location : -1,
        medium: isLand ? 'land' : 'sea',
        edge_kind: portLand ? 'port-approach' : transition ? 'port-transition' : route.type === 'road' ? 'road' : 'sea',
        type: 0, x1: a.x, y1: a.y, x2: b.x, y2: b.y, length: high.distance(first, second),
      });
    }
  }

  const borders = world.arcs.filter(arc => !arc.seam).map(({ left, right, points }) => ({ left, right, points }));
  if (wrapX) {
    const { rows, columns } = high.spec;
    // The map cut itself is never a boundary between fragments of one province.
    // Reconcile opposite raster edges before exporting real coastline or shared borders.
    const rowLabels = (row: number) => [highRaster[row * columns], highRaster[(row + 1) * columns - 1]];
    for (let first = 0; first < rows;) {
      const [east, west] = rowLabels(first);
      let end = first + 1;
      while (end < rows) {
        const [nextEast, nextWest] = rowLabels(end);
        if (east !== nextEast || west !== nextWest) break;
        end++;
      }
      if (east !== west) borders.push({ left: world.provinces[east - 1]?.id ?? null,
        right: world.provinces[west - 1]?.id ?? null, points: [[0, first * high.dy], [0, end * high.dy]] });
      first = end;
    }
  }
  const borderSegments = borders.flatMap(arc =>
    [[arc.left, arc.right, arc.points], [arc.right, arc.left, [...arc.points].reverse()]] as const).flatMap(([owner, other, coordinates]) => {
    if (!owner) return [];
    return [{
      province_id: ids.get(owner), neighbor_province_id: other ? ids.get(other) : null,
      province_name: names.get(owner), neighbor_province_name: other ? names.get(other) : '',
      boundary_kind: !other ? 'coastline' : political.get(owner) === political.get(other)
        ? 'same_core_shared_border' : 'different_core_shared_border',
      coordinates, edge_count: coordinates.length - 1,
      length: coordinates.slice(1).reduce((sum, p, i) => sum + lengthBetween(coordinates[i], p), 0),
    }];
  }).map((row, id) => ({ segment_id: id, ...row }));
  const directedLengths = new Map<string, number>();
  for (const border of borderSegments) {
    const key = `${border.province_id}:${border.neighbor_province_id}`;
    directedLengths.set(key, (directedLengths.get(key) ?? 0) + border.length);
  }
  const commonMap = { map_id: mapId, width, height };
  const doc: Record<string, unknown> = {
    'geometry/province_polygons_decoded.json': {
      ...commonMap, coordinate_system: 'game map units; origin top-left; +x right; +y down',
      provinces: sorted.map((p, id) => ({
        province_id: id, name: p.name, center: { x: p.anchor[0], y: p.anchor[1] },
        components: p.geometry.map(polygon => polygon.outer), polygons: p.geometry,
      })),
    },
    'geometry/terrain_marker_positions.json': { marker_count: 0, province_count_with_explicit_markers: 0, markers: [] },
    'metadata/provinces.json': {
      count: sorted.length,
      provinces: sorted.map((p, id) => ({
        province_id: id, name: p.name, center_x: p.anchor[0], center_y: p.anchor[1], initial_owner_id: owners.get(p.owner),
        component_count: p.geometry.length, terrain_type_id: terrain[p.terrain], terrain_type: friendly[p.terrain],
        visual_terrain_tag: '', coastal_flag: p.coastal, population: p.population, region_names: [], region_ids: [],
      })),
    },
    'metadata/map_metadata.json': {
      ...commonMap, map_version: 1, overlap_x: 0, province_count: sorted.length,
      sea_point_count: nodes.filter(n => n.kind === 'sea_point').length, country_count_initial_ownership: countryOrder.length,
    },
    'metadata/countries.json': {
      count: countryOrder.length,
      countries: countryOrder.map((c, i) => ({
        country_id: i + 1, nation_name: c.name, capital_province_id: ids.get(c.capital),
        primary_color_hex: c.color, secondary_color_hex: '#f0e9d8',
      })),
    },
    'metadata/initial_ownership.json': {
      count: sorted.length,
      ownership: sorted.map((p, i) => ({ province_id: i, initial_owner_id: owners.get(p.owner) })),
    },
    'topology/province_adjacency.json': {
      adjacency_pair_count: world.adjacency.length,
      adjacencies: world.adjacency.map(pair => ({
        province_a_id: ids.get(pair.a), province_b_id: ids.get(pair.b),
        summed_directed_edge_length: 2 * (directedLengths.get(`${ids.get(pair.a)}:${ids.get(pair.b)}`) ?? 0),
      })),
    },
    'topology/logical_border_segments.json': { segment_count: borderSegments.length, segments: borderSegments },
    'movement/connection_segments.json': { segments },
    'movement/network_nodes.json': { nodes },
    'movement/authored-routes.json': {
      version: 1, roads: canonicalRoads,
      ports: world.ports.map(port => ({ ...port, province: ids.get(port.province) })),
      waterways: world.waterways.filter(feature => feature.kind !== 'coastline'),
    },
    'metadata/resource-potential.json': {
      version: 1,
      provinces: sorted.map((p, id) => potential ? { id, ...potential(p) } : {
        id, food: p.landscape.fertility, stone: p.landscape.relief,
        metal: Math.min(1, p.landscape.relief * 0.75 + p.landscape.fertility * 0.18),
        oil: Math.max(0, 0.5 - p.landscape.relief * 0.35 + (p.coastal ? 0.15 : 0)),
      }),
    },
  };
  const output = Object.fromEntries(Object.entries(doc).map(([name, value]) => [name, canonicalJson(value)]));
  output['mapmaker-manifest.json'] = canonicalJson({
    version: 1, mapId, sourceHash, seed: world.manifest.seed, width, height, wrapX,
    provinceCount: sorted.length, idWidth, fieldWidth, sources: world.manifest.sources,
    files: Object.fromEntries(Object.entries(output).map(([name, bytes]) => [name, sha256(bytes)])),
  });
  return { mapId, output, raster: { anchors: sorted.length, id: [high.spec.columns, high.spec.rows], surface: [low.spec.columns, low.spec.rows] } };
}
