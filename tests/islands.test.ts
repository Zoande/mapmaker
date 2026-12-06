import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { canonicalJson, sha256 } from '../packages/model/serialization.js';
import { normalizedGeographySchema } from '../packages/model/geography.js';
import type { NormalizedGeography } from '../packages/model/geography.js';
import { generalize, islandPolicySchema } from '../packages/core/islands.js';
import { earthConfigSchema, earthProjection } from '../packages/sources/earth.js';

const original = normalizedGeographySchema.parse(JSON.parse(await readFile('fixtures/island-theatre.json', 'utf8')));
const eld = normalizedGeographySchema.parse(JSON.parse(await readFile('fixtures/eld-strait.json', 'utf8')));
const box = (id: string, a: number, b: number, c: number, d: number): NormalizedGeography['land'][number] => ({
  id, polygons: [{ outer: [[a, b], [c, b], [c, d], [a, d]], holes: [] }],
});
const eldPolicy = islandPolicySchema.parse(JSON.parse(await readFile('presets/eld-strait-islands.json', 'utf8')));
const policy = islandPolicySchema.parse({ ordinaryIslandArea: 550, optionalSmallIslandBudget: 6, archipelagoLinkDistance: 24 });

test('bounded and periodic island inventories preserve holes and count seam land correctly', () => {
  const bounded = generalize(original, policy);
  const wrapped = generalize({ ...original, manifest: { ...original.manifest, topology: 'periodic-x' } }, policy);
  assert.equal(bounded.report.sourceComponents, wrapped.report.sourceComponents + 1);
  assert.equal(wrapped.report.components.find(row => row.features.includes('lake-isle'))?.reason, 'Island lies in enclosed water');
  assert.equal(wrapped.report.components.find(row => row.features.includes('harbor-isle'))?.disposition, 'required');
  assert.ok(wrapped.report.absentFeatures.some(row => row.featureId === 'reef'));
  const west = wrapped.grid.at([1, 54]);
  const east = wrapped.grid.at([99, 54]);
  assert.equal(wrapped.sourceOrdinals[west], wrapped.sourceOrdinals[east]);
  assert.notEqual(wrapped.sourceOrdinals[west], bounded.sourceOrdinals[east]);
});

test('enlargement is bounded, preserves access, and required/excluded conflicts fail', () => {
  const g = structuredClone(original);
  g.land = [box('primary', 0, 0, 30, 30), box('outpost', 74, 34, 75, 35)];
  g.constraints = [{ featureId: 'outpost', policy: 'require', strength: 'hard', reason: 'Inhabited outpost' }];
  assert.throws(() => generalize(g, policy), /cannot fit 3×3/);
  const enlarged = generalize(g, { ...policy, maxEnlargementRatio: 9 });
  const result = enlarged.report.components.find(component => component.features.includes('outpost'))!;
  assert.equal(result.sourceArea, 1);
  assert.equal(result.playableArea, 9);
  assert.ok(result.playableOpenWaterApproaches);
  assert.throws(() => generalize(g, { ...policy, excludedFeatures: ['outpost'] }), /Contradictory/);

  g.land = [g.land[0], box('outpost', 74, 34, 74.2, 34.2)];
  assert.throws(() => generalize(g, { ...policy, maxEnlargementRatio: 9 }), /vanishes/);
});

test('unplayable nearby fragments allow a required island to fit its minimum footprint', () => {
  const g = structuredClone(original);
  g.land = [box('outpost', 74, 34, 76, 35), box('north-rock', 76, 32, 77, 33), box('south-rock', 74, 36, 75, 37)];
  g.constraints = [{ featureId: 'outpost', policy: 'require', strength: 'hard', reason: 'Inhabited outpost' }];
  const { grid, land, report } = generalize(g, { ...policy, maxEnlargementRatio: 5 });
  const outpost = report.components.find(component => component.features.includes('outpost'))!;
  assert.equal(outpost.sourceArea, 2);
  assert.equal(outpost.playableArea, 9);
  assert.equal(land[grid.at([76.5, 32.5])], 0);
  assert.equal(land[grid.at([74.5, 36.5])], 0);
});

test('a pinned subcell landfall can reserve a wider bounded gameplay footprint', () => {
  const geography = structuredClone(original);
  geography.land = [box('main', 0, 0, 30, 30), { ...box('tiny', 74, 34, 74.2, 34.2), landmark: [74.1, 34.1] }];
  geography.constraints = [{ featureId: 'tiny', policy: 'require', strength: 'hard', reason: 'Inhabited landfall' }];
  const policyWithLandfall = { ...policy, preserveSubcellRequiredIslands: true as const,
    requiredFeatureFootprints: { tiny: 5 }, maxEnlargementRatio: 25 };
  const result = generalize(geography, policyWithLandfall);
  assert.deepEqual(result.report.subcellRepresentations, ['tiny']);
  assert.equal(result.retained.find(part => part.features.includes('tiny'))?.cells.length, 25);
  assert.throws(() => generalize(geography, { ...policyWithLandfall, maxEnlargementRatio: 24 }), /cannot fit 5×5/);
  const grouped = generalize(geography, { ...policy, preserveSubcellRequiredIslands: true,
    requiredFeatureProvinceCounts: { tiny: 2 }, maxEnlargementRatio: 18 });
  const atoll = grouped.retained.find(part => part.features.includes('tiny'))!;
  assert.equal(atoll.cells.length, 18);
  assert.equal(atoll.reservedCenters?.length, 2);
});

