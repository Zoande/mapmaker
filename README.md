# Mapmaker

Mapmaker is a TypeScript project for deterministic strategy-map generation. It prepares independent geography, generates connected campaigns, and exports them to Ironfronts. The reference analyzer measures the two legacy maps from a local checkout.

## Get started

Use Node.js 22.18 or newer, npm, and Git.

```sh
npm ci
npm test
npm run lint
npm run typecheck
npm run mapmaker -- validate-fixture fixtures/island-theatre.json
```

## Analyze a local reference

```sh
npm run mapmaker -- analyze-reference --material ../ironfronts/material/europe --out reports/europe-ref
npm run mapmaker -- analyze-reference --material ../ironfronts/material --out reports/world-ref
```

Each command writes aggregate `metrics.json` and `summary.md` to a new directory. Add `--compiled ../ironfronts/public/europe` or `--compiled ../ironfronts/public/world` to measure the opening session through the actual Ironfronts compiler and server runtime. Use the pinned checkout and match the build to the material directory. See the [baseline report and reproduction commands](docs/reference-baseline.md).

- [Architecture and source decisions](docs/architecture.md)
- [Project format and Ironfronts contract](docs/format.md)
- [Milestones and acceptance criteria](docs/roadmap.md)
- [Dependency notices](docs/dependency-notices.md)

## Prepare and inspect geography

Run `prepare-earth` to produce a normalized Earth crop from pinned Natural Earth data, and `generalize` to check the island and channel policy and create a source/playable overlay. The [geography review](docs/geography-review.md) includes commands, comparisons and previews.

The [Europe at War refinement](docs/europe-at-war-refinement.md) covers the replacement candidate, original faction roster, evaluation and isolated Ironfronts build.

The [World at War review](docs/world-at-war-review.md) covers the periodic world candidate, Pacific landfalls, route verification, and the isolated global campaign build.

## Generate a playable theatre

```sh
npm run mapmaker -- generate --geography fixtures/eld-strait.json \
  --policy presets/eld-strait-islands.json --preset presets/eld-strait-scenario.json \
  --seed 24 --out out/eld
npm run mapmaker -- validate out/eld --strict
npm run mapmaker -- evaluate out/eld
npm run mapmaker -- preview out/eld --out out/eld-preview
npm run mapmaker -- export out/eld --format ironfronts --out out/eld-material
```

See the [M2 review](docs/campaign-review.md) for generated maps, evaluation across seeds, and the separate Ironfronts integration.
