import { layoutClusterLabels } from "./clusterLabels.mjs";
import { includeBounds } from "./bounds.mjs";
import {
  getGeneLabelLayout,
  getGenePolygonCoordinates,
} from "../genes/layout.mjs";
import {
  clusterPairKey,
  endpointGeneId,
  endpointLocus,
  projectLinkEndpoint,
  orderLinkAnchors,
  getLinkLabelPosition,
} from "../links/layout.mjs";
import { createSpatialIndex, patchSpatialIndex } from "./spatialIndex.mjs";
import { patchLinkRecords, LazyLinkRecords, UndrawableLinkLayout } from "./linkRecords.mjs";
import { locusContentBounds } from "../loci/layout.mjs";
import { arrangeTrimIndicators, createTrimIndicators, resolveTrimIndicatorStyle } from "../loci/trimIndicators.mjs";
import { layoutAnnotationPanels, annotationFigureBounds, annotationChromeRightEdge, legendTopExtent, legendContentBounds } from "../annotations/model.mjs";

function worldPolygon(points, x, y) {
  return points.map((point, index) => point + (index % 2 === 0 ? x : y));
}

function boundsFromPoints(points) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let index = 0; index < points.length; index += 2) {
    minX = Math.min(minX, points[index]);
    maxX = Math.max(maxX, points[index]);
    minY = Math.min(minY, points[index + 1]);
    maxY = Math.max(maxY, points[index + 1]);
  }
  return { minX, maxX, minY, maxY };
}

function boundsFromLinkAnchors(anchors) {
  if (!anchors) return null;
  const [ax1, ax2, ay, bx1, bx2, by] = anchors;
  return {
    minX: Math.min(ax1, ax2, bx1, bx2),
    maxX: Math.max(ax1, ax2, bx1, bx2),
    minY: Math.min(ay, by),
    maxY: Math.max(ay, by),
  };
}

function boundsFromRegions(regions) {
  if (!regions.length) return null;
  return {
    minX: Math.min(...regions.map((region) => region.x)),
    maxX: Math.max(...regions.map((region) => region.x + region.width)),
    minY: Math.min(...regions.map((region) => region.y)),
    maxY: Math.max(...regions.map((region) => region.y + region.height)),
  };
}

function formatKilobases(basePairs) {
  return `${+(basePairs / 1000).toFixed(1)}kb`;
}

function legendPositionForBounds(bounds, legend) {
  if (legend.placement === "bottom") {
    return {
      // Lower chrome shares the fixed chart baseline. Unlike a right-side
      // legend it must not slide horizontally when a locus is dragged.
      x: 0,
      y: bounds.maxY + legend.bottomOffset + legend.marginTop,
    };
  }
  return { x: bounds.maxX + legend.marginLeft, y: 0 };
}

function extendBounds(bounds, minX, maxX, minY, maxY) {
  return includeBounds(bounds, { minX, maxX, minY, maxY });
}

/** Measure rendered chrome content, preserving column spacing between entries. */
export function figureBoundsForChrome(bounds, chrome, measureText = null) {
  if (!bounds || !chrome) return bounds;
  let figureBounds = { ...bounds };
  const { legend, scaleBar, colourBar } = chrome;
  if (legend?.visible && legend.items.length) {
    const content = legendContentBounds(legend, measureText);
    figureBounds = extendBounds(figureBounds,
      legend.position.x + content.minX, legend.position.x + content.maxX,
      legend.position.y + content.minY, legend.position.y + content.maxY);
  }
  if (scaleBar?.visible) {
    figureBounds = extendBounds(
      figureBounds,
      scaleBar.position.x,
      scaleBar.position.x + scaleBar.length,
      scaleBar.position.y,
      scaleBar.position.y + scaleBar.height + scaleBar.fontSize + 5
    );
  }
  if (colourBar?.visible) {
    figureBounds = extendBounds(
      figureBounds,
      colourBar.position.x,
      colourBar.position.x + colourBar.width,
      colourBar.position.y,
      colourBar.position.y + colourBar.height + colourBar.fontSize + 5
    );
  }
  return figureBounds;
}

