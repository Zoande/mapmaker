import { orient2d } from 'robust-predicates';

export type Point = readonly [x: number, y: number];
export type Ring = readonly Point[];

export function samePoint(a: Point, b: Point): boolean {
  return a[0] === b[0] && a[1] === b[1];
}

export function ringMeasurements(ring: Ring): { area: number; perimeter: number } {
  const [x0, y0] = ring[0];
  let twiceArea = 0;
  let perimeter = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x, y] = ring[i];
    const [nx, ny] = ring[(i + 1) % ring.length];
    twiceArea += (x - x0) * (ny - y0) - (nx - x0) * (y - y0);
    perimeter += Math.hypot(nx - x, ny - y);
  }
  return { area: Math.abs(twiceArea) / 2, perimeter };
}

const turn = (a: Point, b: Point, c: Point) => orient2d(...a, ...b, ...c);

function withinSegment(a: Point, b: Point, p: Point): boolean {
  return p.every((value, i) => value >= Math.min(a[i], b[i]) && value <= Math.max(a[i], b[i]));
}

function segmentsTouch(a: Point, b: Point, c: Point, d: Point): boolean {
  const ac = turn(a, b, c);
  const ad = turn(a, b, d);
  const ca = turn(c, d, a);
  const cb = turn(c, d, b);
  return ((ac < 0 && ad > 0) || (ac > 0 && ad < 0)) && ((ca < 0 && cb > 0) || (ca > 0 && cb < 0))
    || ac === 0 && withinSegment(a, b, c)
    || ad === 0 && withinSegment(a, b, d)
    || ca === 0 && withinSegment(c, d, a)
    || cb === 0 && withinSegment(c, d, b);
}

export function isSimpleRing(ring: Ring): boolean {
  if (ringMeasurements(ring).area === 0) return false;
  return ring.every((a, i) => {
    const b = ring[(i + 1) % ring.length];
    const c = ring[(i + 2) % ring.length];
    if (samePoint(a, b) || turn(a, b, c) === 0 && (withinSegment(a, b, c) || withinSegment(b, c, a))) {
      return false;
    }
    for (let j = i + 2; j < ring.length; j++) {
      if (i === 0 && j === ring.length - 1) continue;
      if (segmentsTouch(a, b, ring[j], ring[(j + 1) % ring.length])) return false;
    }
    return true;
  });
}

export function ringsTouch(a: Ring, b: Ring): boolean {
  return a.some((p, i) => b.some((q, j) => segmentsTouch(p, a[(i + 1) % a.length], q, b[(j + 1) % b.length])));
}

export function ringContains(ring: Ring, [x, y]: Point): boolean {
  let inside = false;
  for (let i = 0; i < ring.length; i++) {
    const [ax, ay] = ring[i];
    const [bx, by] = ring[(i + 1) % ring.length];
    if ((ay > y) !== (by > y) && x < ax + ((bx - ax) * (y - ay)) / (by - ay)) inside = !inside;
  }
  return inside;
}

export function distance(a: Point, b: Point, period?: number): number {
  const dx = Math.abs(b[0] - a[0]);
  const normalized = period === undefined ? dx : dx % period;
  return Math.hypot(period === undefined ? normalized : Math.min(normalized, period - normalized), b[1] - a[1]);
}
