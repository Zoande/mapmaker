import { z } from 'zod';
import { idSchema, pointSchema } from '../model/geography.js';
import type { NormalizedGeography } from '../model/geography.js';
import { ringContains } from '../model/geometry.js';
import type { Point } from '../model/geometry.js';
import { distribution, histogram } from '../analysis/statistics.js';
import { components, distanceSteps, Grid } from './grid.js';
import { resolveSubcellChannels } from './channel-resolution.js';
import { scanPolygon } from './scanline.js';
import { geographicProjection } from '../model/projection.js';

const count = z.int().nonnegative();
const oddWidth = z.int().min(1).max(15).refine(n => n % 2 === 1, 'Expected an odd number of cells');
export const islandPolicySchema = z.strictObject({
  minIslandArea: z.number().nonnegative().default(0),
  ordinaryIslandArea: z.number().positive(),
  minPlayableFootprint: oddWidth.default(3),
  optionalSmallIslandBudget: count.default(0),
  maxRepresentativesPerCluster: count.default(2),
  archipelagoLinkDistance: z.number().nonnegative().default(0),
  regionalBudget: z.array(z.strictObject({
    id: idSchema, min: pointSchema, max: pointSchema, budget: count,
  })).default([]),
  requiredFeatures: z.array(idSchema).default([]),
  requiredFeatureFootprints: z.record(idSchema, oddWidth).optional(),
  requiredFeatureProvinceCounts: z.record(idSchema, z.int().min(2).max(8)).optional(),
  preserveSubcellRequiredIslands: z.literal(true).optional(),
  excludedFeatures: z.array(idSchema).default([]),
  maxEnlargementRatio: z.number().min(1).max(100).default(1),
  minNavigableChannelWidth: oddWidth.default(1),
  channelSubsamples: z.int().min(3).max(25).optional(),
  maxChannelLandCellsPerLeg: z.int().min(1).max(100).optional(),
  omitNarrowLandFragments: z.literal(true).optional(),
  minimumCropFragmentArea: z.number().positive().optional(),
  allowDecorativeIslands: z.literal(false).default(false),
}).superRefine((policy, ctx) => {
  const regions = new Set<string>();
  for (const [i, region] of policy.regionalBudget.entries()) {
    if (regions.has(region.id) || region.min.some((value, j) => value >= region.max[j])) {
      ctx.addIssue({ code: 'custom', path: ['regionalBudget', i], message: 'Region needs a unique ID and increasing corners' });
    }
    regions.add(region.id);
    for (const previous of policy.regionalBudget.slice(0, i)) {
      if (region.min.every((min, j) => min < previous.max[j] && region.max[j] > previous.min[j])) {
        ctx.addIssue({ code: 'custom', path: ['regionalBudget', i], message: 'Regional budget boxes must not overlap' });
      }
    }
  }
});
export type IslandPolicy = z.infer<typeof islandPolicySchema>;
type Disposition = 'ordinary-land' | 'required' | 'optional' | 'archipelago-representative' | 'omitted';

function geographyGrid(g: NormalizedGeography) {
  return new Grid({
    ...g.manifest.extent,
    columns: g.manifest.resolution.width,
    rows: g.manifest.resolution.height,
    wrapX: g.manifest.topology === 'periodic-x',
  });
}

export function paintSource(g: NormalizedGeography, grid: Grid) {
  const source = new Int32Array(grid.size);
  for (const [index, feature] of g.land.entries()) {
    for (const polygon of feature.polygons) {
      scanPolygon(grid, polygon, cell => {
        if (source[cell] && source[cell] !== index + 1) {
          throw new Error('Overlapping source land at ' + grid.point(cell).join(', ') + ' for ' + feature.id);
        }
        source[cell] = index + 1;
      });
    }
  }
  return source;
}

export function hydrography(grid: Grid, land: ArrayLike<number>, navigableWater: readonly Point[] = []) {
  const topology = components(grid, (a, b) => Boolean(land[a]) === Boolean(land[b]));
  const water = topology.groups.map((group, index) => ({ index, group })).filter(({ group }) => !land[group.cells[0]]);
  const ocean = new Set(water.filter(({ group }) => group.boundary).map(({ index }) => index));
  for (const point of navigableWater) {
    const cell = grid.at(point);
    if (cell < 0 || land[cell]) throw new Error('Navigable water body anchor must lie in water: ' + point.join(', '));
    ocean.add(topology.labels[cell]);
  }
  if (ocean.size === 0 && water.length) {
    ocean.add(water.reduce((best, entry) => entry.group.cells.length > best.group.cells.length ? entry : best).index);
  }
  return { ...topology, ocean };
}

