# Chart API reference

`ClusterMap()` returns a callable chart. Mount it with `chart.mount(element, data)`
or the D3 selection interface. Setters return the chart unless
otherwise noted. Data/project replacement requires a mounted chart. A chart
instance owns one container; call `destroy()` before mounting it elsewhere.
Rebinding data to its current container clears edit history.

| Method | Behaviour |
| --- | --- |
| `mount(element, data)` | Mount or replace data in the chart container without requiring a D3 selection. |
| `config(options)` / `config()` | Validate and merge settings, then redraw / read an independent settings snapshot. |
| `data(data)` / `data()` | Replace data / read a live, read-only view of normalized data. Replacement clears history. |
| `tree(tree)` / `tree()` | Replace or remove (`null`) the tree without replacing biological data. Replacement validates tree-linked annotations, adopts the tree leaf order, and clears history; removal retains the current row order. The getter returns a copy. |
| `visibleData()` | Read a live, read-only view of the filtered data currently included in the plot. |
| `whenIdle()` | Wait for committed rendering, animations, GPU work and a browser paint opportunity after an edit. Rejects if that figure is replaced, destroyed or disconnected, or rendering fails. |
| `anchorGene(geneId, {position, flipMismatchedLoci})` | Align matching genes at `left`, `centre` (default) or `right`; optionally flip mismatched loci (default `false`). Returns affected cluster/gene offsets and flipped locus IDs. The nearest matching gene per other cluster is selected before flipping; each selected locus is flipped at most once. Undoable. |
| `setOffsets({clusters, loci})` | Set horizontal offsets as `[ID, value]` pairs in figure units; one undoable edit. |
| `ladderizeTree({nodeId, direction})` | Recursively order a clade by descendant leaf count; omit `nodeId` for the whole tree. Direction is `"ascending"` (default) or `"descending"`. Undoable. |
| `reorderClusters(ids)` | Set a complete cluster ID order as an undoable edit, subject to tree constraints. |
| `whenReady()` | Wait for the initial interactive drawing and a browser paint opportunity after mounting or loading data. Rejects if replaced, destroyed, or rendering fails. |
| `rendererStatus()` | Read requested and active renderer, initialization/fallback state and fallback reason; returns `null` before mounting. WebGPU changes emit a `renderer.change` event. |
| `remove({clusters, loci})` | Remove cluster/locus IDs and their contents from the plot, preserving source data. Undoable; removing a cluster's last locus also removes that cluster. |
| `keep({clusters, loci})` | Keep the specified visible clusters and loci and exclude the rest from the plot. With no argument, use the current plot selection. Undoable and preserves source data. |
| `state(snapshot)` / `state()` | Restore / read JSON-safe layout and camera state. |
| `camera({x, y, k})` / `camera()` | Set / read the camera without rebuilding the scene or changing history. Requires finite coordinates and a positive scale. |
| `fitFigure({padding, minimumReadableScale})` | Frame the figure without rebuilding the scene or changing history. Padding defaults to 20 world units; the minimum readable scale defaults to 1 for raster renderers and 0 for SVG. Set it to 0 to fit the entire figure when zoom limits permit. |
| `loadProject(snapshot, {base, container})` | Restore a project, optionally using a host-owned link base; provide a container element to mount directly. Loading clears history. |
| `exportProject({base, extensions})` | Return an independently owned project snapshot; supply the original base when links are stored separately. |
| `exportProjectBlob({base, extensions})` | Serialize the same project format to an independent JSON Blob without cloning the complete chart data. |
| `patch(operations)` | Validate and apply an atomic batch of edits as one undo step. |
| `placeSequenceFeature(button)` | Start interactive placement from a host control. See [sequence features](SBOL_FEATURES.md). |
| `previewSequenceFeature(value)` | Preview an existing feature position; pass `null` to clear. |
| `undo()` / `redo()` | Reverse / reapply edits, settings and completed plot manipulations. |
| `canUndo()` / `canRedo()` | Read history availability. |
| `clearHistory()` | Clear both history stacks; history retains at most 100 edits. |
| `on("change", listener)` | Subscribe to chart changes; returns an unsubscribe function. |
| `highlight(ids)` / `highlight()` | Set / read gene highlights. Pass `{genes, links}` to highlight both kinds, or `[]` to clear. |
| `geneLabelScope(scope)` / `geneLabelScope()` | Set / read the persistent label scope; validates supplied cluster, locus and gene IDs. Undoable. |
| `labelGenes({clusters, loci, genes})` | Add IDs to the selected label scope and enable labels in one undoable edit, preserving selection. |
| `selection({kind, ids})` / `selection()` | Set / read transient plot selection; `kind` is `"loci"` or `"clusters"`. Only one kind is active. |
| `locusSelection(ids)` / `locusSelection()` | Set / read loci selected for batch operations. |
| `clusterSelection(ids)` / `clusterSelection()` | Set / read clusters selected for batch reordering and removal. |
| `flipLoci(ids)` | Flip supplied loci, or the current selection when omitted. |
| `trimLoci(ids)` | Trim supplied/selected loci to their outermost displayed genes. |
| `trimLocusToGenes(locusId, {left, right})` | Trim to the displayed left and right gene IDs in a locus as one undoable edit. |
| `restoreLoci(ids)` | Restore full locus bounds while retaining flips and offsets. |
| `focus({genes, links, loci, clusters})` | Frame supplied record IDs without changing selection. |
| `screenBounds(targets)` | Return the union of requested visible scene bounds as an unclipped viewport-relative rectangle in CSS pixels, or `null` if unavailable. Does not move the camera or change selection. |
| `figureBounds()` | Read unpadded `{minX, minY, maxX, maxY}` in world coordinates; returns `null` before mounting or after destruction. |
| `exportSvg({padding})` | Export the complete figure as an SVG string from any renderer. Padding defaults to 20. |
| `exportViewportPng({scale, maxWidth, maxHeight})` | Capture the current camera viewport as a PNG Blob after rendering settles. |
| `exportPng({padding, scale, maxWidth, maxHeight, tileSize})` | Render the complete committed figure in Canvas tiles and return a PNG Blob. Defaults: 20 units padding, scale 1, bounded to 1600 × 1600 pixels, with 1024-pixel tiles. |
| `destroy()` | Release chart-owned handlers, animations, rendering resources and DOM. |

