# Clinker handoff: factorised sequence matches

Clustermap now exposes the factorised-link API and a unified project API; use the latest clustermap commit containing this document. The API is documented in [FACTORISED_LINKS.md](FACTORISED_LINKS.md). This handoff describes the Clinker work needed to use it; it has **not** been implemented or validated end to end in Clinker.

## Objective

Keep deduplicated sequence matches and gene memberships compact throughout analysis, worker communication, chart creation and project save/reopen. Do not expand the full set of gene-pair links in Rust or JavaScript. The 2,417-file run reported 68,915,444 retained gene links and exhausted WASM memory during cluster scoring; moving those expanded links to the browser would only move the allocation.

Clustermap can render and edit the factorised source, derive groups, use a data-derived score scale, and save sparse figure edits. It also supports explicit gene and locus-span links alongside the factorised source. Small-fixture tests and synthetic scale checks passed, but the real GCF, Clinker archive and end-to-end memory use still need measurement.

## Data contract

Construct a `FactorisedMatches` from these columns:

| Field | Type | Meaning |
| --- | --- | --- |
| `genes` | Array of stable IDs | All genes in original analysis cluster/locus/gene order, including unmatched genes. |
| `geneClusterRanks` | `Uint32Array` | Original analysis cluster index for each gene; nondecreasing in `genes` order. This is required even when figure rows are reordered. |
| `setOffsets` | `Uint32Array` | Start of each sequence set in `setGenes`, with a final end offset; starts at zero and is nondecreasing. |
| `setGenes` | `Uint32Array` | Indexes into `genes`, grouped by set and ordered by original gene index. A participating gene belongs to at most one set. |
| `querySet`, `targetSet` | `Uint32Array` | Directed query and target set index for each retained sequence match. A directed set pair occurs at most once. |
| `identity`, `similarity` | `Float32Array` | Scores for each match; finite and `0 <= identity <= similarity <= 1`. |

All match columns have equal lengths. `setOffsets` ends at `setGenes.length`. An implied link exists when a query-set gene's **original** cluster rank is strictly less than the target-set gene's rank. Direction matters, self-set matches are valid, and duplicate genes in a cluster must not be collapsed. Match order, then query member order, then target member order is the observable source order. Counts of implied links may exceed `u32`; do not allocate per-implied-link structures or truncate counts.

Stable gene IDs must agree with the figure hierarchy and remain stable across append and save/reopen. The exported API uses ordered gene-ID pairs for individual link IDs; preserve those IDs and never transfer an edit silently to a different pair. Compare threshold and tie behavior using the actual Float32 values.

## Clinker changes

1. **Retain matches in the analysis model.** Replace the full gene-link vector and its column equivalents with the set memberships and directed sequence matches. The current expansion is in `crates/clinker-core/src/alignment.rs` (`expand`, including `first_new_cluster`); `model.rs` currently owns a `Vec<Link>`. Retain the incremental-analysis rule when appending: old results and IDs remain stable, and new eligible pairs are added without re-emitting old gene links. Check the current alignment, prefilter and append implementations rather than assuming matches are symmetric.
2. **Adapt downstream analysis.** Update cluster-pair scoring and ordering, homology groups, locus arrangement, post-processing and any native/local workflows to consume compact memberships and matches directly. Do not rebuild the expanded vector for any of these steps. Preserve existing output and ordering semantics on small parity fixtures. Cluster-pair matrices and the links actually needed for visible rows can still be large; measure them independently.
3. **Pass the columns through WASM and workers.** A standard `wasm-bindgen` numeric-array return copies bytes from WASM memory into JS-owned typed arrays. Transfer their underlying `ArrayBuffer`s with `postMessage` transfer lists to avoid an additional worker-to-main-thread copy. In `web/src/worker.js`, update `analyse-batch`, `post-process`, `open-session` and `transferAnalysisLinks` as needed; follow the actual ownership through all workers, since transfer detaches every sender view. Do not retain a detached analysis copy. Avoid shared-memory lifetime machinery unless measurements justify it.
4. **Mount the new base.** Update `web/src/viewer/compact-links.mjs`, `web/src/app.js` and `web/src/viewer/viewer.mjs` to construct and retain the public base instead of `CompactLinkStore` per expanded link. `new FactorisedMatches(columns)` copies its input; `FactorisedMatches.fromTransferred(columns)` validates and then detaches the input buffers. Construct the base once and retain it for compact figure exports and reloads. `chart.data().links` is a source, not an array; update code that assumes `.length`, numeric positions or expanded JSON. Status text should distinguish retained sequence matches from implied gene links; calculate an exact logical count only if needed and without expansion.
5. **Handle append and edits.** For a changed base, `newBase.withEditsFrom(previousSource)` carries sparse edits only when every edited directed pair still exists with identical original Float32 scores; otherwise it throws. Decide how Clinker reports and resolves such conflicts; do not silently drop or misapply edits. The caller remains responsible for checking the consistency of the rest of the appended analysis.

