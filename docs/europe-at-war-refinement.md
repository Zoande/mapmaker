# Europe at War M3 refinement

The replacement review now targets the original 53-country roster and exact province and city counts for each faction, including all 22 five-city powers. The campaign keeps its 5,935 × 3,950 extent and alternate-history assignments. The earlier M3 candidate remains documented at [commit c1a0b05](https://github.com/Zoande/mapmaker/blob/c1a0b059ffe7086a07929ec2cec6a5911069132e/docs/europe-at-war-review.md).

## Build

```sh
npm ci
npm test
npm run mapmaker -- prepare-earth --config presets/europe-at-war-earth.json --cache .cache/earth --out work/europe-refined-earth
npm run mapmaker -- generate --geography work/europe-refined-earth/geography.json --policy presets/europe-at-war-islands.json --preset presets/europe-at-war-scenario.json --seed 19482 --out work/europe-refined
npm run mapmaker -- evaluate work/europe-refined
npm run mapmaker -- preview work/europe-refined --out work/europe-refined-preview
npm run mapmaker -- export work/europe-refined --format ironfronts --surface-width 2048 --resource-profile presets/europe-at-war-ironfronts-resources.json --out work/europe-refined-material
```

Generate with seed `40217` in a separate directory to reproduce the second evaluation. The [Ironfronts review branch](https://github.com/Zoande/ironfronts/tree/codex/mapmaker-m3-europe) provides the isolated compiler, runtime audit, and real client test.

## Geographic and political data

- Natural Earth 1:10m v5.1.2 provides base land, water, rivers and settlement geography. NOAA ETOPO1 supplies coarse elevation. The [shoreline notices](../presets/data/README.md) pin full-resolution GSHHG samples for Bermuda, the Turkish straits and Corfu Strait.
- The viewport uses a regional azimuthal chart for Europe and a separately projected Western Atlantic panel. This avoids stretching the eastern North American coastline into a narrow strip at the edge of a single oblique chart. Each chart clips the independent source before rasterization and supports inverse geographic coordinates for sampling terrain and estimating area. The viewport calibration uses recognizable coastal landmarks to compare the frame with the original campaign.
- The baseline supplied names, factions, counts, broad political areas, and test measurements. The candidate uses independently located capitals, territorial influence points and city preferences. Small enclaves and overseas possessions reserve portions of their owner's quota through the same configuration. A preferred city can be omitted if its owner cannot fit a protected footprint near the actual site. The generator records those cases and places the remaining eligible city seats procedurally.
- The configured island budgets prioritize named strategic islands, inhabited outposts, and independence from nearby clusters. Adjusted local sampling verifies geographical water before clearing cells in subcell passages. Coastal ports and the compiled sea graph are audited separately.
- The refined province texture uses elevation, local river proximity and coherent variation. Shared boundaries remain reciprocal, all retained provinces have legal anchors, and the world and package rasters independently validate movement edges.

## Review files

- [Political map, seed 19482](previews/europe-at-war-refined-19482.png) and [terrain map](previews/europe-at-war-refined-terrain.png)
- [Political map, seed 40217](previews/europe-at-war-refined-40217.png)
- [Ironfronts country picker](previews/europe-at-war-refined-lobby.png) and [battlefield](previews/europe-at-war-refined-client.png)
- [Machine-readable evaluation](evaluation/europe-at-war-refinement.json)

## Calibration

The single-chart trial covered the roster but made the Atlantic seaboard unnaturally narrow. Varying the horizontal scale improved the sampled extent and visibly bent Florida. The affine Atlantic panel gave Canada, New England, Florida and Cuba a coherent outline. A further fit to recognizable coastal landmarks improved the compiled land intersection over union from 58.3% to 60.8%. A larger source window and matching relief sample then removed the diagonal crop across eastern Russia.

On the landmark-fit chart, equal territorial area weights yielded 42.2% ownership agreement across the union of the two land footprints. Mild and stronger relative weights yielded 43.1% and 43.4%. Median land road length rose from 144.3 to 146.1 and 147.7 map units respectively, compared with 139.3 in the reference. The milder weights keep the province spacing closer while retaining most of the ownership improvement. The weights calibrate land share from aggregate measurements. Geography, footholds and territory growth determine the actual borders.

## Province and island results

| Measure | Reference | Initial M3 | Refined 19482 | Refined 40217 |
| --- | ---: | ---: | ---: | ---: |
| Land adjacency pairs | 1,395 | 1,362 | 1,396 | 1,397 |
| Median adjacent center spacing | 138.3 | 121.1 | 141.4 | 139.6 |
| Coastal provinces | 324 | 352 | 321 | 324 |
| Provinces with no land neighbor | 16 | 34 | 23 | 23 |
| Median province compactness | 0.564 | 0.557 | 0.563 | 0.560 |

Both seeds pass strict world validation and form one connected land-and-sea movement graph. The selected seed retains 43 land components, including all 29 required features, with 113 ports and 126 sea legs. The optional budgets preserve playable archipelago representatives alongside the required islands. The North African and northeastern interiors retain relatively broad provinces, and intricate coastlines give the median province more border vertices than the reference.

A repeat of seed 19482 reproduced the same canonical world bytes. The independent Central Mediterranean input also passed at seed 40217 with 40 provinces, four countries, and one connected movement graph.

## Ironfronts results

The isolated compiler produced `mapmaker-europe-at-war-refinement-r6715830c-4bf7762fcafe`. The runtime matched every original faction's province and city counts and verified the 22 selectable powers. All 22 could issue a legal opening expansion order. The audited British offshore order sailed and disembarked in its destination province. Every opening stack spawned in friendly territory, all cities could afford industry, and all factions covered opening upkeep.

| Compiled or runtime measure | Reference | Refined 19482 |
| --- | ---: | ---: |
| Median canonical road length in map units | 139.31 | 145.27 |
| Median planner hours to nearest foreign city | 4.97 | 3.95 |
| Median planner hours to fifth-nearest foreign city | 8.25 | 7.72 |
| Median major-power funds income | 380.76 | 360.11 |
| Median major-power manpower income | 85.36 | 79.46 |
| Median major-power food income | 66.14 | 76.69 |
| Median major-power stone income | 49.30 | 62.04 |
| Median major-power metal income | 60.05 | 53.49 |
| Median major-power oil income | 42.99 | 48.46 |

Planner times use opening-stack movement costs with diplomacy excluded. The compiled province rasters achieve 63.0% land intersection over union and 45.2% same-faction agreement across the union of both land footprints, sampled every five map units. The ownership figure includes both geographical registration and territorial differences.

All eight protected passages have verified source and playable water. Seven also pass the compiled sea-route audit, including the Bosphorus, Dardanelles, Great Belt, and Corfu Strait. The Bosphorus and Dardanelles route segments are within 1.6 and 2.3 map units of their corridor samples, respectively. The Little Belt remains without a verified direct route in the compiled graph.

Chromium used the generated country-picker raster to select the United Kingdom, opened the battlefield with 634 provinces, and used the army panel to issue a move to Birmingham. The authoritative runtime accepted it and the client received the updated order. The Canvas 2D session reported zero page errors or warnings. The local fixture supplies account and WebSocket frames to the normal client. Mapmaker passed 30 tests, lint, and type checking. Ironfronts passed 289 rendering, architecture, and asset tests with a software Vulkan adapter for Dawn, as well as a frontend build.

## Review limitations

The candidate retains closer spacing and exact faction quotas, with substantial footprint differences in parts of continental Europe. The nearest foreign city is about 21% faster to reach at the median, and the income distributions still differ. The Vilnius and Arkhangelsk preferences fail to fit inside their assigned territory, so other city sites fill those quotas. The Little Belt and the remaining extra land-isolated provinces affect regional route choices.

The review branch fixes WebGPU binding validation for empty map layers such as road barriers. Dawn verifies that case. Headless Chromium with software WebGPU lost its device during inspection of the atlas trial, so the final browser run was completed in Canvas 2D. Hardware WebGPU play remains unverified.

The generated package and integration are for review. The production campaign remains in place.
