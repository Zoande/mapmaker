import type { Point } from '../model/geometry.js';
import type { NormalizedGeography } from '../model/geography.js';
import type { Scenario } from '../model/scenario.js';
import type { generalize } from './islands.js';
import { growRegions, rebalance } from './search.js';
import type { Grid } from './grid.js';
import { distanceSteps, modulo } from './grid.js';

type Geography = ReturnType<typeof generalize>;
type Country = Scenario['countries'][number];
export interface ProvinceSeed {
  label: number;
  id: string;
  territory: number;
  country: string;
  anchor: number;
  urban: boolean;
  capital: boolean;
  name: string;
}

function randomAt(seed: number, x: number, y: number) {
  let bits = Math.imul(x ^ seed, 0x85ebca6b) ^ Math.imul(y, 0xc2b2ae35);
  bits = Math.imul(bits ^ (bits >>> 16), 0x7feb352d);
  return ((bits ^ (bits >>> 15)) >>> 0) / 0x100000000;
}

export function stream(seed: number, name: string) {
  let value = seed;
  for (const char of name) value = Math.imul(value ^ char.charCodeAt(0), 0x1000193);
  return value;
}

function smoothNoise(seed: number, nx: number, ny: number, period?: number) {
  const x = Math.floor(nx), y = Math.floor(ny);
  const sx = nx - x, sy = ny - y;
  const u = sx * sx * (3 - 2 * sx), v = sy * sy * (3 - 2 * sy);
  const col = period ? modulo(x, period) : x;
  const right = period ? modulo(x + 1, period) : x + 1;
  const top = randomAt(seed, col, y) * (1 - u) + randomAt(seed, right, y) * u;
  const bottom = randomAt(seed, col, y + 1) * (1 - u) + randomAt(seed, right, y + 1) * u;
  return top * (1 - v) + bottom * v;
}

function landscape(g: NormalizedGeography, work: Geography, seed: number) {
  const { grid, land } = work;
  const relief = new Float64Array(grid.size);
  const fertility = new Float64Array(grid.size);
  const resistance = new Float64Array(grid.size);
  const shore = new Set<number>();
  const river = new Set<number>();
  for (const feature of g.waterways ?? []) {
    if (feature.kind !== 'river') continue;
    for (let i = 1; i < feature.points.length; i++) {
      const a = feature.points[i - 1], b = feature.points[i];
      const steps = Math.ceil(grid.distance(a, b) / (Math.min(grid.dx, grid.dy) / 2));
      for (let j = 0; j <= steps; j++) {
        const t = steps ? j / steps : 0;
        const cell = grid.at([a[0] + grid.deltaX(a[0], b[0]) * t, a[1] + (b[1] - a[1]) * t]);
        if (cell >= 0 && land[cell]) river.add(cell);
      }
    }
  }
  for (let cell = 0; cell < grid.size; cell++) {
    if (!land[cell]) continue;
    grid.neighbors(cell, next => {
      if (!land[next]) shore.add(cell);
    });
  }
  const seaDistance = distanceSteps(grid, shore, cell => Boolean(land[cell]));
  const riverDistance = distanceSteps(grid, river, cell => Boolean(land[cell]));
  const reliefSeed = stream(seed, 'relief');
  for (let cell = 0; cell < grid.size; cell++) {
    if (!land[cell]) continue;
    const point = grid.point(cell);
    const x = point[0] / grid.spec.width, y = point[1] / grid.spec.height;
    const noise = smoothNoise(reliefSeed, x * 8, y * 8, grid.spec.wrapX ? 8 : undefined);
    let totalWeight = 1, elevation = 0.27 + noise * 0.24, productivity = 0.43 + noise * 0.16;
    for (const sample of g.landscape ?? []) {
      const distance = grid.distance(sample.point, point) / sample.radius;
      if (distance > 2.5) continue;
      const weight = 7 * Math.exp(-(distance ** 2) * 2);
      totalWeight += weight;
      elevation += weight * sample.relief;
      productivity += weight * sample.fertility;
    }
    const riverReach = riverDistance[cell] >= 0 ? Math.exp(-riverDistance[cell] / 9) : 0;
    const coastReach = seaDistance[cell] >= 0 ? Math.exp(-seaDistance[cell] / 12) : 0;
    relief[cell] = elevation / totalWeight;
    fertility[cell] = Math.min(1, productivity / totalWeight + riverReach * 0.16 + coastReach * 0.07);
    resistance[cell] = 1 + relief[cell] * 0.75 + noise * 0.16 + riverReach * 0.22;
  }
  return { relief, fertility, resistance, seaDistance };
}

