import { z } from 'zod';
import { isSimpleRing, ringContains, ringsCrossOrShareEdge } from './geometry.js';

export const sha256Schema = z.string().regex(/^[0-9a-f]{64}$/);
export const pointSchema = z.tuple([z.number(), z.number()]);
const nonempty = z.string().min(1);
export const idSchema = z.string().regex(/^[a-z][a-z0-9-]*$/);
const ring = z.array(pointSchema).min(3).refine(isSimpleRing, 'Expected a simple, positive-area open ring');
function ringBounds(points: readonly (readonly [number, number])[]) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of points) {
    minX = Math.min(minX, x); minY = Math.min(minY, y);
    maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
  }
  return { minX, minY, maxX, maxY };
}

export const polygonSchema = z.strictObject({ outer: ring, holes: z.array(ring) }).superRefine(({ outer, holes }, ctx) => {
  const limits = holes.map(ringBounds);
  for (const [i, hole] of holes.entries()) {
    if (!hole.some(point => ringContains(outer, point)) || ringsCrossOrShareEdge(outer, hole)) {
      ctx.addIssue({ code: 'custom', path: ['holes', i], message: 'Hole must be strictly inside its outer ring' });
    }
    const a = limits[i];
    for (let j = 0; j < i; j++) {
      const b = limits[j];
      if (a.maxX < b.minX || b.maxX < a.minX || a.maxY < b.minY || b.maxY < a.minY) continue;
      const other = holes[j];
      if (ringsCrossOrShareEdge(hole, other)
          || other.some(point => ringContains(hole, point)) || hole.some(point => ringContains(other, point))) {
        ctx.addIssue({ code: 'custom', path: ['holes', i], message: 'Holes must be disjoint' });
        break;
      }
    }
  }
});

const chartBounds = z.tuple([pointSchema, pointSchema]).refine(([min, max]) =>
  min[0] < max[0] && min[1] < max[1], 'Chart bounds must increase on both axes');
const chartMatrix = z.tuple([pointSchema, pointSchema]).refine(([[a,b],[c,d]]) => a * d - b * c < -1e-6,
  'Projection matrix must be invertible and flip north into map Y');

export const azimuthalProjectionSchema = z.strictObject({
  kind: z.literal('azimuthal-compromise'),
  center: z.tuple([z.number().gte(-180).lte(180), z.number().gt(-90).lt(90)]),
  origin: pointSchema,
  matrix: chartMatrix,
  orthographicWeight: z.number().min(0).max(0.5),
  northingOffsets: z.array(pointSchema).min(2).max(16)
    .refine(stops => stops.every(([x], i) => i === 0 || x > stops[i - 1][0]), 'Northing stops must increase in X').optional(),
  inset: z.strictObject({
    sourceBounds: chartBounds, mapBounds: chartBounds, origin: pointSchema, matrix: chartMatrix,
  }).optional(),
});

export const manifestSchema = z.strictObject({
  schemaVersion: z.literal(1),
  generatorVersion: nonempty,
  seed: z.int().nonnegative(),
  profile: idSchema,
  title: nonempty.optional(),
  coordinateReference: z.strictObject({
    id: nonempty,
    axes: z.literal('right-down'),
    geographicTransform: z.discriminatedUnion('kind', [z.strictObject({
      kind: z.literal('cylindrical-equal-area'),
      west: z.number(), north: z.number(), standardParallel: z.number(),
      kmPerMapUnit: z.number().positive(),
      heightScale: z.number().positive().optional(),
    }), z.strictObject({
      kind: z.literal('cylindrical-equidistant'), west: z.number(), north: z.number(),
      longitudeSpan: z.number().positive().max(360), unitsPerDegreeY: z.number().positive(),
    }), azimuthalProjectionSchema]).optional(),
  }),
  extent: z.strictObject({ width: z.number().positive(), height: z.number().positive() }),
  topology: z.enum(['bounded', 'periodic-x']),
  resolution: z.strictObject({ width: z.int().positive(), height: z.int().positive() }),
  sources: z.array(z.strictObject({
    id: idSchema,
    version: nonempty,
    uri: nonempty,
    sha256: sha256Schema,
    rights: nonempty,
    attribution: nonempty,
  })).min(1).refine(sources => new Set(sources.map(source => source.id)).size === sources.length, 'Duplicate source ID'),
});

