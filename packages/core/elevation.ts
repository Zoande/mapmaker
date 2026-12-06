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
  const sample = (lon: number, lat: number) => [
    Math.max(0, Math.min(source.columns - 1, (lon - source.west) / source.stepX)),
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
  if (transform.kind !== 'cylindrical-equal-area') return (cell: number) => interpolate(sample(...geographic!.inverse(grid.point(cell))));
  const angle = Math.PI / 180;
  const cos = Math.cos(transform.standardParallel * angle);
  const x = Float64Array.from({ length: grid.spec.columns }, (_, column) => {
    const lon = transform.west + ((column + 0.5) * grid.dx * transform.kmPerMapUnit) / (6371.0072 * angle * cos);
    return Math.max(0, Math.min(source.columns - 1, (lon - source.west) / source.stepX));
  });
  const y = Float64Array.from({ length: grid.spec.rows }, (_, row) => {
    const sin = Math.sin(transform.north * angle)
      - (row + 0.5) * grid.dy * cos * transform.kmPerMapUnit / (6371.0072 * (transform.heightScale ?? 1));
    const lat = Math.asin(Math.max(-1, Math.min(1, sin))) / angle;
    return Math.max(0, Math.min(source.rows - 1, (lat - source.south) / source.stepY));
  });
  return (cell: number) => interpolate([x[cell % grid.spec.columns], y[Math.floor(cell / grid.spec.columns)]]);
}