function buildChrome(bounds, genes, chrome, knownVisibleGroups = null) {
  if (!bounds || !chrome) return null;

  const visibleGroupIds = knownVisibleGroups || new Set();
  if (!knownVisibleGroups) for (const gene of genes.values()) {
    if (!gene.visible) continue;
    const groupUid = chrome.legend.groupForGene(gene.source.uid);
    if (groupUid !== null) visibleGroupIds.add(groupUid);
  }

  const groups = chrome.legend.groups.filter(
    (group) => !group.hidden && visibleGroupIds.has(group.uid)
  );
  const scaleBarLength = chrome.scaleBar.coordinateFor(chrome.scaleBar.basePair);
  const scaleBar = {
    textColour: chrome.scaleBar.textColour,
    visible: chrome.scaleBar.show,
    position: {
      x: chrome.scaleBar.x,
      y: bounds.maxY + chrome.scaleBar.marginTop,
    },
    length: scaleBarLength,
    basePair: chrome.scaleBar.basePair,
    height: chrome.scaleBar.height,
    middle: chrome.scaleBar.height / 2,
    label: formatKilobases(chrome.scaleBar.basePair),
    colour: chrome.scaleBar.colour,
    strokeWidth: chrome.scaleBar.strokeWidth,
    fontSize: chrome.scaleBar.fontSize,
    fontFamily: chrome.scaleBar.fontFamily,
  };

  const identityDomain = chrome.colourBar.domain || [0, 1];
  const colourBar = {
    textColour: chrome.colourBar.textColour,
    visible: chrome.colourBar.show && !chrome.link.groupColour && chrome.link.show,
    position: {
      x: chrome.colourBar.x,
      y: bounds.maxY + chrome.colourBar.marginTop,
    },
    width: chrome.colourBar.width,
    height: chrome.colourBar.height,
    fontSize: chrome.colourBar.fontSize,
    fontFamily: chrome.colourBar.fontFamily,
    startColour: chrome.colourBar.scoreColour(identityDomain[0]),
    endColour: chrome.colourBar.scoreColour(identityDomain[1]),
    label: "Identity (%)",
    startLabel: `${Math.round(identityDomain[0] * 100)}`,
    endLabel: `${Math.round(identityDomain[1] * 100)}`,
  };

  // Bottom legends share the lower chart edge with the scale and colour bars.
  // Stack them rather than letting the first legend entry cover those bars.
  const bottomOffset = Math.max(
    scaleBar.visible
      ? scaleBar.position.y - bounds.maxY + scaleBar.height + scaleBar.fontSize + 8
      : 0,
    colourBar.visible
      ? colourBar.position.y - bounds.maxY + colourBar.height + colourBar.fontSize + 8
      : 0
  );
  const columns = Math.min(
    groups.length || 1,
    Math.max(1, Math.floor(Number(chrome.legend.columns) || 1))
  );
  const columnWidth = Number(chrome.legend.columnWidth) || 160;
  const rows = Math.ceil(groups.length / columns);
  const fontSize = Number(chrome.legend.fontSize) || 14;
  const subtitleFontSize = Number(chrome.legend.subtitleFontSize) || Math.max(10, Math.round(fontSize * 0.72));
  const hasSubtitles = groups.some((group) => Boolean(group.subtitle));
  const entryHeight = hasSubtitles
    ? Math.max(Number(chrome.legend.entryHeight) || 18, fontSize + subtitleFontSize + 4)
    : Number(chrome.legend.entryHeight) || 18;
  const totalHeight = entryHeight * rows;
  const step = rows > 1 ? totalHeight / (rows - 0.5) : totalHeight;
  const baseRadius = step / 4, radius = baseRadius * (chrome.legend.symbolScale ?? 1);
  const borderWidth = chrome.legend.symbolBorderWidth ?? 0, borderPadding = borderWidth / 2;
  const symbolY = hasSubtitles ? entryHeight / 2 : baseRadius;
  const halfWidth = chrome.legend.symbol === "arrow" ? radius * 1.5 : radius;
  const symbolBounds = { minX: -halfWidth - borderPadding, maxX: halfWidth + borderPadding,
    minY: symbolY - radius - borderPadding, maxY: symbolY + radius + borderPadding };
  const symbol = chrome.legend.symbol === "square" ? { type: "polygon", bounds: symbolBounds,
    points: [-radius, symbolY - radius, radius, symbolY - radius, radius, symbolY + radius, -radius, symbolY + radius] }
    : chrome.legend.symbol === "arrow" ? { type: "polygon", bounds: symbolBounds,
      points: getGenePolygonCoordinates({ start: -halfWidth, end: halfWidth, strand: 1 }, {
        scaleX: (value) => value, shape: { bodyHeight: radius, tipHeight: radius / 2, tipLength: radius },
      }).map((value, i) => i % 2 ? value + symbolY - radius : value) }
    : { type: "circle", x: 0, y: symbolY, radius, bounds: symbolBounds };
  symbol.strokeWidth = borderWidth; symbol.stroke = chrome.legend.symbolBorderColour;
  const placement = chrome.legend.placement === "bottom" ? "bottom" : "right";
  const legend = {
    symbol,
    textColour: chrome.legend.textColour, subtitleColour: chrome.legend.subtitleColour,
    visible: chrome.legend.show,
    placement,
    columns,
    columnWidth,
    marginLeft: chrome.legend.marginLeft,
    marginTop: chrome.legend.marginTop,
    bottomOffset,
    position: legendPositionForBounds(bounds, {
      ...chrome.legend,
      placement,
      bottomOffset,
    }),
    entryHeight,
    fontSize,
    subtitleFontSize,
    hasSubtitles,
    fontFamily: chrome.legend.fontFamily,
    items: groups.map((group, index) => {
      const column = Math.floor(index / rows);
      const row = index % rows;
      return {
      uid: group.uid,
      source: group,
      label: group.label,
      colour: chrome.legend.colourForGroup(group.uid),
      x: column * columnWidth,
      y: row * step,
      textX: halfWidth + borderPadding + 6,
      textY: hasSubtitles ? entryHeight / 2 - subtitleFontSize * 0.42 : baseRadius + 1,
      ...(group.subtitle ? { subtitle: group.subtitle, subtitleY: entryHeight / 2 + fontSize * 0.48 } : {}),
      };
    }),
  };

  return { legend, scaleBar, colourBar };
}

