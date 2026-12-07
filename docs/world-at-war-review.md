# World at War M4 review

The candidate preserves the original 200 factions, 3,303 province quotas, and 102 five-city powers. The reference material declares 595 urban provinces. Ironfronts also recognizes Kalabaka as urban in its compiled reference, bringing the current runtime total to 596. The scenario follows the declared quotas and measures starting eligibility against the compiled game.

## Build

```sh
npm ci
npm test
npm run mapmaker -- prepare-earth --config presets/world-at-war-earth.json --cache .cache/earth --out work/world-earth
npm run mapmaker -- generate --geography work/world-earth/geography.json --policy presets/world-at-war-islands.json --preset presets/world-at-war-scenario.json --seed 19482 --out work/world-19482
npm run mapmaker -- validate work/world-19482 --strict
npm run mapmaker -- evaluate work/world-19482
npm run mapmaker -- preview work/world-19482 --out work/world-19482-preview
npm run mapmaker -- export work/world-19482 --format ironfronts --surface-width 2048 --resource-profile presets/world-at-war-ironfronts-resources.json --out work/world-19482-material
```

Run the same pipeline with seed `40217` and another output directory for the alternate seed. The isolated package uses the same World at War dimensions of 13,562 × 7,000 units. The [Ironfronts M4 branch](https://github.com/Zoande/ironfronts/tree/codex/mapmaker-m4-world) provides the compiler and launch tests.

The selected package is `mapmaker-world-at-war-review-re07a91bb-2489d1368746`. The generation hash, compiled package hash and reference source digest are recorded in the machine-readable evaluation. The [pinned Ironfronts integration](https://github.com/Zoande/ironfronts/tree/467b007c4b30c3e03210cf9ffdb1796b27eb4989) reproduces the review checks.

## Geography and political layout

Natural Earth v5.1.2 supplies land, lakes, rivers, coastlines and inhabited places. NOAA ETOPO1 supplies coarse global relief. Pinned GSHHG shoreline windows add detail around atolls and narrow passages. These geographic inputs determine the terrain and coastlines. [Shoreline sources and crop commands](../presets/data/README.md)

The faction names, quota counts, broad political areas, and historic place names come from the reference. Scenario positions use independent place coordinates, known aliases, and authored geographic landfalls. Country growth divides shared land according to geographically placed influence points and province quotas. Four resource categories use named agricultural, quarry, mineral and petroleum regions through the separate Ironfronts export profile.

The periodic equidistant chart retains the full Arctic land extent and places the cut in the North Pacific. A landmark comparison across 162 name-matched capitals gave median vertical error of 151 map units for the equidistant chart, versus 215 for an equal-area cylinder. A fitted Miller chart reduced that error to 117 units, but its fitted frame placed the high Arctic above the map edge. The equivalent longitude fit leaves a median error of about 174 units because the reference stretches and shifts regions independently.

Required landfalls cover Hawaiian, Caroline, Marshall, Mariana, Samoan, Solomon, and other Pacific island groups. These choices reserve space for faction cores and named islands while the optional budget ranks further candidates by area, settlement, water isolation, and access. A pinned subcell landfall may need a bounded gameplay footprint. Where islands are closer than a playable footprint, one landfall can represent several local provinces, as at Midway and Chuuk. The scale of those footprints is a gameplay choice and differs from the true shoreline area.

The seven below-grid Pacific landfalls each have a port with one to five outgoing sea legs. Six use the minimum 3 × 3 cell footprint, about 395 square map units. Midway uses two such footprints to preserve its two provinces. A single footprint is 17% of the generated map's 10th-percentile province area. All enlargement combined accounts for about 0.07% of playable land by projected geographic area. The source shoreline overlay shows the most exaggerated atolls and the rectangular two-province Midway footprint. The scale keeps them small in play while preserving interior placement and water access. [Landfall close-ups](previews/world-at-war-m4-landfalls.png)

## Performance

Worldwide vector preparation uses 30-degree longitude tiles. The untiled input exceeded the polygon clipping queue limit. The tiled input prepared in about 35 seconds on the review machine. On 29,208 settlement-area queries against 1,304 controls, the periodic nearest-point index took 98 ms compared with 790 ms for linear search, with identical labels. The engine uses the index where continental control sets are large. Province growth, validation, and ocean routing use the existing shared pipeline.

A repeat of the selected seed took about 50 seconds and reproduced the same canonical world bytes. The separately generated Europe seed 40217 compiled using the same Ironfronts branch and isolated output path.

## Review files

- [Selected political map](previews/world-at-war-m4-19482.png) · [Terrain](previews/world-at-war-m4-terrain.png)
- [Alternate seed 40217](previews/world-at-war-m4-40217.png) · [Pacific-centered view](previews/world-at-war-m4-pacific.png)
- [Ironfronts country picker](previews/world-at-war-m4-lobby.png) · [Japan battlefield in WebGPU](previews/world-at-war-m4-webgpu.png) · [Canvas 2D](previews/world-at-war-m4-client.png)
- [Machine-readable evaluation](evaluation/world-at-war-m4.json)

## Geography and route results

| Measure | Reference | Refined 19482 | Refined 40217 |
| --- | ---: | ---: | ---: |
| Provinces | 3,303 | 3,303 | 3,303 |
| Coastal provinces | 1,163 | 1,147 | 1,151 |
| Land adjacency pairs | 7,805 | 8,126 | 8,128 |
| Provinces with no land neighbor | 89 | 101 | 101 |
| Median adjacent-center spacing | 101.12 | 92.95 | 92.95 |
| Median province area | 7,279 | 5,955 | 5,920 |
| Median province compactness | 0.63 | 0.658 | 0.659 |

Both seeds validate as one connected movement graph and preserve 284 ports and 397 sea legs. The compiled candidate and reference each connect all 3,303 province anchors by land and sea. The candidate splits them across 152 land-only components versus 121 in the reference. For playable powers at the 10th percentile, 81.4% of owned provinces are reachable by land from the capital, compared with 92.6% in the reference. The median is 100% in both. The two compiled sea graphs use different segment counts, with 1,268 edges in the candidate and 11,015 in the reference. Global, terrain, and Pacific-centered views were visually inspected.

The selected package verifies source and playable water for 19 geographic passages. Its compiled sea network follows 12 of them, including the Bosphorus, Dardanelles, Bering, Malacca, and Messina. These five priority passages use designated ports and retain the verified corridor even when a shorter port-frontier connection would bypass it. The selected graph contains eight sea edges across the coordinate cut. The runtime validates wrapped lookup at all 3,303 province anchors. After 44.25 simulated hours on an order from Japan to Honolulu, the army sailed from x=13,546.03 to x=6.30 in a single 25-unit move. It remained at sea on both sides and continued in the same direction on the next tick.

## Ironfronts gameplay checks

The audited powers received four starting armies each. The runtime places generated-world garrisons at their own city anchors, including cities on separate islands. All 102 playable powers had an accepted opening expansion order. A Japanese army completed a separate offshore move in the game simulation and reached its destination after moving, embarking, sailing, and disembarking. The browser test loaded the World at War lobby and battlefield, verified wraparound province picking, selected Japan, and issued a valid order through the army panel.

| Movement measure | Reference p10 / p50 / p90 | Refined 19482 p10 / p50 / p90 |
| --- | ---: | ---: |
| Compiled road-segment length | 56.48 / 101.24 / 176.33 | 52.98 / 95.85 / 159.50 |
| Planner hours to nearest foreign city | 2.79 / 3.99 / 6.47 | 1.88 / 3.17 / 5.59 |
| Planner hours to fifth-nearest foreign city | 4.88 / 6.65 / 9.72 | 3.99 / 5.81 / 9.05 |

City travel times use the opening unit and exclude diplomacy. The Mapmaker suite passed 34 tests. The Ironfronts frontend build and 907 tests passed, including the independent Eld Strait campaign. Both tested Europe packages passed all 22 opening orders and a British offshore landing. The selected Europe package also rendered in the WebGPU browser audit and accepted a move to Birmingham.

## Opening economy calibration

Fifty compiled-runtime trials varied the strengths of the independently located resource regions. A separate settlement weighting trial redistributed part of each major power's existing population across its provinces. This brought median funds and manpower output close to the reference while retaining the population budget. The geography and starting economy are exported through the normal scenario and resource profiles.

| Major-power gross income | Reference p10 / p50 / p90 | Initial build p50 | Refined 19482 p10 / p50 / p90 |
| --- | ---: | ---: | ---: |
| Funds | 383.08 / 429.43 / 456.66 | 400.04 | 385.94 / 430.59 / 463.04 |
| Manpower | 86.02 / 98.06 / 105.05 | 89.73 | 86.84 / 98.45 / 106.87 |
| Food | 26.48 / 78.03 / 398.43 | 168.27 | 19.73 / 85.57 / 398.52 |
| Stone | 18.73 / 55.53 / 225.77 | 69.43 | 14.00 / 58.97 / 220.05 |
| Metal | 19.46 / 56.02 / 195.76 | 44.82 | 10.72 / 63.04 / 362.47 |
| Oil | 10.25 / 43.48 / 179.13 | 58.02 | 10.79 / 43.94 / 407.00 |

## Review limitations

The reference and generated map use different regional proportions. In a shared frame sampled every nine map units, land intersection over union is 57.6%, and matching ownership accounts for 25.7% of sampled land. This measures location in the displayed frame and includes projection and extent differences as well as political boundaries. The generated provinces are typically smaller, with more provinces reachable only by water. Seven protected source passages lack a verified direct route in the compiled audit. The Suez and Panama isthmuses remain land barriers in tactical routing. Metal and oil have the largest upper-tail differences, with 90th-percentile output about 1.85 and 2.27 times the reference respectively.

The review uses an isolated package and a local account and WebSocket fixture. Chromium rendered the battlefield and accepted orders on Canvas 2D and software WebGPU. The default headless Vulkan flags produced black screenshots with SwiftShader. Enabling its presentation surface fixed the capture, and the audit now checks the presented frame. Six authenticated backend and multiplayer suites could not load without the locked private `@elitedevs-org/auth` package. Hardware WebGPU and player playtests remain open review items.
