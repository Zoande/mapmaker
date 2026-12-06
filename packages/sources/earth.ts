import { z } from 'zod';
import clipping from 'polygon-clipping';
import type { Geom } from 'polygon-clipping';
import { azimuthalProjectionSchema, idSchema, normalizedGeographySchema, pointSchema, sha256Schema } from '../model/geography.js';
import type { GeographySource, NormalizedGeography } from '../model/geography.js';
import { ringContains, ringMeasurements, samePoint } from '../model/geometry.js';
import type { Point } from '../model/geometry.js';
import { sha256 } from '../model/serialization.js';
import { affineChart, geographicProjection, pointInChart } from '../model/projection.js';

export const earthVersion = '5.1.2';
export const earthLayers = {
  land: ['land', '1ac90796408bc6ad6911d69448485d3c4dbf2190370080368a09976e1c9f7416'],
  coastline: ['coastline', '6f75ae0e0de157b14946e2255eb1f5486d9a13819032e26d4610852d296788f6'],
  lakes: ['lakes', '2d036f53dedec578001c5c30c2959ee7d4eebc1306900fa4367c49929ec8f2d9'],
  rivers: ['rivers_lake_centerlines', 'bb854a900ecbd3b408df46d5e16e3e0f974ba55993f9d8b5c26e855273c0905a'],
  places: ['populated_places', '9b8e3de09048ef00dfc70357dbb9fa324493f214b5e0ae4daf1aa79a8d10116b'],
  'minor-islands': ['minor_islands', '8c933ca7a4760256bdc46408355706e39764b0fa01c160c28888b90b4faec29f'],
} as const;
export type EarthLayer = keyof typeof earthLayers;
export function earthFile(layer: EarthLayer) {
  return 'ne_10m_' + earthLayers[layer][0] + '.geojson';
}
export function earthUrl(layer: EarthLayer) {
  return 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v' + earthVersion + '/geojson/' + earthFile(layer);
}

const label = z.string().min(1);
const boundsSchema = z.strictObject({
  west: z.number().min(-180).max(180), east: z.number().min(-180).max(540),
  south: z.number().min(-90).max(90), north: z.number().min(-90).max(90),
});
export const earthConfigSchema = z.strictObject({
  id: idSchema,
  name: label,
  bounds: boundsSchema,
  mapWidth: z.number().positive(),
  mapHeight: z.number().positive().optional(),
  columns: z.int().min(3).max(4096),
  wrapX: z.boolean().default(false),
  cylindricalLatitude: z.literal('equidistant').optional(),
  longitudeTileDegrees: z.number().min(10).max(90).optional(),
  projection: azimuthalProjectionSchema.optional(),
  shorelinePatches: z.array(z.strictObject({
    id: idSchema, file: label, bounds: boundsSchema.extend({ west: z.number().min(-180).max(540) }), uri: z.url({ protocol: /^https$/ }),
    sha256: sha256Schema, version: label, attribution: label, rights: label,
  })).max(16).optional(),
  includeMinorIslands: z.boolean().default(false),
  navigableWater: z.array(pointSchema).optional(),
  relief: z.strictObject({
    uri: z.url({ protocol: /^https$/ }), sha256: sha256Schema,
    version: label, attribution: label, rights: label,
  }).optional(),
  landmarks: z.array(z.strictObject({
    id: idSchema, name: label, location: pointSchema, required: z.boolean().default(false),
    archipelago: idSchema.optional(),
  })).default([]),
  protectedWaterways: z.array(z.strictObject({
    id: idSchema, name: label, kind: z.enum(['strait', 'canal', 'river']),
    coordinates: z.array(pointSchema).min(2),
  })).default([]),
}).superRefine(({ bounds: { west, east, south, north }, wrapX, projection, cylindricalLatitude, mapHeight, shorelinePatches }, ctx) => {
  if (east <= west || east - west > 360 || north <= south || wrapX && east - west !== 360) {
    ctx.addIssue({ code: 'custom', path: ['bounds'], message: 'Expected a positive extent. Periodic maps require 360° of longitude.' });
  }
  if (projection && (!mapHeight || wrapX)) {
    ctx.addIssue({ code: 'custom', path: ['projection'], message: 'A regional azimuthal view needs a bounded map with explicit height.' });
  }
  if (cylindricalLatitude && projection) {
    ctx.addIssue({ code: 'custom', path: ['cylindricalLatitude'], message: 'Choose one projection family.' });
  }
  if (projection?.inset) {
    const { sourceBounds, mapBounds } = projection.inset;
    if (sourceBounds.some(p => !pointInChart(p, [[west, south], [east, north]]))
        || mapBounds.some(([x, y]) => x < 0 || y < 0 || y > (mapHeight ?? 0))) {
      ctx.addIssue({ code: 'custom', path: ['projection', 'inset'], message: 'Inset bounds must lie inside the Earth crop and map view.' });
    }
  }
  for (const [i, patch] of (shorelinePatches ?? []).entries()) {
    const b = patch.bounds;
    if (b.west < west || b.east > east || b.south < south || b.north > north || b.west >= b.east || b.south >= b.north
        || shorelinePatches!.slice(0, i).some(other => {
          const a = other.bounds;
          return patch.id === other.id || b.west < a.east && b.east > a.west && b.south < a.north && b.north > a.south;
        })) {
      ctx.addIssue({ code: 'custom', path: ['shorelinePatches', i], message: 'Shoreline patches need unique IDs and disjoint windows inside the source crop.' });
    }
  }
});
export type EarthConfig = z.infer<typeof earthConfigSchema>;

