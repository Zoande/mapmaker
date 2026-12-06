# Mapmaker

Mapmaker is a TypeScript project for deterministic strategy-map generation. Milestone M0 provides the project format, an original synthetic fixture, and a read-only reference analyzer for the two Ironfronts maps.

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
