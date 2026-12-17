import { treeClusterOrder } from "../tree/model.mjs";

function removeMissing(records, allowed) {
  for (const uid of records.keys()) if (!allowed.has(uid)) records.delete(uid);
}

function flipGeneState(state, length) {
  [state.start, state.end] = [length - state.end, length - state.start];
  if (state.strand !== 0) state.strand = -state.strand;
}

function biologicalGeneState(locus, gene, flipped) {
  const bio = gene.bio || gene, origin = (locus.bio || locus).start;
  const state = { start: bio.start - origin, end: bio.end - origin, strand: bio.strand };
  if (flipped) flipGeneState(state, locus.end - locus.start);
  return state;
}

function reconcileLocusTrims(state, locus, genes) {
  if (!state.trimLeft && !state.trimRight) return state;
  const byId = new Map(locus.genes.map((gene) => [gene.uid, gene]));
  const missingLeft = state.trimLeft && !byId.has(state.trimLeft.uid);
  const missingRight = state.trimRight && !byId.has(state.trimRight.uid);
  let left = null, right = null;
  if (missingLeft || missingRight) for (const gene of locus.genes) {
    const display = genes.get(gene.uid);
    if (display.start < state.start || display.end > state.end) continue;
    if (!left || display.start < genes.get(left.uid).start) left = gene;
    if (!right || display.end > genes.get(right.uid).end) right = gene;
  }
  return { ...state,
    trimLeft: missingLeft ? left : byId.get(state.trimLeft?.uid) || null,
    trimRight: missingRight ? right : byId.get(state.trimRight?.uid) || null,
  };
}

export function createChartState(data, previous = null) {
  const loci = new Map(previous?.loci);
  const genes = new Map(previous?.genes);
  const clusterOffsets = new Map(previous?.clusterOffsets);
  const locusOffsets = new Map(previous?.locusOffsets);
  const camera = previous?.camera || { x: 0, y: 0, k: 1 };
  const dragging = previous?.dragging || false;
  const preview = {
    clusterOrder: previous?.preview?.clusterOrder ? [...previous.preview.clusterOrder] : null,
    clusterPositions: new Map(previous?.preview?.clusterPositions),
    locusOffsets: new Map(previous?.preview?.locusOffsets),
    loci: new Map(previous?.preview?.loci),
  };
  const clusterIds = data.clusters.map((cluster) => cluster.uid);
  const clusterIdSet = new Set(clusterIds);
  const excludedClusters = new Set([...previous?.excludedClusters || []].filter((uid) => clusterIdSet.has(uid)));
  const excludedLoci = new Set([...previous?.excludedLoci || []]);
  const previousOrder = previous?.clusterOrder || [];
  const previousOrderSet = new Set(previousOrder);
  const clusterOrder = data.tree ? treeClusterOrder(data.tree) : [
    ...previousOrder.filter((uid) => clusterIdSet.has(uid)),
    ...clusterIds.filter((uid) => !previousOrderSet.has(uid)),
  ];
  if (preview.clusterOrder) {
    const previewOrderSet = new Set(preview.clusterOrder);
    preview.clusterOrder = [
      ...preview.clusterOrder.filter((uid) => clusterIdSet.has(uid)),
      ...clusterIds.filter((uid) => !previewOrderSet.has(uid)),
    ];
  }
  const locusIds = new Set();
  const geneKeys = new Set();
  for (const cluster of data.clusters) {
    if (!clusterOffsets.has(cluster.uid)) clusterOffsets.set(cluster.uid, 0);
    for (const locus of cluster.loci) {
      locusIds.add(locus.uid);
      if (!loci.has(locus.uid)) {
        loci.set(locus.uid, {
          start: locus.start,
          end: locus.end,
          flipped: false,
          trimLeft: null,
          trimRight: null,
        });
      }
      for (const gene of locus.genes) {
        const key = gene.uid;
        geneKeys.add(key);
        if (!genes.has(key)) {
          genes.set(key, biologicalGeneState(locus, gene, loci.get(locus.uid).flipped));
        }
      }
      loci.set(locus.uid, reconcileLocusTrims(loci.get(locus.uid), locus, genes));
    }
  }
  removeMissing(loci, locusIds);
  removeMissing(genes, geneKeys);
  removeMissing(clusterOffsets, clusterIdSet);
  removeMissing(locusOffsets, locusIds);
  removeMissing(preview.locusOffsets, locusIds);
  removeMissing(preview.clusterPositions, clusterIdSet);
  removeMissing(preview.loci, locusIds);
  for (const uid of excludedLoci) if (!locusIds.has(uid)) excludedLoci.delete(uid);
  for (const cluster of data.clusters) {
    if (cluster.loci.length && cluster.loci.every((locus) => excludedLoci.has(locus.uid))) excludedClusters.add(cluster.uid);
  }
  return { loci, genes, clusterOffsets, locusOffsets, clusterOrder, camera, dragging, preview, excludedClusters, excludedLoci, minimumGenes: previous?.minimumGenes ?? 0 };
}

