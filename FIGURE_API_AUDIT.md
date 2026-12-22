# Figure editing API audit

This inventory concerns committed figure edits, not transient hover, drag previews,
menus or selection gestures. IDs are chart record IDs; display-name resolution and
ambiguity reporting belong to the host. Use `data()` and `visibleData()` as read-only
views. Use `whenReady()` after loading and `whenIdle()` after edits before taking a
browser screenshot. See [the chart API reference](API.md) and schema documents for signatures.

| Figure action | Public API |
| --- | --- |
| Change plot, legend, scales, label, domain and renderer appearance | `config()` |
| Rename/recolour genes and links; hide links; delete/restore genes and links | `patch()` gene/link operations |
| Create, label, recolour, hide, merge, reorder and assign similarity groups | `patch()` group operations |
| Flip, trim to genes, restore loci | `flipLoci()`, `trimLoci()`, `trimLocusToGenes()`, `restoreLoci()` |
| Align matching genes on a reference edge or centre, optionally flipping | `anchorGene()` |
| Place loci/clusters horizontally and reorder rows | `setOffsets()`, `reorderClusters()`; state snapshots also retain placement |
| Exclude or keep loci and clusters, filter rows | `remove()`, `keep()`, `minimumGenes()` |
| Add, edit, remove and position sequence features | `patch()` with `features.set` |
| Edit domain occurrence fields, colour and visibility | `patch()` with `domains.update` / `domains.recolour` |
| Show/hide domains by source | `config({gene:{domains:{hiddenSources}}})` |
| Add/edit/reorder annotation panels and values | `patch()` annotation operations in `ANNOTATION_SCHEMA.md` |
| Change tree presentation, collapse, rotate or reroot | `patch()` tree operations in `TREE_SCHEMA.md`, `collapseTree()`, `rotateTreeNode()`, `ladderizeTree()` |
| Focus, camera, fit, selection, highlights | `focus()`, `camera()`, `fitFigure()`, `selection()`, `highlight()` |
| Undo/redo; save/load; export | `undo()`, `redo()`, `exportProjectBlob()`, `loadProject()`, `exportSvg()`, `exportPng()`, `exportViewportPng()` |

## Constraints and remaining review

- `features.set` replaces the complete feature array on a locus. Domain occurrences
  use gene ID plus array index, not persistent domain IDs; re-resolve indexes after
  edits or replacement. Domain source filters are independent of occurrence flags.
- Supplying a cluster order to a tree-backed figure is constrained by tree topology;
  tree-specific reorder/reroot operations should be used where appropriate. A saved
  state is not a semantic edit script.
- Previewing or reproducing a pointer gesture is not necessary for a committed edit.
  Host-specific actions, including a legend reveal callback or opening Clinker's
  project archive, remain the host's responsibility.
- Full parity needs continued testing for tree-constrained reorder, factorised links,
  custom trimming boundaries, all renderers, and project round trips on real data.
  `trimLocusToGenes()` uses displayed left-to-right gene boundaries.
