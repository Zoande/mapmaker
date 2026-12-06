import type { Point } from '../model/geometry.js';
import type { Material, Topology } from './material.js';

interface Extent { width: number; height: number }
export interface Grid extends Extent {
  ids: Uint16Array;
  wrapX: boolean;
}

const modulo = (x: number, width: number) => ((x % width) + width) % width;

export function gridIndex(grid: Extent & { wrapX: boolean }, extent: Extent, x: number, y: number): number {
  const mapX = grid.wrapX ? modulo(x, extent.width) : x;
  if (mapX < 0 || mapX > extent.width || y < 0 || y > extent.height) return -1;
  const px = Math.min(grid.width - 1, Math.floor(mapX / extent.width * grid.width));
  const py = Math.min(grid.height - 1, Math.floor(y / extent.height * grid.height));
  return py * grid.width + px;
}

export function rasterize(geometry: Material['geometry'], topology: Topology, idWidth = 4096, fieldWidth = 2048) {
  function dimensions(width: number) {
    const height = Math.round(width * geometry.height / geometry.width);
    if (height < 1 || width * height > 32_000_000) throw new Error('Unsupported reference raster dimensions');
    return { width, height, wrapX: topology === 'periodic-x' };
  }

  const idExtent = dimensions(idWidth);
  const ids = new Uint16Array(idExtent.width * idExtent.height);
  for (const province of geometry.provinces) {
    for (const ring of province.components) {
      // The reference compiler fills each legacy component independently using even/odd scanlines.
      const scaled = ring.map(([x, y]): Point => [x * idExtent.width / geometry.width, y * idExtent.height / geometry.height]);
      let minY = idExtent.height - 1;
      let maxY = 0;
      for (const [, y] of scaled) {
        minY = Math.min(minY, Math.floor(y));
        maxY = Math.max(maxY, Math.ceil(y));
      }
      for (let y = Math.max(0, minY); y <= Math.min(idExtent.height - 1, maxY); y++) {
        const scanY = y + 0.5;
        const intersections: number[] = [];
        for (let i = 0, j = scaled.length - 1; i < scaled.length; j = i++) {
          const [xi, yi] = scaled[i];
          const [xj, yj] = scaled[j];
          if ((yi > scanY) !== (yj > scanY)) intersections.push(xi + (scanY - yi) * (xj - xi) / (yj - yi));
        }
        intersections.sort((a, b) => a - b);
        for (let i = 0; i + 1 < intersections.length; i += 2) {
          const start = Math.ceil(intersections[i] - 0.5);
          const end = Math.floor(intersections[i + 1] - 0.5);
          for (let x = idExtent.wrapX ? start : Math.max(0, start);
            x <= (idExtent.wrapX ? end : Math.min(idExtent.width - 1, end)); x++) {
            ids[y * idExtent.width + modulo(x, idExtent.width)] = province.province_id + 1;
          }
        }
      }
    }
  }

  const fieldExtent = dimensions(fieldWidth);
  const fieldIds = new Uint16Array(fieldExtent.width * fieldExtent.height);
  for (let y = 0; y < fieldExtent.height; y++) {
    const iy = Math.floor((y + 0.5) / fieldExtent.height * idExtent.height);
    for (let x = 0; x < fieldExtent.width; x++) {
      const ix = Math.floor((x + 0.5) / fieldExtent.width * idExtent.width);
      fieldIds[y * fieldExtent.width + x] = ids[iy * idExtent.width + ix];
    }
  }
  return { high: { ...idExtent, ids }, low: { ...fieldExtent, ids: fieldIds } };
}

function forNeighbors(grid: Grid, index: number, visit: (next: number) => void) {
  const { width, wrapX } = grid;
  const x = index % width;
  if (x > 0) visit(index - 1);
  else if (wrapX) visit(index + width - 1);
  if (x < width - 1) visit(index + 1);
  else if (wrapX) visit(index - width + 1);
  if (index >= width) visit(index - width);
  if (index < grid.ids.length - width) visit(index + width);
}

export function uniformNeighborhood(grid: Grid, values: Uint16Array | Int32Array, index: number): boolean {
  const x = index % grid.width;
  const y = Math.floor(index / grid.width);
  if (index < 0 || y < 1 || y >= grid.height - 1 || !grid.wrapX && (x < 1 || x >= grid.width - 1)) return false;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (values[(y + dy) * grid.width + modulo(x + dx, grid.width)] !== values[index]) return false;
    }
  }
  return true;
}

export function classifyRaster(grid: Grid) {
  const { width, height, ids, wrapX } = grid;
  const labels = new Int32Array(ids.length).fill(-1);
  const queue = new Int32Array(ids.length);
  const regions: { land: boolean; cells: number; boundary: boolean; interior3x3: boolean; edgeWater: boolean }[] = [];
  for (let index = 0; index < ids.length; index++) {
    if (labels[index] !== -1) continue;
    const id = regions.length;
    const land = ids[index] !== 0;
    let boundary = false;
    let size = 1;
    let interior3x3 = false;
    labels[index] = id;
    queue[0] = index;
    const expand = (neighbor: number) => {
      if (labels[neighbor] !== -1 || (ids[neighbor] !== 0) !== land) return;
      labels[neighbor] = id;
      queue[size++] = neighbor;
    };
    for (let head = 0; head < size; head++) {
      const cell = queue[head];
      const x = cell % width;
      if (cell < width || cell >= width * (height - 1) || !wrapX && (x === 0 || x === width - 1)) boundary = true;
      if (land && !interior3x3 && uniformNeighborhood(grid, ids, cell)) interior3x3 = true;
      forNeighbors(grid, cell, expand);
    }
    regions.push({ land, cells: size, boundary, interior3x3, edgeWater: false });
  }

  const distanceToOpposite = new Int32Array(ids.length).fill(-1);
  let length = 0;
  let index = 0;
  const visitBoundary = (next: number) => {
    if ((ids[index] === 0) === (ids[next] === 0)) return;
    if (ids[index] !== 0 && regions[labels[next]].boundary) regions[labels[index]].edgeWater = true;
    if (distanceToOpposite[index] !== -1) return;
    distanceToOpposite[index] = 1;
    queue[length++] = index;
  };
  for (index = 0; index < ids.length; index++) forNeighbors(grid, index, visitBoundary);

  const expandDistance = (next: number) => {
    if (distanceToOpposite[next] !== -1 || (ids[next] === 0) !== (ids[index] === 0)) return;
    distanceToOpposite[next] = distanceToOpposite[index] + 1;
    queue[length++] = next;
  };
  for (let head = 0; head < length; head++) {
    index = queue[head];
    forNeighbors(grid, index, expandDistance);
  }

  return { regions, labels, distanceToOpposite };
}