export function isDragging(chartState) {
  return chartState.dragging;
}

export function setDragging(chartState, dragging) {
  chartState.dragging = dragging;
}

export function getClusterOrder(chartState) {
  return chartState.preview.clusterOrder || chartState.clusterOrder;
}

export function setPreviewClusterOrder(chartState, order) {
  chartState.preview.clusterOrder = [...order];
}

export function getClusterPosition(chartState, uid, fallback) {
  return chartState.preview.clusterPositions.get(uid) ?? fallback;
}

export function setPreviewClusterPosition(chartState, uid, position) {
  chartState.preview.clusterPositions.set(uid, position);
}

export function commitPreviewClusterOrder(chartState) {
  if (chartState.preview.clusterOrder) {
    const order = chartState.preview.clusterOrder;
    const included = new Set(order);
    chartState.clusterOrder = [...order, ...chartState.clusterOrder.filter((uid) => !included.has(uid))];
    chartState.preview.clusterOrder = null;
  }
  chartState.preview.clusterPositions.clear();
  return chartState.clusterOrder;
}

export function getClusterOffset(chartState, uid) {
  return chartState.clusterOffsets.get(uid) ?? 0;
}

export function setClusterOffset(chartState, uid, offset) {
  chartState.clusterOffsets.set(uid, offset);
}

export function getLocusOffset(chartState, uid) {
  return chartState.preview.locusOffsets.get(uid) ?? getCommittedLocusOffset(chartState, uid);
}

export function getCommittedLocusOffset(chartState, uid) {
  return chartState.locusOffsets.get(uid) ?? 0;
}

export function setLocusOffset(chartState, uid, offset) {
  chartState.locusOffsets.set(uid, offset);
}

export function setPreviewLocusOffset(chartState, uid, offset) {
  chartState.preview.locusOffsets.set(uid, offset);
}

export function commitPreviewLocusOffset(chartState, uid) {
  const offset = chartState.preview.locusOffsets.get(uid);
  if (offset !== undefined) {
    chartState.locusOffsets.set(uid, offset);
    chartState.preview.locusOffsets.delete(uid);
  }
  return getCommittedLocusOffset(chartState, uid);
}

export function initializeLocusOffsets(chartState, defaults) {
  for (const [uid, offset] of defaults) {
    if (!chartState.locusOffsets.has(uid)) chartState.locusOffsets.set(uid, offset);
  }
}

export function getCamera(chartState) {
  return chartState.camera;
}

export function setCamera(chartState, { x, y, k }) {
  chartState.camera = { x, y, k };
}

export function getLocusState(chartState, locus) {
  return chartState.preview.loci.get(locus.uid) || chartState.loci.get(locus.uid);
}

export function getGeneState(chartState, gene) {
  return chartState.genes.get(gene.uid);
}

export function restoreScaledLocusGenes(chartState, locus) {
  const { flipped } = getLocusState(chartState, locus);
  for (const gene of locus.genes) Object.assign(getGeneState(chartState, gene), biologicalGeneState(locus, gene, flipped));
}

export function getDisplayGenes(chartState, genes, { scaleGenes = true } = {}) {
  // Restored genes can have biological coordinates among already packed genes.
  const startFor = scaleGenes ? (gene) => getGeneState(chartState, gene).start : (gene) => (gene.bio || gene).start;
  const ordered = [...genes].sort((left, right) => startFor(left) - startFor(right));
  if (!scaleGenes && chartState.loci.get(genes[0]?.locusUid)?.flipped) ordered.reverse();
  return ordered;
}

