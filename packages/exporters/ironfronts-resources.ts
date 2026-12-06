import { z } from 'zod';
import { pointSchema } from '../model/geography.js';
import type { World } from '../model/world.js';
import { resolvePoint } from '../core/partition.js';
import { worldGrid } from '../core/world-validation.js';

const resource = z.enum(['food', 'stone', 'metal', 'oil']);
export const resourceProfileSchema = z.strictObject({
  coordinates: z.enum(['map', 'longitude-latitude']),
  background: z.number().min(0).max(0.25),
  sites: z.array(z.strictObject({
    name: z.string().min(1), resource, point: pointSchema,
    radius: z.number().positive(), strength: z.number().min(0).max(1),
  })).max(512),
});
export type ResourceProfile = z.infer<typeof resourceProfileSchema>;

export function authoredResourcePotential(world: World, profile: ResourceProfile) {
  const grid = worldGrid(world);
  const sites = profile.sites.map(site => ({ ...site, point: resolvePoint(world, profile, site.point) }));
  return ({ anchor, landscape }: World['provinces'][number]) => {
    const factors = { food: landscape.fertility, stone: landscape.relief, metal: landscape.relief, oil: 0.5 };
    const potential = { food: 0, stone: 0, metal: 0, oil: 0 };
    for (const kind of resource.options) potential[kind] = profile.background * factors[kind];
    for (const site of sites) {
      const ratio = grid.distance(anchor, site.point) / site.radius;
      if (ratio > 3) continue;
      const suitability = 0.75 + factors[site.resource] * 0.25;
      potential[site.resource] = Math.min(1, potential[site.resource] + site.strength * Math.exp(-(ratio ** 2)) * suitability);
    }
    return potential;
  };
}