function segmentDistance(grid: Grid, p: Point, a: Point, b: Point) {
  const dx = grid.deltaX(a[0], b[0]), dy = b[1] - a[1];
  const x = grid.deltaX(a[0], p[0]), y = p[1] - a[1];
  const distanceSq = dx * dx + dy * dy;
  const t = distanceSq ? Math.max(0, Math.min(1, (x * dx + y * dy) / distanceSq)) : 0;
  return Math.hypot(x - dx * t, y - dy * t);
}

export function traceProtectedWaterway(grid: Grid, land: ArrayLike<number>,
  feature: NonNullable<NormalizedGeography['waterways']>[number], width: number,
) {
  const water = (cell: number) => !land[cell];
  const anchors = feature.points.map(point => grid.at(point));
  if (anchors.some(cell => cell < 0 || !grid.fits(cell, width, water))) {
    throw new Error('Protected waterway ' + feature.id + ' has an endpoint without a ' + width + '×' + width + ' water footprint');
  }
  const path = [anchors[0]];
  for (let i = 1; i < anchors.length; i++) {
    const a = feature.points[i - 1], b = feature.points[i];
    const corridor = Math.max(grid.dx * 4, grid.dy * 4, grid.distance(a, b) * 0.22);
    const queue = [anchors[i - 1]];
    const previous = new Map([[anchors[i - 1], -1]]);
    let current = anchors[i - 1];
    const traverse = (next: number) => {
      if (previous.has(next) || !grid.fits(next, width, water) || segmentDistance(grid, grid.point(next), a, b) > corridor) return;
      previous.set(next, current);
      queue.push(next);
    };
    for (let j = 0; j < queue.length && !previous.has(anchors[i]); j++) {
      current = queue[j];
      grid.neighbors(current, traverse);
    }
    if (!previous.has(anchors[i])) throw new Error('Protected waterway ' + feature.id + ' cannot pass ' + width + '×' + width + ' cells near leg ' + i);
    const leg = [];
    for (let cell = anchors[i]; previous.get(cell) !== -1; cell = previous.get(cell)!) leg.push(cell);
    path.push(...leg.reverse());
  }
  return path;
}

export function verifyChannels(grid: Grid, land: ArrayLike<number>, geography: Pick<NormalizedGeography, 'waterways'>, width: number) {
  return (geography.waterways ?? []).filter(feature => feature.protected).map(feature => ({
    id: feature.id, widthCells: width, pathSteps: traceProtectedWaterway(grid, land, feature, width).length - 1,
  }));
}

interface Candidate {
  id: string;
  ordinal: number;
  features: string[];
  name: string | null;
  cells: number[];
  sourceCells: number;
  shore: Set<number>;
  footprint: number;
  coastLength: number;
  region: string;
  boundary: boolean;
  waterBodies: Set<number>;
  anchor: number;
  reservedCenters?: number[];
  extent: [number, number];
  score: number;
  settlementCount: number;
  policy: Disposition;
  reason: string;
  cluster: number | null;
}

function clusterCandidates(grid: Grid, candidates: Candidate[], land: Int32Array, distance: number) {
  const parent = candidates.map((_, i) => i);
  const find = (i: number) => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  const maxSteps = Math.floor(distance / Math.max(grid.dx, grid.dy));
  if (!candidates.length || maxSteps < 1) return parent.map(find);
  const owner = new Int32Array(grid.size).fill(-1);
  const depth = new Int32Array(grid.size);
  const queue: number[] = [];
  const connect = (a: number, b: number) => {
    const low = Math.min(find(a), find(b));
    parent[find(a)] = low;
    parent[find(b)] = low;
  };
  for (const [i, candidate] of candidates.entries()) {
    for (const cell of candidate.shore) {
      if (owner[cell] >= 0) connect(owner[cell], i);
      else {
        owner[cell] = i;
        queue.push(cell);
      }
    }
  }
  let current = 0;
  const expand = (next: number) => {
    if (land[next]) return;
    if (owner[next] >= 0) {
      if (depth[next] + depth[current] + 1 <= maxSteps) connect(owner[next], owner[current]);
    } else if (depth[current] * 2 < maxSteps) {
      owner[next] = owner[current];
      depth[next] = depth[current] + 1;
      queue.push(next);
    }
  };
  for (let i = 0; i < queue.length; i++) {
    current = queue[i];
    grid.neighbors(current, expand);
  }
  return parent.map((_, i) => find(i));
}