export const normalizedGeographySchema = z.strictObject({
  manifest: manifestSchema,
  land: z.array(z.strictObject({
    id: idSchema,
    name: nonempty.optional(),
    landmark: pointSchema.optional(),
    archipelago: idSchema.optional(),
    areaKm2: z.number().positive().optional(),
    polygons: z.array(polygonSchema).min(1),
  })).min(1),
  settlements: z.array(z.strictObject({
    id: idSchema, name: nonempty, point: pointSchema, importance: z.number().min(0).max(1),
  })).optional(),
  waterways: z.array(z.strictObject({
    id: idSchema, name: nonempty, kind: z.enum(['strait', 'canal', 'river', 'coastline']),
    points: z.array(pointSchema).min(2),
    protected: z.boolean(),
  })).optional(),
  navigableWater: z.array(pointSchema).optional(),
  reliefField: z.strictObject({
    west: z.number(), south: z.number(), stepX: z.number().positive(), stepY: z.number().positive(),
    columns: z.int().min(2), rows: z.int().min(2), elevation: z.array(z.int()),
  }).refine(field => field.columns * field.rows === field.elevation.length, 'Relief field has the wrong number of samples').optional(),
  landscape: z.array(z.strictObject({
    point: pointSchema, radius: z.number().positive(),
    relief: z.number().min(0).max(1), fertility: z.number().min(0).max(1),
  })).optional(),
  constraints: z.array(z.strictObject({
    featureId: idSchema,
    policy: z.enum(['require', 'exclude']),
    strength: z.enum(['hard', 'soft']),
    reason: nonempty,
  })),
}).superRefine(({ manifest, land, constraints, ...features }, ctx) => {
  const { width, height } = manifest.extent;
  if (features.navigableWater?.some(([x, y]) => x < 0 || y < 0 || x >= width || y >= height)) {
    ctx.addIssue({ code: 'custom', path: ['navigableWater'], message: 'Water body anchor lies outside map extent' });
  }
  const ids = new Set<string>();
  for (const [i, feature] of land.entries()) {
    if (ids.has(feature.id)) ctx.addIssue({ code: 'custom', path: ['land', i, 'id'], message: 'Duplicate feature ID' });
    ids.add(feature.id);

    for (const [j, polygon] of feature.polygons.entries()) {
      if ([polygon.outer, ...polygon.holes].some(points => points.some(([x, y]) => x < 0 || x > width || y < 0 || y > height))) {
        ctx.addIssue({ code: 'custom', path: ['land', i, 'polygons', j], message: 'Geometry lies outside map extent' });
      }
    }
  }
  const within = ([x, y]: readonly [number, number]) => x >= 0 && x <= width && y >= 0 && y <= height;
  for (const field of ['settlements', 'waterways'] as const) {
    const featureIds = new Set<string>();
    for (const [i, feature] of (features[field] ?? []).entries()) {
      if (featureIds.has(feature.id)) ctx.addIssue({ code: 'custom', path: [field, i], message: 'Duplicate feature ID' });
      featureIds.add(feature.id);
      if (!('point' in feature ? [feature.point] : feature.points).every(within)) {
        ctx.addIssue({ code: 'custom', path: [field, i], message: 'Feature coordinates lie outside map extent' });
      }
    }
  }
  if (features.landscape?.some(sample => !within(sample.point))) {
    ctx.addIssue({ code: 'custom', path: ['landscape'], message: 'Landscape sample lies outside map extent' });
  }
  const hardPolicies = new Map<string, 'require' | 'exclude'>();
  for (const [i, constraint] of constraints.entries()) {
    if (!ids.has(constraint.featureId)) {
      ctx.addIssue({ code: 'custom', path: ['constraints', i, 'featureId'], message: 'Unknown land feature ID' });
    }
    if (constraint.strength !== 'hard') continue;
    const existing = hardPolicies.get(constraint.featureId);
    if (existing && existing !== constraint.policy) {
      ctx.addIssue({ code: 'custom', path: ['constraints', i], message: 'Contradictory hard feature policies' });
    }
    hardPolicies.set(constraint.featureId, constraint.policy);
  }
});

export type NormalizedGeography = z.infer<typeof normalizedGeographySchema>;

export interface GeographySource<Input> {
  normalize(input: Input): NormalizedGeography;
}

export const syntheticSource: GeographySource<unknown> = {
  normalize: input => normalizedGeographySchema.parse(input),
};
