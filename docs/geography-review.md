# M1 geography review

The Natural Earth adapter pins and verifies the 1:10m land, lakes, coastline, rivers, places and optional minor-islands layers from release 5.1.2. It clips in geographic coordinates, subtracts lakes with polygon boolean operations and projects to a spherical cylindrical equal-area grid. Longitude windows can cross the antimeridian. Periodic maps join the working grid across a full 360° extent. Source polygons and provenance remain available separately from the playable mask. [Natural Earth terms](https://www.naturalearthdata.com/about/terms-of-use/)

Source-connected land components use four neighbors. Island areas use equal-area cell estimates for Earth and map units squared for fictional inputs. The report records coast length, projected size, usable footprint, adjacent water bodies, settlement evidence, region, score and disposition. It also lists vector features absent from the raster. Optional islands compete for global, regional and water-connected cluster budgets. A declared archipelago can group its members explicitly. Mandatory islands use the component at the named landmark or the largest component of an unlocated named feature. Required enlargement is bounded and audited against neighboring land and protected channels.

| Input | Working grid | Raster land retained | Protected channel |
| --- | ---: | ---: | --- |
| [Central Mediterranean](previews/central-mediterranean-geography.png) | 560 × 533 | 8 of 19 | Messina, 1-cell footprint |
| [Danish Straits](previews/danish-straits-geography.png) | 480 × 654 | 17 of 30 | Great Belt, 3×3 footprint |
| [Eld Strait](previews/eld-strait-geography.png) | 320 × 210 | 6 of 10 | Eld Strait, 3×3 footprint |

Visual review of the Danish crop showed that a high large-island threshold let the cluster budget remove substantial parts of the southern archipelago. Lowering the theatre's ordinary-island threshold from 2,100 to 250 km² retained those silhouettes while the budget continued to omit small islands. A disconnected raster tip originally inherited Samsø's mandatory policy. The landmark now selects its actual connected piece, so the tip follows ordinary island policy. Eld Strait keeps the lake and drops the enclosed Mere Islet. Messina remains open at the tested resolution, with a narrower clearance gate than the other previews.

## Clipping experiment

Median of three clipping and lake subtraction runs per library on pinned regional inputs, using Node.js 24 in the Cloud workspace. The two libraries returned identical polygon counts and agreed in degree-square area within 2 × 10⁻¹³.

| Crop | polygon-clipping 0.15.7 | polyclip-ts 0.16.8 |
| --- | ---: | ---: |
| Central Mediterranean | 495 ms | 1,651 ms |
| Danish Straits | 282 ms | 1,406 ms |

The adapter uses the faster implementation on these inputs. The comparison remains available with `node tools/benchmark-earth-clipping.mjs` after populating `.cache/earth`. Full globe scale, polar projection, surveyed channel width and high-resolution elevation are separate qualification work.

## Reproduce

```sh
npm ci
npm run build
npm test
npm run lint
npm run typecheck
npm run mapmaker -- prepare-earth --config presets/central-mediterranean-earth.json \
  --cache .cache/earth --out out/central-med-source
npm run mapmaker -- generalize --geography out/central-med-source/geography.json \
  --policy presets/central-mediterranean-islands.json --out out/central-med-geography
npm run mapmaker -- generalize --geography fixtures/eld-strait.json \
  --policy presets/eld-strait-islands.json --out out/eld-geography
```

Use the analogous Danish presets for the second crop and `--offline` to require fully cached source bytes. Tests cover equal-area projection, seam merging, enclosed water, more than 100 sub-playable islands, mainland barriers between clusters, bounded enlargement, impossible required constraints and deterministic reports.