function createLocusLayout(locus, clusterLayout, {
  scaleX,
  getLocusState,
  getGeneState,
  locusOffset,
  shape,
  geneMidpoint,
  clusterSpacing = 40,
}) {
  const state = { ...getLocusState(locus) };
  const localX = locusOffset(locus.uid);
  const start = scaleX(state.start);
  const end = scaleX(state.end);
  const worldX = clusterLayout.x + localX;
  const paddingY = Math.max(0, Math.min(10, clusterSpacing / 4));
  const height = shape.tipHeight * 2 + shape.bodyHeight;
  return {
    source: locus,
    cluster: clusterLayout.source,
    state,
    localX,
    x: worldX,
    y: clusterLayout.y,
    worldStart: worldX + start,
    worldEnd: worldX + end,
    bounds: {
      minX: worldX + start,
      maxX: worldX + end,
      minY: clusterLayout.y - paddingY,
      maxY: clusterLayout.y + height + paddingY,
    },
    track: {
      // The physical extent is unchanged by a flip, but retaining the
      // endpoint orientation lets renderers animate the bar collapsing
      // through its midpoint and growing out in the reversed direction.
      x1: state.flipped ? end : start,
      x2: state.flipped ? start : end,
      y: geneMidpoint,
    },
    hover: {
      x: start,
      y: -paddingY,
      width: end - start,
      height: height + paddingY * 2,
      leftHandleX: start - 8,
      rightHandleX: end,
    },
    trimIndicators: createTrimIndicators({ locus, state, getGeneState, scaleX, shape }),
    genes: [],
  };
}

function extendLocusBoundsForTrimIndicators(locus, trimIndicatorStyle) {
  const { fontSize } = resolveTrimIndicatorStyle(trimIndicatorStyle);
  const maxY = Math.max(
    locus.y + locus.hover.y + locus.hover.height,
    ...locus.trimIndicators.map((indicator) => locus.y + indicator.y + fontSize + 1)
  );
  locus.bounds = { ...locus.bounds, maxY };
  return locus;
}

function createGeneLayout(gene, locusLayout, { scaleX, getGeneState, shape, label }) {
  const display = { ...gene, ...getGeneState(gene) };
  const visible =
    display.start >= locusLayout.state.start && display.end <= locusLayout.state.end + 1;
  const localPolygon = getGenePolygonCoordinates(display, { scaleX, shape });
  const polygon = worldPolygon(localPolygon, locusLayout.x, locusLayout.y);
  return {
    source: gene,
    display,
    locus: locusLayout,
    visible,
    localPolygon,
    polygon,
    bounds: boundsFromPoints(polygon),
    label: getGeneLabelLayout(display, { scaleX, shape, label }),
  };
}

function createClusterLayout(cluster, options, loci) {
  const clusterLayout = { source: cluster, x: options.clusterOffset(cluster.uid),
    y: options.clusterPosition(cluster.uid), loci: [] };
  for (const locus of cluster.loci) {
    const locusLayout = createLocusLayout(locus, clusterLayout, options);
    loci.set(locus.uid, locusLayout);
    clusterLayout.loci.push(locusLayout);
  }
  return clusterLayout;
}

function populateClusterGenes(cluster, options, genes) {
  for (const locusLayout of cluster.loci) {
    for (const gene of locusLayout.source.genes) {
      const geneLayout = createGeneLayout(gene, locusLayout, options);
      genes.set(gene.uid, geneLayout);
      locusLayout.genes.push(geneLayout);
    }
  }
}

function* linkSourcesForPair(left, right, linksByClusterPair, linkById) {
  const key = clusterPairKey(left, right);
  if (linksByClusterPair.records) {
    for (const source of linksByClusterPair.records(key)) yield [linkById.order(source.uid), source];
  } else for (const uid of linksByClusterPair.get(key) || []) {
    const source = linkById.get(uid);
    if (source) yield [linkById.order(uid), source];
  }
}

function* adjacentLinkSources(clusterOrder, linksByClusterPair, linkById, selected = null) {
  for (let i = 1; i < clusterOrder.length; i++) {
    if (selected && (!selected.has(clusterOrder[i-1]) || !selected.has(clusterOrder[i]))) continue;
    yield* linkSourcesForPair(clusterOrder[i - 1], clusterOrder[i], linksByClusterPair, linkById);
  }
}

function createLinkLayout(source, order, {
  genes, loci, areClustersAdjacent, scaleX, scaleGenes = true, link, linkVisible = () => true,
}) {
  const query = projectLinkEndpoint(source.query, { genes, loci, scaleX, scaleGenes });
  const target = projectLinkEndpoint(source.target, { genes, loci, scaleX, scaleGenes });
  const allowed = linkVisible(source);
  if (!query || !target || !areClustersAdjacent(query.locus.cluster.uid, target.locus.cluster.uid)) {
    return new UndrawableLinkLayout(source, order, allowed);
  }
  const targetAnchors = source.orientation === -1 && (source.query.kind === "span" || source.target.kind === "span")
    ? [target.anchors[1], target.anchors[0], target.anchors[2]] : target.anchors;
  const anchors = orderLinkAnchors(query.anchors, targetAnchors);
  return {
    source,
    order,
    // Renderer policy (group membership, best-only reduction, hidden links)
    // is resolved once by the runtime. Keeping it on the retained record lets
    // all renderers, including dynamic cluster-drag previews, agree on it.
    allowed,
    anchors,
    bounds: boundsFromLinkAnchors(anchors),
    labelPosition: anchors ? getLinkLabelPosition(anchors, link.labelPosition) : null,
    visible:
      Boolean(anchors) &&
      allowed &&
      !source.hidden &&
      source.identity >= link.threshold &&
      query?.visible &&
      target?.visible,
  };
}

function createLocusHitRegions(locus) {
  const { source, worldStart, worldEnd, y, hover } = locus;
  const move = {
    type: "rect",
    action: "move-locus",
    locusUid: source.uid,
    x: worldStart,
    y: y + hover.y,
    width: worldEnd - worldStart,
    height: hover.height,
  };
  const trimLeft = {
    type: "rect",
    action: "trim-locus-left",
    locusUid: source.uid,
    x: worldStart + hover.leftHandleX - hover.x,
    y: y + hover.y,
    width: hover.x - hover.leftHandleX,
    height: hover.height,
  };
  const trimRight = {
    type: "rect",
    action: "trim-locus-right",
    locusUid: source.uid,
    x: worldEnd,
    y: y + hover.y,
    width: 8,
    height: hover.height,
  };
  return { move, trimLeft, trimRight };
}

