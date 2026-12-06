import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { normalizedGeographySchema } from '../../packages/model/geography.js';
import { scenarioSchema } from '../../packages/model/scenario.js';
import { worldSchema } from '../../packages/model/world.js';
import { canonicalJson, sha256 } from '../../packages/model/serialization.js';
import { generalize, islandPolicySchema } from '../../packages/core/islands.js';
import { generateWorld } from '../../packages/core/world.js';
import { validateWorld } from '../../packages/core/world-validation.js';
import { evaluateWorld, previewWorld } from '../../packages/analysis/world-review.js';
import { exportIronfronts } from '../../packages/exporters/ironfronts.js';
import { resourceProfileSchema } from '../../packages/exporters/ironfronts-resources.js';
import { readJson, writeNewDirectory } from './files.js';

export const campaignCommands = new Set(['generate', 'validate', 'evaluate', 'preview', 'export']);

export async function runCampaignCommand(command: string, argv: string[]) {
  if (command === 'generate') {
    const { values } = parseArgs({ args: argv, options: {
      geography: { type: 'string' }, policy: { type: 'string' }, preset: { type: 'string' },
      out: { type: 'string' }, seed: { type: 'string' }, partition: { type: 'string' }, 'dry-run': { type: 'boolean' },
    } });
    if (!values.geography || !values.policy || !values.preset || values.seed === undefined
      || !/^\d+$/.test(values.seed) || (!values.out && !values['dry-run'])) {
      throw new Error('generate requires --geography, --policy, --preset and an integer --seed, plus --out or --dry-run');
    }
    const geography = normalizedGeographySchema.parse(await readJson(values.geography));
    const policy = islandPolicySchema.parse(await readJson(values.policy));
    const source = scenarioSchema.parse(await readJson(values.preset));
    const scenario = values.partition ? scenarioSchema.parse({ ...source, partition: values.partition }) : source;
    if (values['dry-run']) {
      const { report } = generalize(geography, policy);
      return {
        seed: Number(values.seed), scenario: scenario.id, retainedComponents: report.retainedComponents,
        provinceQuota: scenario.countries.reduce((sum, country) => sum + country.provinces, 0),
        cityQuota: scenario.countries.reduce((sum, country) => sum + country.urban, 0),
      };
    }
    const { world, islands, diagnostics, validation } = generateWorld(geography, policy, scenario, Number(values.seed));
    const serialization = canonicalJson(world);
    await writeNewDirectory(values.out!, {
      'world.json': serialization,
      'generation-report.json': canonicalJson({ hash: sha256(serialization), diagnostics, validation }),
      'island-report.json': canonicalJson(islands),
    });
    return { output: values.out, hash: sha256(serialization), ...validation };
  }

  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: {
    out: { type: 'string' }, format: { type: 'string' }, 'surface-width': { type: 'string' },
    'resource-profile': { type: 'string' }, strict: { type: 'boolean' },
  } });
  if (positionals.length !== 1) throw new Error(command + ' requires one world.json or generated package directory');
  const input = (await stat(positionals[0])).isDirectory() ? join(positionals[0], 'world.json') : positionals[0];
  const world = worldSchema.parse(await readJson(input));
  if (command === 'validate') return validateWorld(world);
  if (command === 'evaluate') return evaluateWorld(world);
  if (!values.out) throw new Error(command + ' requires --out');
  if (command === 'preview') {
    validateWorld(world);
    await writeNewDirectory(values.out, { 'map.svg': previewWorld(world), 'terrain.svg': previewWorld(world, 'terrain') });
    return { output: values.out, files: ['map.svg', 'terrain.svg'] };
  }
  if (values.format !== 'ironfronts') throw new Error('The M2 exporter requires --format ironfronts');
  const resourceProfile = values['resource-profile'] ? resourceProfileSchema.parse(await readJson(values['resource-profile'])) : undefined;
  const { mapId, output, raster } = exportIronfronts(world, values['surface-width'] === undefined ? undefined : Number(values['surface-width']), resourceProfile);
  await writeNewDirectory(values.out, output);
  return { output: values.out, mapId, files: Object.keys(output).length, raster };
}
