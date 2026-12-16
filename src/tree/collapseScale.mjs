import { treeMetrics } from "./model.mjs";

export const COLLAPSE_SLIDER_STEPS = 1000;

/** A continuous scale with a separate expanded position at zero. */
export function collapseSliderScale(tree) {
  if (!tree || tree.distance?.kind !== "mergeHeight") return null;
  const metrics = treeMetrics(tree);
  if (!metrics.ultrametric || !tree.nodes.some((node) => node.children?.length)) return null;
  const rootHeight = metrics.height;
  if (!Number.isFinite(rootHeight)) return null;
  // A zero-height hierarchy still has one meaningful nonzero cut.
  if (rootHeight === 0) return { min: Number.MIN_VALUE, max: Number.MIN_VALUE };
  // Ignore subtraction noise at zero when finding the first positive merge.
  // Start just below that height so useful changes span the slider even when
  // the tree's lowest merge is far from zero.
  const zeroTolerance = rootHeight * Number.EPSILON * 32;
  let firstMerge = rootHeight;
  for (const node of tree.nodes) {
    if (!node.children?.length) continue;
    const height = rootHeight - metrics.distances.get(node.uid);
    if (Number.isFinite(height) && height > zeroTolerance && height < firstMerge) firstMerge = height;
  }
  const min = Math.max(Number.MIN_VALUE, firstMerge / 2);
  const max = rootHeight * 1.001;
  if (!Number.isFinite(max) || max <= rootHeight) return null;
  return { min, max };
}

export function collapseHeightAtPosition(scale, position) {
  if (!scale || position <= 0) return 0;
  const fraction = Math.max(0, Math.min(1, (position - 1) / (COLLAPSE_SLIDER_STEPS - 1)));
  if (fraction === 0) return scale.min;
  if (fraction === 1) return scale.max;
  return Math.exp(Math.log(scale.min) * (1 - fraction) + Math.log(scale.max) * fraction);
}

export function collapseSliderPosition(scale, height) {
  if (!scale || !(height > 0)) return 0;
  const low = Math.log(scale.min), high = Math.log(scale.max);
  const fraction = high === low ? 0 : Math.max(0, Math.min(1, (Math.log(height) - low) / (high - low)));
  return Math.round(1 + fraction * (COLLAPSE_SLIDER_STEPS - 1));
}
