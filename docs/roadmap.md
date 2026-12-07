# Roadmap

## M0 — Bootstrap and reference contract

Acceptance checks, defined before implementation:

- Confirm the current Mapmaker and Ironfronts main commits, identify the ten files read by the world compiler, and document the runtime and provenance constraints.
- Validate original synthetic land, hole, narrow channel, disconnected island and seam cases. Reject malformed versions, provenance, rings and contradictory constraints.
- Analyze both local Ironfronts material roots twice. Require byte-identical aggregate JSON and summaries, SHA-256 provenance, and explicit disclosures for unmeasured or proxy metrics.
- Build both reference packages using Ironfronts' own compiler. Check actual urban eligibility, opening resources, upkeep, buildability and movement topology through Ironfronts' runtime. Document discrepancies.
- Run Mapmaker test, lint, typecheck and build. Preserve the reference checkout and hand off a standalone Mapmaker branch without deployment.

## Later milestones

| Milestone | Exit condition |
| --- | --- |
| M1 Geography and islands | Normalize independent Earth and synthetic inputs. Disposition decisions, required footprints, protected channels and source/playable previews reproduce. |
| M2 Small playable theatre | Generate, validate and export an original 30–80 province scenario, including a maritime country. Compile and initialize it on a separate Ironfronts branch. |
| M3 Europe candidate | Qualify 634 provinces, 53 countries and 22 five-city majors. Test geography, expansion, economy and naval access across seeds. |
| M4 World candidate | Qualify 3,303 provinces, 200 countries and 102 five-city majors with the same pipeline. Test wrapping, ocean chains, high latitudes and performance. |
| M5 Cutover | Obtain approval after provenance review, playtests and regressions. Stage immutable versions, preserve saves and verify rollback. |
| M6 Toolkit | Stabilize APIs and add documented inputs, profile and export extensibility, and a local editor with locks and partial regeneration. |

## M1 and M2 acceptance checks

M1 requires a pinned Natural Earth crop, reproducible source/playable coast overlays, an explicit disposition for every component, budget/archipelago stress cases, bounded and seam topology, holes/enclosed water, protected channel clearance, and success or an actionable error for every mandatory footprint. Compare clipping implementations on the same input. Inspect the resulting maps before starting province generation.

M2 requires an original 30–80 province scenario and generation on multiple seeds and inputs. Compare a uniform-cost partition against landscape-weighted growth and bounded connected repair. Verify per-country quotas, anchor footprints, shared-edge topology, geometry rerasterization, legal roads and sea paths, and deterministic hashes. Run the exporter and compile the original scenario in an isolated Ironfronts package, then test opening economy and a playable maritime route. Review the generated maps and record the remaining limitations.

## M4 review

The [World candidate review](world-at-war-review.md) records the isolated World and Europe builds, two global seeds, deterministic rerun, independent source inventory, original roster and quota checks, and compiled gameplay comparisons. It includes a real-client walkthrough, seam crossing, protected-passage checks, high-latitude projection evaluation, and remaining parity gaps. Production cutover requires the M5 approval and release checks.
