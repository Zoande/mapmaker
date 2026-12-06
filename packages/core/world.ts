import { canonicalJson, sha256 } from '../model/serialization.js';
import type { NormalizedGeography } from '../model/geography.js';
import type { Scenario } from '../model/scenario.js';
import { worldSchema } from '../model/world.js';
import { boundaries } from './boundaries.js';
import { generalize } from './islands.js';
import type { IslandPolicy } from './islands.js';
import { partition, resolvePoint } from './partition.js';
import { routeMap } from './movement.js';
import { validateWorld } from './world-validation.js';

export function generateWorld(g: NormalizedGeography, policy: IslandPolicy, scenario: Scenario, seed: number) {
  if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0xffff_ffff) throw new Error('Seed must be an unsigned 32-bit integer');
  if (scenario.provinceFootprint > policy.minPlayableFootprint) {
    throw new Error('Island policy footprint must be at least as large as the scenario province footprint');
  }
  const geo = generalize(g, policy);
  const design = partition(g, scenario, geo, seed);
  const { grid, land, finalWater } = geo;
  const { labels, provinces, fields, targets, countryRepair, provinceRepair } = design;
  const vector = boundaries(grid, labels, provinces.length);
  const strategicPorts = scenario.strategicPorts?.map(port => ({ ...port, point: resolvePoint(g, scenario, port.point) }));
  const movement = routeMap(geo, design, vector.adjacency, scenario.additionalSeaLinks, strategicPorts, scenario.seaRouting,
    scenario.seaCorridors, g.waterways);
  const stats = provinces.map(() => ({ size: 0, relief: 0, fertility: 0, coastal: false }));
  for (let cell = 0; cell < grid.size; cell++) {
    if (!labels[cell]) continue;
    const record = stats[labels[cell] - 1];
    record.size++;
    record.relief += fields.relief[cell];
    record.fertility += fields.fertility[cell];
    if (!record.coastal) grid.neighbors(cell, next => {
      if (!land[next] && finalWater.ocean.has(finalWater.labels[next])) record.coastal = true;
    });
  }
  const population = provinces.map((p, index) => {
    const { size, fertility } = stats[index];
    return (p.urban ? 120_000 : 5_000) + size / grid.size * 3_800_000 * (0.5 + fertility / size);
  });
  const countryPop = new Map<string, number>();
  for (const [i, p] of provinces.entries()) countryPop.set(p.country, (countryPop.get(p.country) ?? 0) + population[i]);
  const major = new Set(scenario.countries.filter(c => c.role === 'major').map(c => c.id));
  const quotaByCountry = new Map(scenario.countries.map(country => [country.id, country.provinces]));
  const id = (label: number) => label > 0 ? provinces[label - 1].id : null;
  const world = worldSchema.parse({
    version: 1,
    manifest: { ...g.manifest, seed, generatorVersion: '0.4.0', profile: scenario.id, title: scenario.name },
    name: scenario.name,
    inputs: {
      geography: sha256(canonicalJson(g)), scenario: sha256(canonicalJson(scenario)),
      islandPolicy: sha256(canonicalJson(policy)), landMask: sha256(Buffer.from(Uint8Array.from(land, value => Number(value !== 0)))),
    },
    provinceFootprint: scenario.provinceFootprint,
    waterFootprint: policy.minNavigableChannelWidth,
    provinces: provinces.map((p, index) => {
      const row = stats[index];
      const relief = row.relief / row.size, fertility = row.fertility / row.size;
      const terrain = p.urban ? 'urban' : relief >= 0.63 ? 'mountains'
        : relief >= 0.51 ? 'hills' : fertility >= 0.64 && relief >= 0.33 ? 'forest' : 'plains';
      let residents = population[index];
      if (scenario.majorPopulation && major.has(p.country)) {
        residents *= scenario.majorPopulation / countryPop.get(p.country)!;
        const balance = scenario.majorPopulationBalance ?? 0;
        if (balance) residents = residents * (1 - balance)
          + scenario.majorPopulation / quotaByCountry.get(p.country)! * balance;
      }
      return {
        id: p.id, name: p.name, owner: p.country, geometry: vector.shape[p.label],
        anchor: grid.point(p.anchor), urban: p.urban, terrain,
        coastal: row.coastal,
        population: Math.round(residents),
        landscape: { relief, fertility },
      };
    }),
    countries: scenario.countries.map(country => ({
      id: country.id, name: country.name, color: country.color, role: country.role,
      capital: provinces.find(p => p.capital && p.country === country.id)!.id,
      provinceQuota: country.provinces, urbanQuota: country.urban,
    })),
    arcs: vector.arcs.map(arc => ({ ...arc, left: id(arc.left), right: id(arc.right) })),
    adjacency: vector.adjacency.map(pair => ({ a: id(pair.first)!, b: id(pair.second)!, length: pair.length })),
    ports: movement.ports, routes: movement.routes, waterways: g.waterways ?? [],
    ...(g.navigableWater?.length ? { navigableWater: g.navigableWater } : {}),
  });
  const result = validateWorld(world);
  return {
    world, islands: geo.report, validation: result,
    diagnostics: {
      method: scenario.partition, boundaryFallback: vector.fallback, countryRepair, provinceRepair,
      ...(design.unplacedUrbanSites.length ? { unplacedUrbanSites: design.unplacedUrbanSites } : {}),
      targetCells: targets.slice(1), availableSeaPaths: movement.availableSeaPaths, alternateRoutes: movement.alternateRoutes,
      ...(movement.requiredCorridors ? { requiredSeaCorridors: movement.requiredCorridors } : {}),
    },
  };
}