export function resolvePoint(g: NormalizedGeography, scenario: Scenario, point: Point): Point {
  if (scenario.coordinates === 'map') return point;
  const crs = g.manifest.coordinateReference.geographicTransform;
  if (!crs) throw new Error('Longitude/latitude cores require an Earth geography with its transform');
  const radians = Math.PI / 180;
  const cos = Math.cos(crs.standardParallel * radians);
  const [lon, lat] = point;
  const km = 6371.0072 / crs.kmPerMapUnit;
  const span = g.manifest.extent.width / (km * radians * cos);
  const dx = lon - crs.west + 360 * Math.round((crs.west + span / 2 - lon) / 360);
  return [dx * km * radians * cos, (Math.sin(crs.north * radians) - Math.sin(lat * radians)) * km / cos];
}

interface Territory {
  label: number;
  country: Country;
  component: number;
  seed: number;
  primary: boolean;
  quota: number;
  cells: number[];
}

function findAnchor(grid: Grid, wanted: Point, limit: number, fits: (cell: number) => boolean, cells: readonly number[]) {
  const exact = grid.at(wanted);
  if (exact >= 0 && fits(exact)) return exact;
  let best = -1, distance = limit + Number.EPSILON;
  for (const cell of cells) {
    const current = grid.distance(wanted, grid.point(cell));
    if (current >= distance || !fits(cell)) continue;
    best = cell;
    distance = current;
  }
  return best;
}

function allocateQuotas(territories: Territory[], geography: Geography) {
  const cellCount = new Map(geography.retained.map(component => [component.ordinal, component.cells.length]));
  const perComponent = new Map<number, number>();
  for (const territory of territories) perComponent.set(territory.component, (perComponent.get(territory.component) ?? 0) + 1);
  const grouped = new Map<string, Territory[]>();
  for (const item of territories) {
    if (!grouped.has(item.country.id)) grouped.set(item.country.id, []);
    grouped.get(item.country.id)!.push(item);
  }
  for (const pieces of grouped.values()) {
    const { country } = pieces[0];
    const automatic = new Set(geography.retained.filter(component =>
      component.policy === 'optional' || component.policy === 'archipelago-representative').map(component => component.ordinal));
    const sizes = pieces.map(piece => automatic.has(piece.component) && !piece.primary ? 0
      : Math.sqrt(cellCount.get(piece.component)! / perComponent.get(piece.component)!));
    const total = sizes.reduce((sum, size) => sum + size, 0);
    const left = country.provinces - pieces.length;
    if (left < 0) throw new Error('Country ' + country.id + ' has more connected territories than its province quota');
    const allocated = sizes.map(size => total > 0 ? left * size / total : 0);
    let used = 0;
    for (const [i, piece] of pieces.entries()) {
      piece.quota = 1 + Math.floor(allocated[i]);
      used += piece.quota;
    }
    const remainderOrder = pieces.map((piece, i) => ({ piece, rank: allocated[i] % 1, size: sizes[i] }))
      .sort((a, b) => b.rank - a.rank || b.size - a.size || a.piece.label - b.piece.label);
    for (let i = 0; i < country.provinces - used; i++) remainderOrder[i].piece.quota++;
  }
}

