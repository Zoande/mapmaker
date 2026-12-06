import { readFile } from 'node:fs/promises';
import { canonicalJson, sha256 } from '../dist/packages/model/serialization.js';
import { normalizedGeographySchema } from '../dist/packages/model/geography.js';
import { scenarioSchema } from '../dist/packages/model/scenario.js';
import { islandPolicySchema } from '../dist/packages/core/islands.js';
import { generateWorld } from '../dist/packages/core/world.js';
import { evaluateWorld } from '../dist/packages/analysis/world-review.js';

const earthFile = process.argv[2];
if (!earthFile || process.argv.length !== 3) {
  throw new Error('Provide the prepared Central Mediterranean geography.json as the single argument');
}

const json = async path => JSON.parse(await readFile(path, 'utf8'));
const seeds = [24, 61, 108];
const methods = ['uniform', 'landscape', 'balanced'];
const results = [];
for (const [theatre, source] of [['eld-strait', 'fixtures/eld-strait.json'], ['central-mediterranean', earthFile]]) {
  const geography = normalizedGeographySchema.parse(await json(source));
  const policy = islandPolicySchema.parse(await json('presets/' + theatre + '-islands.json'));
  const preset = scenarioSchema.parse(await json('presets/' + theatre + '-scenario.json'));
  for (const seed of seeds) {
    for (const method of methods) {
      const { world, diagnostics } = generateWorld(geography, policy, { ...preset, partition: method }, seed);
      const review = evaluateWorld(world);
      const assigned = diagnostics.targetCells.reduce((sum, area) => sum + area, 0);
      results.push({
        theatre, seed, method, hash: sha256(canonicalJson(world)),
        provinces: review.provinceCount, countries: review.countryCount,
        compactness: review.compactness, provinceArea: review.area,
        relativeAreaError: diagnostics.provinceRepair.at(-1) / assigned,
        routeCounts: review.routeCounts, combinedComponents: review.combinedComponents, adjacencyPairs: review.adjacencyPairs,
        countryAccess: review.countryAccess, boundaryFallback: diagnostics.boundaryFallback,
      });
    }
  }
}

process.stdout.write(canonicalJson({ version: 1, results }));