For charts that also need explicit links, construct `new MixedLinkStore({ matches, links: explicitLinks })`, where `matches` is `FactorisedMatches` and `explicitLinks` is `CompactLinkStore`. Explicit link IDs cannot start with `factorised:`. The factorised source precedes the explicit source in painter order, and best-match filtering considers both. Preserve coordinate-span endpoint and orientation semantics.

## Project archive

The host must save the factorised base **once**, alongside analysis metadata and the figure. No compatibility with older WIP project formats is required. Export the figure against the unedited base:

```js
const figure = chart.exportProjectBlob({ base });
// Store figure and the base columns in the project archive.
// On load, reconstruct an unedited base first, then:
chart.loadProject(savedFigure, { base, container: plotElement });
```

`loadProject` mounts a previously unmounted chart when given the element, so do not first mount its figure data and then restore it. This preserves saved groups without deriving them twice; later edits still use the saved automatic-group setting. `exportProject({ base })` returns an owned snapshot when needed. Both export methods use the same `clinker-project` figure format, with `linkEdits` and no embedded links when a base is supplied. The old `chart.project()`, `exportCompactProjectBlob()` and `loadCompactProject()` methods and the `clustermap-compact-figure` format are removed. Update Clinker's validation, native writer and browser reader together. The recovered WIP archive still contains the old figure format and needs an explicit one-time conversion for performance testing; general compatibility with WIP formats is not required.

For a `FactorisedMatches`, `base.genes` returns an owned ID dictionary, `base.columnLengths` gives element counts, and `base.columnChunks(name)` yields bounded, independently owned little-endian byte chunks. Store `geneClusterRanks`, `setOffsets`, `setGenes`, `querySet`, `targetSet`, `identity` and `similarity`; each element is four bytes, with the last two float32 and the rest uint32. For a mixed base use `base.matches` for these columns and also persist `base.links` and its explicit link data. The figure snapshot carries sparse edits and checks that the restored base matches; the fingerprint is a mismatch check, not an authenticity guarantee.

Extend the existing archive/streaming workflow in `web/src/viewer/project.mjs`, `project-stream.mjs` and `viewer.mjs` as appropriate. Define a small manifest with schema version, column types, counts and paths; validate lengths, byte order, indexes, IDs, scores and truncated or malformed entries before use. Avoid giant JSON strings, full-link expansion and redundant whole-buffer copies. Compression, decompression, browser APIs and WASM-to-JS transfer may still allocate; measure peak memory instead of assuming zero-copy save or load. Preserve tree, row order, figure settings, explicit span links and sparse edits.

## Verification

- Compare compact analysis with the existing expanded implementation on small fixtures: self-sequence matches, both directions with different scores, repeated genes within clusters, unmatched genes, duplicate sequences, threshold/tie boundaries, mixed spans, row reorder and append. Compare scoring, cluster order, groups, arrangement, logical link identities and visible links.
- Exercise individual and batch edits, delete/undo/redo, selection, SVG/Canvas/WebGPU, tree and row operations, compact figure restoration, and full project save/reopen. Confirm stale or mismatched bases and edits are rejected. Check existing non-factorised inputs and generic span links.
- Test malformed archives and indexes, including counts above 32 bits. Confirm no stage builds an array, bitset, index or JSON representation proportional to all implied links. Test the Links editor's current page-local search and sorting; moving backwards can rescan earlier links.
- Run the real large GCF. Record timings and peak/steady process memory separately for analysis, transfer, first render, flips/reordering, save and reopen. Verify downloaded projects reopen with the tree, row order and edits intact. Clustermap's synthetic checks are not a substitute for this measurement.

Clustermap verification at handoff: build and 406 unit tests passed; 36 Chromium chart lifecycle tests passed, including mixed factorised/span save/reopen and an SVG drag-preview test. WebGPU-requested lifecycle tests can use a fallback; actual WebGPU and real-GCF behavior still need validation.
