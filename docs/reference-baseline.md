# M0 reference baseline

Mapmaker started from the README-only `main` at `40c92f6ae714c6ad77f3ebd6a0979866ecbfe2aa`. Both reports use the data and code in Ironfronts `main` at `ee907b6a21a6e6f8eee30da6dec770aec3f2353f`. The two packages were compiled separately with the pinned compiler. The analyzer verified the package dimensions, wrap setting, source identity, raster, ownership and adjacency before opening each campaign via the server runtime. [Ironfronts revision](https://github.com/Zoande/ironfronts/tree/ee907b6a21a6e6f8eee30da6dec770aec3f2353f)

| Measure | Europe at War | World at War |
| --- | ---: | ---: |
| Extent and topology | 5,935 × 3,950 · bounded | 13,562 × 7,000 · periodic X |
| Provinces / countries | 634 / 53 | 3,303 / 200 |
| Metadata urban provinces / majors | 140 / 22 | 595 / 102 |
| Runtime urban provinces / eligible countries | 140 / 22 | 596 / 102 |
| Raw movement segments / sea points | 4,969 / 665 | 28,847 / 4,546 |
| Land adjacency pairs / mean land degree | 1,395 / 4.40 | 7,805 / 4.73 |
| Median adjacent-center spacing | 138.28 | 101.12 |
| Coastal provinces / degree-zero provinces | 324 / 16 | 1,163 / 89 |
| Legacy polygon components / field land components | 708 / 111 | 3,430 / 304 |
| Meaningful offshore proxy / connected to largest raw network | 20 / 20 | 67 / 67 |
| Canonical roads / runtime land edges | 1,395 / 4,659 | 7,805 / 24,648 |
| Raw sea segments / runtime sea edges | 1,648 / 1,619 | 11,442 / 11,015 |
| All provinces with valid opening resource output | 634 / 634 | 3,303 / 3,303 |
| Cities able to afford first-tier Industry | 140 / 140 | 596 / 596 |
| Countries below opening upkeep | 0 | 0 |

All source land-adjacency pairs matched positive-length logical borders. Europe province area p10/p50/p90 measured 2,907.75 / 11,554.25 / 41,034.05 map units². Five World provinces have missing population in the source, which the compiler loads as zero. World compiled one additional urban province. The five-city eligibility threshold still yields 102 World countries.

The static picker provides 102 World-derived choices for Europe. Comparing names, 89 are absent from Europe runtime eligibility, and nine eligible Europe names are absent from the menu. The server package hash omits adjacency bytes in both scenarios. The reports record these issues so integration tests can check the fixes.

All authored centers match their encoded province on the high-resolution raster. Five World centers differ on the downsampled land mask. At the runtime capture radius, 13 World centers lack a nearby graph node, although every center has a node within 38 map units. Opening armies sample outside their owner's territory twice in Europe and six times in World. Treat these observations as legacy baselines and investigate the route and spawn conditions on the new maps.

The offshore proxy counts four-connected land components below 10% of land area that touch boundary-connected water, are clear of the map edge, contain a same-province 3×3 interior, and have a matching center. Coastal and sea clearance use the pre-surface land mask in coarse texel steps. For example, 16 Europe and 582 World sea segments pass over land somewhere in the central 80% of the sampled segment. Landings, legacy crossings and rivers are all included in those diagnostics. The probe initializes the campaign and measures opening rules and graph connectivity. A route and gameplay audit still needs actual command execution, named island review and human playtests.

## Reproduce

Tested with Node.js 24.22.3 and npm 11.19.1 in the Codex Cloud Linux workspace. Starting in Mapmaker, with a separate sibling Ironfronts checkout:

```sh
npm ci
npm test
npm run lint
npm run typecheck
npm run mapmaker -- validate-fixture fixtures/island-theatre.json

(
  cd ../ironfronts
  git switch --detach ee907b6a21a6e6f8eee30da6dec770aec3f2353f
  npm ci
  npm run build:world
  MAP_KIND=europe node scripts/build/build-world.mjs
  ./node_modules/.bin/vitest run tests/game/opening-resource-world.test.ts tests/game/country-catalog.test.ts
)

for run in ref repeat; do
  npm run mapmaker -- analyze-reference --material ../ironfronts/material/europe \
    --compiled ../ironfronts/public/europe --out "reports/europe-$run"
  npm run mapmaker -- analyze-reference --material ../ironfronts/material \
    --compiled ../ironfronts/public/world --out "reports/world-$run"
done

diff -r reports/europe-ref reports/europe-repeat
diff -r reports/world-ref reports/world-repeat
sha256sum reports/europe-ref/* reports/world-ref/*
```

All seven Mapmaker tests, lint, typecheck and fixture validation passed. Both Ironfronts compiles succeeded and all six selected Ironfronts tests passed. The two compiled reports reproduced byte-for-byte, including the Markdown files. Passing a World package with Europe material failed before creating output. One timed pass of each analyzer, including the compiled audit and excluding compilation, took about 2.5 seconds for Europe and 5.1 seconds for World in this environment.

| Artifact | Europe SHA-256 | World SHA-256 |
| --- | --- | --- |
| Canonical source file digest | `68cbb132f85772f4e59efb7a5f4f6d4ca51780536c276845db783e8944ae2a91` | `86e6d868222c7cdecf0c5544de27d0305e1457b4a312823381f08b8c43f61bc7` |
| Compiled server package hash | `5501bdbaecfee83011ea7a061452c04c93879945438ad28a2e8707e5a11f3be4` | `bd1f9fc70d50b91649303f3c644930f0439d57a60ea595a610e108b6a2f0f1be` |
| `metrics.json` | `0ca9a107e7c6d1c54200fc1780c5e8134923b7f0ac8a286f349386478c657147` | `bf754ee1f7a954192c024bcb60592c7de455961fa2c23c87519a68e4277791d0` |
| `summary.md` | `c0ca705d7efe0b1cb39b57d086d029f1767d26a60d9ee4496db3452dbdcf68d2` | `da101c0e631f8b343f54a03ee14a830f6a16a7972cb47f7731b333d68e83c8e7` |

M1 starts with a small independently sourced Natural Earth slice and a seam/strait stress test. See the [milestones](roadmap.md) and [consumer integration contract](format.md).
