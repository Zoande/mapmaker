import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { normalizedGeographySchema } from '../../packages/model/geography.js';
import { canonicalJson, sha256 } from '../../packages/model/serialization.js';
import { earthConfigSchema, earthFile, earthLayers, earthUrl, naturalEarth } from '../../packages/sources/earth.js';
import type { EarthLayer } from '../../packages/sources/earth.js';
import { generalize, islandPolicySchema } from '../../packages/core/islands.js';
import { islandPreview } from '../../packages/analysis/preview.js';
import { readJson, writeNewDirectory } from './files.js';

export async function prepareEarth(configPath: string, cache: string, out: string, offline: boolean) {
  const config = earthConfigSchema.parse(await readJson(configPath));
  const keys = (Object.keys(earthLayers) as EarthLayer[]).filter(layer => layer !== 'minor-islands' || config.includeMinorIslands);
  await mkdir(cache, { recursive: true });
  const layers = Object.fromEntries(await Promise.all(keys.map(async layer => {
    const file = join(cache, earthFile(layer));
    let bytes: Buffer;
    try {
      bytes = await readFile(file);
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
      if (offline) throw new Error('Offline cache is missing ' + file);
      const response = await fetch(earthUrl(layer), { signal: AbortSignal.timeout(90_000) });
      if (!response.ok) throw new Error('Natural Earth ' + layer + ' download returned HTTP ' + response.status);
      bytes = Buffer.from(await response.arrayBuffer());
      if (sha256(bytes) !== earthLayers[layer][1]) throw new Error('Natural Earth download checksum mismatch for ' + layer);
      await writeFile(file, bytes, { flag: 'wx' }).catch(async error => {
        if (error.code !== 'EEXIST') throw error;
        bytes = await readFile(file);
      });
    }
    return [layer, bytes];
  })));
  const geography = naturalEarth.normalize({ config, layers });
  await writeNewDirectory(out, { 'geography.json': canonicalJson(geography) });
  return { output: out, landFeatures: geography.land.length, settlements: geography.settlements?.length ?? 0 };
}

export async function reviewGeography(geographyPath: string, policyPath: string, out: string) {
  const geography = normalizedGeographySchema.parse(await readJson(geographyPath));
  const policy = islandPolicySchema.parse(await readJson(policyPath));
  const result = generalize(geography, policy);
  await writeNewDirectory(out, {
    'island-report.json': canonicalJson(result.report),
    'island-preview.svg': islandPreview(geography, result),
  });
  return { output: out, sourceComponents: result.report.sourceComponents, retained: result.report.retainedComponents };
}
