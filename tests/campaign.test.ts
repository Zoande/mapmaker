import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { normalizedGeographySchema } from '../packages/model/geography.js';
import { scenarioSchema } from '../packages/model/scenario.js';
import { worldSchema } from '../packages/model/world.js';
import { canonicalJson, sha256 } from '../packages/model/serialization.js';
import { generalize, islandPolicySchema } from '../packages/core/islands.js';
import { partition } from '../packages/core/partition.js';
import { generateWorld } from '../packages/core/world.js';
import { paintWorld, validateWorld, worldGrid } from '../packages/core/world-validation.js';
import { exportIronfronts } from '../packages/exporters/ironfronts.js';
import { resourceProfileSchema } from '../packages/exporters/ironfronts-resources.js';
import { evaluateWorld } from '../packages/analysis/world-review.js';
import { Grid } from '../packages/core/grid.js';
import { lineSamples } from '../packages/core/movement.js';

const json = async (path: string) => JSON.parse(await readFile(path, 'utf8'));
const geography = normalizedGeographySchema.parse(await json('fixtures/eld-strait.json'));
const policy = islandPolicySchema.parse(await json('presets/eld-strait-islands.json'));
const scenario = scenarioSchema.parse(await json('presets/eld-strait-scenario.json'));
const generated = generateWorld(geography, policy, scenario, 24);

test('connected generation preserves country quotas, the lake, and independent island access', () => {
  const { world, validation, diagnostics } = generated;
  assert.equal(validation.provinceCount, 48);
  assert.equal(validation.combinedComponents, 1);
  assert.equal(validation.routeCounts.road, validation.adjacencyPairs);
  assert.ok(validation.routeCounts.sea >= 6);
  const grid = worldGrid(world);
  assert.equal(paintWorld(world, grid)[grid.at([950, 510])], 0);
  const serrin = evaluateWorld(world).countryAccess.find(country => country.id === 'serrin')!;
  assert.equal(serrin.foreignLandFronts, 0);
  assert.ok(serrin.ports >= 2 && serrin.nearestForeignCityCost && serrin.nearestForeignCityCost > 0);
  assert.ok(diagnostics.provinceRepair.at(-1)! < diagnostics.provinceRepair[0]);
});

test('same pinned inputs reproduce and multiple seeds change the generated layout', () => {
  const original = canonicalJson(generated.world);
  assert.equal(sha256(original), '1cfa6dad285d6bb968a6d183305ee1f0bc0b20a47e4ff39ec5625b5a8cf7a3aa');
  assert.equal(canonicalJson(generateWorld(geography, policy, scenario, 24).world), original);
  const alternate = generateWorld(geography, policy, scenario, 61);
  assert.notDeepEqual(alternate.world.provinces.map(p => p.anchor), generated.world.provinces.map(p => p.anchor));
  assert.equal(alternate.world.inputs.landMask, generated.world.inputs.landMask);
});

test('validation rejects infeasible quotas, tampered shared arcs, and false routes', () => {
  const impossible = structuredClone(scenario);
  impossible.countries[3].provinces = 990;
  assert.throws(() => generateWorld(geography, policy, impossible, 24), /cannot fit|Unable to place/);
  const arc = structuredClone(generated.world);
  arc.arcs[0].points[0][0] += 1;
  assert.throws(() => validateWorld(arc), /Saved shared arcs/);
  const changed = structuredClone(generated.world);
  const route = changed.routes.find(item => item.type === 'sea')!;
  route.points.splice(1, 0, [700, 500]);
  assert.throws(() => validateWorld(changed), /Route length differs/);
});

test('Ironfronts export produces all ten source files, explicit holes, and versioned sidecars', () => {
  const result = exportIronfronts(worldSchema.parse(generated.world));
  assert.equal(result.raster.anchors, 48);
  assert.equal(Object.keys(result.output).length, 13);
  const manifest = JSON.parse(result.output['mapmaker-manifest.json']);
  for (const [file, hash] of Object.entries(manifest.files)) assert.equal(sha256(result.output[file]), hash);
  const movement = JSON.parse(result.output['movement/connection_segments.json']).segments;
  assert.ok(movement.some((edge: { edge_kind: string }) => edge.edge_kind === 'port-transition'));
  const geometry = JSON.parse(result.output['geometry/province_polygons_decoded.json']);
  assert.ok(geometry.provinces.every((province: { polygons: Array<{ holes: unknown[] }> }) =>
    province.polygons.every(p => Array.isArray(p.holes))));
});

