# clustermap.js

An interactive D3 chart for comparing gene clusters and preparing publication figures.

## Input data

The clustermap chart expects data in the following format:

```
{
  "clusters": [
    {
      "uid":  <str: Unique ID>,
      "name": <str: Cluster name>,
      "loci": [
        {
          "uid":   <str: Unique ID>,
          "name":  <str: Locus name>,
          "start": <int: Locus start position>,
          "end":   <int: Locus end position>,
          "genes": [
            {
              "uid":    <str: Unique ID>,
              "name":   <str: Gene name>,
              "start":  <int: Gene start position>,
              "end":    <int: Gene end position>,
              "strand": <int: Gene strand (-1, 0 or 1)>,
            }
          ]}
      ]}
  ],
  "links": [
    {
      "uid": <str: Unique link ID>,
      "query": {
      	"uid":  <str: Unique ID of query gene>,
      	"name": <str: Name of query gene>
      },
      "target": {
      	"uid":  <str: Unique ID of target gene>,
      	"name": <str: Name of target gene>
      },
      "identity": <float: Query-target identity from 0 to 1>
    }
  ],
  "groups": [
    {
      "uid":     <str: Unique ID of group>,
      "label":   <str: Group label>,
      "genes":  [<str: Gene UID>],
      "colour":  <str: Colour code for gene fill>,
      "hidden":  <bool: Hide group in the plot>
    }
  ]
}
```

Gene and locus coordinates use the same coordinate system. The chart projects
them relative to the locus start and preserves biological coordinates in `bio`.
Loci can also contain non-gene sequence features rendered with a subset of SBOL
Visual glyphs; see [SBOL_FEATURES.md](SBOL_FEATURES.md).
Gene arrows can also contain [mapped domain segments](GENE_DOMAINS.md).
Ranges must have finite `start <= end`; supplied `bio` ranges follow the same
rules. IDs are non-empty strings or finite numbers, unique within each record
kind. Group memberships are exclusive. Links and memberships may reference
absent genes, allowing deleted genes to be restored; dangling links stay hidden.
Malformed data is rejected before replacing the active chart or project.
Links can also connect biological spans on loci:

```js
{
  uid: "alignment-1",
  query: { kind: "span", locusId: "locus-a", start: 1200, end: 4800 },
  target: { kind: "span", locusId: "locus-b", start: 900, end: 4300 },
  orientation: -1,
  identity: 0.91
}
```

Span coordinates are zero-based, half-open biological coordinates in the same
coordinate system as their locus. `orientation` is `1` (the default) or `-1`
for a reverse alignment. A gene endpoint can use `{ kind: "gene", geneId }`
or the existing `{ uid }` form, and links may mix endpoint kinds. Span links use
identity colouring and threshold filtering; gene-group colouring and the
gene-based best-match filter do not apply. A span is hidden when it is only
partially inside a trimmed locus or when gene packing (`plot.scaleGenes: false`)
is enabled. Object-array and compact input both support span links.
Imports and edits share field rules: names and labels accept text or `null`,
colours accept CSS colours or `null`, visibility flags are boolean, and link
identity is a number from 0 to 1. Values are not coerced.

In **Appearance → Links**, set **Link endpoints** to **Outside gene arrows**
to end ribbons or lines at the outside edge of each row. **Link padding** adds
space between the arrows and the links. The equivalent configuration is
`chart.config({ link: { anchor: "edge", padding: 4 } })`; the default
`anchor: "centre"` connects through the centre of each row. When rows are very
close, the gap is limited so the link endpoints do not cross.

Legend symbols can be changed in **Appearance → Legend → Symbol**, or with
`chart.config({ legend: { symbol: "arrow" } })`. Options are `"circle"` (default),
`"square"` and `"arrow"`. All renderers and SVG export use the same symbol
geometry. **Legend → Advanced** includes symbol border width/colour and scale.
`legend.symbolBorderWidth` defaults to `0`, `legend.symbolBorderColour` to the
figure outline colour, and `legend.symbolScale` to `1`. Bounds and label spacing
include the border; scale changes the symbol without changing text size.
`legend.onClickSymbol(event, group)` overrides the colour-picker action.

