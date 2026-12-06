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

function segmentsCrossOrOverlap(a: Point, b: Point, c: Point, d: Point): boolean {
  const ac = turn(a, b, c), ad = turn(a, b, d), ca = turn(c, d, a), cb = turn(c, d, b);
  const opposite = (x: number, y: number) => x < 0 && y > 0 || x > 0 && y < 0;
  if (opposite(ac, ad) && opposite(ca, cb)) return true;
  if (ac !== 0 || ad !== 0 || ca !== 0 || cb !== 0) return false;
  const axis = a[0] !== b[0] ? 0 : 1;
  return Math.min(Math.max(a[axis], b[axis]), Math.max(c[axis], d[axis]))
    > Math.max(Math.min(a[axis], b[axis]), Math.min(c[axis], d[axis]));
}

function ringSegments(ring: Ring, group: number) {
  return ring.map((a, index) => {
    const b = ring[(index + 1) % ring.length];
    return { a, b, index, group, minX: Math.min(a[0], b[0]), maxX: Math.max(a[0], b[0]),
      minY: Math.min(a[1], b[1]), maxY: Math.max(a[1], b[1]) };
  });
}
type RingSegment = ReturnType<typeof ringSegments>[number];

function intersects(segments: RingSegment[], eligible: (a: RingSegment, b: RingSegment) => boolean,
  intersection = segmentsTouch,
) {
  segments.sort((a, b) => a.minX - b.minX || a.minY - b.minY || a.index - b.index);
  let active: RingSegment[] = [];
  for (const segment of segments) {
    active = active.filter(previous => previous.maxX >= segment.minX);
    for (const previous of active) {
      if (previous.maxY >= segment.minY && segment.maxY >= previous.minY
          && eligible(previous, segment) && intersection(previous.a, previous.b, segment.a, segment.b)) return true;
    }
    active.push(segment);
  }
  return false;
}

export function isSimpleRing(ring: Ring): boolean {
  if (ringMeasurements(ring).area === 0) return false;
  const hasFold = ring.some((a, i) => {
    const b = ring[(i + 1) % ring.length];
    const c = ring[(i + 2) % ring.length];
    return samePoint(a, b) || turn(a, b, c) === 0 && (withinSegment(a, b, c) || withinSegment(b, c, a));
  });
  return !hasFold && !intersects(ringSegments(ring, 0), (a, b) => {
    const offset = Math.abs(a.index - b.index);
    return offset > 1 && offset < ring.length - 1;
  });
}

export function ringsCrossOrShareEdge(a: Ring, b: Ring): boolean {
  return intersects([...ringSegments(a, 0), ...ringSegments(b, 1)], (x, y) => x.group !== y.group, segmentsCrossOrOverlap);
}

export function ringContains(ring: Ring, [x, y]: Point): boolean {
  let inside = false;
  for (let i = 0; i < ring.length; i++) {
    const [ax, ay] = ring[i];
    const [bx, by] = ring[(i + 1) % ring.length];
    if (x >= Math.min(ax, bx) && x <= Math.max(ax, bx) && y >= Math.min(ay, by) && y <= Math.max(ay, by)
        && turn(ring[i], ring[(i + 1) % ring.length], [x, y]) === 0) return false;
    if ((ay > y) !== (by > y) && x < ax + ((bx - ax) * (y - ay)) / (by - ay)) inside = !inside;
  }
  return inside;
}

export function distance(a: Point, b: Point, period?: number): number {
  const dx = Math.abs(b[0] - a[0]);
  const normalized = period === undefined ? dx : dx % period;
  return Math.hypot(period === undefined ? normalized : Math.min(normalized, period - normalized), b[1] - a[1]);
}
