import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { distance, ringMeasurements } from '../packages/model/geometry.js';
import { azimuthalProjectionSchema, syntheticSource } from '../packages/model/geography.js';
import { geographicProjection } from '../packages/model/projection.js';
import { canonicalJson, sha256 } from '../packages/model/serialization.js';
import { classifyRaster } from '../packages/ironfronts/reference-raster.js';
import { nearestControlIndex } from '../packages/core/nearest-control.js';

const fixture = syntheticSource.normalize(JSON.parse(await readFile('fixtures/island-theatre.json', 'utf8')));

test('regional azimuthal views invert beyond the orthographic horizon and conserve area under a shear', () => {
  const transform = azimuthalProjectionSchema.parse({ kind: 'azimuthal-compromise', center: [34, 8],
    origin: [6100, 4800], matrix: [[4000, -1000], [-800, -4600]], orthographicWeight: 0.5,
    northingOffsets: [[0, 1200], [1000, 640], [2200, 0]],
  });
  const view = geographicProjection(transform, 5935);
  const plain = geographicProjection({ ...transform, northingOffsets: undefined }, 5935);
  for (const point of [[-85, 24], [-15, 58], [14, 54], [50, 66]] as const) {
    const projected = view.forward(point);
    assert.ok(distance(view.inverse(projected), point) < 1e-8);
    assert.ok(Math.abs(view.areaAt(projected) - plain.areaAt(plain.forward(point))) < 1e-8);
  }
  const scaled = geographicProjection({ ...transform, inset: { sourceBounds: [[-95, 19], [-55, 59]],
    mapBounds: [[0, 0], [2400, 4500]], origin: [5200, 6500], matrix: [[54, -15], [0, -115]],
  } }, 5935);
  const site = [-82, 42] as const;
  const projected = scaled.forward(site);
  assert.ok(distance(scaled.inverse(projected), site) < 1e-8);
  assert.ok(scaled.areaAt(projected) > 0);
});

test('loads original geography, including a hole, and checks its pinned checksum', () => {
  assert.equal(fixture.land[0].polygons[0].holes.length, 1);
  assert.equal(fixture.land[4].polygons.length, 2);
  assert.equal(fixture.manifest.sources[0].sha256, sha256(canonicalJson(fixture.land)));
  const periodic = structuredClone(fixture);
  periodic.manifest.topology = 'periodic-x';
  assert.equal(syntheticSource.normalize(periodic).manifest.topology, 'periodic-x');
});

test('equidistant world coordinates wrap longitude and report geographic area by latitude', () => {
  const projection = geographicProjection({ kind: 'cylindrical-equidistant', west: -165, north: 87,
    longitudeSpan: 360, unitsPerDegreeY: 50 }, 14400);
  assert.deepEqual(projection.forward([-170, 45]), projection.forward([190, 45]));
  assert.deepEqual(projection.inverse(projection.forward([190, 45])), [190, 45]);
  assert.ok(projection.areaAt(projection.forward([0, 75])) < projection.areaAt(projection.forward([0, 30])));
});

test('indexed periodic territories resolve near the seam and use authored order for exact ties', () => {
  const nearest = nearestControlIndex([{ point: [98, 12], label: 1 }, { point: [4, 12], label: 2 },
    { point: [51, 12], label: 3 }], 100);
  assert.deepEqual(nearest([0, 12]), { label: 1, distance: 2 });
  assert.deepEqual(nearest([1, 12]), { label: 1, distance: 3 });
  assert.deepEqual(nearest([49, 12]), { label: 3, distance: 2 });
});

test('rejects unsupported version, extent, malformed rings, invalid holes and hard constraint conflicts', () => {
  for (const [change, pattern] of [
    [(value: typeof fixture) => Reflect.set(value.manifest, 'schemaVersion', 2), /schemaVersion/],
    [(value: typeof fixture) => value.manifest.sources[0].sha256 = 'bad', /sha256/],
    [(value: typeof fixture) => value.land[0].polygons[0].outer[0][0] = -1, /outside map extent/],
    [(value: typeof fixture) => value.land[3].polygons[0].outer = [[0, 0], [1, 1], [1, 0], [0, 1]], /simple/],
    [(value: typeof fixture) => value.land[0].polygons[0].holes[0] = [[40, 4], [42, 4], [42, 6]], /Hole must be strictly inside/],
    [(value: typeof fixture) => value.constraints.push({ ...value.constraints[0], policy: 'exclude' }), /Contradictory/],
    [(value: typeof fixture) => value.constraints[0].featureId = 'absent', /Unknown land feature/],
  ] as const) {
    const broken = structuredClone(fixture);
    change(broken);
    assert.throws(() => syntheticSource.normalize(broken), pattern);
  }
});

test('shoelace measurements are stable across translations, winding and scales', () => {
  for (const scale of [0.25, 1, 8, 24]) {
    for (const offset of [-1000, 0, 900_000]) {
      const corners = [[0, 0], [3, 0], [3, 2], [0, 2]]
        .map(([x, y]) => [offset + x * scale, offset + y * scale] as const);
      const expected = { area: 6 * scale * scale, perimeter: 10 * scale };
      assert.deepEqual(ringMeasurements(corners), expected);
      assert.deepEqual(ringMeasurements(corners.reverse()), expected);
    }
  }
  assert.equal(distance([1, 4], [99, 4]), 98);
  assert.equal(distance([1, 4], [99, 4], 100), 2);
});

test('raster components distinguish a seam landmass, enclosed water and a one-cell strait', () => {
  const tiles = [
    '000000000',
    '100000001',
    '100000001',
    '000000000',
    '003330440',
    '003030440',
    '003330440',
    '000000000',
  ];
  const ids = Uint16Array.from(tiles.join('').split('').map(Number));
  const fields = { width: 9, height: 8, ids };
  const bounded = classifyRaster({ ...fields, wrapX: false });
  const periodic = classifyRaster({ ...fields, wrapX: true });
  assert.equal(bounded.regions.filter(region => region.land).length, 4);
  assert.equal(periodic.regions.filter(region => region.land).length, 3);
  assert.equal(periodic.regions.filter(region => !region.land && !region.boundary).length, 1);
  assert.equal(periodic.distanceToOpposite[5 * 9 + 5], 1);
  assert.notEqual(periodic.labels[5 * 9 + 4], periodic.labels[5 * 9 + 6]);
});

test('canonical JSON is stable across insertion order and rejects nonfinite numbers', () => {
  assert.equal(canonicalJson({ b: 2, a: [{ z: 0, b: 1 }] }), canonicalJson({ a: [{ b: 1, z: 0 }], b: 2 }));
  assert.throws(() => canonicalJson([Infinity]), /finite JSON number/);
});
