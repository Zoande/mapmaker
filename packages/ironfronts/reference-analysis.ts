import { connectedGroups, distribution, histogram } from '../analysis/statistics.js';
import { distance, ringMeasurements, samePoint } from '../model/geometry.js';
import { sha256 } from '../model/serialization.js';
import { checkMaterial } from './material.js';
import type { Material, Topology } from './material.js';
import { analyzeReferenceMovement } from './reference-movement.js';
import { classifyRaster, gridIndex, rasterize, uniformNeighborhood } from './reference-raster.js';

const terrainNames: Readonly<Record<number, string>> = { 10: 'plains', 11: 'hills', 12: 'mountains', 13: 'forest', 14: 'urban' };

export function analyzeReference(material: Material, topology: Topology) {
  const { provinces, polygons, countries } = checkMaterial(material);
  const { map } = material;
  const provinceIds = [...provinces.keys()].sort((a, b) => a - b);
  const neighbors = new Map(provinceIds.map(id => [id, [] as number[]]));
  const distances = new Map(provinceIds.map(id => [id, [] as number[]]));
  const frontage = new Map([...countries.keys()].map(id => [id, { opponents: new Set<number>(), pairs: 0, length: 0 }]));
  const centers = new Map(provinceIds.map(id => {
    const { center_x, center_y } = provinces.get(id)!;
    return [id, [center_x, center_y] as const];
  }));
  const centerDistances: number[] = [];
  for (const edge of material.adjacency.adjacencies) {
    const { province_a_id: a, province_b_id: b, summed_directed_edge_length: length } = edge;
    neighbors.get(a)!.push(b);
    neighbors.get(b)!.push(a);
    const spacing = distance(centers.get(a)!, centers.get(b)!, topology === 'periodic-x' ? map.width : undefined);
    centerDistances.push(spacing);
    distances.get(a)!.push(spacing);
    distances.get(b)!.push(spacing);

    const aOwner = provinces.get(a)!.initial_owner_id;
    const bOwner = provinces.get(b)!.initial_owner_id;
    if (aOwner === bOwner) continue;
    for (const [owner, opponent] of [[aOwner, bOwner], [bOwner, aOwner]]) {
      const border = frontage.get(owner)!;
      border.opponents.add(opponent);
      border.pairs++;
      border.length += length / 2;
    }
  }

  const landGraph = connectedGroups(provinceIds, id => neighbors.get(id)!);
  const owned = new Map([...countries.keys()].map(id => [id, [] as number[]]));
  for (const id of provinceIds) owned.get(provinces.get(id)!.initial_owner_id)!.push(id);
  const countryRows = [...owned].sort(([a], [b]) => a - b).map(([id, ids]) => {
    const within = connectedGroups(ids, province => neighbors.get(province)!
      .filter(next => provinces.get(next)!.initial_owner_id === id));
    const country = countries.get(id)!;
    const cityCount = ids.filter(p => provinces.get(p)!.terrain_type_id === 14).length;
    const border = frontage.get(id)!;
    return {
      id,
      cityCount,
      provinceCount: ids.length,
      population: ids.reduce((sum, p) => sum + (provinces.get(p)!.population ?? 0), 0),
      provincesWithoutPopulation: ids.filter(p => provinces.get(p)!.population === null).length,
      landComponents: within.groups.length,
      provincesInCapitalLandComponent: within.groups[within.groupOf.get(country.capital_province_id)!].length,
      coastalProvinces: ids.filter(p => provinces.get(p)!.coastal_flag).length,
      neighboringCountries: border.opponents.size,
      foreignBorderPairs: border.pairs,
      foreignBorderLength: border.length,
    };
  });

  const majors = new Set(countryRows.filter(row => row.cityCount >= 5).map(row => row.id));
  const { high, low } = rasterize(material.geometry, topology);
  const classified = classifyRaster(low);
  const movement = analyzeReferenceMovement(material, low, classified);
  const anchorsByComponent = new Map<number, number[]>();
  const lowRasterProvinces = new Set(low.ids);
  const rasterizedProvinces = new Set(high.ids);
  let onHighRaster = 0;
  let onLowRaster = 0;
  let interiorAnchor = 0;
  let zeroAreaRings = 0;
  const rows = provinceIds.map(id => {
    const p = provinces.get(id)!;
    const { components } = polygons.get(id)!;
    const rings = components.map(component =>
      samePoint(component[0], component[component.length - 1]) ? component.slice(0, -1) : component);
    const shapes = rings.map(ringMeasurements);
    zeroAreaRings += shapes.filter(ring => ring.area === 0).length;
    const area = shapes.reduce((sum, shape) => sum + shape.area, 0);
    const perimeter = shapes.reduce((sum, shape) => sum + shape.perimeter, 0);
    const largest = shapes.reduce((best, shape, i) => shape.area > shapes[best].area ? i : best, 0);
    const lowIndex = gridIndex(low, map, ...centers.get(id)!);
    const highIndex = gridIndex(high, map, ...centers.get(id)!);
    const lowAnchorMatches = low.ids[lowIndex] === id + 1;
    if (high.ids[highIndex] === id + 1) onHighRaster++;
    if (lowAnchorMatches) {
      onLowRaster++;
      if (uniformNeighborhood(low, low.ids, lowIndex)) interiorAnchor++;
      const component = classified.labels[lowIndex];
      if (!anchorsByComponent.has(component)) anchorsByComponent.set(component, []);
      anchorsByComponent.get(component)!.push(id);
    }
    return {
      regionKeys: p.region_ids.map((region, i) => String(region) + ' ' + p.region_names[i]),
      tier: majors.has(p.initial_owner_id) ? 'major' : 'minor',
      terrain: terrainNames[p.terrain_type_id],
      area,
      compactness: perimeter > 0 ? 4 * Math.PI * area / (perimeter * perimeter) : 0,
      mainRingVertices: rings[largest].length,
      components: rings.length,
      population: p.population,
      degree: neighbors.get(id)!.length,
      centerDistances: distances.get(id)!,
      coastal: p.coastal_flag,
      anchorClearance: lowAnchorMatches && classified.distanceToOpposite[lowIndex] >= 0
        ? classified.distanceToOpposite[lowIndex] : null,
    };
  });

  const landRegions = classified.regions.map((region, index) => ({ ...region, index })).filter(region => region.land);
  const totalLandCells = landRegions.reduce((sum, region) => sum + region.cells, 0);
  const offshore = landRegions.filter(region => !region.boundary && region.edgeWater && region.cells < totalLandCells * 0.1);
  const meaningful = offshore.filter(region => region.interior3x3 && anchorsByComponent.has(region.index));
  const interiorWater = classified.regions.filter(region => !region.land && !region.boundary);
  const reachesHub = (index: number) => anchorsByComponent.get(index)?.some(movement.reachesMainNetwork) ?? false;
  const summarize = (subset: readonly typeof rows[number][]) => ({
    provinces: subset.length,
    coastalProvinces: subset.filter(p => p.coastal).length,
    population: distribution(subset.flatMap(p => p.population === null ? [] : [p.population])),
    provincesWithoutPopulation: subset.filter(p => p.population === null).length,
    area: distribution(subset.map(p => p.area)),
    compactness: distribution(subset.map(p => p.compactness)),
    mainRingVertices: distribution(subset.map(p => p.mainRingVertices)),
    degree: distribution(subset.map(p => p.degree)),
    incidentCenterDistances: distribution(subset.flatMap(p => p.centerDistances)),
    coastalAnchorClearanceSteps: distribution(subset.flatMap(p => p.coastal && p.anchorClearance !== null ? [p.anchorClearance] : [])),
  });
  const grouped = (keys: (row: typeof rows[number]) => readonly string[]) => {
    const groups = new Map<string, typeof rows>();
    for (const row of rows) {
      for (const key of new Set(keys(row))) {
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key)!.push(row);
      }
    }
    return Object.fromEntries([...groups].map(([key, group]) => [key, summarize(group)]));
  };
  const summarizeCountries = (group: readonly typeof countryRows[number][]) => ({
    countries: group.length,
    cityCounts: histogram(group.map(row => row.cityCount)),
    provinces: distribution(group.map(row => row.provinceCount)),
    population: distribution(group.map(row => row.population)),
    countriesWithIncompletePopulation: group.filter(row => row.provincesWithoutPopulation > 0).length,
    landComponents: distribution(group.map(row => row.landComponents)),
    capitalLandReachableShare: distribution(group.map(row => row.provincesInCapitalLandComponent / row.provinceCount)),
    coastalProvinces: distribution(group.map(row => row.coastalProvinces)),
    neighboringCountries: distribution(group.map(row => row.neighboringCountries)),
    foreignBorderPairs: distribution(group.map(row => row.foreignBorderPairs)),
    foreignBorderLength: distribution(group.map(row => row.foreignBorderLength)),
  });
  return {
    map: { width: map.width, height: map.height, topology, mapVersion: map.map_version },
    counts: {
      provinces: provinces.size,
      countries: countries.size,
      majorPowers: majors.size,
      urbanProvinces: rows.filter(row => row.terrain === 'urban').length,
      terrain: histogram(rows.map(row => row.terrain)),
      coastalProvinces: rows.filter(row => row.coastal).length,
      landAdjacencyPairs: material.adjacency.adjacencies.length,
      provincesWithoutLandNeighbors: rows.filter(row => row.degree === 0).length,
      vectorPolygonComponents: rows.reduce((sum, row) => sum + row.components, 0),
      multiComponentProvinces: rows.filter(row => row.components > 1).length,
      terrainMarkers: material.markers.marker_count,
      provincesWithoutPopulation: rows.filter(row => row.population === null).length,
    },
    provinceMetrics: {
      overall: summarize(rows),
      landDegreeHistogram: histogram(rows.map(row => row.degree)),
      adjacentCenterDistances: distribution(centerDistances),
      areasAsMapShare: distribution(rows.map(row => row.area / (map.width * map.height))),
      landGraphComponentSizes: distribution(landGraph.groups.map(group => group.length)),
      byTerrain: grouped(row => [row.terrain]),
      byCountryTier: grouped(row => [row.tier]),
      byRegion: grouped(row => row.regionKeys.length ? row.regionKeys : ['unassigned']),
    },
    countryMetrics: {
      majors: summarizeCountries(countryRows.filter(row => majors.has(row.id))),
      minors: summarizeCountries(countryRows.filter(row => !majors.has(row.id))),
    },
    raster: {
      idResolution: [high.width, high.height],
      idRasterSha256: sha256(Buffer.from(high.ids.buffer)),
      fieldResolution: [low.width, low.height],
      landCells: totalLandCells,
      landFraction: totalLandCells / low.ids.length,
      lostProvinceIdsHigh: provinceIds.filter(id => !rasterizedProvinces.has(id + 1)).length,
      lostProvinceIdsLow: provinceIds.filter(id => !lowRasterProvinces.has(id + 1)).length,
      matchingProvinceAnchorsHigh: onHighRaster,
      matchingProvinceAnchorsLow: onLowRaster,
      anchorsWithSameProvince3x3Low: interiorAnchor,
      zeroAreaLegacyRings: zeroAreaRings,
      landComponentSizeCells: distribution(landRegions.map(region => region.cells)),
      enclosedWaterComponentSizeCells: distribution(interiorWater.map(region => region.cells)),
      landComponentsWithNoAnchor: landRegions.filter(region => !anchorsByComponent.has(region.index)).length,
      offshoreComponentSizeCells: distribution(offshore.map(region => region.cells)),
      meaningfulOffshoreComponents: meaningful.length,
      meaningfulOffshoreProvinces: meaningful.reduce((sum, region) => sum + anchorsByComponent.get(region.index)!.length, 0),
      meaningfulOffshoreComponentsReachingLargestRawNetwork: meaningful.filter(region => reachesHub(region.index)).length,
      nonBoundaryLandComponentsWithoutEdgeWater: landRegions.filter(region => !region.boundary && !region.edgeWater).length,
    },
    rawMovement: movement.metrics,
  };
}
