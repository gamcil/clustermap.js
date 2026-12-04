// Raster hit testing returns stable scene IDs, while SVG joins already carry
// source records. Adapt IDs at this boundary so controller actions themselves
// retain one record-based contract across renderers.
export function createRasterInteractionBindings({
  interactions,
  getGene,
  getLocus,
}) {
  return {
    interactions: {
      beginClusterDrag: interactions.beginClusterDrag,
      moveClusterDrag: interactions.moveClusterDrag,
      endClusterDrag: interactions.endClusterDrag,
      cancelClusterDrag: interactions.cancelClusterDrag,
      beginLocusDrag: interactions.beginLocusDrag,
      moveLocusDrag: interactions.moveLocusDrag,
      endLocusDrag: interactions.endLocusDrag,
      cancelLocusDrag: interactions.cancelLocusDrag,
      beginLocusTrim: interactions.beginLocusTrim,
      moveLocusTrim: (locusUid, edge, x) =>
        interactions.moveLocusTrim(getLocus(locusUid), edge, x),
      endLocusTrim: (locusUid) => interactions.endLocusTrim(getLocus(locusUid)),
      cancelLocusTrim: interactions.cancelLocusTrim,
    },
    actions: {
      geneClick: (event, geneUid) => interactions.onGeneClick?.(event, getGene(geneUid)),
      activateTreeNode: (nodeUid) => interactions.activateTreeNode?.(nodeUid),
      treeNodeHint: (nodeUid) => interactions.treeNodeHint?.(nodeUid),
      showTreeActions: interactions.showTreeActions,
      hideTreeActions: interactions.hideTreeActions,
      treeMenu: interactions.showTreeMenu,
      clusterTreeMenu: interactions.showClusterTreeMenu,
      legendColour: interactions.legendColour,
      legendText: interactions.legendText,
      scaleBar: interactions.setScaleBarLength,
      flipLocus: (locusUid) => interactions.flipLocus(getLocus(locusUid)),
      toggleLocusSelection: (locusUid, options) =>
        interactions.toggleLocusSelection(getLocus(locusUid), options),
      toggleClusterSelection: interactions.toggleClusterSelection,
      geneMenu: (event, geneUid) => interactions.showGeneMenu(event, getGene(geneUid)),
      legendMenu: interactions.legendMenu,
    },
  };
}