function createGeneHitRegion(gene) {
  if (!gene.visible) return null;
  return {
    type: "polygon",
    action: "gene",
    geneUid: gene.source.uid,
    points: gene.polygon,
  };
}

function buildHitRegions(loci, genes) {
  const locusRegions = new Map();
  const geneRegions = new Map();

  for (const locus of loci.values()) {
    const regions = createLocusHitRegions(locus);
    locusRegions.set(locus.source.uid, regions);
  }

  for (const gene of genes.values()) {
    const region = createGeneHitRegion(gene);
    if (!region) continue;
    geneRegions.set(gene.source.uid, region);
  }

  return { loci: locusRegions, genes: geneRegions };
}

function adjacencyForOrder(order, fallback) {
  if (!order) return fallback;
  const positions = new Map(order.map((uid, index) => [uid, index]));
  return (one, two) => Math.abs(positions.get(one) - positions.get(two)) === 1;
}

/**
 * Derive renderer-neutral, world-space geometry from chart data and state.
 * The returned records contain no DOM selections and can be consumed by SVG,
 * Canvas, or an SVG export renderer.
 */
export function buildScene(
  data,
  {
    scaleX,
    scaleGenes = true,
    scaleY,
    clusterPosition = scaleY,
    clusterOffset,
    locusOffset,
    getLocusState,
    getGeneState,
    areClustersAdjacent,
    clusterOrder = null,
    clusterSpacing,
    shape,
    label,
    link,
    linkVisible = () => true,
    linkIndexes = null,
    clusterLabel = () => "",
    alignLabels = true,
    labelAlignment = "right",
    clusterLabelWidth = () => 0,
    trimIndicatorStyle = {},
    chrome = null,
    fontFamily = "sans-serif",
    measureText = null,
    textMetricsRevision = 0,
    annotationsEnabled = false,
    tree = null,
    theme = null,
    initialVisibleClusters = null,
  }
) {
  const clusters = new Map();
  const loci = new Map();
  const genes = new Map();
  const geometryLinks = new Map();
  const linksByClusterPair = linkIndexes?.linksByClusterPair || new Map();
  const linksByGene = linkIndexes?.linksByGeneId || new Map();
  const linksByLocus = linkIndexes?.linksByLocusId || new Map();
  areClustersAdjacent = adjacencyForOrder(clusterOrder, areClustersAdjacent);
  const geneMidpoint = shape.tipHeight + shape.bodyHeight / 2;
  const rowOptions = { scaleX, getLocusState, getGeneState, locusOffset, shape, label,
    geneMidpoint, clusterSpacing, clusterOffset, clusterPosition };
  for (const cluster of data.clusters) {
    const clusterLayout = createClusterLayout(cluster, rowOptions, loci);
    if (!initialVisibleClusters || initialVisibleClusters.has(cluster.uid)) populateClusterGenes(clusterLayout, rowOptions, genes);
    clusters.set(cluster.uid, clusterLayout);
  }

  const arrangedTrimIndicators = arrangeTrimIndicators(loci.values(), new Map(), trimIndicatorStyle);
  for (const locus of loci.values()) {
    locus.rawTrimIndicators = locus.trimIndicators;
    locus.trimIndicators = arrangedTrimIndicators.get(locus.source.uid) || [];
    extendLocusBoundsForTrimIndicators(locus, trimIndicatorStyle);
  }
  const bounds = sceneBounds(loci, { shape, trimIndicatorStyle });
  for (const cluster of clusters.values()) {
    cluster.bounds = boundsForLoci(cluster.loci);
  }
  for (const [uid, info] of clusterInfos(clusters, bounds, { alignLabels, clusterLabel, labelAlignment, clusterLabelWidth })) {
    clusters.get(uid).info = info;
  }

  const lazyLinks = Boolean(clusterOrder && linkIndexes?.linksByClusterPair && linkIndexes?.linkById?.order);
  const sources = lazyLinks
    ? adjacentLinkSources(clusterOrder, linksByClusterPair, linkIndexes.linkById, initialVisibleClusters) : data.links.entries();
  for (const [order, source] of sources) {
    const linkLayout = createLinkLayout(source, order, {
      genes, loci, areClustersAdjacent, scaleX, scaleGenes, link, linkVisible,
    });
    geometryLinks.set(source.uid, linkLayout);
    if (!linkIndexes?.linksByGeneId) for (const uid of new Set([endpointGeneId(source.query), endpointGeneId(source.target)])) {
      if (uid === undefined) continue;
      if (!linksByGene.has(uid)) linksByGene.set(uid, []);
      linksByGene.get(uid).push(source);
    }
    if (!linkIndexes?.linksByLocusId) for (const endpoint of [source.query, source.target]) {
      if (endpoint.kind !== "span") continue;
      const links = linksByLocus.get(endpoint.locusId) || [];
      if (links.at(-1) !== source) links.push(source);
      linksByLocus.set(endpoint.locusId, links);
    }
    if (!linkIndexes?.linksByClusterPair) {
      const query = endpointLocus(source.query, { genes, loci });
      const target = endpointLocus(source.target, { genes, loci });
      if (query && target) {
        const key = clusterPairKey(query.cluster.uid, target.cluster.uid);
        const pairLinks = linksByClusterPair.get(key) || [];
        pairLinks.push(source.uid);
        linksByClusterPair.set(key, pairLinks);
      }
    }
  }
  const links = lazyLinks ? new LazyLinkRecords(linkIndexes.linkById, geometryLinks, linkVisible) : geometryLinks;

  const geneOrder = new Map(); let geneRank = 0;
  if (initialVisibleClusters) for (const cluster of data.clusters) for(const locus of cluster.loci) for(const gene of locus.genes) geneOrder.set(gene.uid,geneRank++);
  const hitRegions = buildHitRegions(loci, genes);
  let knownVisibleGroups = null;
  if (initialVisibleClusters && chrome) {
    knownVisibleGroups = new Set();
    for (const cluster of data.clusters) for (const locus of cluster.loci) {
      const state = getLocusState(locus);
      for (const gene of locus.genes) {
        const display = getGeneState(gene);
        if (display.start < state.start || display.end > state.end + 1) continue;
        const uid = chrome.legend.groupForGene(gene.uid); if (uid !== null) knownVisibleGroups.add(uid);
      }
    }
  }
  const chromeLayout = buildChrome(bounds, genes, chrome, knownVisibleGroups);
  const annotations = projectSceneAnnotations(data.annotationPanels, clusters, bounds, chromeLayout,
    { annotationsEnabled, fontFamily, rowOffset: geneMidpoint, measureText, textMetricsRevision, theme, tree });
  const scene = {
    clusters,
    loci,
    genes,
    links,
    linksByClusterPair,
    linksByGene,
    linksByLocus,
    clusterOrder: clusterOrder ? [...clusterOrder] : null,
    bounds,
    ...annotations,
    index: {
      genes: createSpatialIndex([...genes].map(([uid, gene]) => [uid, gene.bounds, geneOrder.get(uid)]), { sparseOrder: Boolean(initialVisibleClusters) }),
      loci: createSpatialIndex([...loci].map(([uid, locus]) => [uid, locus.bounds])),
      links: createSpatialIndex((function* () {
        for (const [uid, link] of geometryLinks) yield [uid, link.bounds, link.order];
      })(), { sparseOrder: true }),
      hitLoci: createSpatialIndex(
        [...hitRegions.loci].map(([uid, regions]) => [
          uid,
          boundsFromRegions([regions.move, regions.trimLeft, regions.trimRight]),
        ])
      ),
    },
    hitRegions,
    chrome: chromeLayout,
  };
  if (initialVisibleClusters && lazyLinks) {
    scene.initialVisibleClusters = new Set(initialVisibleClusters);
    scene.geometryRevision = 0; scene.geometryDeltas = []; scene.geneOrder = geneOrder;
    scene.rowProjection = { ...rowOptions, areClustersAdjacent, scaleGenes, link, linkVisible, linkIndexes };
    scene.ensureRows = ensureSceneRows;
  }
  return scene;
}

