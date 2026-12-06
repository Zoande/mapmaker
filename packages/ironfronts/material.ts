import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import { z } from 'zod';
import { pointSchema } from '../model/geography.js';
import { canonicalJson, sha256 } from '../model/serialization.js';

const count = z.int().nonnegative();
const countryId = z.int().positive().max(0xffff_ffff);
const provinceId = count.max(65_534);
const length = z.number().positive();
const ring = z.array(pointSchema).min(3);
const dimensions = { map_id: z.string().min(1), width: length, height: length };

const files = {
  geometry: ['geometry/province_polygons_decoded.json', z.object({
    ...dimensions,
    provinces: z.array(z.object({
      province_id: provinceId,
      center: z.object({ x: z.number(), y: z.number() }),
      components: z.array(ring).min(1),
    })),
  })],
  markers: ['geometry/terrain_marker_positions.json', z.object({
    marker_count: count,
    province_count_with_explicit_markers: count,
    markers: z.array(z.object({
      province_id: provinceId, x: z.number(), y: z.number(), terrain_type_id: z.int(),
    })),
  })],
  provinces: ['metadata/provinces.json', z.object({
    count,
    provinces: z.array(z.object({
      province_id: provinceId, center_x: z.number(), center_y: z.number(),
      component_count: count, initial_owner_id: countryId, terrain_type_id: z.int(),
      population: z.number().nonnegative().nullable(), coastal_flag: z.boolean(),
      region_ids: z.array(count), region_names: z.array(z.string()),
    })),
  })],
  map: ['metadata/map_metadata.json', z.object({
    ...dimensions, map_version: count, province_count: count, overlap_x: z.number().nonnegative(),
    sea_point_count: count, country_count_initial_ownership: count,
  })],
  countries: ['metadata/countries.json', z.object({
    count, countries: z.array(z.object({
      country_id: countryId, capital_province_id: provinceId, nation_name: z.string().min(1),
    })),
  })],
  ownership: ['metadata/initial_ownership.json', z.object({
    count, ownership: z.array(z.object({ province_id: provinceId, initial_owner_id: countryId })),
  })],
  adjacency: ['topology/province_adjacency.json', z.object({
    adjacency_pair_count: count,
    adjacencies: z.array(z.object({
      province_a_id: provinceId, province_b_id: provinceId, summed_directed_edge_length: length,
    })),
  })],
  borders: ['topology/logical_border_segments.json', z.object({
    segment_count: count,
    segments: z.array(z.object({
      segment_id: count, province_id: provinceId, neighbor_province_id: provinceId.nullable(),
      boundary_kind: z.enum(['coastline', 'same_core_shared_border', 'different_core_shared_border']),
      length, coordinates: z.array(pointSchema).min(2),
    })),
  })],
  connections: ['movement/connection_segments.json', z.object({
    segments: z.array(z.object({
      segment_id: count, node_a: count, node_b: count, location_id: z.int(),
      medium: z.enum(['land', 'sea']), length,
      x1: z.number(), y1: z.number(), x2: z.number(), y2: z.number(),
    })),
  })],
  nodes: ['movement/network_nodes.json', z.object({
    nodes: z.array(z.object({
      node_id: count, x: z.number(), y: z.number(), degree: count,
      kind: z.string().min(1), location_id: z.union([z.int(), z.literal('')]),
    })),
  })],
} as const;

export type Material = { [K in keyof typeof files]: z.infer<(typeof files)[K][1]> };
export type Topology = 'bounded' | 'periodic-x';
const scenarios = {
  '23114_3': { label: 'Europe at War', kind: 'europe', topology: 'bounded' },
  '50512_3': { label: 'World at War', kind: 'world', topology: 'periodic-x' },
} as const;
export type Scenario = typeof scenarios[keyof typeof scenarios];

export type SourceIdentity = {
  commit: string | null;
  verification: 'git-tree' | 'content-only';
  sha256: string;
  files: Record<string, string>;
};

