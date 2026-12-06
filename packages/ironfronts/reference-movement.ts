import { connectedGroups, distribution } from '../analysis/statistics.js';
import { distance } from '../model/geometry.js';
import type { Material } from './material.js';
import { pairKey } from './material.js';
import { gridIndex } from './reference-raster.js';
import type { classifyRaster, Grid } from './reference-raster.js';

export function analyzeReferenceMovement(
  material: Material,
  grid: Grid,
  raster: ReturnType<typeof classifyRaster>,
) {
  const { map, nodes: { nodes }, connections: { segments } } = material;
  const period = grid.wrapX ? map.width : undefined;
  const coords = (x: number, y: number) => String(grid.wrapX && x === map.width ? 0 : x) + ':' + y;
  const nodeByCenter = new Map(nodes.filter(n => n.kind === 'province_center').map(n => [coords(n.x, n.y), n.node_id]));
  const anchorNodes = new Map<number, number>();
  for (const province of material.provinces.provinces) {
    const node = nodeByCenter.get(coords(province.center_x, province.center_y));
    if (node !== undefined) anchorNodes.set(province.province_id, node);
  }

  const links = nodes.map(() => ({ land: new Set<number>(), sea: new Set<number>() }));
  const edges = { land: new Set<string>(), sea: new Set<string>() };
  const pathLengths = { land: [] as number[], sea: [] as number[] };
  const clearance: number[] = [];
  let seaSegmentsWithLandSamples = 0;
  let seaSegmentsWithInteriorLandSamples = 0;
  let seaSegmentsWithNoWaterSamples = 0;
  let mixedEndpointSeaSegments = 0;
  let seaSegmentsWithEnclosedWater = 0;
  let seamSeaSegments = 0;
  const step = Math.min(map.width / grid.width, map.height / grid.height) / 2;
  for (const s of segments) {
    const { medium, node_a: a, node_b: b, x1, y1, x2, y2 } = s;
    links[a][medium].add(b);
    links[b][medium].add(a);
    edges[medium].add(pairKey(a, b));
    const length = distance([x1, y1], [x2, y2], period);
    pathLengths[medium].push(length);
    if (medium !== 'sea') continue;

    const rawDx = x2 - x1;
    const dx = period !== undefined && Math.abs(rawDx) > period / 2 ? rawDx - Math.sign(rawDx) * period : rawDx;
    if (dx !== rawDx) seamSeaSegments++;
    const samples = Math.max(1, Math.ceil(length / step));
    let closest = Infinity;
    let land = false;
    let innerLand = false;
    let enclosedWater = false;
    let sawWater = false;
    for (let i = 0; i <= samples; i++) {
      const t = i / samples;
      const index = gridIndex(grid, map, x1 + t * dx, y1 + t * (y2 - y1));
      if (index < 0) continue;
      if (grid.ids[index]) {
        land = true;
        if (i / samples > 0.1 && i / samples < 0.9) innerLand = true;
        continue;
      }
      sawWater = true;
      const stepsToLand = raster.distanceToOpposite[index];
      if (stepsToLand >= 0) closest = Math.min(closest, stepsToLand);
      if (!raster.regions[raster.labels[index]].boundary) enclosedWater = true;
    }
    const endA = gridIndex(grid, map, x1, y1);
    const endB = gridIndex(grid, map, x2, y2);
    if (endA >= 0 && endB >= 0 && Boolean(grid.ids[endA]) !== Boolean(grid.ids[endB])) mixedEndpointSeaSegments++;
    if (land) seaSegmentsWithLandSamples++;
    if (innerLand) seaSegmentsWithInteriorLandSamples++;
    if (!sawWater) seaSegmentsWithNoWaterSamples++;
    if (enclosedWater) seaSegmentsWithEnclosedWater++;
    if (Number.isFinite(closest)) clearance.push(closest);
  }

  const allNodes = nodes.map(n => n.node_id);
  const land = connectedGroups(allNodes.filter(id => links[id].land.size > 0), id => links[id].land);
  const sea = connectedGroups(allNodes.filter(id => links[id].sea.size > 0), id => links[id].sea);
  const combined = connectedGroups(allNodes, id => [...links[id].land, ...links[id].sea]);
  const combinedAnchorCounts = new Uint32Array(combined.groups.length);
  for (const node of anchorNodes.values()) combinedAnchorCounts[combined.groupOf.get(node)!]++;
  const largestCombinedAnchorCount = combinedAnchorCounts.reduce((max, value) => Math.max(max, value), 0);
  const hub = combinedAnchorCounts.indexOf(largestCombinedAnchorCount);
  const reachesMainNetwork = (province: number) => {
    const node = anchorNodes.get(province);
    return node !== undefined && combined.groupOf.get(node) === hub;
  };

  return {
    reachesMainNetwork,
    metrics: {
      rawSegments: segments.length,
      rawLandSegments: pathLengths.land.length,
      rawSeaSegments: pathLengths.sea.length,
      uniqueLandNodePairs: edges.land.size,
      uniqueSeaNodePairs: edges.sea.size,
      networkNodes: nodes.length,
      seaPoints: material.map.sea_point_count,
      length: { land: distribution(pathLengths.land), sea: distribution(pathLengths.sea) },
      components: {
        landNodes: distribution(land.groups.map(group => group.length)),
        seaNodes: distribution(sea.groups.map(group => group.length)),
        combinedNodes: distribution(combined.groups.map(group => group.length)),
        combinedProvinceAnchors: distribution(Array.from(combinedAnchorCounts).filter(Boolean)),
        largestCombinedByProvinceAnchors: largestCombinedAnchorCount,
        provinceAnchorsMatchedByCoordinate: anchorNodes.size,
        provinceAnchorsUnmatched: material.provinces.count - anchorNodes.size,
        anchorsWithDirectSeaEdge: [...anchorNodes.values()].filter(node => links[node].sea.size > 0).length,
      },
      seaRouteSamples: {
        seamSeaSegments,
        mixedEndpointSeaSegments,
        seaSegmentsWithLandSamples,
        seaSegmentsWithInteriorLandSamples,
        seaSegmentsWithNoWaterSamples,
        seaSegmentsWithEnclosedWater,
        minimumWaterClearanceSteps: distribution(clearance),
      },
    },
  };
}