function territoryCores(g: NormalizedGeography, scenario: Scenario, work: Geography) {
  const { grid, land, retained } = work;
  const territories: Territory[] = [];
  const claims = new Set<number>();
  const used = new Uint8Array(grid.size);
  const countryClaims = new Map<string, number>();
  for (const country of scenario.countries) {
    for (const [i, location] of [country.capital, ...country.footholds].entries()) {
      const wanted = resolvePoint(g, scenario, location.point);
      const direct = land[grid.at(wanted)];
      const feature = location.feature;
      const possible = feature ? retained.filter(component => component.features.includes(feature))
        : direct ? retained.filter(component => component.ordinal === direct) : retained;
      const candidates = possible.flatMap(component => component.cells);
      const size = scenario.provinceFootprint;
      const fit = (cell: number) => Boolean(land[cell]) && (!feature || possible.some(component => component.ordinal === land[cell]))
        && grid.fits(cell, size, next => land[cell] === land[next] && !used[next]);
      const seed = findAnchor(grid, wanted, location.snapDistance ?? scenario.maxCountrySnapDistance, fit, candidates);
      if (seed < 0) throw new Error('No safe core for ' + country.id + ' near ' + location.point.join(', '));
      const component = land[seed];
      if (territories.some(t => t.country.id === country.id && t.component === component)) {
        throw new Error('Duplicate country core on the same connected land: ' + country.id);
      }
      territories.push({ label: territories.length + 1, country, component, seed, primary: i === 0, quota: 0, cells: [] });
      countryClaims.set(country.id, (countryClaims.get(country.id) ?? 0) + 1);
      claims.add(component);
      grid.fits(seed, size, cell => { used[cell] = 1; return true; });
    }
  }
  for (const component of retained) {
    if (claims.has(component.ordinal)) continue;
    if (!scenario.allowAutoIslandClaims) throw new Error('Unclaimed land component ' + component.id);
    const seed = component.anchor;
    const point = grid.point(seed);
    const nearest = territories.filter(t => t.primary && t.country.provinces > countryClaims.get(t.country.id)!)
      .map(t => ({ t, distance: grid.distance(grid.point(t.seed), point) }))
      .sort((a, b) => a.distance - b.distance || a.t.label - b.t.label)[0]?.t;
    if (!nearest) throw new Error('No country has province capacity for unclaimed ' + component.id);
    territories.push({ label: territories.length + 1, country: nearest.country, component: component.ordinal,
      seed, primary: false, quota: 0, cells: [] });
    countryClaims.set(nearest.country.id, countryClaims.get(nearest.country.id)! + 1);
  }
  allocateQuotas(territories, work);
  return territories;
}

