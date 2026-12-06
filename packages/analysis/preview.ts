import type { NormalizedGeography } from '../model/geography.js';
import type { Point } from '../model/geometry.js';
import type { generalize } from '../core/islands.js';
import type { Grid } from '../core/grid.js';
import type { Polygon } from '../core/scanline.js';

export const esc = (s: string) => s.replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[char]!);
export const fmt = (n: number) => String(Math.round(n * 10000) / 10000);
export const pathLine = (points: readonly Point[]) => points.map(([x, y], i) => (i ? 'L' : 'M') + fmt(x) + ',' + fmt(y)).join('');
export const polygonPath = (polygon: Polygon) =>
  [polygon.outer, ...polygon.holes].map(ring => pathLine(ring) + 'Z').join('');

function rasterRuns(grid: Grid, accepts: (cell: number) => boolean): string {
  const paths: string[] = [];
  for (let y = 0; y < grid.spec.rows; y++) {
    for (let x = 0; x < grid.spec.columns;) {
      const start = x;
      while (x < grid.spec.columns && accepts(y * grid.spec.columns + x)) x++;
      if (x === start) { x++; continue; }
      const width = fmt((x - start) * grid.dx);
      paths.push('M' + fmt(start * grid.dx) + ',' + fmt(y * grid.dy)
        + 'h' + width + 'v' + fmt(grid.dy) + 'h-' + width + 'Z');
    }
  }
  return paths.join('');
}

export function previewFrame(title: string, subtitle: string, height: number, content: string): string {
  return '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="' + Math.ceil(height)
    + '" viewBox="0 0 1200 ' + Math.ceil(height) + '" role="img" aria-label="' + esc(title) + '">\n'
    + '<rect width="100%" height="100%" fill="#f3f0e9"/>\n'
    + '<g font-family="DejaVu Sans, sans-serif" fill="#192d31">'
    + '<text x="36" y="52" font-family="DejaVu Serif, serif" font-size="32" font-weight="bold">' + esc(title) + '</text>'
    + '<text x="36" y="79" font-size="14" fill="#455b59">' + esc(subtitle) + '</text>' + content + '</g>\n</svg>\n';
}

export function islandPreview(geography: NormalizedGeography, result: ReturnType<typeof generalize>) {
  const { grid, land, report } = result;
  const { width, height } = grid.spec;
  const scale = Math.min(551 / width, 640 / height);
  const sceneWidth = width * scale, sceneHeight = height * scale;
  const left = 36, right = 612, top = 120;
  const geo = geography.land.flatMap(feature => feature.polygons).map(polygonPath).join('');
  const backdrop = '<rect width="' + width + '" height="' + height + '" fill="#cfe2e6"/>';
  const overlay = '<path fill="#d69a72" fill-rule="evenodd" d="' + geo + '"/>'
    + '<path fill="#d6ddba" d="' + rasterRuns(grid, cell => Boolean(land[cell])) + '"/>';
  const featureOverlay = (geography.waterways ?? []).filter(feature => feature.protected)
    .map(feature => '<path d="' + pathLine(feature.points) + '" fill="none" stroke="#1b7491" stroke-width="' + fmt(2 / scale)
      + '" stroke-dasharray="' + fmt(5 / scale) + ' ' + fmt(4 / scale) + '"/>').join('');
  const panel = (x: number, paths: string) => '<g transform="translate(' + x + ' ' + top + ') scale(' + scale + ')">' + backdrop + paths + '</g>'
    + '<rect x="' + x + '" y="' + top + '" width="' + sceneWidth + '" height="' + sceneHeight + '" fill="none" stroke="#638284"/>';
  const labels = report.components.filter(component => component.name && component.anchor).map(component => {
    const [x, y] = component.anchor!;
    return '<circle cx="' + fmt(right + x * scale) + '" cy="' + fmt(top + y * scale) + '" r="3" fill="' + (component.disposition === 'omitted' ? '#b7653e' : '#223f3b') + '"/>'
      + '<text x="' + fmt(right + x * scale + 6) + '" y="' + fmt(top + y * scale - 6)
      + '" font-size="12" font-weight="bold" paint-order="stroke" stroke="#f3f0e9" stroke-width="2">' + esc(component.name!) + '</text>';
  }).join('');
  const legendY = top + sceneHeight + 28;
  return previewFrame((geography.manifest.title ?? geography.manifest.profile.replaceAll('-', ' ')), 'Source and playable coast at ' + grid.spec.columns + ' × ' + grid.spec.rows + ' cells', legendY + 36,
    '<text x="' + left + '" y="108" font-size="15" font-weight="bold">Source geography</text>'
    + '<text x="' + right + '" y="108" font-size="15" font-weight="bold">Playable geography</text>'
    + panel(left, '<path fill="#d6ddba" fill-rule="evenodd" d="' + geo + '"/>' + featureOverlay)
    + panel(right, overlay + featureOverlay) + labels
     + '<g font-size="13">'
    + '<rect x="36" y="' + (legendY - 11) + '" width="15" height="12" fill="#d6ddba" stroke="#69805f"/>'
    + '<text x="59" y="' + legendY + '">Playable land</text>'
    + '<rect x="188" y="' + (legendY - 11) + '" width="15" height="12" fill="#d69a72"/>'
    + '<text x="212" y="' + legendY + '">Source land below scale or omitted</text>'
    + '<path d="M473 ' + (legendY - 5) + 'h21" stroke="#1b7491" stroke-width="2" stroke-dasharray="4 3"/>'
    + '<text x="502" y="' + legendY + '">Protected channel</text></g>');
}