test('periodic generation emits playable seam fragments without connecting bounded edge copies', () => {
  const rect = (x1: number, x2: number, y1: number, y2: number) => ({
    outer: [[x1, y1], [x2, y1], [x2, y2], [x1, y2]], holes: [],
  });
  const seam = normalizedGeographySchema.parse({
    manifest: { ...geography.manifest, extent: { width: 100, height: 60 },
      resolution: { width: 100, height: 60 }, topology: 'periodic-x' },
    land: [
      { id: 'west-east', polygons: [rect(0, 20, 10, 38), rect(82, 100, 10, 38)] },
      { id: 'central', polygons: [rect(37, 61, 10, 38)] },
    ], constraints: [],
  });
  const profile = scenarioSchema.parse({
    schemaVersion: 1, id: 'seam-fixture', name: 'Seam Fixture', maxCountrySnapDistance: 1,
    countries: [{ id: 'outer', name: 'Outer', role: 'minor', color: '#728d62', provinces: 1, urban: 1, capital: { point: [8, 24] } },
      { id: 'middle', name: 'Middle', role: 'minor', color: '#b98565', provinces: 1, urban: 1, capital: { point: [49, 24] } }],
  });
  const island = islandPolicySchema.parse({ ordinaryIslandArea: 200 });
  const result = generateWorld(seam, island, profile, 2);
  assert.equal(result.world.provinces[0].geometry.length, 2);
  assert.equal(result.validation.combinedComponents, 1);
  const exported = exportIronfronts(result.world, 256);
  assert.equal(JSON.parse(exported.output['mapmaker-manifest.json']).wrapX, true);
  const segments = JSON.parse(exported.output['movement/connection_segments.json']).segments;
  assert.ok(segments.every((segment: { length: number }) => segment.length < 50));
  const bounded = structuredClone(seam);
  bounded.manifest.topology = 'bounded';
  assert.throws(() => generateWorld(bounded, island, profile, 2), /Unclaimed land/);

  const sharedSeam = structuredClone(profile);
  sharedSeam.countries.push({ ...sharedSeam.countries[0], id: 'other', name: 'Other', capital: { point: [95, 24] } });
  const shared = exportIronfronts(generateWorld(seam, island, sharedSeam, 2).world, 256).output;
  const borders = JSON.parse(shared['topology/logical_border_segments.json']).segments as
    { neighbor_province_id: number | null; coordinates: readonly [number, number][] }[];
  assert.ok(borders.some(border => border.neighbor_province_id !== null));
  const adjacency = JSON.parse(shared['topology/province_adjacency.json']).adjacencies;
  assert.ok(adjacency.every((pair: { summed_directed_edge_length: number }) => pair.summed_directed_edge_length > 0));
});

test('a lake enclosed by one province exports as an explicit inner ring', () => {
  const local = structuredClone(geography);
  local.land = [{
    id: 'lake-mainland',
    polygons: [{ outer: [[30, 30], [2600, 30], [2600, 1770], [30, 1770]],
      holes: [[[750, 660], [1250, 660], [1250, 1100], [750, 1100]]] }],
  }];
  local.constraints = [];
  local.waterways = [];
  const profile = structuredClone(scenario);
  profile.countries = [profile.countries[0]];
  profile.countries[0].role = 'minor';
  profile.countries[0].urban = 1;
  profile.countries[0].provinces = 1;
  profile.countries[0].capital = { point: [530, 530] };
  const output = exportIronfronts(generateWorld(local, policy, profile, 3).world, 512).output;
  const geometry = JSON.parse(output['geometry/province_polygons_decoded.json']);
  assert.equal(geometry.provinces[0].polygons[0].holes.length, 1);
});

test('strategic port constraints obtain a real approach by the requested owner or fail explicitly', () => {
  const preferred = structuredClone(scenario);
  const shore = generated.world.ports.find(port =>
    generated.world.provinces.find(p => p.id === port.province)!.owner === 'redmarsh')!.land;
  preferred.strategicPorts = [{ id: 'reed-mouth', country: 'redmarsh', point: shore, searchRadius: 18 }];
  const moved = generateWorld(geography, policy, preferred, 24);
  const port = moved.world.ports.find(item => item.id === 'port-reed-mouth')!;
  assert.equal(moved.world.provinces.find(province => province.id === port.province)?.owner, 'redmarsh');
  preferred.strategicPorts[0].point = [0, 0];
  assert.throws(() => generateWorld(geography, policy, preferred, 24), /no safe coastal approach/);
});

test('frontier sea routing retains a connected maritime campaign with economic calibration', () => {
  const profile = scenarioSchema.parse({ ...scenario, seaRouting: 'frontier', boundaryTexture: 0.65,
    majorPopulation: 2_250_000, majorPopulationBalance: 0.52 });
  const result = generateWorld(geography, policy, profile, 24);
  assert.equal(result.validation.combinedComponents, 1);
  assert.ok(result.validation.routeCounts.sea >= 6);
  for (const country of result.world.countries.filter(country => country.role === 'major')) {
    const population = result.world.provinces.filter(province => province.owner === country.id)
      .reduce((sum, province) => sum + province.population, 0);
    assert.ok(Math.abs(population - 2_250_000) < country.provinceQuota);
  }
});