function ensureSceneRows(ids) {
  const scene = this;
  const options = scene.rowProjection;
  const order = scene.clusterOrder;
  const added = [...ids].filter((id) => !scene.initialVisibleClusters.has(id) && scene.clusters.has(id));
  if (!added.length) return 0;
  const rank = new Map(order.map((uid, index) => [uid, index]));

  // Copy touched row records so previously published scenes retain their geometry.
  scene.clusters = new Map(scene.clusters);
  scene.loci = new Map(scene.loci);
  scene.genes = new Map(scene.genes);
  scene.hitRegions = { ...scene.hitRegions, genes: new Map(scene.hitRegions.genes) };
  scene.index = { ...scene.index };
  scene.initialVisibleClusters = new Set(scene.initialVisibleClusters);
  const newGenes = [], newLinks = new Map();
  for (const id of added) {
    const previous = scene.clusters.get(id);
    const row = { ...previous, loci: [] };
    scene.clusters.set(id, row);
    for (const oldLocus of previous.loci) {
      const locus = { ...oldLocus, genes: [] };
      scene.loci.set(locus.source.uid, locus);
      row.loci.push(locus);
      for (const source of locus.source.genes) {
        const existing = scene.genes.get(source.uid);
        const gene = existing ? { ...existing, locus } : createGeneLayout(source, locus, options);
        locus.genes.push(gene);
        scene.genes.set(source.uid, gene);
        newGenes.push(gene);
      }
    }
    scene.initialVisibleClusters.add(id);
  }
  const pairs = new Set();
  for (const id of added) {
    const index = rank.get(id);
    if (index > 0) pairs.add(index);
    if (index + 1 < order.length) pairs.add(index + 1);
  }
  for (const index of pairs) {
    const left = order[index - 1], right = order[index];
    if (!scene.initialVisibleClusters.has(left) || !scene.initialVisibleClusters.has(right)) continue;
    for (const [linkOrder, source] of linkSourcesForPair(left, right, scene.linksByClusterPair, options.linkIndexes.linkById)) {
      newLinks.set(source.uid, createLinkLayout(source, linkOrder, { ...options, genes: scene.genes, loci: scene.loci }));
    }
  }
  scene.links = patchLinkRecords(scene.links, newLinks);
  scene.index.genes = patchSpatialIndex(scene.index.genes, newGenes.map((gene) =>
    [gene.source.uid, gene.bounds, scene.geneOrder.get(gene.source.uid)]));
  scene.index.links = patchSpatialIndex(scene.index.links, [...newLinks.values()].map((link) =>
    [link.source.uid, link.bounds, link.order]));
  for (const gene of newGenes) {
    const hit = createGeneHitRegion(gene);
    if (hit) scene.hitRegions.genes.set(gene.source.uid, hit);
  }
  scene.geometryRevision++;
  scene.geometryDeltas = [...scene.geometryDeltas, {
    revision: scene.geometryRevision,
    genes: newGenes.map((gene) => gene.source.uid),
    links: [...newLinks.keys()],
  }].slice(-32);
  return added.length;
}