## Screen bounds

For a tour, a host can use `chart.visibleData()?.clusters[0]?.loci[0]?.uid` to
choose the first visible locus and call `chart.screenBounds({ loci: [uid] })`.
The result has `left`, `top`, `right`, `bottom`, `width`, and `height` fields in
the coordinate space used by `getBoundingClientRect()`. It is not clipped to the
plot; `chart.focus({ loci: [uid] })` can bring an off-screen target into view
before querying. Bounds describe the latest committed layout, excluding live
drag or animation previews. Query again after camera or layout changes. Missing
records, an unmounted chart, or a zero-size surface return `null`. Use
`{ clusterLabels: [clusterUid] }` for the displayed cluster name and
`{ tree: true }` for visible branches, collapsed subtrees and interactive tree
nodes. Tree bounds exclude leaf guides, the scale bar and annotations. Hidden
or missing trees and names return `null` if no other target is available.
Other targets can be combined in one query:

- `genes`, `links`, `loci` and `clusters`: arrays of record IDs. A cluster's
  bounds cover its locus content; use `clusterLabels` for its name and
  `clusterLocusLabels` for its displayed locus text.
- `geneLabels`, `linkLabels` and `trimIndicators`: arrays of record IDs for
  visible gene, link and locus text, respectively.
- `legend: true`, `legendItems: [groupUid]`, `legendSymbols: [groupUid]`,
  `scaleBar: true`, and `colourBar: true`.
- `annotations: true`, `annotationPanels: [panelUid]`, `annotationCells:
  [{ panelUid, clusterUid, columnIndex }]` for matrix cells, and
  `annotationMarkers: [{ panelUid, groupUid }]` for group marker segments.
- `treeNodes: [nodeUid]`, `treeBranches: [parentUid + ':' + childUid]`,
  `treeStems`, `treeGuides`, `treeAnnotations` and `treeSupports` (arrays of
  node IDs), `treeScaleBar: true`, and `treeCutLine: true`.
- `figure: true` for the complete measured figure content.

Hidden targets are excluded, and multiple requested targets return their union.
Text bounds use the browser's font metrics and can differ slightly across
renderers. UI overlays such as the minimap, editor, selection toolbar and
tooltips are outside this scene API; use their DOM bounds when needed.

Transient UI highlights can supply an ownership token:
`chart.highlight(ids, { owner })`. Clearing with the same token only clears
that owner's highlight; ordinary calls remain authoritative. The editor uses
this to avoid clearing highlights subsequently set by the host app.

## Project export

