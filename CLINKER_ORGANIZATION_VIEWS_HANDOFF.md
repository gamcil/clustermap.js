# Handoff: organization views for large gene cluster families

## Goal and status

Make a large GCF easier to explore by offering several ways to organize the same regions, and by showing a representative for each group where a meaningful grouping is available. The detailed gene maps, links and underlying regions remain available. A user can expand a group and inspect its members in the same plot.

**This is a proposed contract, not an implemented clustermap API.** The existing implementation supports row collapse only for tree subtrees (`chart.collapseTree(height)` and `rowsCollapsed` tree presentation). It does not accept the arbitrary organization views below. Coordinate the final schema and persistence behavior with clustermap before integrating against it.

The first experiment should compare **Tree** and **Gene content** views on a real large session. Additional views such as arrangement, region length and metadata can follow if they are useful. A view based only on a sort key need not provide groups or collapsed rows.

## Separation of responsibilities

Clinker owns the analysis and its interpretation:

- Define and compute each ordering, grouping and, if available, the representative of each group. Explain what the grouping measures and what it does not measure.
- Decide when a result becomes stale, recompute it or mark it unavailable, and persist enough information in the Clinker project to restore it.
- Offer an app control such as **Organize by** and show a clear explanation of each available view. Views can be generated lazily; computing every metric and materializing pairwise data is not a requirement.
- Provide group membership and stable cluster IDs to clustermap. A recommended representative must be an existing member, not a fabricated consensus.

Clustermap owns the general presentation and interaction:

- Validate and display a supplied organization view over the existing authoritative cluster and link data.
- Show each group as one real representative row with a member count, and expand it into its existing member rows in the same chart. Leave ungrouped regions visible.
- Draw ordinary links between the actual visible rows. A collapsed representative's links describe that region, not an aggregate of every group member.
- Keep selection, focus, editing, camera behavior and export coherent with the displayed rows. Manage or expose view selection and expansion state for the host to save.
- Retain tree collapse as an available organization and reuse the same grouped-row presentation where possible, rather than maintaining a second chart per group.

## Proposed interchange shape

The following illustrates intent; names, ownership and project serialization are to be agreed with clustermap. It does **not** describe current API behavior.

```js
{
  id: "gene-content",
  label: "Gene content",
  description: "Groups regions with the same set of assigned gene groups.",
  order: ["cluster-42", "cluster-81", "cluster-205", "cluster-319"],
  groups: [
    {
      id: "pattern-1",
      label: "Pattern 1",
      representative: "cluster-42",
      members: ["cluster-42", "cluster-81"]
    },
    {
      id: "pattern-2",
      label: "Pattern 2",
      representative: "cluster-205",
      members: ["cluster-205", "cluster-319"]
    }
  ]
}
```

The `groups` above are **region display groups** and must not be confused with clustermap's existing gene-homology `data.groups`.

For a simple first contract:

- `order` is a permutation of the source cluster IDs, including regions with no display group. It does not itself imply grouping.
- `members` are unique known cluster IDs; a cluster belongs to at most one group in a given view. A nonempty group has a unique ID and its representative belongs to it. Unlisted clusters remain individual rows.
- Members of a group are contiguous in the view order. Collapsing replaces them with the representative at that group's position; expansion restores their supplied order. This avoids implicit reordering and makes group placement unambiguous.
- A view may omit `groups` for ordering only. Counts come from membership, adjusted for explicit user exclusions; report the scope of any percentages.
- IDs should be stable for a given computed result. Do not assume IDs or memberships survive recomputation; define how expansion and selection are reconciled when they change.
- Use existing arrays/IDs; avoid duplicating gene and link records or building an all-pairs matrix solely for display. Large results must remain practical in browser memory.

## Meaning and biological caveats

An exact gene-content grouping can initially use the set of assigned gene-homology groups per region. Describe it explicitly as **gene content**, not identical arrangement. Set equality ignores copy number, gene order and orientation; define how unassigned genes are handled and avoid silently treating missing assignments as evidence of absence. Data edits that change gene groups must invalidate or recompute this view.

A short region whose content is contained in a larger region is not necessarily an assembly fragment. Keep a **partial-match relationship** separate from group membership; do not automatically merge regions or label them fragmented without supporting evidence. An arrangement view requires its own defined comparison, including orientation, repeats and multiple loci. A representative chosen by first member is only an example row, not necessarily the medoid or most typical arrangement. If Clinker supplies a matrix-derived representative, document the distance, tie handling and scope; do not require expensive all-pairs data when unavailable.

The overview should not hide uncommon arrangements just because they are rare. Counts and sorting by frequency help locate common patterns, while search/filtering and the ability to inspect less frequent groups preserve access to variation. Summary counts or gene-group frequencies are a possible follow-up; do not claim that the representative's gene order, orientation or links apply to all members.

## Tree and view switching

Tree order and a gene-content or metadata order can disagree. The tree must not be drawn as if it faithfully connects a row order that splits its clades. In the initial UX, show the dendrogram in the tree-compatible view and hide it for a view that does not preserve tree order; switching back restores the tree and its own state. Do not delete or mutate the underlying dendrogram merely to switch views.

Define behavior for manual subtree collapses and rotation when changing views. Keep tree collapse state separate from non-tree group expansion; switching views should not silently overwrite either. Manual expansion after a tree-height cut remains possible; applying another cut replaces the previous row-collapse choices as in the current chart.

## Edits, history and projects

Keep one source of truth for biological data. Specify how each view responds to cluster/locus/gene removal, hiding, reordering, group edits, flips and trims. Excluding a region should not delete it from the supplied membership; counts and displayed representatives must reflect what remains visible. If a selected representative is excluded, use an explicitly defined visible fallback or mark the group empty, without changing the stored analysis result. Gene-content membership may change after edits; do not leave stale results presented as current.

View switching and expansion are presentation state; determine their undo/redo behavior with clustermap. Project round trips should preserve the analysis results or sufficient inputs to reproduce them, the selected view, and relevant expansion state. Restore a previous tree view and user exclusions without changing source data. Keep view descriptions and any algorithm parameters alongside their result so users can understand the grouping.

## Suggested staged work

1. Agree on a minimal view contract and ownership, including visibility, tree behavior, edits and persistence. Clustermap first prototypes grouped rows with a small manually supplied view.
2. Clinker supplies a simple, documented gene-content view and a representative member, alongside the existing tree view. Avoid adding a new pairwise computation just to populate the UI.
3. Test on the large GCF: whether common full-length patterns, short regions and distinctive arrangements remain easy to find; whether expansion and scrolling are usable; and whether groups actually reflect the metric claimed. Do not use those visual impressions alone to classify fragments.
4. Add relationships between contained/partial patterns, gene frequency summaries, or arrangement-based views only when the first trial demonstrates their value and the semantics are defined.

## Data point from the supplied session

A read-only inspection of `/Users/gamcil/Downloads/clinker-project(2).clinker` found 6,991 clusters and a saved clustering dendrogram. The saved figure has no active tree, so the saved dendrogram must be activated before tree-based collapse can be used. Cluster gene counts range from 1 to 168 (median 15); 1,331 clusters contain one gene. A simple exploratory count using sets of the existing assigned gene-group IDs yielded 1,746 distinct sets, with the 18 most common covering approximately half of the clusters. This is **not** a validated grouping algorithm: it ignores copy number, order, orientation and incompletely assigned genes, and the result should not be interpreted as identical architectures or proof of fragmentation.
