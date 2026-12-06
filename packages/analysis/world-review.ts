import { distribution } from './statistics.js';
import { esc, fmt, pathLine, polygonPath, previewFrame } from './preview.js';
import { ringMeasurements } from '../model/geometry.js';
import type { Point } from '../model/geometry.js';
import type { World } from '../model/world.js';
import { validateWorld, worldGrid } from '../core/world-validation.js';

const terrainTone: Record<string, string> = {
  plains: '#d9dcb1', hills: '#c4aa7e', mountains: '#928b87', forest: '#a3b389', urban: '#ebd6a8',
};

function paintCountry(color: string, relief: number, urban: boolean) {
  const neutral = urban ? 0.41 : Math.max(0.06, 0.29 - relief * 0.28);
  return '#' + [1, 3, 5].map(i => Math.round(parseInt(color.slice(i, i + 2), 16) * (1 - neutral) + 243 * neutral)
    .toString(16).padStart(2, '0')).join('');
}

function routePath(points: readonly Point[], world: World) {
  if (world.manifest.topology === 'bounded') return pathLine(points);
  const width = world.manifest.extent.width;
  const paths: Point[][] = [[points[0]]];
  for (let i = 1; i < points.length; i++) {
    const [a, y] = points[i - 1], [b, z] = points[i];
    if (Math.abs(b - a) > width / 2) {
      const end = b > a ? 0 : width;
      const target = b > a ? b - width : b + width;
      const crossing = y + (z - y) * (end - a) / (target - a);
      paths[paths.length - 1].push([end, crossing]);
      paths.push([[width - end, crossing]]);
    }
    paths[paths.length - 1].push(points[i]);
  }
  return paths.map(pathLine).join('');
}