`exportProjectBlob({ extensions })` is intended for large project downloads. It
serializes synchronously and returns an independent Blob, so later chart edits
cannot change the exported bytes. The export contains the committed tree
presentation even during a preview. Extensions may include host-owned data such
as an analysis; chart-owned `format`, `version`, `data`, `config`, and `state`
fields take precedence. Values must be JSON-like plain objects, arrays, and
primitives; circular references, accessors, and class instances are rejected.
The caller must not mutate supplied values or the chart during serialization.
The Blob avoids a full figure clone, but its output and the host's own data
still require memory. `exportProject()` retains its independent-object semantics.
For example, a host can include its own JSON-like analysis and tree metadata:

```js
const blob = chart.exportProjectBlob({
  extensions: { analysis, ...treeMetadata },
});
```

Hosts remain responsible for validating their extension fields and project
format before export and for managing the resulting download.

## Compact link tables

For large datasets, hosts can supply a compact link table instead of an object array:

```js
import { ClusterMap, CompactLinkStore } from "clinker";

const links = new CompactLinkStore({
  genes: ["gene-a", "gene-b"],
  query: new Uint32Array([0]),       // indexes into genes
  target: new Uint32Array([1]),
  identity: new Float64Array([0.95]),
  similarity: new Float64Array([0.98]),
});
const chart = ClusterMap();
chart.mount(element, { ...data, links });
```

All four columns must have the same length; endpoint indexes must refer to the
gene ID dictionary. IDs may be non-empty strings or finite numbers. Scores can be `Float32Array` or `Float64Array`; converting
to 32-bit rounds values to approximately seven significant decimal digits.
Hosts that persist a compact figure must reconstruct the same numeric values
and gene order when reopening it, including the same rounding. Edited identities
retain JavaScript number precision regardless of the base-column type. By default each link's ID is `link-N`, where `N` is its original
column position. An optional `ids` array supplies unique string or numeric IDs in column order; it costs additional memory for the IDs and lookup index. The constructor copies its inputs and validates the table, so
the same store can safely be shared by a host and multiple charts. For lower
construction peak memory, `CompactLinkStore.fromTransferred(columns)` takes
ownership of the columns by transferring their underlying ArrayBuffers; every
caller view of those buffers becomes detached. Link edits and deletions use
chart-local copy-on-write overlays. Object-array input also supports arbitrary
link and endpoint metadata; it is normalized into the same table internally.

For span endpoints, add optional `spans` columns. `kinds` uses bit 1 for a
query span and bit 2 for a target span; an endpoint index then refers to
`spans.loci` instead of `genes`. All span columns have one entry per link:

```js
const links = new CompactLinkStore({
  genes: [],
  query: new Uint32Array([0]), target: new Uint32Array([1]),
  identity: new Float32Array([0.91]), similarity: new Float32Array([0.95]),
  spans: {
    loci: ["locus-a", "locus-b"], kinds: new Uint8Array([3]),
    orientation: new Int8Array([-1]), // 0 or 1: forward; -1: reverse
    queryStart: new Float64Array([1200]), queryEnd: new Float64Array([4800]),
    targetStart: new Float64Array([900]), targetEnd: new Float64Array([4300]),
  },
});
```

Coordinates in columns for gene endpoints are ignored. The optional columns
add 34 bytes per link in that table; gene-only tables without `spans` do not
allocate them. Ownership transfer also transfers all span-column buffers.

`data().links` and `visibleData().links` expose the same lazy link lookup for
all input forms. Use `links.get(uid)`, `links.has(uid)` or `links.values()`;
the latter returns an iterator rather than expanding the table. To create an
array explicitly, use `[...links.values()]`. `links.forGene(geneId)` and
`links.forClusters(clusterA, clusterB)` also return iterators, restricted to the
requested gene or unordered pair of cluster IDs. Coordinate-span links are
included in cluster-pair queries, and gene queries include gene endpoints.
Scoped queries from `visibleData()` use the currently visible hierarchy.
For factorised and mixed links, `values()` still streams the complete source.
Use
`chart.patch()` to edit links,
`chart.exportProject()` for an owned object snapshot, or `exportProjectBlob()`
to serialize without expanding the full table at once. The data editor pages
large link sets. Explicit links support search and sort across the whole table;
factorised and mixed links stream one page at a time, with search and sort
applied to that page. Select-all applies to the current page.

A host that persists the same canonical link table separately can avoid saving
it twice. Keep the original unedited `CompactLinkStore` as `base`, and save the
figure separately:

```js
const figureBlob = chart.exportProjectBlob({ base });
// Store the Blob alongside the host's canonical link table.
const figure = JSON.parse(await figureBlob.text());
chart.loadProject(figure, { base });
```

