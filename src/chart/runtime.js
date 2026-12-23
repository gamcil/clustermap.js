import { domainColourMap } from "../genes/domains.mjs";
import { CompactLinkStore } from "../data/linkStore.mjs";
import { FactorisedMatches } from "../data/factorisedMatches.mjs";
import { MixedLinkStore } from "../data/mixedLinkStore.mjs";
import { clusterDisplayName, clusterLabelWidth } from "../scene/clusterLabels.mjs";
import { quantize } from "d3-interpolate";
import { scaleLinear, scaleOrdinal, scaleSequential } from "d3-scale";
import { interpolateRgb } from "d3-interpolate";
import { color } from "d3-color";
import { interpolateGreys, interpolateRainbow } from "d3-scale-chromatic";
import { createDefaultConfig, mergeConfig } from "./config.js";
import { validateTreePresentation } from "../tree/model.mjs";
import { createLinkVisibility, getGroupScaleValues } from "../links/groups.mjs";
import { linkRowInset } from "../links/layout.mjs";
import {
  anchorGeneGroup,
  getClusterOffset,
  getClusterPosition,
  getCommittedLocusOffset,
  formatLocusText,
  getClusterOrder,
  getGeneState,
  getLocusOffset,
  getLocusState,
  initializeLocusOffsets,
  synchronizeLocusState,
  restoreScaledLocusGenes,
  setClusterOffset,
  setLocusOffset,
} from "./state.mjs";
import {
  getLocusScaleValues,
  xDistance,
} from "../loci/layout.mjs";
import {
  buildScene,
  patchScene,
  patchPresentationScene,
} from "../scene/layout.mjs";
import { figureConfig } from "../ui/theme.mjs";