export function formatLocusText(loci, chartState, hideCoordinates) {
  return loci
    .map((locus) => {
      let start;
      let end;

      const state = getLocusState(chartState, locus);
      if (locus.bio) {
        let startDiff = state.start - locus.start;
        let endDiff = locus.end - state.end;
        if (state.flipped) [startDiff, endDiff] = [endDiff, startDiff];
        start = locus.bio.start + startDiff + 1;
        end = locus.bio.end - endDiff;
      } else {
        start = state.start + 1;
        end = state.end;
      }

      if (state.flipped) [start, end] = [end, start];

      const reversed = state.flipped ? " (reversed)" : "";
      if (hideCoordinates || state.start == null || state.end == null)
        return `${locus.name}${reversed}`;
      return `${locus.name}${reversed}:${start.toFixed(0)}-${end.toFixed(0)}`;
    })
    .join(", ");
}

/**
 * Synchronize derived display coordinates after a trim, flip, or a change to
 * unscaled-gene mode. This is state work: it deliberately does not depend on
 * a renderer or a D3 scale.
 */
export function synchronizeLocusState(chartState, locus, scaleGenes) {
  let fullEnd = locus.end;
  if (!scaleGenes) {
    fullEnd = 0;
    for (const gene of getDisplayGenes(chartState, locus.genes, { scaleGenes: false })) {
      const state = getGeneState(chartState, gene);
      state.start = fullEnd;
      fullEnd += 1000;
      state.end = fullEnd;
    }
  }

  const state = getLocusState(chartState, locus);
  const oldStart = state.start;
  state.start = state.trimLeft
    ? getGeneState(chartState, state.trimLeft).start
    : 0;
  state.end = state.trimRight
    ? getGeneState(chartState, state.trimRight).end
    : fullEnd;

  return { oldStart };
}

function boundaryIndex(values, target, edge) {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (values[middle] < target) low = middle + 1;
    else high = middle;
  }
  if (edge === "left") return Math.min(low, values.length - 1);
  if (low === 0) return 0;
  if (low === values.length) return values.length - 1;
  return target - values[low - 1] <= values[low] - target ? low - 1 : low;
}

/**
 * Apply a trim at the display boundary under a resize handle. The left handle
 * rounds forward to a gene start; the right handle selects the nearest gene
 * end, matching the drawn gene geometry.
 * `coordinateFor` is supplied by the caller, keeping the state transition
 * independent of D3 scales and any particular renderer.
 */
export function trimLocus(chartState, locus, {
  edge,
  position,
  coordinateFor,
  scaleGenes,
}) {
  const state = getLocusState(chartState, locus);
  const genes = getDisplayGenes(chartState, locus.genes, { scaleGenes });

  if (edge === "left") {
    const visible = genes.filter(
      (gene) => getGeneState(chartState, gene).end <= state.end
    );
    const boundaries = [
      locus.start,
      ...visible.map((gene) => getGeneState(chartState, gene).start),
    ];
    const index = boundaryIndex(boundaries.map(coordinateFor), position, edge);
    state.start = boundaries[index];
    state.trimLeft = index === 0 ? null : visible[index - 1];
    return { state, coordinate: coordinateFor(state.start) };
  }

  if (edge === "right") {
    const visible = genes.filter(
      (gene) => getGeneState(chartState, gene).start >= state.start
    );
    const boundaries = [
      ...visible.map((gene) => getGeneState(chartState, gene).end),
      scaleGenes ? locus.end : state.end,
    ];
    const index = boundaryIndex(boundaries.map(coordinateFor), position, edge);
    state.end = boundaries[index];
    state.trimRight = visible[index] || null;
    return { state, coordinate: coordinateFor(state.end) };
  }

  throw new Error(`Unknown locus trim edge: ${edge}`);
}

