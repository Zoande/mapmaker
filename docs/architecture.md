# Architecture

Mapmaker starts in a single TypeScript workspace with package boundaries by responsibility. M0 delivers the canonical geography foundation and the reference QA tooling.

| Location | Responsibility |
| --- | --- |
| `packages/model` | Versioned manifest and normalized geography, original synthetic adapter, geometry predicates and canonical serialization |
| `packages/analysis` | Domain-independent distributions and graph traversal |
| `packages/ironfronts` | Local Ironfronts material reader and baseline analysis |
| `apps/cli` | File I/O orchestration and command-line interface |
| `tools/audit-ironfronts.mjs` | Optional probe against the pinned consumer compiler and runtime |

The normal pipeline will accept a `GeographySource → NormalizedGeography`, apply feature constraints and generalization, allocate territory and provinces, and derive boundaries and routes before exporting a saved world. The pure generation core will depend on the canonical model. An exporter will depend on the world and profile. It will translate stable IDs into the numeric namespace and terrain codes the consumer expects. Keep authored ownership in one place, and derive adjacency and rasters from finished shared boundaries in generated worlds.

The M0 fixture stores original polygons with explicit holes and disconnected components. Bounded and periodic X extents use the same schema. The periodic version represents seam fragments inside the primary extent. M1 adds source transforms, geodesic area and seam-aware inventory. M2 adds the playable world layers, shared arcs, gameplay anchors and typed routes. Store the source and processed geography separately so later changes can invalidate specific stages.

Deterministic data includes the input digest, version, settings, seed and topology. The analyzer fixes traversal order, writes sorted JSON object keys and excludes paths, timestamps and measurements of wall time. Generation will use stable tie-breaks and independent seeded streams for each stage. The initial reproducibility guarantee applies inside a pinned runtime and platform.

## Independent inputs

Use Natural Earth 1:10m land, coastline, lakes, rivers and populated places for the first Earth adapter. Natural Earth publishes its data as public domain and permits commercial use. Pin the version, original URL and archive SHA-256 for each acquired layer. Evaluate the separate minor-islands layer explicitly. Current settlements and administrative geography are hints for independent scenario design. [Natural Earth terms](https://www.naturalearthdata.com/about/terms-of-use/) · [Physical vectors](https://www.naturalearthdata.com/downloads/10m-physical-vectors/) · [Minor islands](https://www.naturalearthdata.com/downloads/10m-physical-vectors/10m-minor-islands/)

NOAA ETOPO 2022 is a candidate for coarse relief. Use a subset or coarser product and record the precise product, attribution, source and terms at acquisition. Independent Earth files are first acquired during M1. [NOAA product](https://www.ncei.noaa.gov/products/etopo-global-relief-model) · [Dataset DOI](https://doi.org/10.25921/fd45-gt74)

The extracted Ironfronts material is a local evaluation reference. The analyzer emits aggregate metrics and checksums from a verified checkout. Republishing geometry, coordinates, source binaries or per-province metadata requires separate rights review. Derive new scenarios from independent geographic and historical sources. The synthetic fixture is original and released under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).

See [ADR 0001](adr/0001-raster-partition-and-independent-inputs.md) for the initial partitioning and island decisions.

## M1 and M2 implementation

The Earth adapter stores the cylindrical equal-area transform and pinned source provenance. The source and playable coast stay distinct. The core grades optional islands by footprint, geography, settlement evidence and navigable access before any province allocation. The [geography review](geography-review.md) records the first visual checks and the clipping comparison.

Campaign generation adds bounded connected region growth, shared border extraction, typed movement and strict validation. Game-specific export rules live in `packages/exporters/ironfronts.ts`. See [ADR 0002](adr/0002-connected-campaigns.md) and the [M2 review](campaign-review.md).

## Global maps

The Earth adapter clips periodic inputs in longitude tiles and carries the projection and relief registration as explicit metadata. The core reconnects land across the cut, uses a periodic nearest-control index for large territorial queries, and routes verified passages with the same water graph as normal sea travel. Scenario data supplies the faction quotas, ports, and protected landfalls. Resource calibration is part of the exporter profile. See [ADR 0002](adr/0002-connected-campaigns.md) and the [World at War review](world-at-war-review.md).