const radians = Math.PI / 180;
const authalicRadiusKm = 6371.0072;
type Bounds = EarthConfig['bounds'];

export function earthProjection(config: EarthConfig) {
  const { bounds: { west, east, south, north }, mapWidth } = config;
  const standardParallel = (north + south) / 2;
  const cosParallel = Math.cos(standardParallel * radians);
  const xKmPerDegree = authalicRadiusKm * radians * cosParallel;
  const kmPerMapUnit = (east - west) * xKmPerDegree / mapWidth;
  const equidistant = config.cylindricalLatitude === 'equidistant';
  const mapsY = equidistant ? (lat: number) => (north - lat) * mapWidth / (east - west)
    : (lat: number) => authalicRadiusKm * (Math.sin(north * radians) - Math.sin(lat * radians)) / cosParallel / kmPerMapUnit;
  const height = config.mapHeight ?? mapsY(south);
  const heightScale = height / mapsY(south);
  const project = ([longitude, latitude]: Point): [number, number] => [
    Math.min(mapWidth, Math.max(0, (longitude - west) * xKmPerDegree / kmPerMapUnit)),
    Math.min(height, Math.max(0, mapsY(latitude) * heightScale)),
  ];
  const unwrap = ([longitude, latitude]: Point): Point => {
    const centre = (west + east) / 2;
    return [longitude + 360 * Math.round((centre - longitude) / 360), latitude];
  };
  return {
    height, project, unwrap, kmPerMapUnit,
    description: equidistant ? { kind: 'cylindrical-equidistant' as const, west, north, longitudeSpan: east - west,
      unitsPerDegreeY: height / (north - south) }
      : { kind: 'cylindrical-equal-area' as const, west, north, standardParallel, kmPerMapUnit,
      ...(config.mapHeight ? { heightScale } : {}) },
  };
}

type XY = [number, number];
type PolygonCoords = XY[][];
const ringCoords = z.array(pointSchema);
const polygonCoords = z.array(ringCoords);
const geometries = z.discriminatedUnion('type', [
  z.object({ type: z.literal('Point'), coordinates: pointSchema }),
  z.object({ type: z.literal('Polygon'), coordinates: polygonCoords }),
  z.object({ type: z.literal('MultiPolygon'), coordinates: z.array(polygonCoords) }),
  z.object({ type: z.literal('LineString'), coordinates: ringCoords }),
  z.object({ type: z.literal('MultiLineString'), coordinates: polygonCoords }),
]);
const featureCollection = z.object({
  type: z.literal('FeatureCollection'),
  features: z.array(z.object({ geometry: geometries, properties: z.record(z.string(), z.unknown()) })),
});
type Features = z.infer<typeof featureCollection>['features'];
type EarthInput = { config: EarthConfig; layers: Partial<Record<EarthLayer, Uint8Array>>; relief?: Uint8Array;
  shoreline?: Readonly<Record<string, Uint8Array>> };

