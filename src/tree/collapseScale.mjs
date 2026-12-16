import { treeMetrics } from "./model.mjs";

export const COLLAPSE_SLIDER_STEPS = 1000;

/** A continuous scale with a separate expanded position at zero. */
export function collapseSliderScale(tree, mode = "logarithmic") {
  if (!["linear", "logarithmic", "merges"].includes(mode)) throw new TypeError("Unknown collapse slider scale.");
  if (!tree || tree.distance?.kind !== "mergeHeight") return null;
  const metrics = treeMetrics(tree);
  if (!metrics.ultrametric || !tree.nodes.some((node) => node.children?.length)) return null;
  const rootHeight = metrics.height;
  if (!Number.isFinite(rootHeight)) return null;
  // A zero-height hierarchy still has one meaningful nonzero cut.
  if (rootHeight === 0) return { min: Number.MIN_VALUE, max: Number.MIN_VALUE, mode };
  // Ignore subtraction noise at zero when finding the first positive merge.
  // Start just below that height so useful changes span the slider even when
  // the tree's lowest merge is far from zero.
  const zeroTolerance = rootHeight * Number.EPSILON * 32;
  const heights = [];
  for (const node of tree.nodes) {
    if (!node.children?.length) continue;
    const height = rootHeight - metrics.distances.get(node.uid);
    if (Number.isFinite(height) && height > zeroTolerance) heights.push(Math.min(rootHeight, height));
  }
  heights.sort((a, b) => a - b);
  const firstMerge = heights[0] ?? rootHeight;
  const middleMerge = heights[Math.floor((heights.length - 1) / 2)] ?? rootHeight;
  const min = Math.max(Number.MIN_VALUE, firstMerge / 2);
  const max = rootHeight * 1.001;
  if (!Number.isFinite(max) || max <= rootHeight) return null;
  if (mode === "linear") return { mode, min: 0, max };
  if (mode === "merges") {
    const counts = new Map();
    for (const node of tree.nodes) {
      if (!node.children?.length) continue;
      const height = Math.max(0, rootHeight - metrics.distances.get(node.uid));
      counts.set(height, (counts.get(height) || 0) + Math.max(1, node.children.length - 1));
    }
    const entries = [...counts].sort(([a], [b]) => a - b);
    const total = entries.reduce((sum, [, count]) => sum + count, 0);
    let rank = 0;
    const knots = [{ position: 0, height: min }];
    for (const [height, count] of entries) {
      if (height > 0 && height > min && height < max) knots.push({ position: (rank + count / 2) / total, height });
      rank += count;
    }
    knots.push({ position: 1, height: max });
    return { mode, min, max, knots };
  }
  return { mode, min, max, pivot: middleMerge };
}

export function collapseHeightAtPosition(scale, position) {
  if (!scale || position <= 0) return 0;
  const fraction = Math.max(0, Math.min(1, (position - 1) / (COLLAPSE_SLIDER_STEPS - 1)));
  if (scale.mode === "linear") return scale.max === Number.MIN_VALUE ? scale.max : scale.max * position / COLLAPSE_SLIDER_STEPS;
  if (fraction === 0) return scale.min;
  if (fraction === 1) return scale.max;
  if (scale.mode === "merges" && scale.knots?.length > 1) {
    let low = 0, high = scale.knots.length - 1;
    while (high - low > 1) { const middle = Math.floor((low + high) / 2); if (scale.knots[middle].position < fraction) low = middle; else high = middle; }
    const a = scale.knots[low], b = scale.knots[high], t = (fraction - a.position) / (b.position - a.position);
    return Math.exp(Math.log(a.height) * (1 - t) + Math.log(b.height) * t);
  }
  const pivot = scale.pivot ?? Math.exp((Math.log(scale.min) + Math.log(scale.max)) / 2);
  const low = fraction <= 0.5 ? scale.min : pivot, high = fraction <= 0.5 ? pivot : scale.max;
  const local = fraction <= 0.5 ? fraction * 2 : (fraction - 0.5) * 2;
  return Math.exp(Math.log(low) * (1 - local) + Math.log(high) * local);
}

export function collapseSliderPosition(scale, height) {
  if (!scale || !(height > 0)) return 0;
  if (scale.mode === "linear") return Math.max(0, Math.min(COLLAPSE_SLIDER_STEPS, Math.round(height / scale.max * COLLAPSE_SLIDER_STEPS)));
  if (scale.mode === "merges" && scale.knots?.length > 1) {
    if (height <= scale.min) return 1;
    if (height >= scale.max) return COLLAPSE_SLIDER_STEPS;
    let low = 0, high = scale.knots.length - 1;
    while (high - low > 1) { const middle = Math.floor((low + high) / 2); if (scale.knots[middle].height < height) low = middle; else high = middle; }
    const a = scale.knots[low], b = scale.knots[high], t = (Math.log(height) - Math.log(a.height)) / (Math.log(b.height) - Math.log(a.height));
    return Math.round(1 + (a.position + t * (b.position - a.position)) * (COLLAPSE_SLIDER_STEPS - 1));
  }
  const pivot = scale.pivot ?? Math.exp((Math.log(scale.min) + Math.log(scale.max)) / 2);
  const lower = height <= pivot;
  const low = Math.log(lower ? scale.min : pivot), high = Math.log(lower ? pivot : scale.max);
  const local = high === low ? 0 : Math.max(0, Math.min(1, (Math.log(height) - low) / (high - low)));
  const fraction = lower ? local / 2 : 0.5 + local / 2;
  return Math.round(1 + fraction * (COLLAPSE_SLIDER_STEPS - 1));
}