## Phylogenetic trees

The appearance editor's **Minimum genes** setting filters rows before tree or
organization-view collapse. It counts genes in non-excluded loci and defaults
to 0, which includes zero-gene clusters. Set it to 0 to clear this filter;
individually excluded rows remain excluded. The setting is saved with the figure
and supports undo and redo. Hosts can use `chart.minimumGenes()` to read it and
`chart.minimumGenes(2)` to change it. `chart.rowVisibilityCounts()` reports
source, eligible and displayed row counts.

Click a gene to align matching genes by their centres. For left- or right-edge
alignment, right-click the reference gene and choose **Left**, **Centre** or
**Right** under **Anchor on gene**. The menu action also flips mismatched loci to
match the reference gene's direction. Alignment supports undo and redo.

Click or right-click a domain in the legend to change its name or colour, or
hide that domain type. These changes apply to matching occurrences; hidden
domains can be shown again from the Domains tab in the figure editor.

Enable **Show represented-row count bar** in cluster appearance, or set
`annotations.rowCountBar: true` in chart configuration, to show an independent
bar for each displayed row. It counts eligible source rows represented by that
row and is included in exported figures.

Optional `data.tree` supplies a display root and nodes whose leaves reference
cluster IDs. Click an internal node to collapse or expand its rows; a collapsed
branch shows one representative and its number of regions. Hover a node for
rotate and collapse controls, or right-click it for more options. Drag clusters
within tree-compatible orders. Ordering, branch styles and node annotations support undo/redo and project
export. The underlying data remains intact.
Newick parsing and leaf matching belong to the host application.

See [TREE_SCHEMA.md](TREE_SCHEMA.md) for fields, validation and styling.
Try `?fixture=tree-styling&renderer=canvas`.

## Edit figure elements in the plot

Hover over the tree, legend, base-pair scale or identity scale to reveal **Edit**. Hover the label column or the plot to reveal its **Edit**
control at the top of that region. These open figure-wide settings without interfering
with plot interactions. On touch screens, tap the label region or an open area
of the plot to reveal its control. Each menu contains the corresponding appearance settings;
changes apply immediately and support undo and redo. These are the same settings
available in the appearance editor. The tree's node controls and the legend's
individual group actions remain available for editing specific items. Annotation
panels have their own in-plot controls.

## Interface theme and figure background

Use `chart.uiAppearance("auto")` to follow the system appearance, or choose
`"light"` / `"dark"`. The getter `chart.uiAppearance()` returns the preference.
This changes controls, menus and the attached editor without changing figure
configuration, undo history, saved projects or SVG output. The demo toolbar
exposes the setting; application appearance belongs to the host app.

UI appearance defaults to `"auto"` and is never loaded from figure configuration
or saved projects. Hosts set their preference through `chart.uiAppearance(...)`.
Only `"auto"`, `"light"` and `"dark"` are accepted; other values, including `null`,
throw `TypeError`.

Figures use a white background by default. To choose a softer editing/figure
background explicitly, use `chart.config({ plot: { background: "#f5f5f3" } })`
or the Figure background control. This setting is saved with the project and
used in SVG export, so the displayed figure matches the output.
The padded figure surface follows the content bounds and camera; space outside
the figure uses the interface theme. A label above the surface shows its width ×
height in CSS pixels at 100% zoom, including padding; zooming does not change
these dimensions. The surface and dimensions follow live drag/trim previews,
including labels, trees and annotation panels. SVG output remains resolution independent.

The figure border, shadow and dimensions label are visible by default. Hide
them with `chart.config({ plot: { showFigureFrame: false } })`, or toggle
**Show figure frame** under Appearance → Plot. The figure background and plot
remain visible, and figure bounds and SVG output are unchanged. Set the option
back to `true` to restore the frame.

