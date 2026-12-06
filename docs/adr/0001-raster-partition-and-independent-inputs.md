# ADR 0001 · Raster partition and independent geography

**Status** Accepted for the first implementation. Earth layer, projection and performance choices remain open to measurement.

Use a four-neighbor microcell graph with typed arrays for connected land, water, country and province operations. Allocate settlements and connected territories on the same graph, then extract shared boundary arcs once and derive geometry, adjacency and consumer raster IDs from those arcs. Compare generated labels to the final rerasterized polygons. Start with a deterministic frontier and bounded repairs before considering heavier search.

Normalize independent data through a geography adapter. Retain original geography and its provenance separately from the generalized playable layer. Handle island disposition before allocating country/province quotas and before naval routing. Keep important islands with a valid playable footprint and a route to the intended water body. Use budgets and explicit feature constraints, audit any enlargement and stop on impossible required constraints. Treat bounded and periodic topology as an explicit input to sampling, analysis and routing.

Use an Ironfronts adapter at the end of the pipeline to own numeric IDs, terrain codes and compatibility. Use the Ironfronts compiler for downstream assets. The optional compiled audit runs separately from the canonical model and depends on a local Ironfronts checkout.

For M0, test Zod against malformed manifests, both real source variants and a synthetic contract. Exercise adaptive orientation predicates against ring validity tests and translation/winding cases. Keep scanline filling specific to the audited legacy contract. Compare production polygon clipping/union libraries when M1 first crops Earth data and has representative fixtures for holes, near-coincident boundaries and seams.
