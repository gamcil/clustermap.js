# Clustermap library audit

## Current review, 18 December 2026

The repository has four useful boundaries: `data` owns input and edit
validation, `chart` owns state/history and coordinates the runtime, `scene`
projects renderer-independent geometry, and the renderers draw it. The editor
is a separate entry point. Import inspection found no cycles among source
modules; most small shared geometry and UI modules have multiple consumers. The
three link-store representations and renderer backends serve different input
and performance needs and should not be merged just to reduce file count.

The main maintenance risk remains the chart coordinator: `src/chart/chart.js`
combines the public API, interaction lifecycle, redraw scheduling and renderer
handoffs. `src/scene/layout.mjs` and the WebGPU renderer are also large. Extract
only cohesive responsibilities that remove shared mutable state or duplicate
rules; moving handlers into pass-through controllers would add indirection.
The browser suite's large files likewise share fixtures and interaction helpers;
split them when those dependencies can move with the behaviour, not merely to
meet a line-count target.

This review consolidated PNG option/dimension handling, removed a test-only
link sampler and point-query wrapper, delegated demo import validation to the
chart, and removed an obsolete CI workflow that rewrote files. User guidance is
split between the README, API and editor references. Existing Clinker handoffs
remain at their original paths because they are integration artifacts, not
current package documentation. The large biological fixtures and generated
bundles are intentional: the former exercise real and stress data, and CI
checks that the latter match the source build.

The chart model owns gesture-history snapshots and reversible tree previews,
including restoration and the committed tree used for exports. Replacement
discards pending edit snapshots. D3 rebinding clears
history and rejects moving a mounted instance to a different container. The
editor entry re-exports the core API, while the chart-only entry remains small.
The controls-only editor entry registers the same components and exports the
selection toolbar without importing core, allowing independently versioned host
core URLs. The combined editor entry retains its existing exports.
Renderer completion owns readiness promises, revisions and cancellation.
Idle waits stay with their original figure, reject during pending GPU work on
replacement or destruction, and recheck activity after submission and paint.
Scene playback owns displayed scenes, transient geometry, direct flips,
interpolation, deferred drag commits and queued paints. Cancelled callbacks
cannot adopt old scenes. Canvas bitmap playback and GPU geometry remain in
their backends; the chart supplies committed targets and history notifications.
Plot editing UI owns toolbars, positioning caches, hover/touch listeners,
overlay arbitration and lazy loading. Disposal invalidates pending imports and
actions before a remount; redraw only supplies the current view and surface.
Transient plot selection owns selected IDs, range anchors and scoped highlights,
including visibility reconciliation. The coordinator emits changes and paints.
Project persistence owns snapshot preparation, link-base checks, serialization
and import validation. The coordinator installs validated results and notifies
hosts; saved offsets and explicit groups remain authoritative.
The raster tree-collapse guide owns its canvas, measurement cache and cleanup;
the coordinator supplies the current cut, preview state and camera.
The minimap owns overview rendering, bounds projection, deferred bitmap work
and navigation through the shared D3 camera. Cancelled frames cannot replace
a newer overview or restore one after cleanup.
The runtime interprets committed configuration/edit effects and owns filter
invalidation and scene-reuse decisions. Unknown effects or changed visible rows
require a full projection. Cancelling a row-collapse preview cannot retain its
collapsed geometry when settings change.

The earlier high-priority batch-validation issue and the unstranded flip
fallback have regression coverage. Imported links normalize to indexed stores;
the editor uses an explicit read/query interface rather than an array proxy or
hidden symbol. Array and compact edit batches share sequential validation and
inverse round-trip checks. Storage-specific persistence and streaming paths
remain separate to avoid materializing large datasets.

D3 is an internal dependency, not a requirement imposed on applications:
`chart.mount(element, data)` mounts directly while the existing D3 selection
interface remains supported. SVG joins and transitions and shared drag/zoom
behaviour still use D3. Scales, colour parsing and CSV handling also use small
D3 modules. Removing the dependency entirely would replace well-tested
interaction and rendering behaviour; it is not necessary to simplify the host
integration, and should be considered only with equivalent cross-browser and
performance evidence.

## Further maintenance

- Keep new edit effects conservative; test retained scenes against full rebuilds.
- Extract further coordinator responsibilities only when their mutable state
  and lifecycle can move together.
- Run native WebGPU smoke checks where hardware is available; fallback and
  mocked GPU tests do not establish driver behaviour or performance.

Earlier investigations and benchmark measurements are retained in Git history.