/** Trim both flanks of a locus to its displayed outermost genes. */
export function trimLocusToGeneBounds(chartState, locus) {
  const state = chartState.loci.get(locus.uid);
  const genes = getDisplayGenes(chartState, locus.genes.filter((gene) => {
    const display = getGeneState(chartState, gene);
    return display.start >= state.start && display.end <= state.end;
  }));
  if (!genes.length) return false;
  const first = genes[0];
  const last = genes.reduce((rightmost, gene) =>
    getGeneState(chartState, gene).end > getGeneState(chartState, rightmost).end ? gene : rightmost);
  const start = getGeneState(chartState, first).start;
  const end = getGeneState(chartState, last).end;
  const changed =
    state.start !== start ||
    state.end !== end ||
    state.trimLeft !== first ||
    state.trimRight !== last;
  if (!changed) return false;
  Object.assign(state, { start, end, trimLeft: first, trimRight: last });
  return true;
}

/** Restore a locus's full extent without changing its orientation or offset. */
export function restoreLocusBounds(chartState, locus) {
  const state = chartState.loci.get(locus.uid);
  const changed =
    state.start !== locus.start ||
    state.end !== locus.end ||
    state.trimLeft !== null ||
    state.trimRight !== null;
  if (!changed) return false;
  Object.assign(state, {
    start: locus.start,
    end: locus.end,
    trimLeft: null,
    trimRight: null,
  });
  return true;
}

export function finalizeLocusTrim(chartState, locus) {
  const state = getLocusState(chartState, locus);
  if (state.end === locus.end) state.trimRight = null;
  if (state.start === locus.start) state.trimLeft = null;
}

export function previewLocusTrim(chartState, locus, options) {
  if (!chartState.preview.loci.has(locus.uid)) {
    chartState.preview.loci.set(locus.uid, { ...chartState.loci.get(locus.uid) });
  }
  return trimLocus(chartState, locus, options);
}

export function commitPreviewLocusState(chartState, locus) {
  const state = chartState.preview.loci.get(locus.uid);
  if (!state) return getLocusState(chartState, locus);
  chartState.loci.set(locus.uid, state);
  chartState.preview.loci.delete(locus.uid);
  return state;
}

/**
 * Align each represented cluster with an anchor gene. Coordinate projection is
 * injected by the controller, so this state transition remains independent of
 * D3 and of a particular renderer.
 */
export function anchorGeneGroup(chartState, {
  anchor,
  genes,
  locusForGene,
  coordinateForGene,
  matchCoordinateForGene = coordinateForGene,
  flipMismatchedLoci = false,
  onLocusFlipped = () => {},
}) {
  const anchorsByCluster = new Map();
  const anchorState = getGeneState(chartState, anchor);
  for (const gene of genes) {
    const clusterGenes = anchorsByCluster.get(gene.clusterUid) || [];
    clusterGenes.push(gene); anchorsByCluster.set(gene.clusterUid, clusterGenes);
  }
  const target = coordinateForGene(anchor), matchTarget = matchCoordinateForGene(anchor);
  const matches = [];
  for (const [clusterUid, clusterGenes] of anchorsByCluster) {
    if (clusterGenes.some((gene) => gene.uid === anchor.uid)) continue;
    const closest = clusterGenes.reduce((best, gene) =>
      Math.abs(matchCoordinateForGene(gene) - matchTarget) < Math.abs(matchCoordinateForGene(best) - matchTarget) ? gene : best);
    matches.push({ clusterUid, gene: closest });
  }
  const flipped = new Set();
  for (const { gene } of matches) {
    if (flipMismatchedLoci && !flipped.has(gene.locusUid) && getGeneState(chartState, gene).strand !== anchorState.strand) {
      const locus = locusForGene(gene); flipLocus(chartState, locus); onLocusFlipped(locus); flipped.add(gene.locusUid);
    }
  }
  const changes = [];
  for (const { clusterUid, gene } of matches) {
    const offset = target - coordinateForGene(gene);
    setClusterOffset(chartState, clusterUid, getClusterOffset(chartState, clusterUid) + offset);
    changes.push({ clusterUid, offset, gene });
  }
  return changes;
}

export function flipLocus(chartState, locus) {
  const state = getLocusState(chartState, locus);
  state.flipped = !state.flipped;
  const length = locus.end - locus.start;

  [state.trimLeft, state.trimRight] = [
    state.trimRight,
    state.trimLeft,
  ];

  for (const gene of locus.genes) flipGeneState(getGeneState(chartState, gene), length);
  return true;
}