function parseRelief(bytes: Uint8Array): NonNullable<NormalizedGeography['reliefField']> {
  const [header, units, ...lines] = Buffer.from(bytes).toString('utf8').trim().split(/\r?\n/);
  if (header !== 'latitude,longitude,altitude' || units !== 'degrees_north,degrees_east,m') throw new Error('Unsupported relief CSV grid');
  const data = lines.map(line => line.split(',').map(Number));
  const rows = [...new Set(data.map(row => row[0]))], columns = [...new Set(data.map(row => row[1]))];
  const south = rows[0], west = columns[0], stepX = columns[1] - west, stepY = rows[1] - south;
  if (data.length !== rows.length * columns.length || !(stepX > 0) || !(stepY > 0)
      || data.some(([y, x, elevation], i) => Math.abs(x - (west + i % columns.length * stepX)) > 1e-5
        || Math.abs(y - (south + Math.floor(i / columns.length) * stepY)) > 1e-5 || !Number.isInteger(elevation))) {
    throw new Error('Relief CSV must be a complete regular latitude/longitude grid');
  }
  return { west, south, stepX, stepY, columns: columns.length, rows: rows.length, elevation: data.map(row => row[2]) };
}

function range(points: readonly Point[]): Bounds {
  let west = Infinity, east = -Infinity, south = Infinity, north = -Infinity;
  for (const [x, y] of points) {
    west = Math.min(west, x); east = Math.max(east, x);
    south = Math.min(south, y); north = Math.max(north, y);
  }
  return { west, east, south, north };
}

function* shifts(path: readonly Point[], bounds: Bounds) {
  const limits = range(path);
  if (limits.north < bounds.south || limits.south > bounds.north) return;
  const first = Math.ceil((bounds.west - limits.east) / 360);
  const last = Math.floor((bounds.east - limits.west) / 360);
  for (let shift = first; shift <= last; shift++) yield shift * 360;
}

function polygons(features: Features, bounds: Bounds): PolygonCoords[] {
  return features.flatMap(({ geometry }) => {
    const entries = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.type === 'MultiPolygon' ? geometry.coordinates : [];
    return entries.flatMap(rings => [...shifts(rings[0], bounds)].map(shift =>
      shift === 0 ? rings : rings.map(ring => ring.map(([x, y]): XY => [x + shift, y]))));
  });
}

function contains(bounds: Bounds, [x, y]: Point) {
  return x >= bounds.west && x <= bounds.east && y >= bounds.south && y <= bounds.north;
}

function segmentCrop(a: Point, b: Point, bounds: Bounds): [XY, XY] | undefined {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  let low = 0, high = 1;
  for (const [p, q] of [[-dx, a[0] - bounds.west], [dx, bounds.east - a[0]],
    [-dy, a[1] - bounds.south], [dy, bounds.north - a[1]]]) {
    if (p === 0 && q < 0) return;
    if (p < 0) low = Math.max(low, q / p);
    if (p > 0) high = Math.min(high, q / p);
    if (low >= high) return;
  }
  return [[a[0] + dx * low, a[1] + dy * low], [a[0] + dx * high, a[1] + dy * high]];
}

const rectangle = ({ west, south, east, north }: Bounds): Geom =>
  [[[west, south], [east, south], [east, north], [west, north], [west, south]]];

const intersectsBounds = (a: Bounds, b: Bounds) =>
  a.west < b.east && a.east > b.west && a.south < b.north && a.north > b.south;

function tiles(full: Bounds, degrees?: number): Bounds[] {
  if (!degrees) return [full];
  return Array.from({ length: Math.ceil((full.east - full.west) / degrees) }, (_, index) => {
    const west = full.west + index * degrees;
    return { ...full, west, east: Math.min(full.east, west + degrees) };
  });
}

const box = ([[west, south], [east, north]]: readonly [Point, Point]): Bounds => ({ west, south, east, north });

function outsideBox(full: Bounds, hole: Bounds): Bounds[] {
  return [
    { ...full, east: hole.west }, { ...full, west: hole.east },
    { ...full, west: hole.west, east: hole.east, north: hole.south },
    { ...full, west: hole.west, east: hole.east, south: hole.north },
  ].filter(box => box.west < box.east && box.south < box.north);
}

