# Europe at War replacement candidate

This page records the initial M3 evaluation. The [M3 refinement](europe-at-war-refinement.md) contains the current review package and the restored original roster.

This M3 review covers an independently generated, bounded Europe and North Atlantic campaign. It keeps the reference campaign's extent of 5,935 × 3,950 game units and its quotas of 634 provinces, 53 countries, 140 urban provinces, and 22 eligible powers with five cities each. The 1939-inspired setup is an alternate-history game scenario. Québec, Nova Scotia, the Faroe Islands, and other separate factions are scenario decisions. Territorial influence points are independently authored geographic anchors and represent approximate areas of control.

## Build and inspect

Run from the root of Mapmaker with Node.js 22.18 or later.

```sh
npm ci
npm test
npm run mapmaker -- prepare-earth --config presets/europe-at-war-earth.json --cache .cache/earth --out work/europe-earth
npm run mapmaker -- generate --geography work/europe-earth/geography.json --policy presets/europe-at-war-islands.json --preset presets/europe-at-war-scenario.json --seed 19482 --out work/europe-19482
npm run mapmaker -- evaluate work/europe-19482
npm run mapmaker -- preview work/europe-19482 --out work/europe-19482-preview
npm run mapmaker -- export work/europe-19482 --format ironfronts --surface-width 2048 --resource-profile presets/europe-at-war-ironfronts-resources.json --out work/europe-19482-material
```

