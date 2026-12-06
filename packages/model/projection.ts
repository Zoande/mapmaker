import type { z } from 'zod';
import type { Point } from './geometry.js';
import type { manifestSchema } from './geography.js';

export const radians = Math.PI / 180;
export const authalicRadiusKm = 6371.0072;
type Transform = NonNullable<z.infer<typeof manifestSchema>['coordinateReference']['geographicTransform']>;

export function geographicProjection(transform: Transform, width: number) {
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
  const { center: [longitude, latitude], origin: [x0, y0], matrix: [[a, b], [c, d]], orthographicWeight: weight } = transform;
  const poleSin = Math.sin(latitude * radians), poleCos = Math.cos(latitude * radians);
  const determinant = a * d - b * c;
  const radius = (angle: number) => weight * Math.sin(angle) + (1 - weight) * angle;
  const stops = transform.northingOffsets;
  // A northing offset by easting is invertible and has unit area determinant.
  const northingOffset = (x: number) => {
    if (!stops) return 0;
    const right = stops.findIndex(([stop]) => stop >= x);
    if (right <= 0) return stops[right === 0 ? 0 : stops.length - 1][1];
    const [[first, low], [last, high]] = [stops[right - 1], stops[right]];
    const t = (x - first) / (last - first);
    return low + (high - low) * t * t * (3 - 2 * t);
  };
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
      return [x, y0 + scale * (c * eastward + d * northward) + northingOffset(x)];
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
