import type { runCompiledAudit } from './compiled-audit.js';
import type { SourceIdentity } from './material.js';
import type { analyzeReference } from './reference-analysis.js';

export const methodology = {
  countries: 'Reference majors have at least five metadata urban provinces (terrain 14). Compiled eligibility uses the sampled surface and Ironfronts campaign rules.',
  landGraph: 'Land adjacency uses declared positive-length borders, cross-checked against the logical border runs. Country components restrict this graph to one owner.',
  shape: 'Areas and distances are in projected game units. Legacy polygon components are measured as encoded. Compactness uses total area and summed component perimeters. The main ring is the largest component by area.',
  population: 'Province distributions exclude missing population. Country totals sum known values and count countries with incomplete totals.',
  quantiles: 'Linear interpolation at p*(n-1) after numeric sort. Regional memberships can overlap. Country group distributions contain one observation per country. Province strata count incident edges.',
  raster: 'Legacy fill at 4096 pixels wide, then center-sampled to 2048 pixels wide. This measures the ID-derived land mask before compiler surface and waterway modifications. Geographic components are four-connected cells. Only periodic-x joins the left and right columns.',
  islands: 'An offshore candidate is a contiguous raster land component touching boundary-connected water, clear of the map edge and smaller than 10% of land cells. The meaningful proxy additionally has a same-province 3×3 interior and at least one valid province center. This proxy estimates offshore footprint and anchor coverage at the reference resolution.',
  clearance: 'Clearance is a four-neighbor distance in low-resolution texel steps to the opposite medium. Sea lines are sampled at most half a low-resolution texel apart using the selected topology. A land sample in a legacy sea segment can be a landing, river or overlap and requires route-level review.',
  movement: 'Raw links deduplicate by medium and unordered source node IDs. Stage-wide reachability uses undirected graphs. Source province-center matches use exact coordinates because some legacy node location IDs are incompatible with province IDs.',
  limits: 'Compiled graph coverage measures undirected topology. Validating actual naval landings, supply, vision and strategic balance requires route review and playtests.',
};

export interface ReferenceReport {
  schemaVersion: 1;
  analyzerVersion: string;
  reference: string;
  provenance: SourceIdentity;
  methodology: typeof methodology;
  metrics: ReturnType<typeof analyzeReference>;
  compiled: Awaited<ReturnType<typeof runCompiledAudit>> | { status: 'not-measured'; reason: string };
}

export function summarizeReport(report: ReferenceReport): string {
  const { counts, map, provinceMetrics: { overall, adjacentCenterDistances }, countryMetrics, raster, rawMovement } = report.metrics;
  const format = (n: number | null) => n === null ? '—' : String(Math.round(n * 100) / 100);
  const compiled = report.compiled;
  const lines = [
    '# ' + report.reference + ' baseline',
    '',
    'Source commit ' + (report.provenance.commit ? '`' + report.provenance.commit + '`' : 'unavailable for standalone material'),
    '',
    'Input SHA-256 `' + report.provenance.sha256 + '`',
    '',
    '## Geography and politics',
    '',
    '| Measure | Result |',
    '| --- | ---: |',
    '| Extent and topology | ' + map.width + ' × ' + map.height + ' · ' + map.topology + ' |',
    '| Provinces / countries | ' + counts.provinces + ' / ' + counts.countries + ' |',
    '| Metadata urban provinces / major powers | ' + counts.urbanProvinces + ' / ' + counts.majorPowers + ' |',
    '| Major-country population p10 / p50 / p90 | ' +
      [countryMetrics.majors.population.p10, countryMetrics.majors.population.p50, countryMetrics.majors.population.p90].map(format).join(' / ') + ' |',
    '| Province area p10 / p50 / p90 | ' + [overall.area.p10, overall.area.p50, overall.area.p90].map(format).join(' / ') + ' |',
    '| Median main-ring vertices / compactness | ' + format(overall.mainRingVertices.p50) + ' / ' + format(overall.compactness.p50) + ' |',
    '| Coastal provinces / legacy polygon components | ' + counts.coastalProvinces + ' / ' + counts.vectorPolygonComponents + ' |',
    '| Land adjacency pairs / provinces with no land neighbors | ' + counts.landAdjacencyPairs + ' / ' + counts.provincesWithoutLandNeighbors + ' |',
    '| Land degree mean / median | ' + format(overall.degree.mean) + ' / ' + format(overall.degree.p50) + ' |',
    '| Median adjacent-center spacing | ' + format(adjacentCenterDistances.p50) + ' |',
    '| Field raster land components / meaningful offshore proxy | ' + raster.landComponentSizeCells.count + ' / ' + raster.meaningfulOffshoreComponents + ' |',
    '| Offshore proxy reaching largest raw network | ' + raster.meaningfulOffshoreComponentsReachingLargestRawNetwork + ' |',
    '| ID raster / field raster matching centers | ' + raster.matchingProvinceAnchorsHigh + ' / ' + raster.matchingProvinceAnchorsLow + ' |',
    '| Raw land segments / distinct land node pairs | ' + rawMovement.rawLandSegments + ' / ' + rawMovement.uniqueLandNodePairs + ' |',
    '| Raw sea segments / distinct sea node pairs | ' + rawMovement.rawSeaSegments + ' / ' + rawMovement.uniqueSeaNodePairs + ' |',
    '| Sea points | ' + rawMovement.seaPoints + ' |',
    '',
    '## Compiled campaign',
    '',
  ];
  if (compiled.status === 'measured') {
    lines.push(
      'Package hash `' + compiled.package.hash + '`',
      '',
      '| Measure | Result |',
      '| --- | ---: |',
      '| Runtime urban provinces / eligible countries | ' + compiled.eligibility.urbanProvinces + ' / ' + compiled.eligibility.eligibleCountries + ' |',
      '| Static menu selections absent from runtime eligibility | ' + compiled.eligibility.staticMenuChoicesMissingFromRuntime + ' |',
      '| Canonical roads / runtime sea edges | ' + compiled.movement.canonicalRoadEdges + ' / ' + compiled.movement.runtimeSeaEdges + ' |',
      '| Provinces without valid opening production | ' + compiled.economy.provincesWithoutValidOpeningOutput + ' |',
      '| Urban provinces with affordable first-tier Industry | ' + compiled.economy.urbanProvincesWithAffordableIndustry + ' |',
      '| Countries below opening upkeep | ' +
        (compiled.economy.eligible.countriesFallingBelowUpkeep + compiled.economy.other.countriesFallingBelowUpkeep) + ' |',
      '| Adjacency covered by the server package hash | ' + (compiled.package.adjacencyIncludedInRuntimeArtifactHash ? 'Yes' : 'No') + ' |',
    );
  } else {
    lines.push(compiled.reason);
  }
  lines.push('', '## Interpretation', '', ...Object.values(report.methodology).map(note => '- ' + note), '');
  return lines.join('\n');
}