export function previewWorld(world: World, mode: 'political' | 'terrain' = 'political') {
  const { width, height } = world.manifest.extent;
  const scale = Math.min(1128 / width, 760 / height);
  const left = (1200 - scale * width) / 2;
  const top = 103;
  const countries = new Map(world.countries.map(country => [country.id, country]));
  const provincesById = new Map(world.provinces.map(province => [province.id, province]));
  const capitals = new Set(world.countries.map(country => country.capital));
  const provinces = world.provinces.map(p => {
    const fill = mode === 'terrain' ? terrainTone[p.terrain] : paintCountry(countries.get(p.owner)!.color, p.landscape.relief, p.urban);
    return '<path d="' + p.geometry.map(polygonPath).join('') + '" fill="' + fill + '" fill-rule="evenodd"><title>'
      + esc(p.name + ' · ' + countries.get(p.owner)!.name + ' · ' + p.terrain) + '</title></path>';
  }).join('');
  const borders = world.arcs.filter(a => !a.seam).map(arc => {
    const international = arc.left && arc.right && provincesById.get(arc.left)!.owner
      !== provincesById.get(arc.right)!.owner;
    const edge = !arc.left || !arc.right;
    return '<path d="' + pathLine(arc.points) + '" stroke="' + (edge ? '#4a666a' : international ? '#3d4540' : '#596559')
      + '" stroke-opacity="' + (edge || international ? '0.95' : '0.60') + '" stroke-width="'
      + fmt((international ? 1.8 : edge ? 1.05 : 0.68) / scale) + '"/>';
  }).join('');
  const rivers = world.waterways.filter(w => w.kind === 'river').map(w =>
    '<path d="' + routePath(w.points, world) + '" stroke="#447c96" stroke-opacity="0.7" stroke-width="' + fmt(1.05 / scale) + '"/>').join('');
  const roads = world.routes.map(route => {
    const dash = route.type === 'sea' ? ' stroke-dasharray="' + fmt(5.5 / scale) + ' ' + fmt(4.5 / scale) + '"' : '';
    return '<path d="' + routePath(route.points, world) + '" stroke="' + (route.type === 'road' ? '#f5efdf' : '#1c6b8c')
      + '" stroke-opacity="' + (route.type === 'road' ? '0.8' : '0.82') + '" stroke-width="'
      + fmt((route.type === 'road' ? 1.3 : 1.25) / scale) + '"' + dash + '><title>' + esc(route.type) + '</title></path>';
  }).join('');
  const position = (point: Point) => [left + point[0] * scale, top + point[1] * scale] as const;
  const portMarkers = world.ports.map(port => {
    const [x, y] = position(port.land);
    return '<rect x="' + fmt(x - 2.8) + '" y="' + fmt(y - 2.8) + '" width="5.6" height="5.6" fill="#17627f" stroke="#fcf7e9" stroke-width="0.7"/>';
  }).join('');
  const anchorMarkers = world.provinces.map(province => {
    const [x, y] = position(province.anchor);
    const isCapital = capitals.has(province.id);
    return '<circle cx="' + fmt(x) + '" cy="' + fmt(y) + '" r="' + (isCapital ? 4.7 : province.urban ? 3.1 : 1.6)
      + '" fill="#1e302d" stroke="#fcf7e9" stroke-width="' + (isCapital ? 1.35 : 0.75) + '"/>';
  }).join('');
  const labelBounds: { left: number; right: number; top: number; bottom: number }[] = [];
  const capitalLabels = world.countries.toSorted((a, b) => b.urbanQuota - a.urbanQuota).map(country => {
    const p = provincesById.get(country.capital)!;
    const [x, y] = position(p.anchor);
    const font = world.countries.length > 12 ? 12 : 15;
    const estimatedWidth = p.name.length * font * 0.61;
    const placements = [[1, 15], [1, -8], [-1, 15], [-1, -8]];
    const placement = placements.find(([side, offset]) => {
      const base = x + 7 * side, labelY = y + offset;
      const bounds = { left: side > 0 ? base : base - estimatedWidth, right: side > 0 ? base + estimatedWidth : base,
        top: labelY - font, bottom: labelY + 3 };
      if (bounds.left < left || bounds.right > left + scale * width || bounds.top < top
        || bounds.bottom > top + scale * height || labelBounds.some(other => bounds.left <= other.right + 4
          && bounds.right >= other.left - 4 && bounds.bottom >= other.top && bounds.top <= other.bottom)) return false;
      labelBounds.push(bounds);
      return true;
    });
    if (!placement) return '';
    const [side, offset] = placement;
    return '<text x="' + fmt(x + 7 * side) + '" y="' + fmt(y + offset) + '" text-anchor="'
      + (side < 0 ? 'end' : 'start') + '" font-size="' + font + '" font-weight="bold" paint-order="stroke" stroke="#f8f2e5" stroke-width="3">'
      + esc(p.name) + '</text>';
  }).join('');
  const legendY = top + scale * height + 27;
  const longestCountryName = Math.max(...world.countries.map(country => country.name.length));
  const legendColumns = Math.max(1, Math.min(7, Math.floor(1128 / Math.max(150, 30 + 7.6 * longestCountryName))));
  const legendRows = mode === 'political' ? Math.ceil(world.countries.length / legendColumns) : 1;
  const keyY = legendY + 20 * legendRows;
  const legend = mode === 'political' ? world.countries.map((country, i) => ({
    name: country.name, color: country.color, x: 36 + i % legendColumns * (1128 / legendColumns),
    y: legendY + Math.floor(i / legendColumns) * 20,
  })) : Object.entries(terrainTone).map(([name, color], i) => ({ name, color, x: 36 + i * 150, y: legendY }));
  return previewFrame(world.name + (mode === 'political' ? '' : ' · Terrain'),
    world.provinces.length + ' provinces · ' + world.ports.length + ' ports · Seed ' + world.manifest.seed, keyY + 33,
    '<g transform="translate(' + left + ' ' + top + ') scale(' + scale + ')">'
    + '<rect width="' + width + '" height="' + height + '" fill="#cfe2e6" stroke="#698789" stroke-width="' + fmt(1 / scale) + '"/>'
    + provinces + '<g fill="none" stroke-linejoin="round" stroke-linecap="round">' + rivers + roads + borders + '</g></g>'
    + anchorMarkers + portMarkers + capitalLabels
    + legend.map(item => '<rect x="' + item.x + '" y="' + (item.y - 12) + '" width="16" height="13" fill="' + item.color
      + '"/><text x="' + (item.x + 23) + '" y="' + item.y + '" font-size="13">' + esc(item.name) + '</text>').join('')
    + '<g font-size="13" fill="#455b59" transform="translate(36 ' + keyY + ')">'
    + '<rect x="0" y="-8" width="18" height="9" fill="#a5a687"/><path d="M1 -4h16" stroke="#fff5db" stroke-width="1.5"/>'
    + '<text x="25" y="1">Roads</text>'
    + '<path d="M102 -4h19" stroke="#1c6b8c" stroke-dasharray="4 3"/><text x="128" y="1">Sea lanes</text>'
    + '<rect x="220" y="-8" width="8" height="8" fill="#17627f"/><text x="236" y="1">Ports</text>'
    + '<circle cx="305" cy="-4" r="3" fill="#1e302d"/><text x="316" y="1">Province anchors</text></g>');
}