function centerOf(grid: Grid, cells: readonly number[]) {
  const first = grid.point(cells[0]);
  let sumX = 0, sumY = 0;
  for (const cell of cells) {
    const point = grid.point(cell);
    sumX += grid.deltaX(first[0], point[0]);
    sumY += point[1];
  }
  const normalized = grid.spec.wrapX ? (first[0] + sumX / cells.length + grid.spec.width) % grid.spec.width : first[0] + sumX / cells.length;
  return [normalized, sumY / cells.length] as const;
}

export function generalize(geography: NormalizedGeography, policy: IslandPolicy) {
  const grid = geographyGrid(geography);
  const source = paintSource(geography, grid);
  const required = new Set([...policy.requiredFeatures, ...geography.constraints
    .filter(rule => rule.strength === 'hard' && rule.policy === 'require').map(rule => rule.featureId)]);
  const subcellRepresentations: string[] = [];
  if (policy.preserveSubcellRequiredIslands) {
    const sampled = new Set(source);
    for (const [index, feature] of geography.land.entries()) {
      const { landmark, id } = feature;
      if (!required.has(id) || sampled.has(index + 1) || !landmark || !feature.polygons.some(polygon =>
        ringContains(polygon.outer, landmark) && !polygon.holes.some(hole => ringContains(hole, landmark)))) continue;
      const cell = grid.at(landmark);
      if (cell < 0 || grid.atBoundary(cell) || !grid.fits(cell, 3, next => !source[next])) {
        throw new Error('Required subcell island cannot be represented separately from nearby land: ' + id);
      }
      source[cell] = index + 1;
      subcellRepresentations.push(id);
    }
  }
  const channelCorrections = resolveSubcellChannels(grid, source, geography, policy.channelSubsamples ?? 0,
    policy.maxChannelLandCellsPerLeg ?? 12);
  const water = hydrography(grid, source, geography.navigableWater);
  const before = verifyChannels(grid, source, geography, policy.minNavigableChannelWidth);
  const land = new Int32Array(grid.size);
  const transform = geography.manifest.coordinateReference.geographicTransform;
  const projection = transform ? geographicProjection(transform, grid.spec.width) : undefined;
  const variableArea = transform && transform.kind !== 'cylindrical-equal-area';
  const cellArea = transform?.kind === 'cylindrical-equal-area'
    ? grid.dx * grid.dy * transform.kmPerMapUnit ** 2 / (transform.heightScale ?? 1) : grid.dx * grid.dy;
  const areaAt = (cell: number) => variableArea ? cellArea * projection!.areaAt(grid.point(cell)) : cellArea;
  const areaUnit = transform ? 'km² (projection-adjusted cell estimate)' : 'map units²';
  const componentArea = new Map<number, number>();
  const excluded = new Set([...policy.excludedFeatures, ...geography.constraints
    .filter(rule => rule.strength === 'hard' && rule.policy === 'exclude').map(rule => rule.featureId)]);
  const known = new Set(geography.land.map(feature => feature.id));
  for (const key of [...required, ...excluded]) {
    if (!known.has(key)) throw new Error('Unknown island policy feature ' + key);
    if (required.has(key) && excluded.has(key)) throw new Error('Contradictory island policy for ' + key);
  }
  const settlements = new Map<number, { count: number; importance: number }>();
  for (const site of geography.settlements ?? []) {
    const cell = grid.at(site.point);
    if (!source[cell]) continue;
    const label = water.labels[cell];
    const record = settlements.get(label) ?? { count: 0, importance: 0 };
    record.count++;
    record.importance += site.importance;
    settlements.set(label, record);
  }
  const candidates: Candidate[] = [];
  const represented = new Set<string>();
  const declaredGroups = new Map(geography.land.map(feature => [feature.id, feature.archipelago]));
  const sourceOrdinals = new Int32Array(grid.size);
  for (const [component, { cells, boundary }] of water.groups.entries()) {
    if (!source[cells[0]]) continue;
    const ordinal = candidates.length + 1;
    const features = [...new Set(cells.map(cell => source[cell]))].map(id => geography.land[id - 1]);
    for (const feature of features) represented.add(feature.id);
    const origin = centerOf(grid, cells);
    const shore = new Set<number>();
    const waterBodies = new Set<number>();
    let coastLength = 0;
    let fits = -1;
    let fitCount = 0;
    let closest = Infinity;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    let area = 0;
    for (const cell of cells) {
      sourceOrdinals[cell] = ordinal;
      const point = grid.point(cell);
      if (variableArea) area += areaAt(cell);
      const x = grid.deltaX(origin[0], point[0]);
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, point[1]); maxY = Math.max(maxY, point[1]);
      grid.neighbors(cell, next => {
        if (source[next]) return;
        if (water.ocean.has(water.labels[next])) shore.add(next);
        waterBodies.add(water.labels[next]);
        coastLength += Math.floor(next / grid.spec.columns) === Math.floor(cell / grid.spec.columns) ? grid.dy : grid.dx;
      });
      if (grid.fits(cell, policy.minPlayableFootprint, index => water.labels[index] === component)) {
        fitCount++;
        const distance = grid.distance(point, origin);
        if (distance < closest) {
          closest = distance;
          fits = cell;
        }
      }
    }
    const named = features.find(feature => feature.name);
    componentArea.set(ordinal, variableArea ? area : cells.length * cellArea);
    const region = policy.regionalBudget.find(spec => origin.every((value, i) => value >= spec.min[i] && value < spec.max[i]))?.id ?? 'unassigned';
    candidates.push({
      id: (named?.id ?? features[0].id) + '-' + cells[0],
      ordinal, features: features.map(feature => feature.id), name: named?.name ?? null, cells,
      sourceCells: cells.length, shore, footprint: fitCount, anchor: fits,
      coastLength, region, boundary, waterBodies, extent: [maxX - minX + grid.dx, maxY - minY + grid.dy],
      score: 0, settlementCount: settlements.get(component)?.count ?? 0, policy: 'omitted', reason: '', cluster: null,
    });
  }

  const preferredPiece = (id: string, landmark?: Point) => {
    const matches = candidates.filter(candidate => candidate.features.includes(id));
    if (!matches.length) return undefined;
    if (!landmark) return matches.reduce((best, item) => item.sourceCells > best.sourceCells ? item : best);
    const exact = sourceOrdinals[grid.at(landmark)];
    const direct = matches.find(item => item.ordinal === exact);
    if (direct?.boundary || direct?.shore.size) return direct;
    let nearest: Candidate | undefined, distance = Math.hypot(grid.dx, grid.dy) * 1.5;
    for (const candidate of matches.filter(item => item.boundary || item.shore.size)) for (const cell of candidate.cells) {
      const current = grid.distance(grid.point(cell), landmark);
      if (current < distance) { distance = current; nearest = candidate; }
    }
    return nearest ?? direct;
  };
  const requiredComponents = new Map<number, number>();
  const requiredSlots = new Map<number, number>();
  for (const id of [...Object.keys(policy.requiredFeatureFootprints ?? {}), ...Object.keys(policy.requiredFeatureProvinceCounts ?? {})]) {
    if (!required.has(id)) throw new Error('An island footprint override requires a required feature: ' + id);
  }
  for (const id of required) {
    const feature = geography.land.find(item => item.id === id)!;
    const preferred = preferredPiece(id, feature.landmark);
    if (!preferred) throw new Error('Required land feature ' + id + ' vanishes or lacks matching land near its landmark at the working resolution');
    const footprint = policy.requiredFeatureFootprints?.[id] ?? policy.minPlayableFootprint;
    requiredComponents.set(preferred.ordinal, Math.max(requiredComponents.get(preferred.ordinal) ?? policy.minPlayableFootprint, footprint));
    const count = policy.requiredFeatureProvinceCounts?.[id];
    if (count) requiredSlots.set(preferred.ordinal, Math.max(count, requiredSlots.get(preferred.ordinal) ?? 0));
  }
  for (const feature of geography.land.filter(item => item.landmark)) {
    const preferred = preferredPiece(feature.id, feature.landmark)?.ordinal;
    for (const candidate of candidates) {
      if (candidate.features.includes(feature.id) && candidate.ordinal !== preferred && candidate.name === feature.name) candidate.name = null;
    }
  }
  const provisional = Int32Array.from(sourceOrdinals);
  // Bits smaller than the protected footprint will never be retained as
  // independent land. They can otherwise block enlargement of a nearby
  // required island on a different alignment of the same working grid.
  const unusable = new Set(candidates.filter(candidate => !requiredComponents.has(candidate.ordinal)
    && !candidate.boundary && candidate.anchor < 0 && candidate.sourceCells < policy.minPlayableFootprint ** 2
    && componentArea.get(candidate.ordinal)! < policy.ordinaryIslandArea).map(candidate => candidate.ordinal));
  for (const candidate of candidates) if (unusable.has(candidate.ordinal)) {
    for (const cell of candidate.cells) provisional[cell] = 0;
  }
  const optional: Candidate[] = [];
  for (const candidate of candidates) {
    const isRequired = requiredComponents.has(candidate.ordinal);
    const isExcluded = candidate.features.some(id => excluded.has(id));
    if (isRequired && isExcluded) throw new Error('Required and excluded features occupy one connected component: ' + candidate.features.join(', '));
    if (isExcluded) {
      if (candidate.features.some(id => !excluded.has(id))) {
        throw new Error('Exclusion would also remove another connected feature: ' + candidate.features.join(', '));
      }
      candidate.reason = 'Excluded by hard constraint';
      continue;
    }
    const sourceArea = componentArea.get(candidate.ordinal)!;
    if (!isRequired && candidate.boundary && policy.minimumCropFragmentArea !== undefined
        && sourceArea < policy.minimumCropFragmentArea) {
      candidate.reason = 'Crop-edge remnant below the configured playable area';
      continue;
    }
    const ordinary = candidate.boundary || sourceArea >= policy.ordinaryIslandArea;
    const enclosed = !candidate.boundary && candidate.waterBodies.size && !candidate.shore.size;
    if (enclosed) {
      if (isRequired) throw new Error('Required island has no open-water approach: ' + candidate.id);
      candidate.reason = 'Island lies in enclosed water';
      continue;
    }
    if (isRequired) {
      const width = requiredComponents.get(candidate.ordinal)!;
      const slots = requiredSlots.get(candidate.ordinal) ?? 1;
      if (width > policy.minPlayableFootprint) {
        candidate.anchor = candidate.cells.find(cell => grid.fits(cell, width, next => provisional[next] === candidate.ordinal)) ?? -1;
      }
      if (candidate.anchor < 0 || slots > 1) {
        if (!enlarge(grid, candidate, provisional, sourceOrdinals, unusable, policy, width, slots)) {
          throw new Error('Required island ' + candidate.id + ' cannot fit ' + width + '×' + width + ' cells'
            + (slots > 1 ? ' for ' + slots + ' provinces' : '') + ' within the enlargement limit');
        }
        verifyChannels(grid, provisional, geography, policy.minNavigableChannelWidth);
      }
    }
    if (isRequired || ordinary) {
      if (candidate.anchor < 0) {
        if (sourceArea >= policy.ordinaryIslandArea && !policy.omitNarrowLandFragments) {
          throw new Error('Ordinary landmass lacks a playable footprint: ' + candidate.id);
        }
        candidate.reason = 'Land fragment below minimum interior footprint';
        continue;
      }
      candidate.policy = isRequired ? 'required' : 'ordinary-land';
      candidate.reason = isRequired ? 'Required feature' : candidate.boundary ? 'Land intersects crop boundary' : 'Ordinary landmass above the area threshold';
    } else if (!candidate.shore.size) candidate.reason = 'Island lies in enclosed water';
    else if (candidate.anchor < 0) candidate.reason = 'Below minimum interior footprint';
    else if (sourceArea < policy.minIslandArea) candidate.reason = 'Below minimum island area';
    else optional.push(candidate);
  }

  const fixedShore = candidates.filter(c => c.policy !== 'omitted').flatMap(c => [...c.shore]);
  const isolation = distanceSteps(grid, fixedShore, cell => !source[cell]);
  const clusters = clusterCandidates(grid, optional, sourceOrdinals, policy.archipelagoLinkDistance);
  const groups = new Map<string, number>();
  for (const [i, candidate] of optional.entries()) {
    const declared = candidate.features.map(id => declaredGroups.get(id)).find(Boolean);
    const cluster = clusters[i];
    if (declared && !groups.has(declared)) groups.set(declared, optional.length + groups.size);
    candidate.cluster = declared ? groups.get(declared)! : cluster;
    let steps = Infinity;
    for (const cell of candidate.shore) if (isolation[cell] >= 0) steps = Math.min(steps, isolation[cell]);
    const area = Math.min(1, Math.log1p(componentArea.get(candidate.ordinal)!) / Math.log1p(policy.ordinaryIslandArea));
    const shelter = Math.min(1, candidate.shore.size / Math.sqrt(candidate.cells.length) / 3);
    const settlement = settlements.get(water.labels[candidate.cells[0]])?.importance ?? 0;
    const preference = geography.constraints.filter(c => c.strength === 'soft' && candidate.features.includes(c.featureId))
      .reduce((sum, rule) => sum + (rule.policy === 'require' ? 0.1 : -0.1), 0);
    candidate.score = 0.35 * area + 0.22 * Math.min(1, settlement) + 0.13 * shelter
      + 0.18 * Math.min(1, steps * Math.min(grid.dx, grid.dy) / Math.max(1, policy.archipelagoLinkDistance * 3))
      + (candidate.name ? 0.12 : 0) + preference;
  }
  const clusterCount = histogram(optional.map(candidate => candidate.cluster!));
  const usedByCluster = new Map<number, number>();
  const usedByRegion = new Map<string, number>();
  let used = 0;
  for (const candidate of optional.sort((a, b) => b.score - a.score || a.ordinal - b.ordinal)) {
    const group = candidate.cluster!;
    const clusterUsed = usedByCluster.get(group) ?? 0;
    const regionUsed = usedByRegion.get(candidate.region) ?? 0;
    const regionBudget = policy.regionalBudget.find(item => item.id === candidate.region)?.budget ?? Infinity;
    if (used >= policy.optionalSmallIslandBudget) candidate.reason = 'Global optional-island budget';
    else if (regionUsed >= regionBudget) candidate.reason = 'Regional optional-island budget';
    else if (clusterUsed >= policy.maxRepresentativesPerCluster) candidate.reason = 'Archipelago representative cap';
    else {
      candidate.policy = clusterCount[group] > 1 ? 'archipelago-representative' : 'optional';
      candidate.reason = 'Selected by area, settlement, coastal access and water isolation';
      usedByCluster.set(group, clusterUsed + 1);
      usedByRegion.set(candidate.region, regionUsed + 1);
      used++;
    }
  }
  const retained = candidates.filter(candidate => candidate.policy !== 'omitted');
  const playableArea = (candidate: Candidate) => componentArea.get(candidate.ordinal)!
    + (variableArea ? candidate.cells.slice(candidate.sourceCells).reduce((sum, cell) => sum + areaAt(cell), 0)
      : (candidate.cells.length - candidate.sourceCells) * cellArea);
  if (!retained.length) throw new Error('Island policy removed all playable land');
  for (const candidate of retained) for (const cell of candidate.cells) land[cell] = candidate.ordinal;
  const after = verifyChannels(grid, land, geography, policy.minNavigableChannelWidth);
  const finalWater = hydrography(grid, land, geography.navigableWater);
  const portApproaches = new Map<number, number>();
  for (const candidate of retained) {
    const approaches = new Set<number>();
    for (const cell of candidate.cells) grid.neighbors(cell, next => {
      if (!land[next] && finalWater.ocean.has(finalWater.labels[next])) approaches.add(next);
    });
    portApproaches.set(candidate.ordinal, approaches.size);
    if (candidate.shore.size && !approaches.size) throw new Error('Generalization blocked open-water access for ' + candidate.id);
  }
  const unrepresented = geography.land.filter(feature => !represented.has(feature.id)).map(feature => ({
    featureId: feature.id, reason: 'Too small or narrow to intersect a working-grid cell centre',
  }));
  const report = {
    areaUnit: variableArea ? areaUnit : transform ? 'km² (equal-area cell estimate)' : areaUnit,
    areaPerCell: variableArea ? null : cellArea, policy,
    sourceComponents: candidates.length, retainedComponents: retained.length, dispositionCounts: histogram(candidates.map(c => c.policy)),
    optionalBudgetUsed: used, absentFeatures: unrepresented,
    protectedWaterways: { source: before, playable: after },
    ...(channelCorrections.length ? { channelCorrections } : {}),
    ...(subcellRepresentations.length ? { subcellRepresentations } : {}),
    sourceArea: candidates.reduce((sum, c) => sum + componentArea.get(c.ordinal)!, 0),
    playableArea: retained.reduce((sum, c) => sum + playableArea(c), 0),
    retainedAreas: distribution(retained.map(playableArea)),
    components: candidates.map(c => ({
      id: c.id, features: c.features, name: c.name, region: c.region, cluster: c.cluster, disposition: c.policy, reason: c.reason,
      sourceArea: componentArea.get(c.ordinal)!, playableArea: c.policy === 'omitted' ? 0 : playableArea(c),
      sourceCells: c.sourceCells, sourceDimensions: c.extent, coastLength: c.coastLength,
      usableInteriorCells: c.footprint, boundary: c.boundary, sourceOpenWaterApproaches: c.shore.size,
      playableOpenWaterApproaches: portApproaches.get(c.ordinal) ?? 0, adjacentWaterBodies: c.waterBodies.size,
      settlementCount: c.settlementCount, selectionScore: c.score,
      anchor: c.anchor < 0 ? null : grid.point(c.anchor),
    })),
  };
  return { grid, source, sourceOrdinals, land, retained, finalWater, report, componentArea };
}

