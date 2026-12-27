# clustermap.js

An interactive chart for comparing gene clusters and preparing publication figures.

## Getting started

For a bundler, import `{ ClusterMap }` from `"clinker"`. With script tags:

```html
<script src="dist/clustermap.min.js"></script>
<style>#plot { width: 100vw; height: 100vh; }</style>
<div id="plot"></div>
<script>
  const chart = ClusterMap.ClusterMap().config({ cluster: { spacing: 30 } });
  fetch("data.json").then(response => response.json()).then(data => chart.mount(document.querySelector("#plot"), data));
</script>
```

The bundles include their D3 dependencies; applications do not need a separate
D3 import. The existing D3 selection interface also remains available. When
serving built files directly, deploy `dist/annotationOverlay.mjs` beside the
main bundle; it loads on demand when annotations are enabled.

## Input data

A chart accepts clusters containing loci and genes, plus links and optional
homology groups. For example:

```js
const data = {
  clusters: [
    { uid: "cluster-a", name: "Cluster A", loci: [{
      uid: "locus-a", name: "Locus A", start: 0, end: 5000,
      genes: [{ uid: "gene-a", name: "Gene A", start: 500, end: 1500, strand: 1 }],
    }] },
    { uid: "cluster-b", name: "Cluster B", loci: [{
      uid: "locus-b", name: "Locus B", start: 0, end: 5000,
      genes: [{ uid: "gene-b", name: "Gene B", start: 600, end: 1600, strand: -1 }],
    }] },
  ],
  links: [{ uid: "link-a-b", query: { uid: "gene-a" }, target: { uid: "gene-b" }, identity: 0.9 }],
  groups: [{ uid: "group-1", label: "Group 1", genes: ["gene-a", "gene-b"], colour: "#507cae" }],
};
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
`chart.config({ legend: { symbol: "arrow" } })`. Options are `"arrow"` (default),
`"circle"` and `"square"`. All renderers and SVG export use the same symbol
geometry. Legend settings include symbol border width/colour and scale.
`legend.symbolBorderWidth` defaults to `1`, `legend.symbolBorderColour` to the
figure outline colour, and `legend.symbolScale` to `1`. Bounds and label spacing
include the border; scale changes the symbol without changing text size.
`legend.onClickSymbol(event, group)` overrides the colour-picker action.

## Plot interactions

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

## Phylogenetic trees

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

In the cluster labels settings, **Hide locus labels** removes the complete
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

## Optional editor element

The editor entry exports the chart API and registers the data and appearance
editor. Use `clinker` for the chart alone or `clinker/editor` for both; the
chart-only entry does not load editor code or styles.

If the host already imports the chart, use `clinker/editor/controls` to register
the same editor and import `mountPlotSelectionToolbar` without loading another
core module. This is useful for hosts that version their browser module URLs.

```js
import { ClusterMap } from "clinker";
import { mountPlotSelectionToolbar } from "clinker/editor/controls";
```

The existing combined entry remains available:

```js
import { ClusterMap } from "clinker/editor";
const chart = ClusterMap();
// Mount the chart, then attach the same chart instance.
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

See [editor integration](EDITOR.md) for navigation methods, events, styling
properties and deployment details.

## Chart API

The chart exposes configuration, figure edits, selection, project persistence and
SVG/PNG export. See the [chart API reference](API.md) for methods and examples.

## Development checks

Unit tests live in `tests/unit/`; browser checks live in `tests/browser/`.
The standalone tree check uses Node; the `.spec.js` files use Playwright.

```sh
npm ci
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
continuous gestures. See `bench/README.md` in the repository for usage and limitations.