Under Appearance → Clusters & loci, **Hide locus labels** removes the complete
locus label line while keeping cluster names visible. Its API setting is
`chart.config({ cluster: { hideLocusLabels: true } })` (default `false`).
Cluster names are vertically centred on their gene rows when locus labels are hidden.
**Label alignment** selects Right (default, against the genes) or Left (a flat
edge facing the tree). Set `cluster.labelAlignment` to `"right"` or `"left"`.
**Align cluster labels** (`cluster.alignLabels`) controls whether rows share a
common label edge; disabling it positions each label block beside its own row.
Left alignment reserves the widest label's width so labels stay clear of genes.
**Hide locus coordinates** remains independent: it keeps locus names and hides
only their coordinate ranges when labels are visible.

Gene/group colours, heatmap ramps, bar fills and manual styles remain unchanged.
Neutral configuration colours (`gene.shape.stroke`, `locus.trackBar.colour`,
`scaleBar.colour`, `tree.branch.colour`, `tree.leafGuide.colour`) default to
`null`, which resolves to fixed publication defaults, independent of theme.
Explicit colours in saved projects retain their values.

## Annotation panels

Annotation panels support continuous/categorical heatmaps, horizontal bars and
group markers aligned with cluster rows. They are **disabled by default**:

```js
chart.config({ annotations: { enabled: true } });
```

Disabling the feature hides panels and controls without deleting their data.
Hover a panel and click **Edit** for styling, or use **+** after the last panel
to add one. **Data → Annotations** edits values, categories and group membership.
Edits support undo/redo and are included in project and SVG exports.

See [ANNOTATION_SCHEMA.md](ANNOTATION_SCHEMA.md) for the JSON API.
Try `?fixture=heatmap`, `?fixture=heatmap-project` or `?fixture=group-markers`,
with `&renderer=svg`, `canvas` or `webgpu`.

## Biological fixture

`fixtures/mcaa-neighbourhoods-173.json` and
`fixtures/pks-regions-142.json` are canonical, browser-loadable fixtures
derived from Clinker render exports. The former contains 173 clusters, 7,511
genes, 11,489 links, and 1,200 groups. The latter is a deliberately heavier
stress case with 142 clusters, 7,359 genes, 112,320 links, and 726 groups.
Serve the repository root with `python3 -m http.server 8080`, then open the demo:

```
http://127.0.0.1:8080/demo/?fixture=mcaa&minimap=1&minZoom=0.8
http://127.0.0.1:8080/demo/?fixture=pks&minimap=1&minZoom=0.8
http://127.0.0.1:8080/demo/?fixture=burnettii
```

The `burnettii` example uses the five GenBank records from the Clinker examples
to show the burnettramic acid (`bua`) gene-cluster comparison with a display
tree. Its four *Aspergillus* leaves form two pairs within a bifurcating clade;
the *Pseudomassariella vexata* leaf is the other root child. The topology,
branch lengths, and support values are synthetic examples for exercising the
viewer, not an inferred phylogeny.

Regenerate a canonical fixture from a compact Clinker `clv_render` sidecar:

```
npm run import:clinker -- path/to/clv_render.json.gz fixtures/output.json
```

The importer preserves the export's cluster order, maps compact link fields to
the public link schema, and rejects dangling gene references.

## Example usage

The built ESM and UMD bundles include their D3 dependencies. D3 is only needed
in application code to create the selection used to mount the chart.
For a bundler, import `{ ClusterMap }` from `"clinker"`. With script tags:

```html
<script src="https://cdn.jsdelivr.net/npm/d3@7.9.0/dist/d3.min.js"></script>
<script src="dist/clustermap.min.js"></script>
<style>#plot { width: 100vw; height: 100vh; }</style>
<div id="plot"></div>
<script>
  const chart = ClusterMap.ClusterMap().config({ cluster: { spacing: 30 } });
  d3.json("data.json").then(data => d3.select("#plot").datum(data).call(chart));
</script>
```

When serving built files directly, deploy `dist/annotationOverlay.mjs` beside
the main bundle. It loads on demand when annotations are enabled.

## Optional editor element

The data and appearance editor is an opt-in browser component. It is separate
from the chart entry point, so applications which only render a plot do not
load editor code or styles.