function enlarge(grid: Grid, candidate: Candidate, provisional: Int32Array, source: Int32Array,
  unusable: ReadonlySet<number>, policy: IslandPolicy, width: number, slots: number,
) {
  let limit = Math.floor(candidate.cells.length * (policy.maxEnlargementRatio - 1));
  if (limit < 1 && slots === 1) return false;
  const origin = centerOf(grid, candidate.cells);
  const reserved = new Set<number>();
  const booked: number[] = [];
  for (let slot = 0; slot < slots; slot++) {
    const radius = (width - 1) / 2 + Number(slot > 0);
    const possibleCenters = new Set(candidate.cells);
    for (const cell of candidate.cells) {
      const column = cell % grid.spec.columns, row = Math.floor(cell / grid.spec.columns);
      for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++) {
        const next = grid.cell(column + dx, row + dy);
        if (next >= 0 && !provisional[next]) possibleCenters.add(next);
      }
    }
    const centers = [...possibleCenters].sort((a, b) => grid.distance(grid.point(a), origin) - grid.distance(grid.point(b), origin) || a - b);
    let best: { center: number; added: number[] } | undefined;
    for (const center of centers) {
      const additions: number[] = [];
      let touchesLand = false;
      const valid = grid.fits(center, width, cell => {
        if (reserved.has(cell)) return false;
        if (provisional[cell] === candidate.ordinal) { touchesLand = true; return true; }
        if (provisional[cell] || grid.atBoundary(cell)) return false;
        let touchesAnother = false;
        grid.neighbors(cell, next => {
          if (provisional[next] === candidate.ordinal) touchesLand = true;
          if (source[next] && source[next] !== candidate.ordinal && !unusable.has(source[next])
            || provisional[next] && provisional[next] !== candidate.ordinal) touchesAnother = true;
        });
        if (touchesAnother) return false;
        additions.push(cell);
        return additions.length <= limit;
      });
      if (valid && touchesLand && (!best || additions.length < best.added.length)) best = { center, added: additions };
    }
    if (!best) return false;
    for (const cell of best.added) {
      provisional[cell] = candidate.ordinal;
      candidate.cells.push(cell);
    }
    limit -= best.added.length;
    booked.push(best.center);
    grid.fits(best.center, width, cell => { reserved.add(cell); return true; });
  }
  candidate.anchor = booked[0];
  candidate.footprint = slots;
  if (slots > 1) candidate.reservedCenters = booked;
  return true;
}
