import type { z } from 'zod';
import type { Point } from './geometry.js';
import type { manifestSchema } from './geography.js';

export const radians = Math.PI / 180;
export const authalicRadiusKm = 6371.0072;
type Transform = NonNullable<z.infer<typeof manifestSchema>['coordinateReference']['geographicTransform']>;
interface Projection {
  forward(point: Point): [number, number];
  inverse(point: Point): [number, number];
  areaAt(point: Point): number;
}

export const pointInChart = (p: Point, [min, max]: readonly [Point, Point]) =>
  p[0] >= min[0] && p[0] <= max[0] && p[1] >= min[1] && p[1] <= max[1];

export function affineChart([x0, y0]: Point, [[a, b], [c, d]]: readonly [Point, Point]) {
  const det = a * d - b * c;
  const inverse = ([x, y]: Point): [number, number] =>
    [(d * (x - x0) - b * (y - y0)) / det, (a * (y - y0) - c * (x - x0)) / det];
  return {
    forward: ([lon, lat]: Point): [number, number] => [x0 + a * lon + b * lat, y0 + c * lon + d * lat],
    inverse,
    areaAt: (point: Point) => (authalicRadiusKm * radians) ** 2 * Math.cos(inverse(point)[1] * radians) / Math.abs(det),
  };
}

function interpolateStops(stops: readonly Point[], value: number) {
  const right = stops.findIndex(([stop]) => stop >= value);
  if (right <= 0) return stops[right === 0 ? 0 : stops.length - 1][1];
  const [[first, low], [last, high]] = [stops[right - 1], stops[right]];
  const t = (value - first) / (last - first);
  return low + (high - low) * t * t * (3 - 2 * t);
}

export function geographicProjection(transform: Transform, width: number): Projection {
  if (transform.kind === 'cylindrical-equidistant') {
    const { west, north, longitudeSpan, unitsPerDegreeY } = transform;
    const longitudeScale = width / longitudeSpan;
    const middle = west + longitudeSpan / 2;
    return {
      forward: ([lon, lat]) => [
        (lon + 360 * Math.round((middle - lon) / 360) - west) * longitudeScale,
        (north - lat) * unitsPerDegreeY,
      ],
      inverse: ([x, y]) => [west + x / longitudeScale, north - y / unitsPerDegreeY],
      areaAt: ([, y]) => (authalicRadiusKm * radians) ** 2
        * Math.cos((north - y / unitsPerDegreeY) * radians) / (longitudeScale * unitsPerDegreeY),
    };
  }
  if (transform.kind === 'cylindrical-equal-area') {
    const parallel = Math.cos(transform.standardParallel * radians);
    const longitudeScale = authalicRadiusKm * radians * parallel / transform.kmPerMapUnit;
    const latitudeScale = authalicRadiusKm * (transform.heightScale ?? 1) / parallel / transform.kmPerMapUnit;
    const north = Math.sin(transform.north * radians);
    const middle = transform.west + width / (2 * longitudeScale);
    return {
      forward: ([lon, lat]: Point): [number, number] => [
        (lon + 360 * Math.round((middle - lon) / 360) - transform.west) * longitudeScale,
        (north - Math.sin(lat * radians)) * latitudeScale,
      ],
      inverse: ([x, y]: Point): [number, number] => [
        transform.west + x / longitudeScale,
        Math.asin(Math.max(-1, Math.min(1, north - y / latitudeScale))) / radians,
      ],
      areaAt: () => transform.kmPerMapUnit ** 2 / (transform.heightScale ?? 1),
    };
  }
  if (transform.inset) {
    const { inset } = transform;
    const main = geographicProjection({ ...transform, inset: undefined }, width);
    const chart = affineChart(inset.origin, inset.matrix);
    return {
      forward: (point: Point) => (pointInChart(point, inset.sourceBounds) ? chart : main).forward(point),
      inverse: (point: Point) => (pointInChart(point, inset.mapBounds) ? chart : main).inverse(point),
      areaAt: (point: Point) => (pointInChart(point, inset.mapBounds) ? chart : main).areaAt(point),
    };
  }
  const { center: [longitude, latitude], origin: [x0, y0], matrix: [[a, b], [c, d]], orthographicWeight: weight } = transform;
  const poleSin = Math.sin(latitude * radians), poleCos = Math.cos(latitude * radians);
  const determinant = a * d - b * c;
  const radius = (angle: number) => weight * Math.sin(angle) + (1 - weight) * angle;
  const stops = transform.northingOffsets;
  // A northing offset by easting is invertible and has unit area determinant.
  const northingOffset = (x: number) => stops ? interpolateStops(stops, x) : 0;
  const radialDistance = ([x, y]: Point) => {
    const relativeY = y - y0 - northingOffset(x);
    const east = (d * (x - x0) - b * relativeY) / determinant;
    const north = (a * relativeY - c * (x - x0)) / determinant;
    return { east, north, distance: Math.hypot(east, north) };
  };
  const angleOf = (distance: number) => {
    let angle = Math.min(Math.PI, distance);
    for (let i = 0; i < 16; i++) {
      const error = radius(angle) - distance;
      if (Math.abs(error) < 1e-11) break;
      const derivative = 1 - weight + weight * Math.cos(angle);
      if (derivative < 1e-10) break;
      angle = Math.min(Math.PI, Math.max(0, angle - error / derivative));
    }
    return angle;
  };
  return {
    forward: ([lon, lat]: Point): [number, number] => {
      const delta = (lon - longitude) * radians, angle = lat * radians;
      const sin = Math.sin(angle), cos = Math.cos(angle);
      const eastward = cos * Math.sin(delta), northward = poleCos * sin - poleSin * cos * Math.cos(delta);
      const along = Math.hypot(eastward, northward);
      const scale = along > 1e-12 ? radius(Math.atan2(along, poleSin * sin + poleCos * cos * Math.cos(delta))) / along : 1;
      const x = x0 + scale * (a * eastward + b * northward);
      const y = y0 + scale * (c * eastward + d * northward) + northingOffset(x);
      return [x, y];
    },
    inverse: (point: Point): [number, number] => {
      const { east, north, distance } = radialDistance(point);
      if (!distance) return [longitude, latitude];
      const angle = angleOf(distance), sin = Math.sin(angle), cos = Math.cos(angle);
      const lat = Math.asin(Math.max(-1, Math.min(1, cos * poleSin + north * sin * poleCos / distance)));
      const lon = Math.atan2(east * sin, distance * poleCos * cos - north * poleSin * sin);
      return [longitude + lon / radians, lat / radians];
    },
    areaAt: (point: Point) => {
      const { distance } = radialDistance(point);
      const angle = angleOf(distance);
      const jacobian = !distance ? 1 : Math.sin(angle) / (distance * (1 - weight + weight * Math.cos(angle)));
      return authalicRadiusKm ** 2 * jacobian / Math.abs(determinant);
    },
  };
}