// This is deliberately one factory per chart, not a collection of tiny API
// factories: configuration, scales, indexes, and mutable scene state must not
// leak between independently mounted maps.
export function createChartRuntime({ idPrefix = "", measureText = null } = {}) {
function refreshClusterOffsetScale() {
  scales.offset.range(
    scales.offset.domain().map((uid) => getClusterOffset(chartState, uid))
  );
}

function refreshLocusOffsetScale() {
  scales.locus.range(
    scales.locus.domain().map((uid) => getLocusOffset(chartState, uid))
  );
}

function synchronizeLocusLayoutState(locus, { refresh = true } = {}) {
  const { oldStart } = synchronizeLocusState(
    chartState,
    locus,
    config.plot.scaleGenes
  );
  setLocusOffset(
    chartState,
    locus.uid,
    getCommittedLocusOffset(chartState, locus.uid) +
      xDistance(scales.x, locusState(locus).start, oldStart)
  );
  if (refresh) refreshLocusOffsetScale();
}

function synchronizeLocusLayoutStates(data, locusIds = null) {
  const loci = locusIds
    ? [...locusIds].map(lookup.locusData).filter(Boolean)
    : data.clusters.flatMap((cluster) => cluster.loci);
  for (const locus of loci) synchronizeLocusLayoutState(locus, { refresh: false });
  refreshLocusOffsetScale();
}

const config = createDefaultConfig();
let geneScaleMode = config.plot.scaleGenes;
let renderedConfig = null;
function renderConfig() {
  if (!renderedConfig) renderedConfig = figureConfig(config);
  return renderedConfig;
}
let chartIndex = null;
let chartState = null;
let currentScene = null;
let allowedLinkIds = null;
let allowedLinks = null, allowedIndex = null;
let linkFilterRevision = 0, allowedFilterRevision = -1;
let allowedThreshold = null, allowedBestOnly = null;

function invalidateLinkFilter() { linkFilterRevision++; }

// Committed edit/configuration effects are interpreted by the cache owner.
// Unknown changes or a different visible row set require a complete projection.
function applyEffects(effects = {}, { sourceScene = currentScene, reuseScene = true } = {}) {
  const refilter = effects.refilterLinks !== false || !reuseScene;
  if (refilter) invalidateLinkFilter();
  if (!reuseScene) return null;
  if (sourceScene && effects.presentationOnly && !refilter) return { sourceScene, changes: {
    presentationOnly: true, ...(effects.clusterLabels ? { clusterLabels: true } : {}),
  } };
  return refilter ? null : { changes: { reuseLinkFilter: true } };
}
let textMetricsRevision = 0;

// IDs are part of the SVG surface, so they must be unique when several maps
// are mounted on the same document. Keep the logical suffix stable: it is
// useful for debugging and for data-driven selectors within a chart.
const ids = {
  root: `${idPrefix}root-svg`,
  picker: `${idPrefix}picker`,
  filter: `${idPrefix}filter_solid`,
  colourGradient: `${idPrefix}colour-gradient`,
  cluster: (d) => `${idPrefix}cluster_${d.uid}`,
  clusterInfo: (d) => `${idPrefix}cinfo_${d.uid}`,
  locus: (d) => `${idPrefix}locus_${d.uid}`,
  gene: (d) => `${idPrefix}gene_${d.uid}`,
  link: (d) => `${idPrefix}link-${d.uid}`,
};

function setChartIndex(index) {
  chartIndex = index;
}

function setChartState(state) {
  chartState = state;
  geneScaleMode = config.plot.scaleGenes;
}

function locusState(locus) {
  return getLocusState(chartState, locus);
}

function displayGene(gene) {
  return { ...gene, ...getGeneState(chartState, gene) };
}

const lookup = {
  geneData: (uid) => chartIndex?.geneById.get(uid),
  locusData: (uid) => chartIndex?.locusById.get(uid),
  clusterData: (uid) => chartIndex?.clusterById.get(uid),
};

function validateConfiguration(options, tree = null) {
  const candidate = mergeConfig(config, options);
  validateTreePresentation(tree, candidate.tree);
  return candidate;
}

// Project preparation validates a complete candidate before installation.
function installConfiguration(candidate) {
  Object.assign(config, candidate);
  renderedConfig = null;
}
function configure(options, tree = null) {
  installConfiguration(validateConfiguration(options, tree));
}

const scales = {
  x: scaleLinear().domain([1, 1001]).range([0, config.plot.scaleFactor]),
  y: scaleOrdinal(),
  group: scaleOrdinal().unknown(null),
  colour: scaleOrdinal().unknown("#bbb"),
  name: scaleOrdinal().unknown("None"),
  score: scaleSequential(interpolateGreys).domain([0, 1]),
  offset: scaleOrdinal(),
  locus: scaleOrdinal(),
};

function updateIdentityScale(data) {
  const { domain, minColour, maxColour } = config.colourBar;
  // Retain the established Greys ramp for the default endpoints.
  const defaultColours = color(minColour).formatHex() === "#ffffff" && color(maxColour).formatHex() === "#000000";
  scales.score.interpolator(defaultColours ? interpolateGreys : interpolateRgb(minColour, maxColour));
  let dataMin = Infinity, dataMax = -Infinity;
  if (domain.minMode === "data" || domain.maxMode === "data") {
    if (data.links instanceof FactorisedMatches || data.links instanceof MixedLinkStore) {
      const genes = new Set(data.clusters.flatMap((cluster) => cluster.loci.flatMap((locus) => locus.genes.map((gene) => gene.uid))));
      const loci = new Set(data.clusters.flatMap((cluster) => cluster.loci.map((locus) => locus.uid)));
      const extent = data.links.identityExtent(genes, loci);
      if (extent) [dataMin, dataMax] = extent;
    } else for (const link of data.links instanceof CompactLinkStore ? data.links.values() : data.links) {
      const identity = Number(link.identity);
      if (!Number.isFinite(identity)) continue;
      dataMin = Math.min(dataMin, identity);
      dataMax = Math.max(dataMax, identity);
    }
  }
  if (dataMin === Infinity) { dataMin = 0; dataMax = 1; }
  let min = domain.minMode === "data" ? Math.max(0, Math.min(1, dataMin)) : domain.min;
  let max = domain.maxMode === "data" ? Math.max(0, Math.min(1, dataMax)) : domain.max;
  if (min === max) {
    min = Math.max(0, min - 0.005);
    max = Math.min(1, max + 0.005);
  }
  if (min > max) [min, max] = [max, min];
  scales.score.domain([min, max]).clamp(true);
}

// Every scene variant must project the same biological state with the same
// scales and visual policy. Keep that dependency bundle in one place so a
// configuration addition cannot silently affect full builds but not retained
// flip/anchor patches (or vice versa).
function locusText(cluster) {
  if (config.cluster.hideLocusLabels) return "";
  return formatLocusText(cluster.loci, chartState, config.cluster.hideLocusCoordinates);
}

function measureClusterLabel(cluster, text) {
  return clusterLabelWidth(clusterDisplayName(cluster), text, config, measureText);
}

function locusTextForCluster(uid) {
  const cluster = lookup.clusterData(uid);
  return cluster ? locusText(cluster) : "";
}

function sceneProjectionOptions({ clusterOrder = null, tree = null } = {}) {
  const config = renderConfig();
  const allowed = allowedLinkIds;
  return {
    linkIndexes: chartIndex,
    scaleX: scales.x,
    scaleGenes: config.plot.scaleGenes,
    locusOffset: scales.locus,
    getLocusState: locusState,
    getGeneState: (gene) => getGeneState(chartState, gene),
    clusterOrder,
    clusterSpacing: config.cluster.spacing,
    shape: config.gene.shape,
    domainSettings: config.gene.domains,
    featureSize: config.feature.size,
    label: config.gene.label,
    link: {
      threshold: config.link.threshold,
      labelPosition: config.link.label.position,
      rowInset: linkRowInset(config),
    },
    linkVisible: (link) => !allowed || allowed.has(link.uid),
    clusterLabel: locusText,
    alignLabels: config.cluster.alignLabels,
    labelAlignment: config.cluster.labelAlignment,
    clusterLabelWidth: measureClusterLabel,
    trimIndicatorStyle: config.locus.trimIndicators,
    fontFamily: config.plot.fontFamily,
    measureText,
    textMetricsRevision,
    annotationsEnabled: config.annotations.enabled,
    rowCountBar: config.annotations.rowCountBar,
    tree,
    theme: config.figureStyle,
  };
}

function sceneChromeOptions(data, sourceData = data) {
  const config = renderConfig();
  const textStyle = { textColour: config.figureStyle.foreground, fontFamily: config.plot.fontFamily };
  return {
    legend: {
      ...config.legend, ...textStyle,
      subtitleColour: config.figureStyle.muted,
      placement: config.legend.position,
      groups: data.groups,
      showDomains: config.gene.domains.show,
      domainSettings: config.gene.domains,
      domainColours: domainColourMap(sourceData),
      groupForGene: scales.group,
      colourForGroup: scales.colour,
    },
    scaleBar: {
      ...config.scaleBar, ...textStyle,
      show: config.plot.scaleGenes && config.scaleBar.show,
      x: 0,
      coordinateFor: scales.x,
      strokeWidth: config.scaleBar.stroke,
    },
    colourBar: {
      ...config.colourBar, ...textStyle,
      x: config.plot.scaleGenes ? scales.x(config.scaleBar.basePair) + 20 : 0,
      scoreColour: scales.score,
      domain: scales.score.domain(),
    },
    link: {
      show: config.link.show,
      groupColour: config.link.groupColour,
    },
  };
}

let displayOrder = null;
function clusterOrderForData(data) {
  const ids = new Set(data.clusters.map((cluster) => cluster.uid));
  const order = displayOrder || getClusterOrder(chartState);
  const ordered = new Set(order);
  return [...order.filter((uid) => ids.has(uid)), ...data.clusters.map((cluster) => cluster.uid).filter((uid) => !ordered.has(uid))];
}

function updateScene(data, { sourceScene = null, changes = {}, synchronize = true, sourceData = data } = {}) {
  const modeChanged = geneScaleMode !== config.plot.scaleGenes;
  if (modeChanged) {
    sourceScene = null;
    if (config.plot.scaleGenes) for (const cluster of sourceData.clusters) for (const locus of cluster.loci) {
      restoreScaledLocusGenes(chartState, locus);
    }
  }
  if (sourceScene && changes.presentationOnly) {
    currentScene = patchPresentationScene(sourceScene, data.annotationPanels, sceneProjectionOptions({ tree: data.tree }),
      { refreshClusterLabels: Boolean(changes.clusterLabels) });
    return currentScene;
  }
  updateScales(data, { geometryOnly: Boolean(sourceScene) });
  if (synchronize || modeChanged) synchronizeLocusLayoutStates(modeChanged ? sourceData : data, sourceScene ? changes.loci || [] : null);
  geneScaleMode = config.plot.scaleGenes;
  if (!sourceScene) {
    updateGroups(data.groups);
    if (!changes.reuseLinkFilter || !allowedLinkIds || allowedLinks !== data.links || allowedIndex !== chartIndex ||
        allowedFilterRevision !== linkFilterRevision || allowedThreshold !== config.link.threshold ||
        allowedBestOnly !== config.link.bestOnly) {
      allowedLinkIds = createLinkVisibility(data.links, {
        groupForGene: scales.group,
        geneForUid: lookup.geneData,
        locusForUid: lookup.locusData,
        bestOnly: config.link.bestOnly,
        threshold: config.link.threshold,
      }, chartIndex?.linkById, chartIndex);
      allowedLinks = data.links;
      allowedIndex = chartIndex;
      allowedFilterRevision = linkFilterRevision;
      allowedThreshold = config.link.threshold;
      allowedBestOnly = config.link.bestOnly;
    }
  }
  const options = {
    ...sceneProjectionOptions({ tree: data.tree, clusterOrder: clusterOrderForData(data) }),
    scaleY: scales.y,
    clusterPosition: (uid) => getClusterPosition(chartState, uid, scales.y(uid)),
    clusterOffset: scales.offset,
    chrome: sceneChromeOptions(data, sourceData),
  };
  if (!sourceScene) {
    currentScene = buildScene(data, options);
  } else {
    const loci = new Set(changes.loci || []);
    const clusters = new Set(changes.clusters || []);
    // Packing and state changes can affect neighbours beyond the explicit edit.
    for (const [uid, cluster] of sourceScene.clusters) {
      if (cluster.x !== scales.offset(uid) || cluster.y !== options.clusterPosition(uid)) clusters.add(uid);
    }
    for (const [uid, locus] of sourceScene.loci) {
      const state = locusState(locus.source);
      if (locus.localX !== scales.locus(uid) ||
          state.start !== locus.state.start || state.end !== locus.state.end ||
          state.flipped !== locus.state.flipped) loci.add(uid);
    }
    currentScene = patchScene(sourceScene, { loci, clusters }, options);
  }
  return currentScene;
}

function getScene() {
  return currentScene;
}

function anchorGene(anchor, { flipMismatchedLoci = false, position = "centre" } = {}) {
  if (!["left", "centre", "right"].includes(position)) throw new Error("Anchor position must be left, centre or right.");
  const genes = scales.group
    .domain()
    .filter((uid) => scales.group(uid) === scales.group(anchor.uid))
    .map(lookup.geneData);

  const flippedLoci = new Set();
  let synchronizedLoci = false;
  const coordinateForGene = (gene, fraction) => {
    const display = displayGene(gene);
    return scales.x(display.start + (display.end - display.start) * fraction) +
      getLocusOffset(chartState, gene.locusUid) + scales.offset(gene.clusterUid);
  };
  const changes = anchorGeneGroup(chartState, {
    anchor,
    genes,
    locusForGene: (gene) => lookup.locusData(gene.locusUid),
    coordinateForGene: (gene) => coordinateForGene(gene, { left: 0, centre: 0.5, right: 1 }[position]),
    matchCoordinateForGene: (gene) => coordinateForGene(gene, 0.5),
    flipMismatchedLoci,
    onLocusFlipped: (locus) => {
      synchronizeLocusLayoutState(locus, { refresh: false });
      synchronizedLoci = true;
      if (flippedLoci.has(locus.uid)) flippedLoci.delete(locus.uid);
      else flippedLoci.add(locus.uid);
    },
  });

  if (synchronizedLoci) refreshLocusOffsetScale();
  refreshClusterOffsetScale();
  return { changes, flippedLoci };
}

function updateGroups(groups) {
  const { domain, range } = getGroupScaleValues(groups);
  const uids = groups.map((group) => group.uid);
  scales.group.domain(domain).range(range);
  scales.name.domain(uids).range(groups.map((group) => group.label));
  const colours = quantize(interpolateRainbow, groups.length + 1);
  groups.forEach((group, index) => {
    if (group.colour) colours[index] = group.colour;
    else group.colour = colours[index];
  });
  scales.colour.domain(uids).range(colours);
}

function rescaleRanges(oldX) {
  for (const [uid, offset] of chartState.clusterOffsets) {
    setClusterOffset(chartState, uid, scales.x(oldX.invert(offset)));
  }
  for (const [uid, offset] of chartState.locusOffsets) {
    setLocusOffset(chartState, uid, scales.x(oldX.invert(offset)));
  }
  refreshClusterOffsetScale();
  refreshLocusOffsetScale();
}

function updateScales(data, { geometryOnly = false } = {}) {
  const oldX = scales.x.copy();
  scales.x.range([0, config.plot.scaleFactor]);
  // Reproject dependent ranges only when the x-scale range actually changes.
  // Repeating invert()/scale() on every redraw accumulates small
  // floating-point errors, causing static link paths to drift after flips.
  if (oldX.range().some((value, index) => value !== scales.x.range()[index])) {
    rescaleRanges(oldX);
  }

  scales.y.domain(clusterOrderForData(data));
  const body = config.gene.shape.tipHeight * 2 + config.gene.shape.bodyHeight;
  scales.y.range(data.clusters.map((cluster, index) => index * (config.cluster.spacing + body)));

  if (!geometryOnly) updateIdentityScale(data);

  scales.offset.domain(data.clusters.map((cluster) => cluster.uid));
  refreshClusterOffsetScale();
  const { domain, range } = getLocusScaleValues(data.clusters, {
    scaleX: scales.x,
    locusOffset: () => 0,
    locusState,
    spacing: config.locus.spacing,
  });
  // A producer such as clinker may supply an initial alignment as a locus
  // offset in sequence-coordinate units. Convert it through the active x
  // scale here, rather than making callers depend on plot.scaleFactor. An
  // existing chart/project state still wins, so data refreshes never undo a
  // user drag or restored project layout.
  const suppliedOffsets = new Map(
    data.clusters.flatMap((cluster) => cluster.loci)
      .filter((locus) => Number.isFinite(locus.offset))
      .map((locus) => [locus.uid, xDistance(scales.x, 0, locus.offset)])
  );
  initializeLocusOffsets(chartState, domain.map((uid, index) => [
    uid,
    suppliedOffsets.get(uid) ?? range[index],
  ]));
  scales.locus.domain(domain);
  refreshLocusOffsetScale();
}

function reset() {
  chartIndex = chartState = currentScene = allowedLinkIds = renderedConfig = null;
  allowedLinks = allowedIndex = null;
  invalidateLinkFilter();
  allowedFilterRevision = -1;
  geneScaleMode = config.plot.scaleGenes;
  for (const scale of [scales.y, scales.group, scales.colour, scales.name, scales.offset, scales.locus]) {
    scale.domain([]).range([]);
  }
  scales.x.domain([1, 1001]).range([0, config.plot.scaleFactor]);
  scales.score.domain([0, 1]);
}

return {
  reset,
  setDisplayOrder(order) { displayOrder = order; },
  invalidateTextMetrics() { textMetricsRevision++; },
  applyEffects,
  config,
  get renderConfig() { return renderConfig(); },
  configure,
  validateConfiguration,
  installConfiguration,
  lookup,
  ids,
  locusTextForCluster,
  measureClusterLabel,
  setChartIndex,
  setChartState,
  // Project offsets are already expressed in the restored configuration scale.
  adoptConfiguredScale() { scales.x.range([0, config.plot.scaleFactor]); },
  scales,
  updateScales,
  getScene,
  updateScene,
  anchorGene,
};
}
