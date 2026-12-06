# M2 campaign review

| Reviewed preview | Provinces | Countries | Ports | Roads | Sea lanes |
| --- | ---: | ---: | ---: | ---: | ---: |
| [Eld Strait, seed 24](previews/eld-strait-seed-24.png) · [Terrain](previews/eld-strait-terrain.png) | 48 | 5 | 7 | 87 | 8 |
| [Central Mediterranean, seed 24](previews/central-mediterranean-seed-24.png) | 40 | 4 | 10 | 54 | 10 |

Eld Strait is original fictional geography. Its five independently authored countries include three five-city majors and two minors. Serrin starts entirely on islands and has two ports and zero foreign land borders. The Central Mediterranean uses independently sourced Natural Earth shores and fictional political assignments. Both worlds pass strict geometry, anchor, ownership, movement and quota validation.

## Algorithm review

Three partition methods ran on seeds 24, 61 and 108 across Eld Strait and the Central Mediterranean. The uniform baseline uses four-neighbor frontier growth. Landscape growth uses terrain costs and constrained diagonals. The balanced method adds a bounded repair that preserves local connectivity and perimeter. All 18 worlds passed and formed one combined road-and-sea graph. The [machine-readable results](evaluation/m2-campaigns.json) include route totals, area and compactness distributions, provisional travel costs and exposure per country.

| Theatre and method | Mean total absolute province-area error ÷ playable area | Mean of seed-level median compactness |
| --- | ---: | ---: |
| Eld Strait · uniform | 42.2% | 0.701 |
| Eld Strait · landscape | 39.3% | 0.692 |
| Eld Strait · balanced | **24.4%** | 0.689 |
| Central Mediterranean · uniform | 35.5% | 0.629 |
| Central Mediterranean · landscape | 36.2% | 0.621 |
| Central Mediterranean · balanced | **26.5%** | 0.621 |

Visual inspection of the first runs showed long, axis-aligned borders and sea detours. Constrained diagonal growth improved the shape of the frontiers, and constrained diagonal route search shortened some paths while preserving clearance. A permissive area repair reduced Eld Strait's median compactness to about 0.65. The final repair conserves local perimeter and kept compactness near 0.69, so balanced is the default.

The initial Mediterranean preview also lacked an obvious short crossing between Sicily and Calabria. The generic strategic-port constraint secured safe shore approaches at Messina and Villa San Giovanni, then the ordinary sea routing chose a direct connection. At seed 24, the approximate cost from the Calabrian capital to the nearest foreign city fell from 2,378 to 1,088. These costs compare topology and access using weights in Mapmaker. They do not measure campaign balance or actual Ironfronts travel time.

## Ironfronts integration

Mapmaker exported the ten material inputs and the manifest, authored routes and resource sidecars. The selected Eld Strait run reproduced byte-for-byte, including all 13 exported files. The Mediterranean case also exported and passed both raster checks at a 2,048-wide surface resolution. Its canonical world SHA-256 is `79fea11c35bb1f7b2d8fc8fafc270dfc57e64e548ce6d81b1138009e65cb3fce`.

Ironfronts compiled the map in its isolated package tree. The 2,048 × 1,344 ID raster and 1,024 × 672 surface field preserved all 48 anchors. The compiler produced 87 canonical roads. All three majors were eligible, opening armies sampled inside their own territory, and all 17 urban provinces could afford first-tier Industry. Every country covered opening upkeep. A Serrin army followed a real move command through embarkation, open water and disembarkation, reaching its offshore province in 22.5 simulated hours. The package hash is `255b9c71a3279b3c6431247b58b9fe5c523b0713e07567dfbd1b852f8dd36b4f`. The two legacy package hashes still match M0. [Ironfronts integration branch](https://github.com/Zoande/ironfronts/tree/codex/mapmaker-m2-integration)

## Reproduce

Run the commands in the [README](../README.md#generate-a-playable-theatre) and prepare the Central Mediterranean input using the [M1 commands](geography-review.md#reproduce). Then run:

```sh
node tools/evaluate-campaigns.mjs out/central-med-source/geography.json > out/m2-campaigns.json
diff -u docs/evaluation/m2-campaigns.json out/m2-campaigns.json

(
  cd ../ironfronts
  MAPMAKER_MATERIAL="$(realpath ../mapmaker/out/eld-material)" node scripts/build/build-world.mjs
  MAPMAKER_TEST_PACKAGE=.mapmaker/worlds/mapmaker-eld-strait-campaign-79fea11c35bb \
    ./node_modules/.bin/vitest run tests/game/mapmaker-campaign.test.ts tests/game/mapmaker-raster.test.mjs \
      tests/game/opening-resource-world.test.ts tests/game/country-catalog.test.ts \
      tests/game/native-naval.test.ts tests/game/movement-reliability.test.ts
)
```

All 20 Mapmaker tests, lint and type checking passed. The six selected Ironfronts suites passed 39 tests, and game-core type checking and compiler lint passed. The root Ironfronts type check stops on the separate private `@elitedevs-org/auth` dependency, which is absent from the public installation used here.

## Limits

M2 validates a bounded generated package and offline server gameplay. The periodic core works on a seam fixture, while the Ironfronts exporter still requires bounded maps. Per-scenario client catalogs and a broader audit of vision, supply, AI and save integration remain for subsequent milestones. Natural Earth provides real coastline and settlement inputs, while terrain and resource potential use local data and authored gameplay proxies. The protected Messina route uses a one-cell water clearance profile. Human balance testing, historical geography and production cutover are future work.