export function partition(g: NormalizedGeography, scenario: Scenario, work: Geography, seed: number) {
  const { grid, land } = work;
  const territories = territoryCores(g, scenario, work);
  const fields = landscape(g, work, stream(seed, 'landscape'));
  const uniform = new Float64Array(grid.size).fill(1);
  const area = new Map(work.retained.map(component => [component.ordinal, component.cells.length]));
  const totalQuota = new Map<number, number>();
  for (const t of territories) totalQuota.set(t.component, (totalQuota.get(t.component) ?? 0) + t.quota);
  const countryTargets = [0, ...territories.map(t => area.get(t.component)! * t.quota / totalQuota.get(t.component)!)];
  const countries = growRegions(grid, land, territories.map(t => ({
    cell: t.seed, label: t.label, group: t.component,
    speed: Math.sqrt(t.quota / totalQuota.get(t.component)!),
  })), scenario.provinceFootprint, fields.resistance);
  const countryRepair = rebalance(grid, countries.labels, countries.locked, land, countryTargets, 5);
  for (let cell = 0; cell < grid.size; cell++) {
    const label = countries.labels[cell];
    if (label) territories[label - 1].cells.push(cell);
  }

  const provinces: ProvinceSeed[] = [];
  const targets = [0];
  const locked = new Uint8Array(grid.size);
  const provinceStream = stream(seed, 'province-seeds');
  for (const country of scenario.countries) {
    const pieces = territories.filter(t => t.country.id === country.id).sort((a, b) => Number(b.primary) - Number(a.primary) || b.quota - a.quota);
    let urbanLeft = country.urban;
    let provinceNumber = 0;
    for (const piece of pieces) {
      const capacity = piece.cells.length / scenario.provinceFootprint ** 2;
      if (capacity < piece.quota) throw new Error('Territory ' + country.id + ' cannot fit its ' + piece.quota + ' provinces');
      const urbanHere = Math.min(urbanLeft, piece.quota);
      urbanLeft -= urbanHere;
      const selections: number[] = [];
      const names = new Set<string>();
      const siteCells = new Map<number, { name: string; importance: number }>();
      const fits = (cell: number) => grid.fits(cell, scenario.provinceFootprint,
        next => countries.labels[next] === piece.label && !locked[next]);
      for (const site of g.settlements ?? []) {
        const cell = grid.at(site.point);
        if (countries.labels[cell] === piece.label) siteCells.set(cell, site);
      }
      const eligible = piece.cells.filter(cell => countries.labels[cell] === piece.label
        && grid.fits(cell, scenario.provinceFootprint, next => countries.labels[next] === piece.label));
      const spacing = Math.sqrt(piece.cells.length / piece.quota) * Math.min(grid.dx, grid.dy);
      for (let i = 0; i < piece.quota; i++) {
        const urban = i < urbanHere;
        let cell = i === 0 ? piece.seed : -1;
        if (cell < 0 || !fits(cell)) {
          let best = -Infinity;
          for (const candidate of eligible) {
            if (!fits(candidate)) continue;
            const point = grid.point(candidate);
            let nearest = Infinity;
            for (const previous of selections) nearest = Math.min(nearest, grid.distance(grid.point(previous), point));
            if (!Number.isFinite(nearest)) nearest = spacing;
            const site = siteCells.get(candidate);
            const namedSite = urban && site && !names.has(site.name) && nearest >= spacing * 0.34;
            const high = fields.relief[candidate], fertile = fields.fertility[candidate];
            const suitability = urban ? 0.72 + fertile * 0.47 - high * 0.17 : 0.83 + fertile * 0.21;
            const noise = smoothNoise(provinceStream, point[0] / grid.spec.width * 17,
              point[1] / grid.spec.height * 17, grid.spec.wrapX ? 17 : undefined);
            const quality = nearest / spacing * suitability + (namedSite ? site.importance * 1.8 + 0.65 : 0)
              + noise * 0.21;
            if (quality > best) { best = quality; cell = candidate; }
          }
        }
        if (cell < 0) throw new Error('Unable to place ' + country.id + ' province ' + (provinceNumber + 1) + ' with its protected footprint');
        const capital = piece.primary && i === 0;
        const site = siteCells.get(cell);
        const name = capital ? country.capitalName ?? country.name
          : urban && site && !names.has(site.name) ? site.name : country.name + (urban ? ' Seat ' : ' District ') + (provinceNumber + 1);
        names.add(name);
        selections.push(cell);
        grid.fits(cell, scenario.provinceFootprint, next => { locked[next] = 1; return true; });
        provinceNumber++;
        provinces.push({ label: provinces.length + 1, id: country.id + '-p' + String(provinceNumber).padStart(3, '0'),
          territory: piece.label, country: country.id, anchor: cell, urban, capital, name });
        const urbanWeight = 0.8;
        targets.push((urban ? urbanWeight : 1) * piece.cells.length / (piece.quota - urbanHere * (1 - urbanWeight)));
      }
    }
    if (urbanLeft !== 0) throw new Error('Unfulfilled urban quota for ' + country.id);
  }

  const method = scenario.partition;
  const result = growRegions(grid, countries.labels, provinces.map(province => ({
    cell: province.anchor, label: province.label, group: province.territory,
    speed: method === 'uniform' || !province.urban ? 1 : 0.94,
  })), scenario.provinceFootprint, method === 'uniform' ? uniform : fields.resistance, method !== 'uniform');
  const provinceRepair = rebalance(grid, result.labels, result.locked, countries.labels, targets, method === 'balanced' ? 8 : 0);
  return { labels: result.labels, provinces, fields, countryRepair, provinceRepair, territories, targets };
}