function denseProject(points: XY[], project: (point: Point) => XY): XY[] {
  const projected = [project(points[0])];
  for (let i = 1; i < points.length; i++) {
    const [x, y] = points[i - 1], [ax, ay] = points[i];
    const steps = Math.max(1, Math.ceil(Math.hypot(ax - x, ay - y) / 0.5));
    for (let step = 1; step <= steps; step++) {
      projected.push(step === steps ? project(points[i]) : project([x + (ax - x) * step / steps, y + (ay - y) * step / steps]));
    }
  }
  return projected;
}

function cropLines(features: Features, bounds: Bounds, kind: 'river' | 'coastline', project: (point: Point) => XY,
  viewport?: Bounds,
) {
  const result: NonNullable<NormalizedGeography['waterways']> = [];
  for (const { geometry, properties } of features) {
    const lines = geometry.type === 'LineString' ? [geometry.coordinates] : geometry.type === 'MultiLineString' ? geometry.coordinates : [];
    for (const line of lines) {
      for (const shift of shifts(line, bounds)) {
        const paths: XY[][] = [];
        for (let i = 1; i < line.length; i++) {
          const [ax, ay] = line[i - 1], [bx, by] = line[i];
          const clipped = segmentCrop([ax + shift, ay], [bx + shift, by], bounds);
          if (!clipped) continue;
          const previous = paths.at(-1);
          if (previous && samePoint(previous[previous.length - 1], clipped[0])) previous.push(clipped[1]);
          else paths.push(clipped);
        }
        const projected = viewport ? paths.flatMap(path => {
          const sections: XY[][] = [];
          const points = denseProject(path, project);
          for (let i = 1; i < points.length; i++) {
            const clipped = segmentCrop(points[i - 1], points[i], viewport);
            if (!clipped) continue;
            for (const point of clipped) {
              point[0] = Math.max(viewport.west, Math.min(viewport.east, point[0]));
              point[1] = Math.max(viewport.south, Math.min(viewport.north, point[1]));
            }
            const previous = sections.at(-1);
            if (previous && samePoint(previous[previous.length - 1], clipped[0])) previous.push(clipped[1]);
            else sections.push(clipped);
          }
          return sections;
        }) : paths.map(line => line.map(project));
        for (const line of projected) result.push({
          id: kind + '-ne-' + result.length,
          name: typeof properties.name === 'string' && properties.name ? properties.name : kind === 'coastline' ? 'Coastline' : 'River',
          kind, points: line, protected: false,
        });
      }
    }
  }
  return result;
}