function translateBounds(bounds, x, y = 0) {
  if (!bounds) return bounds;
  return {
    minX: bounds.minX + x, maxX: bounds.maxX + x,
    minY: bounds.minY + y, maxY: bounds.maxY + y,
  };
}

function boundsForLoci(loci) {
  let bounds = null;
  for (const locus of loci) bounds = includeBounds(bounds, locus.bounds);
  return bounds;
}

function sceneBounds(loci, options) {
  let bounds = null;
  for (const locus of loci.values()) {
    const next = locusContentBounds(locus, options);
    bounds = includeBounds(bounds, next);
  }
  return bounds;
}

function clusterInfos(clusters, bounds, { alignLabels = true, clusterLabel = () => "",
  labelAlignment = "right", clusterLabelWidth = () => 0 }) {
  return layoutClusterLabels(clusters.values(), { alignLabels, labelAlignment, contentStart: bounds?.minX,
    textFor: (cluster) => clusterLabel(cluster.source),
    widthFor: (cluster, text) => clusterLabelWidth(cluster.source, text) });
}

function updateSpatialIndex(index, changedEntries, entriesForRebuild) {
  // Dense changes (e.g. a large reorder) are cheaper to rebuild than to patch
  // cell by cell. Construct the complete entry list only on that path.
  return changedEntries.length > (index?.boundsById.size || 0) / 4
    ? createSpatialIndex(entriesForRebuild(), { cellWidth: index?.cellWidth, cellHeight: index?.cellHeight,
      sparseOrder: index?.sparseOrder })
    : patchSpatialIndex(index, changedEntries);
}

function repositionChrome(chrome, bounds, previousBounds) {
  if (!chrome || !bounds) return null;
  const dy = bounds.maxY - previousBounds.maxY;
  return {
    ...chrome,
    legend: { ...chrome.legend, position: legendPositionForBounds(bounds, chrome.legend) },
    scaleBar: { ...chrome.scaleBar, position: {
      ...chrome.scaleBar.position, y: chrome.scaleBar.position.y + dy,
    } },
    colourBar: { ...chrome.colourBar, position: {
      ...chrome.colourBar.position, y: chrome.colourBar.position.y + dy,
    } },
  };
}

const emptyAnnotationPanels = Object.freeze([]);

// Data/configuration builds project cells; geometry-only commits retain them.
// This is the single placement path for both kinds of scene update.
function projectSceneAnnotations(definitions, clusters, bounds, chrome, options, previous = null) {
  const annotationPanelData = options.annotationsEnabled ? definitions : undefined;
  const visible = annotationPanelData?.some((panel) => panel.show !== false);
  const annotationChromeRight = visible ? annotationChromeRightEdge(chrome, options.measureText) : -Infinity;
  const annotationAnchorX = Math.max(bounds?.maxX ?? 0, annotationChromeRight);
  let annotationPanels = emptyAnnotationPanels;
  if (visible) {
    // One reuse policy handles geometry commits, presentation and font changes.
    annotationPanels = layoutAnnotationPanels(annotationPanelData, clusters, bounds,
      { ...options, anchorX: annotationAnchorX, previousPanels: previous?.annotationPanels });
  }
  const annotationBounds = annotationFigureBounds(bounds, annotationPanels, clusters);
  placeLegendAfterAnnotations(chrome, annotationPanels, annotationBounds, options.measureText);
  return { annotationPanelData, annotationPanels, annotationAnchorX, annotationChromeRight,
    figureBounds: figureBoundsForChrome(annotationBounds, chrome, options.measureText) };
}

/** Tree and annotation edits retain biological geometry and spatial indexes. */
export function patchPresentationScene(scene, definitions, options, { refreshClusterLabels = false } = {}) {
  let clusters = scene.clusters;
  if (refreshClusterLabels) {
    clusters = new Map(scene.clusters);
    for (const [uid, info] of clusterInfos(clusters, scene.bounds, options)) {
      clusters.set(uid, { ...clusters.get(uid), info });
    }
  }
  const chrome = repositionChrome(scene.chrome, scene.bounds, scene.bounds);
  return { ...scene, clusters, chrome,
    ...projectSceneAnnotations(definitions, clusters, scene.bounds, chrome,
      { ...options, rowOffset: options.shape.tipHeight + options.shape.bodyHeight / 2 }, scene),
    changes: { presentationOnly: true, clusterLabels: refreshClusterLabels } };
}

function placeLegendAfterAnnotations(chrome, panels, annotationBounds, measureText) {
  const legend = chrome?.legend;
  if (!legend || !annotationBounds) return;
  if (legend.placement === "right" && panels.length) {
    const right = Math.max(...panels.map((panel) => panel.x + panel.horizontalBounds.maxX));
    legend.position = { ...legend.position, x: right + legend.marginLeft };
  } else if (legend.placement === "bottom") {
    // Stack below keys and axes as well as scale bars, independently of width.
    legend.position = { ...legend.position,
      y: Math.max(legend.position.y, annotationBounds.maxY + legend.marginTop) - legendTopExtent(legend, measureText) };
  }
}