```js
import { ClusterMap } from "clinker";
import "clinker/editor";
const chart = ClusterMap();
// Mount the chart with D3 as usual, then attach the same chart instance.
document.querySelector("clinker-editor").chart = chart;
```

```html
<div id="plot"></div>
<clinker-editor></clinker-editor>
```

Inline fields validate edits; Enter commits and Escape restores the saved value.
Tables support search, selection, batch actions and virtual scrolling. Group
order can be changed by dragging, arrow keys or the Position field.

The import registers the component and includes its internal styles. The editor
uses shadow DOM; application styles do not need to target its implementation.
Size and position the host element using ordinary CSS. Use `editor.open()` and
`editor.close()`, or set `hidden` directly. Add `resizable` for its resize handle.

The chart owns data, validation and history. The editor calls its public methods
and subscribes to `chart.on("change")`, including changes made elsewhere and
undo/redo. Assigning another chart or setting `.chart = null` releases the old
subscriptions, drafts, highlights and previews. Removing the element disconnects
its subscriptions; reconnecting restores its view against the current chart.

For a standalone data editor:

```js
import "clinker/editor/data-panel";
document.querySelector("clinker-data-panel").chart = chart;
```

For appearance controls, import `"clinker/editor/appearance-panel"` and attach
the chart to `<clinker-appearance-panel>` the same way. These imports share the
underlying components without registering the full editor.

The full editor and data panel expose `editAnnotations(panelUid)` and `editSelection({ kind, ids })`,
where `kind` is `"clusters"` or `"loci"`. Assign `.chart` first; navigation requested
before connection is applied when the component mounts.

The full editor exposes `header`, `tabs`, `data`, and `appearance` parts; the
data panel exposes `content`, `toolbar`, `selection`, and `table`; the appearance
panel exposes `toolbar` and `settings`.

### Editor navigation

```js
await editor.openAppearance({ section: "tree", focus: true });
editor.close();
```

`open({ tab: "data" | "appearance" })` and `close()` return the editor.
Omit `tab` to retain the current tab when opening.
`openAppearance({ section: null, focus: true })` returns a `Promise<boolean>`.
Assign `.chart` and connect the editor before calling it. It opens the editor,
selects Appearance, clears the appearance filter, expands the target section,
scrolls it into view and optionally focuses its first enabled control. It waits
for layout internally. `section: null` selects the first section.

Supported section IDs: `plot`, `legend`, `links`, `link-labels`,
`tree`, `clusters-loci`, `genes`, `scale-bars`, `plot-navigation`. Unknown IDs,
an unconnected editor or a missing chart return `false` without opening it.
Closing, changing tabs or superseding navigation before layout completes can
also return `false`; focus will not be moved into hidden controls.
The standalone appearance panel exposes the same section IDs through `.sections`
and `openSection(section, { focus: true })`.

The connected editor dispatches `clinker-editor-open` and `clinker-editor-close`
when its visibility changes, including direct changes to `hidden`. Both bubble
and cross shadow boundaries; neither fires for initial connection or unchanged
visibility. Hosts can synchronize their toggle button from these events without
querying shadow roots. Annotation and selection editing entry points are retained.

### UI styling contract

Styles are included with the components. Set public properties on a common
wrapper, the chart container or an editor host; they inherit through nested
components. Explicit public properties override theme defaults. For example:

```css
.plot-workspace {
  --cm-surface: var(--app-surface);
  --cm-foreground: var(--app-foreground);
  --cm-border: var(--app-border);
  --cm-accent: var(--app-accent);
  --cm-font: 13px/1.4 system-ui, sans-serif;
}
```