The figure contains chart data, appearance, state, and sparse link edits and
deletions; it does not contain the base link columns. The host must reconstruct
the exact gene dictionary and columns when reopening, in the same order. A
deterministic checksum catches an accidentally mismatched base; it is not a
cryptographic integrity check. Loading validates the figure and clears history.
Saved groups are restored as committed; subsequent link or gene edits still
refresh them when automatic grouping is enabled.
The host can embed this figure snapshot in its own project file. All project
snapshots restore their saved groups without recomputing them on load. To mount
and restore in one step, pass a DOM element as `container` to `loadProject`;
otherwise it restores the already mounted chart.

Treat the objects returned by `data()` and `visibleData()` as read-only. Direct
mutation is unsupported: it bypasses validation, history, and cache invalidation.
Use `chart.patch(...)` for supported edits or `chart.data(replacement)` to
replace the data.

Configuration updates reject unknown paths, invalid types, unsupported enum
values and out-of-range numbers. An invalid update leaves the live chart
unchanged. Input arrays, configuration reads and `config.change` payloads are
copied; edit settings through `chart.config(...)` to update the chart and history.
Colours accept named colours, hex, RGB or HSL values (or `null` for automatic figure colours), and
callback settings accept a function or `null`.

Chart data requires unique IDs within each record kind. IDs may be non-empty
strings or finite numbers. State imports require `version: 2`; gene entries use
the globally unique gene ID directly. Imports require finite numeric
coordinates, ordered ranges, and boolean flip flags. Trim boundaries use gene
IDs rather than embedded gene records.

Figure bounds include visible labels, annotations, legends, scales and the tree.
They describe the latest computed layout, excluding drag previews, and do not
change chart state. Measurements use Canvas text metrics; exact agreement with
SVG `getBBox()` is not guaranteed.

## Configuration

- `plot.renderer`: `"svg"`, `"canvas"` or `"webgpu"`.
- `plot.adaptiveResolution`: defaults to `true`; Canvas lowers resolution during
  gestures and at small zoom levels. Set `false` for native pixel ratio.
  WebGPU always uses native pixel ratio with four-sample antialiasing.
- `colourBar.domain`: `min`/`max` are identities from 0 to 1. Set `minMode` or
  `maxMode` to `"data"` for inferred bounds. Colours clamp outside the domain;
  `link.threshold` controls visibility separately.

Gene labels use `gene.label.name` (`"uid"`, `"name"`, `"label"` or
`"group"`); a missing field or an ungrouped gene produces no label. Group
labels follow the displayed group label and update when it changes. Other
existing top-level gene metadata fields can be selected through the API.
Duplicate group membership is rejected when loading data.

`gene.label.scope` defaults to `{mode: "all", clusters: [], loci: [], genes: []}`.
Use `mode: "selected"` to label the union of the listed stable IDs. An empty
selected scope displays no labels; switch back to `"all"` to label all genes.
`labelGenes` adds targets to the current selected scope, while `geneLabelScope`
sets the supplied scope fields. Both preserve the transient plot selection.
The figure editor provides actions on the plot selection and on selected gene
rows, and the Genes settings show the active scope and can clear it. Scope and
source are saved in projects and participate in undo/redo.

```js
chart.config({ gene: { label: { name: "group" } } });
chart.labelGenes({ clusters: ["cluster-a"], loci: ["locus-b"], genes: ["gene-c"] });
chart.geneLabelScope({ mode: "all", clusters: [], loci: [], genes: [] });
```

## Data operations

Record updates use `{type, ids, changes}`:

| Type | Editable fields |
| --- | --- |
| `genes.update` | `label`, `colour`, `name` |
| `groups.update` | `label`, `subtitle`, `colour`, `hidden` |
| `links.update` | `label`, `colour`, `hidden`, `identity` (0–1) |
| `loci.update`, `clusters.update` | `label`, `name` |

`genes.delete` and `links.delete` take `ids`. Gene deletion retains link records;
dangling links stay hidden until both endpoints exist again.
Group operations are `groups.create` (`group`, optional `geneIds`),
`groups.delete` (`ids`), `groups.merge` (`targetId`, `sourceIds`),
`groups.assignGenes` (`groupId`, `geneIds`), `groups.unassignGenes` (`geneIds`)
and `groups.reorder` (`ids`, containing every group exactly once).
Membership is exclusive. Structural group edits disable automatic regrouping.
On initial mount, non-empty supplied groups are preserved. If groups are absent
or empty and automatic grouping is enabled, clustermap derives them from the
links. Later structural gene or link edits also recalculate automatic groups.

Tree styling and ordering APIs are documented in [TREE_SCHEMA.md](TREE_SCHEMA.md);
annotation operations are in [ANNOTATION_SCHEMA.md](ANNOTATION_SCHEMA.md).

