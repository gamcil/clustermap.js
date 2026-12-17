# Sequence features and SBOL Visual glyphs

Loci may contain an optional `features` array in chart input data. These records
are independent of `genes` and do not participate in matching or homology
groups. Coordinates use the same biological coordinate system as the locus.
For zero-based half-open input, use `[start, end)` for an interval; a point
feature may use the same value for `start` and `end`.

```js
{
  uid: "locus-1", name: "contig", start: 0, end: 5000,
  genes: [],
  features: [
    { uid: "promoter-1", role: "SO:0000167", start: 190, end: 210, strand: 1, name: "promoter" },
    { uid: "tss-1", role: "SO:0000315", start: 220, end: 220, strand: 1 },
    { uid: "terminator-1", role: "SO:0000141", start: 4000, end: 4020, strand: -1 }
  ]
}
```

Feature IDs must be unique among features in the figure. `role` accepts one of
the following Sequence Ontology identifiers or its listed short name:

| SO role | Short name | Glyph |
| --- | --- | --- |
| `SO:0000167` | `promoter` | Bent directional arrow |
| `SO:0000315` | `transcription_start_site` | Bent directional arrow |
| `SO:0000141` | `terminator` | T-shaped terminator |
| `SO:0000139` | `ribosome_entry_site` | Ribosome entry site |
| `SO:0000057` | `operator` | Operator |
| `SO:0000409` | `binding_site` | Binding site |
| — | `position_marker` | Vertical line with an optional label |

The position marker is a generic labelled mark; the other glyphs are a limited set based on [SBOL Visual 3.0](https://sbolstandard.org/visual-specification/version-3.0.0/).
This does not implement the full SBOL data model or all SBOL Visual glyphs.
Unsupported roles are rejected. `strand` is `-1`, `0`, or `1`; promoter and
transcription start site require a direction (`-1` or `1`). An optional CSS
`colour`, `name`, and boolean `hidden` are supported. Symbols are anchored at
the midpoint of the feature interval and are drawn at a figure size proportional to gene height and `feature.size` (default 1);
their width does not represent interval length. They are hidden when any part
of the interval is trimmed out, and while gene packing (`plot.scaleGenes:
false`) is active. Flipping a locus reverses the symbol's direction.

Features supplied in chart data are retained in project data and SVG export.
The chart does not infer features from neighbouring genes. Importing features
from GenBank is the host application's responsibility.

In the editor, choose **Sequence features** in the data panel to add, edit or
delete features. Choose **Place on plot** in that view, then
click a locus to supply its initial coordinate. Click an existing symbol to edit
it and reveal its move handle. Drag the handle to move the feature; Escape
cancels the drag and releasing commits one undoable change. Adding a feature creates it immediately, and valid edits apply as they are
entered. These actions share the same feature records and support undo and redo.
Plot placement requires scaled genes; features are not shown in packed-gene mode.
For programmatic editing, `chart.patch([{ type: "features.set", locusId,
features }])` replaces a locus's feature array as one validated, undoable edit.

Position markers accept optional `markerHeight` (positive display units), `markerSide` (`above` or `below`), `markerLabelAnchor` (`start`, `middle`, or `end`), and `markerLabelAngle` (degrees). These settings can be edited live in the feature editor; marker size scales with the global SBOL symbol size.