| Property | Light default | Dark default |
| --- | --- | --- |
| `--cm-background` (workspace outside the figure) | `#ffffff` | `#171b22` |
| `--cm-surface` | `#ffffff` | `#232a35` |
| `--cm-subtle` | `#f3f6fa` | `#293241` |
| `--cm-hover` | `#e3ecf8` | `#354660` |
| `--cm-foreground` | `#20252c` | `#e5eaf1` |
| `--cm-muted` | `#687586` | `#a0adbd` |
| `--cm-border` | `#cbd3de` | `#465365` |
| `--cm-accent`, `--cm-focus-ring` | `#1677ff` | `#85b7ff` |
| `--cm-selection` | `#d6e6fc` | `#3a5276` |
| `--cm-danger` | `#b42318` | `#ffaaa3` |
| `--cm-font` | `13px/1.4 system-ui,sans-serif` | same |
| `--cm-control-height` | `30px` | same |
| `--cm-control-padding` | `4px 8px` | same |
| `--cm-control-radius` | `6px` | same |

Some compact controls have smaller defaults; virtualized data rows retain their
fixed row height. `--_cm-*` properties and component implementation classes are
private. The previous app-specific `--clinker-*` hooks have been removed.

Editors and standalone panels follow their attached chart's UI preference, or
the system when unattached. Set `appearance="light"`, `"dark"` or `"auto"` on an
editor/panel to override that preference locally. The override reaches nested
components. Native controls use the same colour scheme; `auto` responds to
system changes. Colour overrides do not infer a native colour scheme, so set
the UI preference/attribute as well when supplying a custom dark or light palette.

Library-created light DOM controls use an owned `.cm-ui` scope. Floating menus
and tooltips remain inside their chart container and inherit its public tokens.
Selection toolbars mounted elsewhere follow the chart's UI mode; their placement
container must receive the same public tokens, normally through a shared wrapper.
Two independent charts can have different modes and palettes on the same page.
Host CSS should scope app-owned controls; library rules do not theme arbitrary
host buttons or scientific SVG content.

Importing `clinker/editor` registers the full editor. The standalone panel
imports register their own elements; styles are bundled with each component,
so no separate stylesheet or registration call is needed.

### Clinker integration migration

For the coordinated app update described by `CLUSTERMAP_UI_BOUNDARY_DESIGN.md`:

- Import the editor entry for registration; remove the old named
  `defineClinkerEditor` import/call. Keep `mountPlotSelectionToolbar` if used.
- Map app theme tokens to the documented `--cm-*` properties in one workspace
  adapter. Apply it to both chart and editor/toolbar containers when separated.
  Replace legacy `--clinker-*` properties and library-internal CSS overrides.
- Set `chart.uiAppearance(appPreference)` instead of writing `config.plot.theme`.
  Keep application preference persistence in the host.
- Replace Tree appearance's shadow-root traversal with
  `await editor.openAppearance({ section: "tree", focus: true })`. Use public
  open/close events to synchronize the host's editor toggle.
- Update the dependency pin and deployment scripts together. Copy the selected
  core bundle, `dist/editor.mjs`, `dist/annotationOverlay.mjs` and the entire
  `dist/editor/` chunk directory. Keep companion modules beside the core bundle;
  the editor entry may be renamed if its relative `editor/` imports still resolve.
  Remove `editor.css` from copying, packaging and HTML stylesheet links; styles
  are embedded. The removed `editor/element` alias is also unnecessary.

Clustermap owns editing controls and validation; the host owns file parsing,
matching, project workflows, placement and application appearance. No external
stylesheet service or CSS build dependency is needed.

For the optional in-plot locus batch controls, import
`mountPlotSelectionToolbar` from `clinker/editor` and call it with the mounted
chart and a positioned plot container. Pass `{ editor }` as the optional third
argument to enable its “Edit data…” action. It does not search the document or
mount an editor. It includes its styles and returns a cleanup function.

Annotation requests use the cancelable `clustermap:edit-annotation` event. Hosts
which provide an editor connect it explicitly:

```js
plotContainer.addEventListener("clustermap:edit-annotation", (event) => {
  event.preventDefault();
  editor.editAnnotations(event.detail.panelUid);
});
```

## Chart API

`ClusterMap()` returns a callable D3 chart. Setters return the chart unless
otherwise noted. Data/project replacement requires a mounted chart.

