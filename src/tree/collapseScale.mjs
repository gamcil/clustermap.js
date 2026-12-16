import { treeMetrics } from "./model.mjs";

export const COLLAPSE_SLIDER_STEPS = 1000;

/** A linear height scale with a fully expanded position at zero. */
export function collapseSliderScale(tree, mode = "linear") {
  if (mode !== "linear") throw new TypeError("Only the linear collapse slider scale is supported.");
  if (!tree || tree.distance?.kind !== "mergeHeight") return null;
  const metrics = treeMetrics(tree);
  if (!metrics.ultrametric || !tree.nodes.some((node) => node.children?.length)) return null;
  const height = metrics.height;
  if (!Number.isFinite(height)) return null;
  if (height === 0) return { mode: "linear", min: Number.MIN_VALUE, max: Number.MIN_VALUE };
  const max = height * 1.001;
  if (!Number.isFinite(max) || max <= height) return null;
  return { mode: "linear", min: 0, max };
}

export function collapseHeightAtPosition(scale, position) {
  if (!scale || position <= 0) return 0;
  if (scale.max === Number.MIN_VALUE) return scale.max;
  return scale.max * Math.min(position, COLLAPSE_SLIDER_STEPS) / COLLAPSE_SLIDER_STEPS;
}

export function collapseSliderPosition(scale, height) {
  if (!scale || !(height > 0)) return 0;
  return Math.max(0, Math.min(COLLAPSE_SLIDER_STEPS, Math.round(height / scale.max * COLLAPSE_SLIDER_STEPS)));
}