Add `--offline` to `prepare-earth` after populating the cache. Use new output directories when comparing seeds or algorithms. To reproduce the alternatives, substitute seed `40217` or run seed `19482` with `--partition landscape` and `--partition uniform`. The [reference baseline](reference-baseline.md) documents the measurement inputs and conventions. The [Ironfronts review branch](https://github.com/Zoande/ironfronts/tree/codex/mapmaker-m3-europe) provides isolated compilation and browser QA.

## Inputs and generation choices

- Natural Earth 1:10m v5.1.2 provides land, minor-island, lake, coastline, river, and populated-place geometry. The projection preserves relative area. An explicit vertical scale fits the camera extent and is recorded in provenance. The geographic window includes eastern North America, Greenland, Iceland, North Africa, the eastern Mediterranean, and western Eurasia. [Natural Earth terms](https://www.naturalearthdata.com/about/terms-of-use/)
- NOAA ETOPO1 ice-surface data supplies the broad elevation signal. The Europe preset pins a 24-arc-minute subset by SHA-256. Bilinear elevation samples, distance to rivers, and coherent fields affect settlement suitability and boundary growth. The coarse source captures regional relief and leaves local ridges approximate. [NOAA ETOPO1](https://www.ncei.noaa.gov/products/etopo-global-relief-model)
- Province growth uses connected terrain-weighted allocation followed by conservative area balancing. Country influence points bias the same connected growth, so an input scenario can place useful coastal and interior footholds without generating detached territorial fragments. Boundary tracing resolves diagonal contacts, shares arcs between neighbors, and checks that smoothing preserves every working-grid cell.
- Island ranking considers usable interior, area, settlement importance, isolation, nearby navigable water and named archipelagos. Regional budgets limit optional additions. Named islands require valid shore access and a playable footprint. The 2,048-cell working grid matches the Ironfronts surface grid in this profile. Both engine and adapter check route clearance, including short corner clips.
- Strategic sea routing uses a multi-source shortest-path frontier to build a spanning port network and adds alternate links where the detour is large. Coast segments across distinct navigable basins retain separate approaches. Source-confirmed subcell water is promoted only inside protected straits and within a small, audited cell budget.
- The Ironfronts export carries graph routes, holes, resource potential and authored waterway lines. The compiler builds a package-specific country-picker raster and renders authored rivers as terrain overlays. River graphics preserve land ownership and gameplay routing. The legacy package and picker remain the defaults for their existing routes.

## Review criteria

Shape and province density are measured separately from economy and tactical connectivity. Travel is measured on the compiled graph and through issued movement orders. Planner times describe opening-stack travel pricing before diplomacy is applied. Playtest timing depends on war, supply and fleet control. The adapter evaluates independent agricultural districts, quarry regions, ore belts and petroleum basins from the resource preset. A weak terrain-derived background leaves room for regional specialization. This pass uses an equal major-population budget for opening economic calibration.

The shipping gate requires explicit designer review of the remaining differences and controlled multiplayer playtests on the replacement candidate.

## Generated maps

- [Seed 19482 political map](previews/europe-at-war-19482.png) · [Terrain and routes](previews/europe-at-war-terrain-19482.png)
- [Seed 40217 political map](previews/europe-at-war-40217.png)
- [Machine-readable evaluation](evaluation/europe-at-war-m3.json)

The political and terrain views were visually reviewed along the Channel, the Danish straits, the Baltic, the Aegean, the western Mediterranean, and the Atlantic island chain. The seed 19482 package is the review candidate. The alternate seed preserves the same geography and political inputs. It changes province placement, border detail and route choices.

| Measure | Reference | 19482 | 40217 |
| --- | ---: | ---: | ---: |
| Provinces / countries / urban / majors | 634 / 53 / 140 / 22 | 634 / 53 / 140 / 22 | 634 / 53 / 140 / 22 |
| Median compactness | 0.560 | 0.557 | 0.549 |
| Median main-ring vertices | 37 | 123 | 120.5 |
| Province area p10 / p50 / p90 | 2,908 / 11,554 / 41,034 | 1,577 / 7,838 / 27,133 | 1,663 / 8,148 / 28,436 |
| Median adjacent-anchor distance | 138.28 | 121.09 | 122.03 |
| Land adjacency pairs | 1,395 | 1,362 | 1,369 |
| Provinces with no land neighbor | 16 | 34 | 34 |
| Coastal provinces | 324 | 352 | 347 |

At a fixed wider island budget and seed, balanced, terrain-weighted and uniform growth produced median compactness of 0.556, 0.555 and 0.554 respectively. Their median boundary vertex counts were 126, 140 and 136.5 including holes. Balanced growth produced the fewest boundary vertices and the lowest province area error. With balanced growth, reducing the regional island budget from 19 to nine reduced zero-degree land provinces from 44 to 34 and increased land adjacencies from 1,339 to 1,362. All 27 required geographic features remained, as did landfalls across the Atlantic, Danish and Baltic straits, and Mediterranean. Of 1,336 candidate components, the chosen policy retained 51, including 15 ordinary landmasses and nine optional islands. Five protected waterways pass, including source-confirmed repairs of one native cell at Messina and four at the Little Belt.

## Ironfronts integration

The compiled package is `mapmaker-europe-at-war-review-r6715830c-3bf7fbeb9e0d`. The locked seed and selected resource profile reproduce the world and all 13 exported input files byte for byte. The compiler validated all 634 anchors on the ID and surface rasters. The simulation found zero invalid spawns, zero countries below opening upkeep, and affordable first-tier Industry in all 140 urban provinces. All 22 majors started with four armies and accepted a legal opening expansion order. A separate British order reached its offshore destination in 18.75 simulated hours after embarkation, transit and disembarkation.

| Compiled campaign median | Reference | Candidate |
| --- | ---: | ---: |
| Canonical road length | 139.31 | 124.95 |
| Planner hours to nearest foreign city | 4.97 | 3.66 |
| Planner hours to fifth foreign city | 8.25 | 8.27 |
| Opening food | 66.14 | 67.14 |
| Opening stone | 49.30 | 57.69 |
| Opening metal | 60.05 | 59.22 |
| Opening oil | 42.99 | 54.61 |

The actual Ironfronts client loaded the generated country list and raster, selected the United Kingdom by map click, and loaded and picked the capital on the battlefield. Chromium used the Canvas 2D renderer and received 29 package assets with no browser errors. The test used local account and WebSocket fixtures backed by the authoritative runtime. WebGPU, the private auth backend, and live multiplayer still need coverage. [Country selection](previews/europe-at-war-ironfronts-lobby.png) · [Battlefield](previews/europe-at-war-ironfronts-battlefield.png)

The opening-income figures are major-country gross income in the simulation. The initial relief-and-fertility proxy gave median food of 818. Geographic resource sites brought it to 67.14. Multiple background, radius and strength variants informed the selected calibration. The central Mediterranean crop also regenerated and exported 40 provinces through the same engine as a separate geographic regression.

## Known limitations

Central Europe has readable frontages and more closely matches reference compactness. The reference allocates more area to playable land. The Atlantic extent and independently authored political map produce smaller typical provinces, more standalone islands, and some broad, relatively straight interior provinces in North Africa and the far northeast. Borders have finer geometry than the reference. The Bosphorus has a coastal staging port and the Black Sea is represented as a navigable basin. The available Natural Earth linework did not verify an open passage at the finer sampled resolution, so the generator does not insert a navigable transit through the strait.

The opening economy is closer to reference medians after replacing the broad terrain proxy with geographic resource fields. Food, metal and oil remain less concentrated among the highest-producing powers. The nearest foreign city is reachable faster in the opening planner, while the fifth foreign city is close to the reference median. Controlled opposition, war progression, trade dynamics and human balance review remain approval gates.
