import { z } from 'zod';
import { idSchema, pointSchema } from './geography.js';

const label = z.string().min(1);
const quota = z.int().positive().max(4096);
const odd = z.int().min(1).max(9).refine(n => n % 2 === 1, 'Expected odd footprint width');
const location = z.strictObject({
  point: pointSchema, feature: idSchema.optional(), snapDistance: z.number().nonnegative().optional(),
});
const foothold = location.extend({ enclave: z.literal(true).optional(), provinces: quota.optional() });
export const scenarioSchema = z.strictObject({
  schemaVersion: z.literal(1),
  id: idSchema,
  name: label,
  coordinates: z.enum(['map', 'longitude-latitude']).default('map'),
  partition: z.enum(['uniform', 'landscape', 'balanced']).default('balanced'),
  provinceFootprint: odd.default(3),
  allowAutoIslandClaims: z.boolean().default(false),
  autoIslandClaim: z.enum(['capital', 'territorial-anchors']).optional(),
  maxCountrySnapDistance: z.number().nonnegative().default(30),
  boundaryTexture: z.number().min(0).max(1).optional(),
  majorPopulation: z.int().positive().optional(),
  majorPopulationBalance: z.number().min(0).max(1).optional(),
  seaRouting: z.enum(['pairwise', 'frontier']).optional(),
  smallFootholdArea: z.number().positive().optional(),
  strategicPorts: z.array(z.strictObject({
    id: idSchema, country: idSchema, point: pointSchema, searchRadius: z.number().positive(),
  })).max(32).optional(),
  seaCorridors: z.array(z.strictObject({ waterway: idSchema, fromPort: idSchema, toPort: idSchema })).max(16).optional(),
  additionalSeaLinks: z.int().nonnegative().max(160).default(3),
  countries: z.array(z.strictObject({
    id: idSchema, name: label, role: idSchema,
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    provinces: quota,
    urban: z.int().nonnegative(),
    territorialAreaWeight: z.number().min(0.1).max(10).optional(),
    capital: location,
    capitalName: label.optional(),
    footholds: z.array(foothold).default([]),
    influencePoints: z.array(pointSchema).max(64).optional(),
    urbanSites: z.array(z.strictObject({ name: label, point: pointSchema,
      snapDistance: z.number().positive().optional(), required: z.literal(true).optional() }))
      .max(63).optional(),
  })).min(1),
}).superRefine(({ countries, strategicPorts, seaCorridors, majorPopulationBalance, majorPopulation }, ctx) => {
  const ids = new Set<string>();
  for (const [i, country] of countries.entries()) {
    const requiredTerritory = country.footholds.reduce((sum, item) => sum + (item.provinces ?? 1), 1);
    if (ids.has(country.id) || country.urban > country.provinces || requiredTerritory > country.provinces) {
      ctx.addIssue({ code: 'custom', path: ['countries', i], message: 'Country IDs and territory/city quotas must be feasible and unique' });
    }
    if (country.urbanSites && (country.urbanSites.length >= country.urban
      || new Set(country.urbanSites.map(site => site.name)).size !== country.urbanSites.length)) {
      ctx.addIssue({ code: 'custom', path: ['countries', i, 'urbanSites'], message: 'Urban sites must fit the non-capital city quota and have unique names' });
    }
    ids.add(country.id);
  }
  const portIds = new Set<string>();
  for (const [i, port] of (strategicPorts ?? []).entries()) {
    if (!ids.has(port.country) || portIds.has(port.id)) {
      ctx.addIssue({ code: 'custom', path: ['strategicPorts', i], message: 'Port requires a known owner and a unique ID' });
    }
    portIds.add(port.id);
  }
  const corridorPairs = new Set<string>();
  for (const [i, corridor] of (seaCorridors ?? []).entries()) {
    const { fromPort, toPort } = corridor;
    const pair = [fromPort, toPort].sort().join(':');
    if (fromPort === toPort || !portIds.has(fromPort) || !portIds.has(toPort) || corridorPairs.has(pair)) {
      ctx.addIssue({ code: 'custom', path: ['seaCorridors', i], message: 'A sea corridor requires a unique pair of distinct strategic ports' });
    }
    corridorPairs.add(pair);
  }
  if (countries.reduce((sum, country) => sum + country.provinces, 0) > 4096) {
    ctx.addIssue({ code: 'custom', path: ['countries'], message: 'Scenario exceeds 4,096 provinces' });
  }
  if (majorPopulationBalance !== undefined && majorPopulation === undefined) {
    ctx.addIssue({ code: 'custom', path: ['majorPopulationBalance'], message: 'A population balance requires a major-country population total' });
  }
});
export type Scenario = z.infer<typeof scenarioSchema>;