function git(root: string, ...args: string[]): string {
  return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function inside(root: string, path: string): boolean {
  const local = relative(root, path);
  return local === '' || !isAbsolute(local) && local !== '..' && !local.startsWith('..' + sep);
}

export async function readMaterial(path: string) {
  const root = await realpath(path);
  let checkout: string | undefined;
  try {
    checkout = git(root, 'rev-parse', '--show-toplevel').trim();
  } catch {
    // A standalone material directory can still be attributed by content hash.
  }
  const commit = checkout ? git(checkout, 'rev-parse', 'HEAD').trim() : null;
  const objectFormat = checkout ? git(checkout, 'rev-parse', '--show-object-format').trim() : null;
  const prefix = checkout ? relative(checkout, root).split(sep).join('/') : '';
  const tracked = new Map<string, string>();
  if (checkout && commit) {
    const paths = Object.values(files).map(([name]) => prefix ? prefix + '/' + name : name);
    for (const line of git(checkout, 'ls-tree', '-r', '-z', commit, '--', ...paths).split('\0').filter(Boolean)) {
      const match = /^(100644|100755) blob ([a-f0-9]+)\t(.+)$/s.exec(line);
      if (match) tracked.set(match[3], match[2]);
    }
  }

  const entries = await Promise.all(Object.entries(files).map(async ([key, [name, schema]]) => {
    try {
      const file = await realpath(join(root, name));
      if (!inside(root, file)) throw new Error('Input resolves outside material directory');
      const bytes = await readFile(file);
      if (objectFormat) {
        const gitHash = createHash(objectFormat).update('blob ' + bytes.length + '\0').update(bytes).digest('hex');
        if (gitHash !== tracked.get(prefix ? prefix + '/' + name : name)) {
          throw new Error('Input bytes do not match the pinned Git tree. Use a clean checkout or standalone snapshot.');
        }
      }
      return { key, name, data: schema.parse(JSON.parse(bytes.toString('utf8'))), sha256: sha256(bytes) };
    } catch (error) {
      if (error instanceof z.ZodError) {
        const issues = error.issues.slice(0, 5).map(issue => issue.path.join('.') + ': ' + issue.message);
        if (error.issues.length > issues.length) issues.push('… ' + (error.issues.length - issues.length) + ' more issues');
        throw new Error(name + ': ' + issues.join('\n'));
      }
      throw new Error(name + ': ' + (error instanceof Error ? error.message : String(error)));
    }
  }));
  const material = Object.fromEntries(entries.map(entry => [entry.key, entry.data])) as Material;
  const hashes = Object.fromEntries(entries.map(entry => [entry.name, entry.sha256]));
  const source: SourceIdentity = {
    commit,
    verification: commit ? 'git-tree' : 'content-only',
    sha256: sha256(canonicalJson(hashes)),
    files: hashes,
  };
  const scenario: Scenario | undefined = scenarios[material.map.map_id as keyof typeof scenarios];
  return { material, source, root, checkout, scenario };
}

export function pairKey(a: number, b: number): string {
  return a < b ? a + ':' + b : b + ':' + a;
}

function indexBy<T>(items: readonly T[], key: (item: T) => number, label: string) {
  const indexed = new Map<number, T>();
  for (const item of items) {
    const id = key(item);
    if (indexed.has(id)) throw new Error('Duplicate ' + label + ' ID ' + id);
    indexed.set(id, item);
  }
  return indexed;
}

function requireInput(condition: unknown, detail: string): asserts condition {
  if (!condition) throw new Error('Invalid Ironfronts material: ' + detail);
}

export function checkMaterial(m: Material) {
  const provinces = indexBy(m.provinces.provinces, p => p.province_id, 'province');
  const polygons = indexBy(m.geometry.provinces, p => p.province_id, 'polygon province');
  const owners = indexBy(m.ownership.ownership, p => p.province_id, 'ownership province');
  const countries = indexBy(m.countries.countries, c => c.country_id, 'country');
  const nodes = indexBy(m.nodes.nodes, n => n.node_id, 'movement node');
  indexBy(m.borders.segments, s => s.segment_id, 'border segment');
  indexBy(m.connections.segments, s => s.segment_id, 'movement segment');

  requireInput(m.map.width === m.geometry.width && m.map.height === m.geometry.height && m.map.map_id === m.geometry.map_id,
    'map metadata and geometry identity or extent differ');
  requireInput(provinces.size > 0 && [polygons.size, m.provinces.count, m.map.province_count, owners.size, m.ownership.count]
    .every(size => size === provinces.size), 'declared province, geometry or ownership counts differ');
  requireInput([m.countries.count, m.map.country_count_initial_ownership].every(size => size === countries.size),
    'declared country counts differ');
  requireInput(m.adjacency.adjacency_pair_count === m.adjacency.adjacencies.length &&
    m.borders.segment_count === m.borders.segments.length, 'declared topology counts differ');
  requireInput(m.map.sea_point_count === m.nodes.nodes.filter(n => n.kind === 'sea_point').length, 'declared sea point count differs');
  requireInput(m.markers.marker_count === m.markers.markers.length &&
    m.markers.province_count_with_explicit_markers === new Set(m.markers.markers.map(marker => marker.province_id)).size,
  'declared terrain-marker counts differ');

  const terrainIds = new Set([10, 11, 12, 13, 14]);
  const inExtent = ([x, y]: readonly [number, number]) => x >= 0 && x <= m.map.width && y >= 0 && y <= m.map.height;
  for (const p of provinces.values()) {
    const id = p.province_id;
    const g = polygons.get(id);
    requireInput(g && g.center.x === p.center_x && g.center.y === p.center_y && g.components.length === p.component_count,
      'geometry center/component mismatch for province ' + id);
    requireInput(inExtent([p.center_x, p.center_y]) && g.components.every(ring => ring.every(inExtent)),
      'polygon or center outside the map extent for province ' + id);
    requireInput(owners.get(id)?.initial_owner_id === p.initial_owner_id && countries.has(p.initial_owner_id),
      'missing or inconsistent owner for province ' + id);
    requireInput(terrainIds.has(p.terrain_type_id) && p.region_ids.length === p.region_names.length,
      'unsupported terrain or inconsistent region metadata for province ' + id);
  }
  for (const c of countries.values()) {
    requireInput(owners.get(c.capital_province_id)?.initial_owner_id === c.country_id, 'capital ownership mismatch for country ' + c.country_id);
  }
  for (const marker of m.markers.markers) {
    requireInput(provinces.has(marker.province_id) && terrainIds.has(marker.terrain_type_id), 'invalid terrain marker reference or terrain');
  }
  const shared = new Map<string, number>();
  for (const b of m.borders.segments) {
    const other = b.neighbor_province_id;
    requireInput(provinces.has(b.province_id) && (other === null ? b.boundary_kind === 'coastline'
      : b.boundary_kind !== 'coastline' && other !== b.province_id && provinces.has(other)), 'invalid border segment ' + b.segment_id);
    if (other !== null) {
      const key = pairKey(b.province_id, other);
      shared.set(key, (shared.get(key) ?? 0) + b.length);
    }
  }
  const uniqueAdjacencies = new Set<string>();
  for (const a of m.adjacency.adjacencies) {
    const key = pairKey(a.province_a_id, a.province_b_id);
    requireInput(shared.has(key) && !uniqueAdjacencies.has(key), 'missing shared border or duplicate adjacency ' + key);
    requireInput(Math.abs(shared.get(key)! - a.summed_directed_edge_length) <= Math.max(0.01, a.summed_directed_edge_length * 1e-5),
      'directed shared-border lengths disagree for ' + key);
    uniqueAdjacencies.add(key);
  }
  requireInput(shared.size === uniqueAdjacencies.size, 'shared borders exist without an adjacency');
  const degrees = new Map<number, number>();
  for (const s of m.connections.segments) {
    const a = nodes.get(s.node_a);
    const b = nodes.get(s.node_b);
    requireInput(a && b && a !== b && a.x === s.x1 && a.y === s.y1 && b.x === s.x2 && b.y === s.y2,
      'missing or inconsistent endpoints for movement segment ' + s.segment_id);
    for (const id of [s.node_a, s.node_b]) degrees.set(id, (degrees.get(id) ?? 0) + 1);
  }
  requireInput(m.nodes.nodes.every((node, id) => node.node_id === id && node.degree === (degrees.get(id) ?? 0)),
    'movement nodes must be in dense ID order and match raw incidence degrees');

  return { provinces, polygons, owners, countries, nodes };
}