export const naturalEarth: GeographySource<EarthInput> = {
  normalize({ config: input, layers, relief, shoreline }) {
    const config = earthConfigSchema.parse(input);
    const cylindrical = earthProjection(config);
    const { unwrap, height, kmPerMapUnit } = cylindrical;
    const description = config.projection ?? cylindrical.description;
    const projectedView = config.projection ? geographicProjection(config.projection, config.mapWidth) : undefined;
    const project = projectedView?.forward ?? cylindrical.project;
    const viewport = projectedView ? { west: 0, south: 0, east: config.mapWidth, north: height } : undefined;
    const inset = config.projection?.inset;
    const insetSource = inset && box(inset.sourceBounds);
    const insetView = inset && box(inset.mapBounds);
    if (insetView && insetView.east > config.mapWidth) throw new Error('Regional inset extends beyond map width');
    const mainProjection = config.projection && inset
      ? geographicProjection({ ...config.projection, inset: undefined }, config.mapWidth).forward : project;
    const insetProjection = inset && affineChart(inset.origin, inset.matrix).forward;
    const inView = (point: Point) => {
      const position = project(point);
      if (viewport && !contains(viewport, position)) return false;
      return !inset || pointInChart(point, inset.sourceBounds) === pointInChart(position, inset.mapBounds);
    };
    if (config.relief && (!relief || sha256(Buffer.from(relief)) !== config.relief.sha256)) {
      throw new Error('Missing or unpinned relief source');
    }
    const reliefField = config.relief && relief ? parseRelief(relief) : undefined;
    const keys = (Object.keys(earthLayers) as EarthLayer[]).filter(layer => layer !== 'minor-islands' || config.includeMinorIslands);
    const features = new Map<EarthLayer, Features>();
    for (const key of keys) {
      const bytes = layers[key];
      if (!bytes || sha256(Buffer.from(bytes)) !== earthLayers[key][1]) throw new Error('Missing or unpinned Natural Earth layer ' + key);
      features.set(key, featureCollection.parse(JSON.parse(Buffer.from(bytes).toString('utf8'))).features);
    }

    const patches = (config.shorelinePatches ?? []).map(patch => {
      const bytes = shoreline?.[patch.id];
      if (!bytes || sha256(Buffer.from(bytes)) !== patch.sha256) throw new Error('Missing or unpinned shoreline patch ' + patch.id);
      const collection = featureCollection.parse(JSON.parse(Buffer.from(bytes).toString('utf8')));
      const window = rectangle(patch.bounds);
      const replacement = clipping.intersection(polygons(collection.features, patch.bounds), window);
      if (!replacement.length) throw new Error('No independent land polygons for shoreline patch ' + patch.id);
      return { bounds: patch.bounds, window, replacement };
    });
    const geographicLand = tiles(config.bounds, config.longitudeTileDegrees).flatMap(bounds => {
      const crop = rectangle(bounds);
      const main = clipping.intersection(polygons(features.get('land')!, bounds), crop);
      const minor = features.get('minor-islands');
      let landWithIslets = minor ? clipping.union(main, clipping.intersection(polygons(minor, bounds), crop)) : main;
      for (const patch of patches) {
        if (!intersectsBounds(bounds, patch.bounds)) continue;
        const replacement = config.longitudeTileDegrees ? clipping.intersection(patch.replacement, crop) : patch.replacement;
        landWithIslets = clipping.union(clipping.difference(landWithIslets, patch.window), replacement);
      }
      const lakes = polygons(features.get('lakes')!, bounds);
      return lakes.length ? clipping.difference(landWithIslets, lakes) : landWithIslets;
    });
    const projectedPolygons = (land: clipping.MultiPolygon, projection: (point: Point) => XY, bounds: Bounds) =>
      land.flatMap(rings => clipping.intersection(rings.map(ring => denseProject(ring, projection)), rectangle(bounds)));
    let clipped = geographicLand;
    if (viewport && insetSource && insetView && insetProjection) {
      const sourceWindow = rectangle(insetSource), mapWindow = rectangle(insetView);
      const mainLand = geographicLand.flatMap(rings => clipping.difference(rings, sourceWindow));
      const projectedMain = projectedPolygons(mainLand, mainProjection, viewport).flatMap(rings => clipping.difference(rings, mapWindow));
      const insetLand = geographicLand.flatMap(rings => clipping.intersection(rings, sourceWindow));
      clipped = [...projectedMain, ...projectedPolygons(insetLand, insetProjection, insetView)];
    } else if (viewport) clipped = projectedPolygons(geographicLand, project, viewport);
    const land: NormalizedGeography['land'] = [];
    for (const rings of clipped) {
      const [outer, ...holes] = rings.map(points => {
        const open = samePoint(points[0], points[points.length - 1]) ? points.slice(0, -1) : points;
        return (viewport ? open : open.map(project)).filter((point, i, all) => i === 0 || !samePoint(point, all[i - 1]));
      });
      const area = ringMeasurements(outer).area - holes.reduce((sum, ring) => sum + ringMeasurements(ring).area, 0);
      if (area <= 1e-8) continue; // Degenerate boolean-operation remnants far below a cell.
      land.push({ id: 'ne-land-' + land.length, polygons: [{ outer, holes }],
        ...(cylindrical.description.kind === 'cylindrical-equal-area' && !viewport
          ? { areaKm2: area * kmPerMapUnit ** 2 / (cylindrical.description.heightScale ?? 1) } : {}) });
    }

    const constraints: NormalizedGeography['constraints'] = [];
    for (const landmark of config.landmarks) {
      const lonLat = unwrap(landmark.location);
      if (!contains(config.bounds, lonLat) || !inView(lonLat)) throw new Error('Landmark is outside the crop: ' + landmark.id);
      const point = project(lonLat);
      const feature = land.find(({ polygons }) => polygons.some(p =>
        ringContains(p.outer, point) && !p.holes.some(hole => ringContains(hole, point))));
      if (!feature) throw new Error('Landmark does not intersect source land: ' + landmark.id);
      if (feature.name) throw new Error('Multiple named landmarks claim the same land feature: ' + landmark.id);
      feature.id = landmark.id;
      feature.name = landmark.name;
      feature.landmark = point;
      feature.archipelago = landmark.archipelago;
      if (landmark.required) constraints.push({ featureId: feature.id, policy: 'require', strength: 'hard', reason: 'Scenario landmark' });
    }
    const settlements: NonNullable<NormalizedGeography['settlements']> = [];
    for (const { geometry, properties } of features.get('places')!) {
      if (geometry.type !== 'Point') continue;
      const location = unwrap(geometry.coordinates);
      if (!contains(config.bounds, location) || !inView(location)) continue;
      const { NE_ID, NAME, POP_MAX } = properties;
      if (typeof NE_ID !== 'number' || typeof NAME !== 'string' || !NAME || typeof POP_MAX !== 'number') continue;
      settlements.push({ id: 'ne-' + NE_ID, name: NAME, point: project(location),
        importance: Math.min(1, Math.log10(Math.max(1, POP_MAX)) / 7) });
    }
    const linearFeature = (key: 'coastline' | 'rivers', kind: 'coastline' | 'river') => {
      const lines = features.get(key)!;
      if (!viewport || !insetSource || !insetView || !insetProjection) return cropLines(lines, config.bounds, kind, project, viewport);
      const main = outsideBox(config.bounds, insetSource).flatMap(source =>
        outsideBox(viewport, insetView).flatMap(view => cropLines(lines, source, kind, mainProjection, view)));
      return [...main, ...cropLines(lines, insetSource, kind, insetProjection, insetView)]
        .map((feature, i) => ({ ...feature, id: kind + '-ne-' + i }));
    };
    const waterways = [
      ...linearFeature('coastline', 'coastline'),
      ...linearFeature('rivers', 'river'),
      ...config.protectedWaterways.map(waterway => ({
        id: waterway.id, name: waterway.name, kind: waterway.kind, protected: true,
        points: waterway.coordinates.map(point => {
          const location = unwrap(point);
          if (!contains(config.bounds, location) || !inView(location)) throw new Error('Waterway point lies outside crop: ' + waterway.id);
          return project(location);
        }),
      })),
    ];
    return normalizedGeographySchema.parse({
      manifest: {
        schemaVersion: 1, generatorVersion: '0.2.0', seed: 0, profile: config.id, title: config.name,
        coordinateReference: { id: projectedView ? 'earth-azimuthal-compromise' : 'natural-earth-' + (config.cylindricalLatitude ?? 'equal-area'),
          axes: 'right-down', geographicTransform: description },
        extent: { width: config.mapWidth, height },
        topology: config.wrapX ? 'periodic-x' : 'bounded',
        resolution: { width: config.columns, height: Math.max(3, Math.round(height / config.mapWidth * config.columns)) },
        sources: [
          ...keys.map(layer => ({
            id: 'natural-earth-' + layer, version: earthVersion, uri: earthUrl(layer), sha256: earthLayers[layer][1],
            rights: 'Public Domain (Natural Earth terms of use)', attribution: 'Made with Natural Earth',
          })),
          ...(config.relief ? [{ id: 'earth-relief', ...config.relief }] : []),
          ...(config.shorelinePatches ?? []).map(({ id, uri, sha256, version, attribution, rights }) =>
            ({ id, uri, sha256, version, attribution, rights })),
        ],
      },
      land, settlements, waterways, constraints, ...(reliefField ? { reliefField } : {}),
      ...(config.navigableWater?.length ? { navigableWater: config.navigableWater.map(point => {
        const location = unwrap(point);
        if (!contains(config.bounds, location) || !inView(location)) throw new Error('Navigable water body anchor lies outside crop: ' + point.join(', '));
        return project(location);
      }) } : {}),
    });
  },
};
