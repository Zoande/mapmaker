# ADR 0002 · Connected campaign generation

**Status** Accepted for M2.

The scenario owns political claims, province quotas and settlement quotas. The core assigns retained land components before growth, using explicit cores or an opt-in nearest eligible country rule for unclaimed islands. All provinces have protected, nonoverlapping seed footprints. Capitals retain their authored constraint, inland district seeds use variable-distance spacing, and urban seeds prefer eligible source settlements. This keeps physical geography unchanged across seeds.

Growth uses a deterministic priority frontier. Associated landscape costs bias initial claims, and diagonal advances require a local four-connected parent region and both orthogonal cells inside the permitted territory. Connected repair can transfer a boundary cell only when the donor's remaining local neighborhood connects its incident branches, the recipient already touches the cell, and the move preserves or lowers local perimeter. The fixed iteration budget gives area quotas influence without an unconstrained optimizer.

Extract shared arcs once from the raster boundaries. Move only two-edge vertices within 0.22 of a cell dimension, with fixed junctions and canvas edges. Re-rasterize and compare original ownership labels before accepting the refinement. An exact shared boundary representation is available as fallback. Export roads and sea paths only after validation on the working grid and the two compiler raster grids.

Roads connect each land adjacency through the best legal crossing, following province-internal shortest paths. Naval movement has bounded shore access, explicit embark/disembark transitions, and clearance-aware open-water legs. Choose a sparse minimum-cost backbone and add routes with measurable detour reduction. Keep core province, port and country IDs independent from Ironfronts numeric encodings and preserve exact movement identities through compilation.

The Ironfronts integration compiles only bounded generated maps at M2. The canonical engine can generate periodic worlds, but Ironfronts needs seam-specific compiler and gameplay qualification before accepting those packages.

M4 qualifies the periodic package contract. A periodic projection has a single coordinate cut and the same land, distance and route semantics through either neighboring copy. Tiled vector normalization bounds peak clipping work. The core preserves the shared raster and uses an indexed nearest-control search where profiling shows a gain. The Ironfronts adapter reconciles labels at opposite raster edges before emitting borders. Authored city anchors locate garrisons on their own land component, and configured passages reuse the existing legal water-route solver. The World scenario selects an equidistant latitude axis, a named set of strategic landfalls and passages, and a separate resource profile. The [M4 review](../world-at-war-review.md) records the projection, runtime and gameplay comparisons.
