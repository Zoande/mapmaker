import { z } from 'zod';
import { idSchema, manifestSchema, pointSchema, polygonSchema, sha256Schema } from './geography.js';

const label = z.string().min(1);
const ratio = z.number().min(0).max(1);
const terrain = z.enum(['plains', 'hills', 'mountains', 'forest', 'urban']);
const nullableId = idSchema.nullable();

export const worldSchema = z.strictObject({
  version: z.literal(1),
  manifest: manifestSchema,
  name: label,
  inputs: z.strictObject({ geography: sha256Schema, scenario: sha256Schema, islandPolicy: sha256Schema, landMask: sha256Schema }),
  provinceFootprint: z.int().positive(),
  waterFootprint: z.int().positive(),
  provinces: z.array(z.strictObject({
    id: idSchema, name: label, owner: idSchema, geometry: z.array(polygonSchema).min(1),
    anchor: pointSchema, urban: z.boolean(), terrain, population: z.int().nonnegative(),
    coastal: z.boolean(), landscape: z.strictObject({ relief: ratio, fertility: ratio }),
  })).min(1),
  countries: z.array(z.strictObject({
    id: idSchema, name: label, role: idSchema, color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    capital: idSchema, provinceQuota: z.int().positive(), urbanQuota: z.int().nonnegative(),
  })).min(1),
  arcs: z.array(z.strictObject({
    left: nullableId, right: nullableId, points: z.array(pointSchema).min(2), seam: z.boolean(),
  })),
  adjacency: z.array(z.strictObject({ a: idSchema, b: idSchema, length: z.number().positive() })),
  ports: z.array(z.strictObject({ id: idSchema, province: idSchema, component: label, land: pointSchema, water: pointSchema })),
  routes: z.array(z.strictObject({
    id: idSchema, type: z.enum(['road', 'sea', 'port']), from: idSchema, to: idSchema,
    points: z.array(pointSchema).min(2), length: z.number().positive(), shoreIndex: z.int().nonnegative().optional(),
  })),
  waterways: z.array(z.strictObject({
    id: idSchema, name: label, kind: z.enum(['strait', 'canal', 'river', 'coastline']),
    points: z.array(pointSchema).min(2), protected: z.boolean(),
  })),
  navigableWater: z.array(pointSchema).optional(),
});

export type World = z.infer<typeof worldSchema>;
