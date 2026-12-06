import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { connectedGroups, distribution, histogram } from '../dist/packages/analysis/statistics.js';

// The caller provides a local, pinned Ironfronts checkout and runs this in its
// tsx context. This probe imports consumer code only for opt-in reference QA.
export async function audit(checkout, compiled, expected) {
  const localImport = path => import(pathToFileURL(join(checkout, path)).href);
  const [
    { loadWorld }, { GameRuntime }, { buildOptions }, { PHYSICAL_RESOURCES }, { computeUpkeep, UPKEEP_RESOURCES },
    { nearestNode }, { PROVINCE_CAPTURE_RADIUS }, { scenarioById, resolvePlayableCountries },
  ] = await Promise.all([
    localImport('apps/game-server/src/world-loader.ts'),
    localImport('apps/game-server/src/runtime.ts'),
    localImport('src/game/construction.ts'),
    localImport('src/game/economy/resources.ts'),
    localImport('src/game/economy/shortages.ts'),
    localImport('src/game/movement/graph.ts'),
    localImport('src/game/combat/constants.ts'),
    localImport('src/game/scenario-catalog.ts'),
  ]);
  const manifest = JSON.parse(await readFile(join(compiled, 'world.json'), 'utf8'));
  if (manifest.source.mapId !== expected.mapId || manifest.source.mapVersion !== expected.mapVersion
      || manifest.world.width !== expected.width || manifest.world.height !== expected.height
      || manifest.world.wrapX !== expected.wrapX || manifest.counts.provinces !== expected.provinceCount) {
    throw new Error('Compiled manifest does not describe the selected material reference');
  }
  const { world, version, hash, artifactHashes } = await loadWorld(compiled);
  if (artifactHashes[manifest.fields.provinceIds.url] !== expected.idRasterSha256) {
    throw new Error('Compiled province ID raster differs from the analyzed material raster');
  }
  if (artifactHashes[manifest.sidecars?.owners?.url ?? 'province-owners.u32'] !== expected.ownersSha256) {
    throw new Error('Compiled opening ownership differs from the analyzed material');
  }
  const adjacencyName = manifest.politics.adjacency.url;
  const adjacencyHash = createHash('sha256').update(await readFile(join(compiled, adjacencyName))).digest('hex');
  if (adjacencyHash !== expected.adjacencySha256) {
    throw new Error('Compiled adjacency differs from the analyzed material');
  }

  const runtime = new GameRuntime(world);
  const { session } = runtime;
  const { graph, state, diagnostics } = session;
  const eligible = new Set(diagnostics.eligibleCountryIds);
  const lobby = runtime.lobby().countries;
  const selectedScenario = scenarioById(state.scenarioId);
  const menuNames = new Set(resolvePlayableCountries(selectedScenario).map(country => country.name));
  const eligibleNames = new Set(lobby.filter(country => eligible.has(country.id)).map(country => country.name));
  const upkeep = computeUpkeep(state);
  const centers = new Map(world.provinces.map(province => [province.id, province.center]));
  const provinceChecks = [];
  const owned = new Map(lobby.map(country => [country.id, []]));
  for (const province of world.provinces) {
    const owner = world.provinceOwner(province.id);
    const economy = state.provinceEconomies[province.id];
    const produced = PHYSICAL_RESOURCES.filter(resource => economy?.baseProduction[resource] > 0);
    const industry = buildOptions(session, province.id, owner).find(option => option.id === 'industry');
    const captureNode = nearestNode(graph, ...province.center, PROVINCE_CAPTURE_RADIUS);
    const plausibleRouteNode = nearestNode(graph, ...province.center, 38);
    const row = {
      province,
      captureNode,
      plausibleRouteNode,
      validOutput: Boolean(economy && produced.length === 1 && produced[0] === economy.resource
        && economy.baseProduction.funds > 0 && economy.baseProduction.manpower > 0),
      resource: economy?.resource,
      industryAffordable: Boolean(industry?.affordable && industry.targetTier === 1),
      ruralIndustryBlocked: industry?.affordable === false && industry.reason === 'Industry can only be built in a city.',
    };
    provinceChecks.push(row);
    owned.get(owner).push(row);
  }
  const countryRows = lobby.map(country => {
    const { id } = country;
    const provinces = owned.get(id);
    const resources = new Set(provinces.map(row => row.resource).filter(Boolean));
    const { income, stockpile } = state.countries[id];
    const demand = upkeep.get(id);
    const armies = Object.values(state.armies).filter(army => army.ownerCountryId === id);
    const capital = world.countries.find(record => record.id === id);
    const capitalCenter = centers.get(capital.capitalProvinceId);
    return {
      eligible: eligible.has(id),
      cityCount: country.startingCities,
      income,
      stockpile,
      netUpkeepResource: Object.fromEntries(UPKEEP_RESOURCES.map(resource => [resource, income[resource] - demand[resource]])),
      armies: armies.length,
      displacedOrForeignArmies: armies.filter(army => world.provinceOwner(world.provinceAt(army.x, army.z)) !== id).length,
      capitalAnchorMatches: world.provinceAt(...capitalCenter) === capital.capitalProvinceId,
      fullResourceMix: resources.size === Math.min(provinces.length, PHYSICAL_RESOURCES.length),
      matchesIncomeMix: PHYSICAL_RESOURCES.filter(resource => income[resource] > 0).length === resources.size,
    };
  });

  const combined = connectedGroups(graph.adjacency.keys(), id => [...graph.adjacency[id], ...graph.seaAdjacency[id]]);
  const sea = connectedGroups([...graph.seaAdjacency.keys()].filter(id => graph.seaAdjacency[id].length),
    id => graph.seaAdjacency[id]);
  const countAnchors = (field, groupOf) => {
    const counts = new Map();
    for (const row of provinceChecks) {
      const group = groupOf(row[field]);
      if (group !== undefined && group >= 0) counts.set(group, (counts.get(group) ?? 0) + 1);
    }
    return distribution([...counts.values()]);
  };
  const perResource = (rows, field, resources) =>
    Object.fromEntries(resources.map(resource => [resource, distribution(rows.map(row => row[field][resource]))]));
  const economySummary = rows => ({
    countries: rows.length,
    cityCounts: histogram(rows.map(row => row.cityCount)),
    openingArmies: distribution(rows.map(row => row.armies)),
    countriesWithoutArmies: rows.filter(row => row.armies === 0).length,
    displacedOrForeignArmies: rows.reduce((sum, row) => sum + row.displacedOrForeignArmies, 0),
    invalidCapitalAnchors: rows.filter(row => !row.capitalAnchorMatches).length,
    incomePerHour: perResource(rows, 'income', ['funds', 'manpower', ...PHYSICAL_RESOURCES]),
    stockpile: perResource(rows, 'stockpile', ['funds', 'manpower', ...PHYSICAL_RESOURCES]),
    incomeLessUpkeepPerHour: perResource(rows, 'netUpkeepResource', UPKEEP_RESOURCES),
    countriesFallingBelowUpkeep: rows.filter(row => Object.values(row.netUpkeepResource).some(value => value < 0)).length,
    countriesMissingExpectedResourceDiversity: rows.filter(row => !row.fullResourceMix).length,
    countriesWithIncomeMixMismatch: rows.filter(row => !row.matchesIncomeMix).length,
  });
  const urban = provinceChecks.filter(row => row.province.urban).length;
  return {
    status: 'measured',
    package: { version, hash, adjacencyIncludedInRuntimeArtifactHash: Object.hasOwn(artifactHashes, adjacencyName) },
    eligibility: {
      scenarioId: state.scenarioId,
      minimumStartingCities: selectedScenario.minimumStartingCities,
      territorialCountries: lobby.length,
      urbanProvinces: urban,
      urbanClassificationChanges: provinceChecks.filter(row => (row.province.terrainId === 14) !== row.province.urban).length,
      eligibleCountries: eligible.size,
      staticMenuChoices: menuNames.size,
      staticMenuChoicesMissingFromRuntime: [...menuNames].filter(name => !eligibleNames.has(name)).length,
      runtimeEligibleMissingFromStaticMenu: [...eligibleNames].filter(name => !menuNames.has(name)).length,
    },
    economy: {
      provincesWithoutValidOpeningOutput: provinceChecks.filter(row => !row.validOutput).length,
      urbanProvincesWithAffordableIndustry: provinceChecks.filter(row => row.province.urban && row.industryAffordable).length,
      ruralProvincesCorrectlyBlockingIndustry: provinceChecks.filter(row => !row.province.urban && row.ruralIndustryBlocked).length,
      eligible: economySummary(countryRows.filter(row => row.eligible)),
      other: economySummary(countryRows.filter(row => !row.eligible)),
    },
    movement: {
      canonicalRoadEdges: world.roadNetwork.edges.length,
      canonicalDottedRoadEdges: world.roadNetwork.edges.filter(edge => edge.dotted).length,
      runtimeLandEdges: graph.edges.length,
      runtimeSeaEdges: graph.seaAdjacency.reduce((sum, list) => sum + list.length, 0) / 2,
      runtimeSeaComponentSizes: distribution(sea.groups.map(group => group.length)),
      anchorsWithinCaptureRadiusOfGraph: provinceChecks.filter(row => row.captureNode >= 0).length,
      anchorsWithin38UnitsOfGraph: provinceChecks.filter(row => row.plausibleRouteNode >= 0).length,
      runtimeLandProvinceAnchors: countAnchors('captureNode', id => graph.component[id]),
      runtimeCombinedProvinceAnchors: countAnchors('captureNode', id => combined.groupOf.get(id)),
    },
  };
}
