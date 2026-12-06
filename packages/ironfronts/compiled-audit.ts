import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { realpath } from 'node:fs/promises';
import { z } from 'zod';
import { sha256 } from '../model/serialization.js';
import { sha256Schema } from '../model/geography.js';
import type { Material, Scenario } from './material.js';

const run = promisify(execFile);
const tool = new URL('../../../tools/audit-ironfronts.mjs', import.meta.url).href;
const start = 'const [tool, checkout, compiled, expected] = process.argv.slice(1);'
  + ' const { audit } = await import(tool);'
  + ' process.stdout.write(JSON.stringify(await audit(checkout, compiled, JSON.parse(expected))));';
const count = z.int().nonnegative();
const compiledReport = z.object({
  status: z.literal('measured'),
  package: z.object({ version: z.string(), hash: sha256Schema, adjacencyIncludedInRuntimeArtifactHash: z.boolean() }),
  eligibility: z.looseObject({
    scenarioId: z.string(),
    urbanProvinces: count,
    eligibleCountries: count,
    staticMenuChoicesMissingFromRuntime: count,
    runtimeEligibleMissingFromStaticMenu: count,
  }),
  economy: z.looseObject({
    provincesWithoutValidOpeningOutput: count,
    urbanProvincesWithAffordableIndustry: count,
    eligible: z.looseObject({ countriesFallingBelowUpkeep: count }),
    other: z.looseObject({ countriesFallingBelowUpkeep: count }),
  }),
  movement: z.looseObject({ canonicalRoadEdges: count, runtimeSeaEdges: count }),
});

export async function runCompiledAudit(
  checkout: string,
  commit: string,
  directory: string,
  scenario: Scenario,
  material: Material,
  idRasterSha256: string,
) {
  const compiled = await realpath(directory);
  const ownerLength = material.ownership.ownership.reduce((max, row) => Math.max(max, row.province_id), 0) + 2;
  const owners = new Uint32Array(ownerLength);
  for (const row of material.ownership.ownership) owners[row.province_id + 1] = row.initial_owner_id;
  const adjacent = Uint32Array.from(material.adjacency.adjacencies.flatMap(row =>
    [row.province_a_id + 1, row.province_b_id + 1]));
  const expected = {
    mapId: material.map.map_id,
    mapVersion: material.map.map_version,
    width: material.map.width,
    height: material.map.height,
    wrapX: scenario.topology === 'periodic-x',
    provinceCount: material.map.province_count,
    idRasterSha256,
    ownersSha256: sha256(Buffer.from(owners.buffer)),
    adjacencySha256: sha256(Buffer.from(adjacent.buffer)),
  };
  try {
    const assertPinnedRevision = async () => {
      const current = await run('git', ['rev-parse', 'HEAD'], { cwd: checkout });
      if (current.stdout.trim() !== commit) throw new Error('Ironfronts checkout changed revision during the audit');
    };
    await assertPinnedRevision();
    await run('git', ['diff', '--quiet', commit, '--', 'apps/game-server/src', 'src/game', 'packages',
      'scripts', 'package.json', 'package-lock.json'], { cwd: checkout }).catch(() => {
      throw new Error('Tracked Ironfronts runtime or build files differ from HEAD');
    });
    const { stdout } = await run(process.execPath, ['--import', 'tsx', '--input-type=module', '--eval', start,
      tool, checkout, compiled, JSON.stringify(expected)], {
      cwd: checkout,
      env: { PATH: process.env.PATH, NODE_ENV: 'test', MAP_KIND: scenario.kind },
      timeout: 120_000,
      maxBuffer: 2 * 1024 * 1024,
    });
    await assertPinnedRevision();
    return compiledReport.parse(JSON.parse(stdout));
  } catch (error) {
    const detail = error instanceof Error && 'stderr' in error && typeof error.stderr === 'string' && error.stderr
      ? error.stderr.trim() : error instanceof Error ? error.message : String(error);
    throw new Error('Compiled Ironfronts audit failed. Install the pinned checkout dependencies and build its matching package.\n' + detail);
  }
}