export function evaluateWorld(world: World) {
  const quality = validateWorld(world);
  const grid = worldGrid(world);
  const provincesById = new Map(world.provinces.map(province => [province.id, province]));
  const nodeIds = [...world.provinces.map(p => p.id), ...world.ports.map(p => p.id)];
  const index = new Map(nodeIds.map((id, i) => [id, i]));
  const links: { to: number; cost: number }[][] = nodeIds.map(() => []);
  const degrees = new Map(world.provinces.map(province => [province.id, 0]));
  const ownership = new Map(world.provinces.map(p => [p.id, p.owner]));
  for (const pair of world.adjacency) {
    degrees.set(pair.a, degrees.get(pair.a)! + 1);
    degrees.set(pair.b, degrees.get(pair.b)! + 1);
  }
  for (const route of world.routes) {
    const a = index.get(route.from)!, b = index.get(route.to)!;
    const cost = route.length * (route.type === 'sea' ? 1.3 : 1) + (route.type === 'port' ? world.manifest.extent.width * 0.025 : 0);
    links[a].push({ to: b, cost });
    links[b].push({ to: a, cost });
  }

  return {
    ...quality,
    adjacentCenterDistance: distribution(world.adjacency.map(({ a, b }) =>
      grid.distance(provincesById.get(a)!.anchor, provincesById.get(b)!.anchor))),
    mainRingVertices: distribution(world.provinces.map(province => province.geometry.reduce((largest, polygon) => {
      const area = ringMeasurements(polygon.outer).area;
      return area > largest.area ? { area, vertices: polygon.outer.length } : largest;
    }, { area: 0, vertices: 0 }).vertices)),
    averageDegree: 2 * world.adjacency.length / world.provinces.length,
    landDegree: distribution([...degrees.values()]),
    zeroLandDegree: [...degrees.values()].filter(degree => !degree).length,
    coastalProvinces: world.provinces.filter(p => p.coastal).length,
    countryAccess: world.countries.map(country => {
      const distance = new Float64Array(nodeIds.length).fill(Infinity);
      const visited = new Uint8Array(nodeIds.length);
      distance[index.get(country.capital)!] = 0;
      for (let i = 0; i < nodeIds.length; i++) {
        let next = -1;
        for (let j = 0; j < distance.length; j++) if (!visited[j] && (next < 0 || distance[j] < distance[next])) next = j;
        if (next < 0 || !Number.isFinite(distance[next])) break;
        visited[next] = 1;
        for (const edge of links[next]) distance[edge.to] = Math.min(distance[edge.to], distance[next] + edge.cost);
      }
      const places = world.provinces.filter(p => p.owner === country.id);
      const foreign = world.provinces.filter(p => p.owner !== country.id);
      const foreignCities = foreign.filter(p => p.urban).map(p => distance[index.get(p.id)!]).sort((a, b) => a - b);
      return {
        id: country.id, population: places.reduce((sum, p) => sum + p.population, 0),
        ports: world.ports.filter(port => ownership.get(port.province) === country.id).length,
        foreignLandFronts: world.adjacency.filter(pair =>
          Number(ownership.get(pair.a) === country.id) + Number(ownership.get(pair.b) === country.id) === 1).length,
        nearestForeignCityCost: foreignCities[0] ?? null,
        thirdForeignCityCost: foreignCities[2] ?? null,
        foreignTargetsWithinHalfMapWidth: foreign.filter(p => distance[index.get(p.id)!] <= world.manifest.extent.width / 2).length,
      };
    }),
  };
}