## Locus placement and selection

A locus may supply an initial `offset` in sequence-coordinate units. Explicit
offsets override default packing on first initialization; restored state and
user drags take precedence.

Shift-click or Ctrl/Cmd-click toggles a single record's selection.
Use a locus body for locus selection or a cluster label for cluster selection.
Ctrl/Cmd+Shift-click adds a range; Alt/Option+Shift-click subtracts one.
Dragging a selected cluster reorders the selected clusters together.
The plot toolbar applies locus operations to selected loci or, through its
Loci menu, to the member loci of selected clusters.
Choose **Keep selected** in the toolbar to hide everything outside the selected
clusters or loci. Undo restores the previous plot, and project saves retain the subset.

## PNG previews

`await chart.exportPng()` returns an `image/png` Blob suitable for a browser download or a headless runner. It exports the complete committed figure, independent of the current camera, selection, open menus and renderer. It uses the committed scene and figure background, rendering directly through the Canvas renderer in tiles regardless of the active display renderer. It does not construct an SVG or change the current camera. It does not need to wait for an on-screen animation to finish; wait for `whenReady()` after loading the chart before exporting.

```js
const blob = await chart.exportPng({ maxWidth: 1400, maxHeight: 1000 });
// In a browser: URL.createObjectURL(blob); in a headless runner: read blob.arrayBuffer().
```

`scale` controls the requested pixel size relative to the figure's SVG dimensions. `maxWidth` and `maxHeight` preserve the aspect ratio and only reduce that size; increase them together with `scale` for a larger output. PNG export rejects invalid sizes and canvases above 16,384 pixels on either side or 64 million pixels in total. The final PNG canvas must hold the complete output; very large images and dense link sets can still take time and memory. `tileSize` controls the intermediate tile dimension in pixels (64–4096, default 1024). Canvas text and bounds can differ slightly from SVG output. For iterative previews, `await chart.exportViewportPng()` captures the current camera view at the chart surface size, bounded to 1600 × 1600 pixels by default. It waits for rendering and animations to settle. Canvas and WebGPU copy their current surface pixels (including the WebGPU overlay); SVG serializes the existing viewport rather than constructing a full-figure export. The capture uses the figure background throughout and excludes HTML controls, the minimap and editor panels. It respects camera position and zoom, so `chart.focus({ genes: [...] })` can frame a region first. `scale`, `maxWidth` and `maxHeight` have the same meaning and canvas limits as for `exportPng()`.

## Waiting for the initial figure

After mounting or calling `loadProject`, `await chart.whenReady()` before revealing the figure.
The promise waits for the initial drawing and interaction handlers, WebGPU queue completion
when applicable, and a browser paint opportunity; it also supports Canvas fallback. It does
not guarantee physical screen presentation or wait for optional controls. The current
layout’s geometry, including off-screen rows, is prepared before the promise resolves;
drawing remains culled to the viewport. A hidden browser tab may delay the paint opportunity. Replacing the data or
destroying the chart rejects an outstanding promise with an `AbortError`; call `whenReady()`
again for the replacement. Rendering errors reject the promise. Initial synchronous work
still blocks the main thread, so this signal does not by itself make loading faster.

## Experimental supplied row organization

A host can temporarily organize rows without replacing the tree or underlying
cluster and link data:

```js
chart.organizationView({
  id: "content", label: "Gene content",
  order: ["cluster-a", "cluster-b", "cluster-c"],
  groups: [{ id: "pattern-1", representative: "cluster-a", members: ["cluster-a", "cluster-b"] }],
  expanded: []
});
chart.expandOrganizationGroup("pattern-1", true);
chart.expandOrganizationGroup("pattern-1", false);
chart.organizationView(null); // Return to the committed tree and row order.
```

`order` must contain each source cluster once. Group members must be known,
unique, non-overlapping and contiguous in that order; the representative must
be a member. Unlisted clusters remain visible. Use the triangle beside a grouped
row to expand or collapse its group. Controls are limited to visible rows and
may be spaced out when the figure is zoomed far out. A collapsed group shows its representative
and the number of visible members; if the representative is excluded, the first
visible member in the supplied order is used. Links describe the actual visible
regions, not group aggregates. Cluster row dragging is disabled in this view.

This is an experimental host-supplied view: it hides the displayed tree without
changing it and does not change edit history. `chart.organizationView()`
returns the current definition and expansion state for a host to save; these
are not yet embedded in project exports. Replacing or loading data clears the
view. Hosts must invalidate or recompute it when relevant data changes; removed
members are ignored and newly added clusters appear as individual rows until
then. View changes emit `organization.change` events.