test('a protected channel receives a verified sea route between the designated ports', () => {
  const campaign = structuredClone(scenario);
  const portFor = (id: string, country: string) => {
    const port = generated.world.ports.find(item =>
      generated.world.provinces.find(province => province.id === item.province)?.owner === country)!;
    return { id, country, point: port.land, searchRadius: 60 };
  };
  campaign.strategicPorts = [portFor('west-approach', 'redmarsh'), portFor('east-approach', 'serrin')];
  campaign.seaCorridors = [{ waterway: 'eld-strait', fromPort: 'west-approach', toPort: 'east-approach' }];
  const result = generateWorld(geography, policy, campaign, 24);
  assert.equal(result.diagnostics.requiredSeaCorridors, 1);
  assert.ok(result.world.routes.some(route => route.id === 'sea-port-west-approach-port-east-approach'));
  campaign.seaCorridors[0].waterway = 'absent';
  assert.throws(() => generateWorld(geography, policy, campaign, 24), /Undefined protected waterway/);
});

test('declared enclaves reserve their own quotas on a shared landmass', () => {
  const campaign = structuredClone(scenario);
  const island = { ...policy, optionalSmallIslandBudget: 0 };
  campaign.countries[0].footholds = [{ point: [1310, 435], feature: 'eld-mainland', snapDistance: 120, enclave: true, provinces: 2 }];
  const { territories, provinces } = partition(geography, campaign, generalize(geography, island), 24);
  const owned = territories.filter(territory => territory.country.id === 'westmere');
  const enclave = owned.find(territory => !territory.primary && territory.reservedQuota === 2)!;
  assert.equal(enclave.component, owned.find(territory => territory.primary)!.component);
  assert.equal(provinces.filter(province => province.territory === enclave.label).length, 2);
  assert.equal(provinces.filter(province => province.country === 'westmere').length, 16);
  assert.throws(() => scenarioSchema.parse({ ...campaign,
    countries: [{ ...campaign.countries[0], provinces: 2, urban: 1 }] }), /must be feasible/);
});

test('territorial area weights change contested land shares while preserving quotas', () => {
  const campaign = structuredClone(scenario);
  campaign.countries[0].territorialAreaWeight = 1.8;
  const work = generalize(geography, policy);
  const baseline = partition(geography, scenario, work, 24);
  const weighted = partition(geography, campaign, work, 24);
  const ownedLand = (result: typeof weighted) => result.territories
    .filter(territory => territory.country.id === 'westmere')
    .reduce((total, territory) => total + territory.cells.length, 0);
  assert.ok(ownedLand(weighted) > ownedLand(baseline));
  assert.equal(weighted.provinces.filter(province => province.country === 'westmere').length, 16);
  assert.equal(weighted.provinces.filter(province => province.country === 'westmere' && province.urban).length, 5);
});

test('named urban sites resolve against the final territorial footprint', () => {
  const campaign = structuredClone(scenario);
  const desired = generated.world.provinces.find(province => province.owner === 'westmere' && !province.urban)!;
  campaign.countries[0].urbanSites = [
    { name: 'Westmere Market', point: [...desired.anchor], snapDistance: 150, required: true },
    { name: 'Off-map Site', point: [-50, -50], snapDistance: 1 },
  ];
  const work = generalize(geography, policy);
  const result = partition(geography, campaign, work, 24);
  assert.ok(result.provinces.some(province => province.country === 'westmere' && province.urban && province.name === 'Westmere Market'));
  assert.deepEqual(result.unplacedUrbanSites, [{ owner: 'westmere', name: 'Off-map Site' }]);
  assert.equal(result.provinces.filter(province => province.country === 'westmere' && province.urban).length, 5);
});

test('route verification sees a crossed cell even when a segment only grazes a corner', () => {
  const grid = new Grid({ width: 10, height: 10, columns: 10, rows: 10, wrapX: false });
  const allowed = (point: readonly [number, number]) => grid.at(point) !== grid.cell(1, 0);
  assert.equal(lineSamples(grid, [0.2, 0.2], [9.7, 9.5], allowed), false);
  assert.equal(lineSamples(grid, [9.7, 9.5], [0.2, 0.2], allowed), false);
});

test('resource geography is packaged independently and changes the export identity', () => {
  const { world } = generated;
  const near = world.provinces[0];
  const profile = resourceProfileSchema.parse({ coordinates: 'map', background: 0,
    sites: [{ name: 'Ore district', resource: 'metal', point: near.anchor, radius: 90, strength: 0.6 }] });
  const ordinary = exportIronfronts(world);
  const authored = exportIronfronts(world, 1024, profile);
  const potentials: { provinces: { food: number; metal: number }[] } = JSON.parse(authored.output['metadata/resource-potential.json']);
  assert.notEqual(authored.mapId, ordinary.mapId);
  assert.ok(potentials.provinces.some(province => province.metal > 0.4) && potentials.provinces.some(province => province.metal === 0));
  assert.ok(potentials.provinces.every(province => province.food === 0));
  assert.equal(sha256(authored.output['metadata/resource-potential.json']),
    JSON.parse(authored.output['mapmaker-manifest.json']).files['metadata/resource-potential.json']);
});