| Method | Behaviour |
| --- | --- |
| `config(options)` / `config()` | Validate and merge settings, then redraw / read an independent settings snapshot. |
| `data(data)` / `data()` | Replace data / read a live, read-only view of normalized data. Replacement clears history. |
| `tree(tree)` / `tree()` | Replace or remove (`null`) the tree without replacing biological data. Replacement validates tree-linked annotations, adopts the tree leaf order, and clears history; removal retains the current row order. The getter returns a copy. |
| `visibleData()` | Read a live, read-only view of the filtered data currently included in the plot. |
| `whenIdle()` | Wait for committed rendering, animations, GPU work and a browser paint opportunity after an edit. |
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
d3.select(element).datum({ ...data, links }).call(chart);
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

### Configuration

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

### Data operations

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

### Locus placement and selection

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

## Development checks

Unit tests live in `tests/unit/`; browser checks live in `tests/browser/`.
The standalone tree check uses Node; the `.spec.js` files use Playwright.

```sh
npm run build
npm test
npx playwright install chromium # Once per browser installation.
npm run test:editor-browser
npm run test:tree-browser
```

Browser checks start their local servers automatically and use local dependencies. They cover
editing, themes, layout, history, tree interactions, virtual scrolling and
project/SVG round trips from SVG and Canvas renderers.

## Rendering benchmark

Run `npm run bench:rendering` for the default three repetitions, or add
`-- --fixture larger` for the larger synthetic fixture. The workflow measures
INP with `web-vitals` and the 95th-percentile animation frame interval during
continuous gestures. See [benchmark usage and limitations](bench/README.md).

### PNG previews

`await chart.exportPng()` returns an `image/png` Blob suitable for a browser download or a headless runner. It exports the complete committed figure, independent of the current camera, selection, open menus and renderer. It uses the committed scene and figure background, rendering directly through the Canvas renderer in tiles regardless of the active display renderer. It does not construct an SVG or change the current camera. It does not need to wait for an on-screen animation to finish; wait for `whenReady()` after loading the chart before exporting.

```js
const blob = await chart.exportPng({ maxWidth: 1400, maxHeight: 1000 });
// In a browser: URL.createObjectURL(blob); in a headless runner: read blob.arrayBuffer().
```

`scale` controls the requested pixel size relative to the figure's SVG dimensions. `maxWidth` and `maxHeight` preserve the aspect ratio and only reduce that size; increase them together with `scale` for a larger output. PNG export rejects invalid sizes and canvases above 16,384 pixels on either side or 64 million pixels in total. The final PNG canvas must hold the complete output; very large images and dense link sets can still take time and memory. `tileSize` controls the intermediate tile dimension in pixels (64–4096, default 1024). Canvas text and bounds can differ slightly from SVG output. For iterative previews, `await chart.exportViewportPng()` captures the current camera view at the chart surface size, bounded to 1600 × 1600 pixels by default. It waits for rendering and animations to settle. Canvas and WebGPU copy their current surface pixels (including the WebGPU overlay); SVG serializes the existing viewport rather than constructing a full-figure export. The capture uses the figure background throughout and excludes HTML controls, the minimap and editor panels. It respects camera position and zoom, so `chart.focus({ genes: [...] })` can frame a region first. `scale`, `maxWidth` and `maxHeight` have the same meaning and canvas limits as for `exportPng()`.

### Waiting for the initial figure

After mounting or calling `loadProject`, `await chart.whenReady()` before revealing the figure.
The promise waits for the initial drawing and interaction handlers, WebGPU queue completion
when applicable, and a browser paint opportunity; it also supports Canvas fallback. It does
not guarantee physical screen presentation or wait for optional controls. The current
layout’s geometry, including off-screen rows, is prepared before the promise resolves;
drawing remains culled to the viewport. A hidden browser tab may delay the paint opportunity. Replacing the data or
destroying the chart rejects an outstanding promise with an `AbortError`; call `whenReady()`
again for the replacement. Rendering errors reject the promise. Initial synchronous work
still blocks the main thread, so this signal does not by itself make loading faster.

### Experimental supplied row organization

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
