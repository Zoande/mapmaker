import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, writeFile, readFile, readdir, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { analyzeReference } from '../packages/ironfronts/reference-analysis.js';
import type { Material } from '../packages/ironfronts/material.js';

const box = (x1: number, y1: number, x2: number, y2: number): [number, number][] =>
  [[x1, y1], [x2, y1], [x2, y2], [x1, y2]];
const dimensions = { map_id: 'invented-theatre-v1', width: 32, height: 16 };
const sourceProvinces = [
  { id: 0, center: [3, 8], polygon: box(0, 1, 6, 12), owner: 1 },
  { id: 7, center: [9, 8], polygon: box(6, 1, 12, 12), owner: 1 },
  { id: 12, center: [25, 11], polygon: box(23, 10, 27, 13), owner: 9 },
];
const nodeCoordinates = [...sourceProvinces.map(p => p.center), [17, 11]];
const material: Material = {
  geometry: {
    ...dimensions,
    provinces: sourceProvinces.map(p => ({
      province_id: p.id, center: { x: p.center[0], y: p.center[1] }, components: [p.polygon],
    })),
  },
  markers: { marker_count: 0, province_count_with_explicit_markers: 0, markers: [] },
  provinces: {
    count: 3,
    provinces: sourceProvinces.map(p => ({
      province_id: p.id, center_x: p.center[0], center_y: p.center[1], component_count: 1,
      initial_owner_id: p.owner, terrain_type_id: p.id === 7 ? 14 : 10,
      population: p.id === 12 ? null : 1000, coastal_flag: true, region_ids: [], region_names: [],
    })),
  },
  map: { ...dimensions, map_version: 1, province_count: 3, overlap_x: 0, sea_point_count: 1, country_count_initial_ownership: 2 },
  countries: {
    count: 2,
    countries: [
      { country_id: 1, nation_name: 'Plover', capital_province_id: 7 },
      { country_id: 9, nation_name: 'Tern', capital_province_id: 12 },
    ],
  },
  ownership: {
    count: 3, ownership: sourceProvinces.map(p => ({ province_id: p.id, initial_owner_id: p.owner })),
  },
  adjacency: {
    adjacency_pair_count: 1, adjacencies: [{ province_a_id: 0, province_b_id: 7, summed_directed_edge_length: 22 }],
  },
  borders: {
    segment_count: 2,
    segments: [[0, 7], [7, 0]].map(([a, b], id) => ({
      segment_id: id, province_id: a, neighbor_province_id: b, boundary_kind: 'same_core_shared_border',
      length: 11, coordinates: a === 0 ? [[6, 1], [6, 12]] : [[6, 12], [6, 1]],
    })),
  },
  nodes: {
    nodes: nodeCoordinates.map(([x, y], i) => ({
      node_id: i, x, y, kind: i === 3 ? 'sea_point' : 'province_center',
      location_id: i === 3 ? -1 : sourceProvinces[i].id, degree: [2, 3, 1, 2][i],
    })),
  },
  connections: {
    segments: [[0, 1], [1, 0], [1, 3], [3, 2]].map(([a, b], id) => {
      const [[x1, y1], [x2, y2]] = [nodeCoordinates[a], nodeCoordinates[b]];
      return {
        segment_id: id, node_a: a, node_b: b, location_id: id < 2 ? 0 : -1,
        medium: id < 2 ? 'land' : 'sea', length: Math.hypot(x1 - x2, y1 - y2), x1, y1, x2, y2,
      };
    }),
  },
};

const paths: Record<keyof Material, string> = {
  geometry: 'geometry/province_polygons_decoded.json',
  markers: 'geometry/terrain_marker_positions.json',
  provinces: 'metadata/provinces.json',
  map: 'metadata/map_metadata.json',
  countries: 'metadata/countries.json',
  ownership: 'metadata/initial_ownership.json',
  adjacency: 'topology/province_adjacency.json',
  borders: 'topology/logical_border_segments.json',
  connections: 'movement/connection_segments.json',
  nodes: 'movement/network_nodes.json',
};
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

test('fixture metrics distinguish adjacency from movement and identify island access', () => {
  const report = analyzeReference(material, 'bounded');
  assert.equal(report.counts.provincesWithoutLandNeighbors, 1);
  assert.equal(report.counts.provincesWithoutPopulation, 1);
  assert.equal(report.raster.meaningfulOffshoreComponents, 1);
  assert.equal(report.raster.meaningfulOffshoreComponentsReachingLargestRawNetwork, 1);
  assert.equal(report.raster.matchingProvinceAnchorsHigh, 3);
  assert.equal(report.rawMovement.rawLandSegments, 2);
  assert.equal(report.rawMovement.uniqueLandNodePairs, 1);
  assert.equal(report.rawMovement.components.largestCombinedByProvinceAnchors, 3);
  const broken = structuredClone(material);
  broken.connections.segments[0].x1 += 1;
  assert.throws(() => analyzeReference(broken, 'bounded'), /inconsistent endpoints/);
});

test('CLI reports reproduce from tracked bytes and ignore unrelated files', async (t) => {
  const scratch = await mkdtemp(join(tmpdir(), 'mapmaker-test-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));
  const checkout = join(scratch, 'checkout');
  const input = join(checkout, 'material');
  const out = join(scratch, 'first');
  const again = join(scratch, 'second');
  await mkdir(input, { recursive: true });
  for (const key of Object.keys(paths) as (keyof Material)[]) {
    const path = join(input, paths[key]);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, JSON.stringify(material[key]));
  }
  git(checkout, 'init', '--quiet');
  git(checkout, 'add', 'material');
  git(checkout, '-c', 'user.name=Mapmaker Test', '-c', 'user.email=test@example.com', 'commit', '--quiet', '-m', 'Fixture');
  const cmd = (...args: string[]) => spawnSync(process.execPath, [
    resolve('dist/apps/cli/main.js'), 'analyze-reference', '--material', input, ...args,
  ], { encoding: 'utf8' });
  assert.match(cmd('--out', out).stderr, /explicit --topology/);
  const first = cmd('--topology', 'bounded', '--out', out);
  assert.equal(first.status, 0, first.stderr);
  await writeFile(join(input, 'unrelated.raw'), 'unused');
  const second = cmd('--topology', 'bounded', '--out', again);
  assert.equal(second.status, 0, second.stderr);
  assert.deepEqual((await readdir(out)).sort(), ['metrics.json', 'summary.md']);
  for (const name of await readdir(out)) {
    assert.deepEqual(await readFile(join(out, name)), await readFile(join(again, name)));
  }
  const metrics = JSON.parse(await readFile(join(out, 'metrics.json'), 'utf8'));
  assert.equal(metrics.provenance.commit, git(checkout, 'rev-parse', 'HEAD'));
  assert.equal(metrics.provenance.verification, 'git-tree');
  assert.equal(metrics.compiled.status, 'not-measured');
  assert.equal(Object.keys(metrics.provenance.files).length, 10);
  assert.match(cmd('--topology', 'bounded', '--out', out).stderr, /Output already exists/);
  await symlink(input, join(scratch, 'redirect'));
  assert.match(cmd('--topology', 'bounded', '--out', join(scratch, 'redirect', 'reports')).stderr, /outside the reference/);
  await writeFile(join(input, paths.countries), JSON.stringify(material.countries) + '\n');
  const dirtyOut = join(scratch, 'dirty');
  assert.match(cmd('--topology', 'bounded', '--out', dirtyOut).stderr, /pinned Git tree/);
  await assert.rejects(readdir(dirtyOut), { code: 'ENOENT' });
});
