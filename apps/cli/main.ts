#!/usr/bin/env node
import { mkdir, open, readFile, realpath, rmdir, unlink } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { canonicalJson, sha256 } from '../../packages/model/serialization.js';
import { syntheticSource } from '../../packages/model/geography.js';
import { readMaterial } from '../../packages/ironfronts/material.js';
import { analyzeReference } from '../../packages/ironfronts/reference-analysis.js';
import { runCompiledAudit } from '../../packages/ironfronts/compiled-audit.js';
import { methodology, summarizeReport } from '../../packages/ironfronts/reference-report.js';
import type { ReferenceReport } from '../../packages/ironfronts/reference-report.js';

const version = '0.1.0';
const usage = `Mapmaker ${version}

  mapmaker validate-fixture <path>
  mapmaker analyze-reference --material <path> --out <new-dir>
                             [--compiled <world-package-dir>]
                             [--topology bounded|periodic-x]

The optional compiled audit runs the server loader and opening session from the
local Ironfronts checkout. Use a matching package built from that checkout.
Unknown material maps require an explicit topology. Reports contain aggregates.
`;

async function resolvedFuturePath(target: string): Promise<string> {
  try {
    return await realpath(target);
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
    const parent = dirname(target);
    if (parent === target) throw error;
    return join(await resolvedFuturePath(parent), relative(parent, target));
  }
}

async function safeOutput(path: string, inputRoot: string): Promise<string> {
  const target = await resolvedFuturePath(resolve(path));
  const local = relative(inputRoot, target);
  if (!local || !isAbsolute(local) && local !== '..' && !local.startsWith('..' + sep)) {
    throw new Error('Choose an output directory outside the reference checkout or material directory');
  }
  return target;
}

async function writeReport(directory: string, report: ReferenceReport) {
  const files = { 'metrics.json': canonicalJson(report), 'summary.md': summarizeReport(report) };
  await mkdir(dirname(directory), { recursive: true });
  try {
    await mkdir(directory);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'EEXIST') {
      throw new Error('Output already exists. Choose a new directory: ' + directory);
    }
    throw error;
  }
  const created: string[] = [];
  try {
    for (const [file, contents] of Object.entries(files)) {
      const path = join(directory, file);
      const handle = await open(path, 'wx');
      created.push(path);
      try {
        await handle.writeFile(contents);
      } finally {
        await handle.close();
      }
    }
  } catch (error) {
    await Promise.allSettled(created.map(path => unlink(path)));
    await rmdir(directory).catch(() => undefined);
    throw error;
  }
}

async function main(args: string[]) {
  const [command, ...argv] = args;
  if (command === undefined || command === '--help' || command === 'help' || argv.length === 1 && argv[0] === '--help') {
    process.stdout.write(usage);
    return;
  }
  if (command === '--version' && argv.length === 0) {
    process.stdout.write(version + '\n');
    return;
  }
  if (command === 'validate-fixture') {
    if (argv.length !== 1 || argv[0].startsWith('-')) throw new Error('Expected validate-fixture <path>');
    const fixture = syntheticSource.normalize(JSON.parse(await readFile(argv[0], 'utf8')));
    process.stdout.write(canonicalJson({
      schemaVersion: fixture.manifest.schemaVersion,
      topology: fixture.manifest.topology,
      landFeatures: fixture.land.length,
      constraints: fixture.constraints.length,
      sha256: sha256(canonicalJson(fixture)),
    }));
    return;
  }
  if (command !== 'analyze-reference') throw new Error('Unknown command ' + command + '. Run mapmaker --help.');
  const { values } = parseArgs({
    args: argv,
    options: { material: { type: 'string' }, out: { type: 'string' }, compiled: { type: 'string' }, topology: { type: 'string' } },
  });
  if (!values.material || !values.out) throw new Error('analyze-reference requires --material and --out');
  const override = values.topology;
  if (override !== undefined && override !== 'bounded' && override !== 'periodic-x') throw new Error('Unknown topology ' + override);
  const { material, source, root, checkout, scenario } = await readMaterial(values.material);
  const directory = await safeOutput(values.out, checkout ?? root);
  const topology = override ?? scenario?.topology;
  if (!topology) throw new Error('Unknown reference map. Supply its explicit --topology.');
  if (scenario && override && override !== scenario.topology) throw new Error('Topology disagrees with the recognized Ironfronts map');
  if (values.compiled && (!scenario || !checkout || !source.commit)) {
    throw new Error('--compiled requires recognized material inside its pinned Ironfronts Git checkout');
  }
  const metrics = analyzeReference(material, topology);
  const compiled = values.compiled && checkout && source.commit && scenario
    ? await runCompiledAudit(checkout, source.commit, values.compiled, scenario, material, metrics.raster.idRasterSha256)
    : { status: 'not-measured' as const, reason: 'Opening economy and compiled movement require a matching package passed with --compiled.' };
  const report: ReferenceReport = {
    schemaVersion: 1,
    analyzerVersion: version,
    reference: scenario?.label ?? 'Ironfronts material',
    provenance: source,
    methodology,
    metrics,
    compiled,
  };
  await writeReport(directory, report);
  process.stdout.write(canonicalJson({ output: directory, reference: report.reference, sourceSha256: source.sha256, compiled: compiled.status }));
}

main(process.argv.slice(2)).catch((error: unknown) => {
  process.stderr.write('mapmaker: ' + (error instanceof Error ? error.message : String(error)) + '\n');
  process.exitCode = 1;
});
