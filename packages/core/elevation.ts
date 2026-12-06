import type { NormalizedGeography } from '../model/geography.js';
import type { Grid } from './grid.js';
import { geographicProjection } from '../model/projection.js';

// Grid-centre inverse coordinates are separable in the cylindrical projection.
// Cache the fractions so the world scan just needs four bilinear samples.
export function elevationSampler(geography: NormalizedGeography, grid: Grid) {
  const source = geography.reliefField;
  const transform = geography.manifest.coordinateReference.geographicTransform;
  if (!source || !transform) return undefined;
  const geographic = transform.kind === 'cylindrical-equal-area' ? undefined
    : geographicProjection(transform, geography.manifest.extent.width);
  const longitudeEnd = source.west + (source.columns - 1) * source.stepX;
  const wholeEarth = longitudeEnd - source.west >= 359.999;
  const sourceColumn = (lon: number) => {
    const longitude = wholeEarth && (lon < source.west || lon > longitudeEnd)
      ? source.west + ((lon - source.west) % 360 + 360) % 360 : lon;
    return Math.max(0, Math.min(source.columns - 1, (longitude - source.west) / source.stepX));
  };
  const sample = (lon: number, lat: number) => [
    sourceColumn(lon),
    Math.max(0, Math.min(source.rows - 1, (lat - source.south) / source.stepY)),
  ];
  const interpolate = ([cx, cy]: readonly number[]) => {
    const left = Math.floor(cx), right = Math.min(left + 1, source.columns - 1);
    const top = Math.floor(cy), bottom = Math.min(top + 1, source.rows - 1);
    const a = source.elevation[top * source.columns + left], b = source.elevation[top * source.columns + right];
    const c = source.elevation[bottom * source.columns + left], d = source.elevation[bottom * source.columns + right];
    const z = (a + (b - a) * (cx - left)) * (1 - (cy - top))
      + (c + (d - c) * (cx - left)) * (cy - top);
    return Math.max(0, z);
  };
  if (transform.kind === 'azimuthal-compromise') return (cell: number) => interpolate(sample(...geographic!.inverse(grid.point(cell))));
  if (transform.kind === 'cylindrical-equidistant') {
    const x = Float64Array.from({ length: grid.spec.columns }, (_, column) =>
      sourceColumn(geographic!.inverse([(column + 0.5) * grid.dx, 0])[0]));
    const y = Float64Array.from({ length: grid.spec.rows }, (_, row) =>
      sample(source.west, geographic!.inverse([0, (row + 0.5) * grid.dy])[1])[1]);
    return (cell: number) => interpolate([x[cell % grid.spec.columns], y[Math.floor(cell / grid.spec.columns)]]);
  }
  const angle = Math.PI / 180;
  const cos = Math.cos(transform.standardParallel * angle);
  const x = Float64Array.from({ length: grid.spec.columns }, (_, column) => {
    const lon = transform.west + ((column + 0.5) * grid.dx * transform.kmPerMapUnit) / (6371.0072 * angle * cos);
    return sourceColumn(lon);
  });
  const y = Float64Array.from({ length: grid.spec.rows }, (_, row) => {
    const sin = Math.sin(transform.north * angle)
      - (row + 0.5) * grid.dy * cos * transform.kmPerMapUnit / (6371.0072 * (transform.heightScale ?? 1));
    const lat = Math.asin(Math.max(-1, Math.min(1, sin))) / angle;
    return Math.max(0, Math.min(source.rows - 1, (lat - source.south) / source.stepY));
  });
  return (cell: number) => interpolate([x[cell % grid.spec.columns], y[Math.floor(cell / grid.spec.columns)]]);
}