test('a configured crop cut removes small edge remnants and preserves required islands', () => {
  const g = structuredClone(original);
  g.land = [box('main', 0, 0, 30, 30), box('sliver', 0, 42, 4, 46), box('outpost', 96, 42, 100, 46)];
  g.constraints = [{ featureId: 'outpost', policy: 'require', strength: 'hard', reason: 'Inhabited outpost' }];
  const result = generalize(g, { ...policy, minimumCropFragmentArea: 25 });
  assert.equal(result.report.components.find(component => component.features.includes('sliver'))?.disposition, 'omitted');
  assert.equal(result.report.components.find(component => component.features.includes('outpost'))?.disposition, 'required');
});

test('water-path cluster caps prevent archipelago saturation and do not link through a mainland barrier', () => {
  const g = structuredClone(original);
  g.land = [box('barrier', 48, 0, 52, 60)];
  for (let i = 0; i < 3; i++) {
    g.land.push(box('reef-west-' + i, 35, 18 + i * 6, 39, 22 + i * 6));
    g.land.push(box('reef-east-' + i, 60, 18 + i * 6, 64, 22 + i * 6));
  }
  g.constraints = [];
  const checks = generalize(g, { ...policy, maxRepresentativesPerCluster: 1 });
  assert.equal(checks.report.optionalBudgetUsed, 2);
  assert.equal(checks.report.dispositionCounts['archipelago-representative'], 2);
  assert.ok(checks.report.components.find(c => c.features.includes('reef-west-0'))?.cluster !==
    checks.report.components.find(c => c.features.includes('reef-east-0'))?.cluster);
});

test('budget is a ceiling and tiny islets under scale cannot enter the land or road graph', () => {
  const g = structuredClone(original);
  g.land = [box('main', 0, 0, 30, 30), box('island', 45, 37, 50, 42)];
  for (let i = 0; i < 120; i++) {
    const x = 55 + (i % 12) * 3, y = 12 + 3 * Math.floor(i / 12);
    g.land.push(box('rock-' + i, x, y, x + 1, y + 1));
  }
  g.constraints = [];
  const first = generalize(g, policy);
  const second = generalize(g, policy);
  assert.deepEqual(first.land, second.land);
  assert.equal(canonicalJson(first.report), canonicalJson(second.report));
  assert.equal(first.report.dispositionCounts.omitted, 120);
  assert.equal(first.report.optionalBudgetUsed, 1);
});

test('protected channels and source provenance are checked before and after island selection', () => {
  const options = eldPolicy;
  assert.equal(eld.manifest.sources[0].sha256, sha256(canonicalJson(eld.land)));
  const map = generalize(eld, options);
  assert.deepEqual(map.report.protectedWaterways.source, map.report.protectedWaterways.playable);
  assert.equal(map.report.protectedWaterways.playable[0].id, 'eld-strait');
  const blocked = structuredClone(eld);
  blocked.waterways![0].points[0] = [650, 735];
  assert.throws(() => generalize(blocked, options), /Protected waterway eld-strait has an endpoint/);
});

test('a protected subcell channel recovers sampled source water within the declared cut limit', () => {
  const narrow = structuredClone(original);
  narrow.land = [box('north-bank', 45, 0, 55, 20.04), box('south-bank', 45, 20.35, 55, 60)];
  narrow.constraints = [];
  narrow.waterways = [{ id: 'narrow-strait', name: 'Narrow Strait', kind: 'strait', protected: true, points: [[42, 20.2], [58, 20.2]] }];
  assert.throws(() => generalize(narrow, policy), /Protected waterway/);
  const options = { ...policy, channelSubsamples: 7, maxChannelLandCellsPerLeg: 12 };
  const corrected = generalize(narrow, options);
  assert.deepEqual(corrected.report.channelCorrections,
    [{ id: 'narrow-strait', leg: 1, sourceSampling: 7, clearedCells: 10 }]);
  assert.throws(() => generalize(narrow, { ...options, maxChannelLandCellsPerLeg: 5 }), /beyond the allowed/);
  narrow.land[0] = box('north-bank', 45, 0, 55, 20.35);
  assert.throws(() => generalize(narrow, options), /No source-water passage/);
});

test('equal-area projection handles antimeridian crops and preserves surface-area ratios', () => {
  const config = earthConfigSchema.parse({
    id: 'dateline', name: 'Date line', bounds: { west: 170, east: 190, south: -20, north: 20 },
    columns: 200, mapWidth: 2000,
  });
  const projection = earthProjection(config);
  const [left] = projection.project([178, 0]);
  const [right] = projection.project(projection.unwrap([-178, 0]));
  assert.ok(Math.abs(left - 800) < 1e-10);
  assert.ok(Math.abs(right - 1200) < 1e-10);
  assert.ok(Math.abs(projection.project([180, 0])[1] - projection.height / 2) < 1e-10);
  const strip = (a: number, b: number) => projection.project([180, a])[1] - projection.project([180, b])[1];
  assert.ok(Math.abs(strip(10, 20) / strip(0, 10) - (2 * Math.cos(Math.PI / 18) - 1)) < 1e-10);
  assert.throws(() => earthConfigSchema.parse({ ...config, wrapX: true }), /360°/);
});