/**
 * Commit geometry edits to an existing renderer-neutral scene. IDs and data
 * membership must be unchanged; use buildScene for data/configuration changes.
 * Explicit loci cover flips/trims, clusters cover translations/reorders, and
 * the caller supplies current authoritative state/scales rather than deltas.
 * Unchanged records are shared. All changed links, bounds, labels, chrome and
 * hit indexes are finalized once, including for batch edits.
 */
export function patchScene(scene, { loci: locusIds = [], clusters: clusterIds = [] } = {}, options) {
  if (!scene) return scene;
  options = { ...options, areClustersAdjacent: adjacencyForOrder(options.clusterOrder, options.areClustersAdjacent) };
  const {
    scaleX, shape, label, getGeneState, getLocusState, locusOffset,
    clusterOffset = (uid) => scene.clusters.get(uid).x,
    clusterPosition = (uid) => scene.clusters.get(uid).y,
    trimIndicatorStyle = {},
  } = options;
  const requestedLoci = new Set(locusIds);
  const requestedClusters = new Set(clusterIds);
  for (const uid of requestedClusters) {
    for (const locus of scene.clusters.get(uid)?.loci || []) requestedLoci.add(locus.source.uid);
  }
  for (const uid of requestedLoci) {
    const locus = scene.loci.get(uid);
    if (locus) requestedClusters.add(locus.cluster.uid);
  }
  if (!requestedLoci.size) return scene;

  const clusters = new Map(scene.clusters);
  const loci = new Map(scene.loci);
  const genes = new Map(scene.genes);
  const changedLoci = new Set();
  const changedGenes = new Set();
  let visibilityChanged = false;
  const geneMidpoint = shape.tipHeight + shape.bodyHeight / 2;
  for (const uid of requestedClusters) {
    const previous = clusters.get(uid);
    if (previous) clusters.set(uid, {
      ...previous, x: clusterOffset(uid), y: clusterPosition(uid), loci: [...previous.loci],
    });
  }
  for (const uid of requestedLoci) {
    const previous = scene.loci.get(uid);
    if (!previous) continue;
    const cluster = clusters.get(previous.cluster.uid);
    const state = getLocusState(previous.source);
    const localX = locusOffset(uid);
    const dx = cluster.x + localX - previous.x, dy = cluster.y - previous.y;
    const translated = state.start === previous.state.start && state.end === previous.state.end &&
      state.flipped === previous.state.flipped;
    const locus = translated ? {
      ...previous, state: { ...state }, localX, x: previous.x + dx, y: previous.y + dy,
      worldStart: previous.worldStart + dx, worldEnd: previous.worldEnd + dx,
      bounds: translateBounds(previous.bounds, dx, dy),
      genes: [],
      trimIndicators: previous.rawTrimIndicators || previous.trimIndicators,
    } : createLocusLayout(previous.source, cluster, { ...options, geneMidpoint });
    locus.rawTrimIndicators = locus.trimIndicators;
    // An unmaterialized row retains its updated locus state, but does not
    // acquire gene geometry until it is needed in the viewport.
    const sources = scene.initialVisibleClusters && !scene.initialVisibleClusters.has(cluster.source.uid)
      ? [] : locus.source.genes;
    for (const source of sources) {
      const previousGene = scene.genes.get(source.uid);
      const gene = translated && previousGene ? {
        ...previousGene, locus,
        polygon: worldPolygon(previousGene.polygon, dx, dy),
        bounds: translateBounds(previousGene.bounds, dx, dy),
      } : createGeneLayout(source, locus, { scaleX, getGeneState, shape, label });
      if (gene.visible !== previousGene?.visible) visibilityChanged = true;
      genes.set(source.uid, gene);
      locus.genes.push(gene);
      changedGenes.add(source.uid);
    }
    loci.set(uid, locus);
    changedLoci.add(uid);
  }

  // Moving a trimmed locus can also change a neighbour's indicator placement.
  // Reflow the small indicator set from its original local rows, retaining all
  // other locus/gene geometry when only an indicator row changes.
  const rawIndicators = new Map([...loci].map(([uid, locus]) =>
    [uid, locus.rawTrimIndicators || locus.trimIndicators]
  ));
  const arranged = arrangeTrimIndicators(loci.values(), rawIndicators, trimIndicatorStyle);
  for (const [uid, previous] of loci) {
    const indicators = arranged.get(uid) || [];
    if (!changedLoci.has(uid) && JSON.stringify(indicators) === JSON.stringify(previous.trimIndicators)) continue;
    const locus = changedLoci.has(uid) ? previous : { ...previous, genes: [] };
    locus.rawTrimIndicators = rawIndicators.get(uid);
    locus.trimIndicators = indicators;
    extendLocusBoundsForTrimIndicators(locus, trimIndicatorStyle);
    if (!changedLoci.has(uid)) {
      for (const previousGene of previous.genes) {
        const gene = { ...previousGene, locus };
        genes.set(gene.source.uid, gene);
        locus.genes.push(gene);
      }
      loci.set(uid, locus);
      requestedClusters.add(locus.cluster.uid);
      const cluster = clusters.get(locus.cluster.uid);
      if (cluster === scene.clusters.get(locus.cluster.uid)) clusters.set(locus.cluster.uid, { ...cluster });
    }
    changedLoci.add(uid);
  }
  for (const uid of requestedClusters) {
    const cluster = clusters.get(uid);
    if (!cluster) continue;
    cluster.loci = cluster.loci.map((locus) => loci.get(locus.source.uid));
    cluster.bounds = boundsForLoci(cluster.loci);
  }
  const bounds = sceneBounds(loci, options);
  for (const [uid, info] of clusterInfos(clusters, bounds, options)) {
    const cluster = clusters.get(uid);
    if (info.x !== cluster.info.x || info.locusText !== cluster.info.locusText ||
        info.width !== cluster.info.width || info.anchor !== cluster.info.anchor) {
      clusters.set(uid, { ...cluster, info });
    }
  }

  const sources = new Map();
  const nextOrder = options.clusterOrder;
  if (scene.clusterOrder && nextOrder && scene.linksByClusterPair) {
    // Only old or new adjacent pairs need committed scene geometry. GPU
    // updates collect their own nonadjacent incident links for later previews.
    const pairs = new Set();
    for (const order of [scene.clusterOrder, nextOrder]) {
      const positions = new Map(order.map((uid, i) => [uid, i]));
      for (const uid of requestedClusters) {
        const position = positions.get(uid);
        if (position === undefined) continue;
        for (const neighbour of [order[position - 1], order[position + 1]]) {
          if (neighbour !== undefined && (!scene.initialVisibleClusters ||
              scene.initialVisibleClusters.has(uid) && scene.initialVisibleClusters.has(neighbour))) {
            pairs.add(clusterPairKey(uid, neighbour));
          }
        }
      }
    }
    for (const pair of pairs) for (const uid of scene.linksByClusterPair.get(pair) || []) {
      const source = scene.links.get(uid)?.source;
      if (source) sources.set(uid, source);
    }
  } else {
    // Compact external scenes may not supply a pair index or row order.
    for (const uid of changedGenes) {
      for (const source of scene.linksByGene.get(uid) || []) sources.set(source.uid, source);
    }
    for (const uid of changedLoci) {
      for (const source of scene.linksByLocus?.get(uid) || []) sources.set(source.uid, source);
    }
  }
  const changedLinks = new Map();
  for (const source of sources.values()) {
    const previous = scene.links.get(source.uid);
    const query = endpointLocus(source.query, { genes, loci }), target = endpointLocus(source.target, { genes, loci });
    // A link without anchors stays unchanged when its rows are still not
    // adjacent; preview code computes its temporary anchors from the genes.
    if (previous && !previous.anchors && (!query || !target ||
        !options.areClustersAdjacent(query.cluster.uid, target.cluster.uid))) continue;
    if (previous) changedLinks.set(source.uid, createLinkLayout(source, previous.order, {
      ...options, genes, loci,
    }));
  }
  const links = patchLinkRecords(scene.links, changedLinks);
  const changedLinkBounds = [];
  for (const [uid, record] of changedLinks) {
    if (scene.links.get(uid)?.bounds || record.bounds) changedLinkBounds.push([uid, record.bounds, record.order]);
  }

  const locusRegions = new Map(scene.hitRegions.loci);
  const geneRegions = new Map(scene.hitRegions.genes);
  for (const uid of changedLoci) locusRegions.set(uid, createLocusHitRegions(loci.get(uid)));
  for (const uid of changedGenes) {
    const region = createGeneHitRegion(genes.get(uid));
    if (region) geneRegions.set(uid, region);
    else geneRegions.delete(uid);
  }
  const hitRegions = {
    loci: locusRegions, genes: geneRegions,
  };
  const entries = (records, ids, boundsFor = (record) => record.bounds) =>
    [...ids].map((uid) => [uid, boundsFor(records.get(uid))]);
  const hitBounds = (regions) => boundsFromRegions([regions.move, regions.trimLeft, regions.trimRight]);
  const chrome = visibilityChanged && options.chrome
    ? buildChrome(bounds, genes, options.chrome)
    : repositionChrome(scene.chrome, bounds, scene.bounds);
  const annotations = projectSceneAnnotations(scene.annotationPanelData, clusters, bounds, chrome,
    { ...options, rowOffset: geneMidpoint }, scene);
  return {
    ...scene, clusters, loci, genes, links, bounds, chrome, hitRegions, ...annotations,
    ...(scene.rowProjection ? { initialVisibleClusters: new Set(scene.initialVisibleClusters), rowProjection: { ...scene.rowProjection, ...options } } : {}),
    clusterOrder: nextOrder ? [...nextOrder] : scene.clusterOrder,
    changes: { loci: changedLoci, genes: changedGenes, links: new Set(sources.keys()), clusters: requestedClusters },
    index: {
      genes: updateSpatialIndex(scene.index.genes, [...changedGenes].map(uid=>[uid,genes.get(uid)?.bounds,scene.geneOrder?.get(uid)]), () => [...genes].map(([uid,gene])=>[uid,gene.bounds,scene.geneOrder?.get(uid)])),
      loci: updateSpatialIndex(scene.index.loci, entries(loci, changedLoci), () => entries(loci, loci.keys())),
      links: updateSpatialIndex(scene.index.links, changedLinkBounds,
        function* () {
          if (!scene.index.links.sparseOrder) {
            for (const [uid, record] of links) yield [uid, record.bounds, record.order];
            return;
          }
          // Sparse indexes only contain links with geometry. Rebuild from
          // their old IDs plus newly bounded links, rather than scanning the
          // complete retained link dataset after a dense row change.
          for (const uid of scene.index.links.boundsById.keys()) {
            const record = links.get(uid);
            if (record) yield [uid, record.bounds, record.order];
          }
          for (const [uid, bounds, order] of changedLinkBounds) {
            if (!scene.index.links.boundsById.has(uid)) yield [uid, bounds, order];
          }
        }),
      hitLoci: updateSpatialIndex(scene.index.hitLoci, entries(locusRegions, changedLoci, hitBounds),
        () => entries(locusRegions, locusRegions.keys(), hitBounds)),
    },
  };
}
