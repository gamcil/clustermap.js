import { animate as runAnimation, afterPaint } from "./animation.mjs";
import { isRasterRenderer, isWebGpuRenderer } from "./mode.mjs";
import { createLocusFlipPreview, createLocusFlipTransition, locusFlipTransitionFrame, interpolateScene } from "../scene/preview.mjs";

/** Own displayed scenes, transient geometry and their scheduled work. */
export function createScenePlayback({ canvasBackend, options, canPaint, paint, prepareFlip, commitFlip,
  setGpuScene, onFlipComplete, animate = runAnimation, defer = afterPaint,
  requestFrame = (callback) => requestAnimationFrame(callback), cancelFrame = (id) => cancelAnimationFrame(id) }) {
  let scene = null, animation = null, flip = null, preview = null, paintFrame = null, deferredCommit = null;
  const cancelPaint = () => {
    if (paintFrame) cancelFrame(paintFrame.id);
    paintFrame = null;
  };
  const schedulePaint = () => {
    if (paintFrame || !canPaint()) return;
    const pending = paintFrame = {};
    pending.id = requestFrame(() => {
      if (paintFrame !== pending) return;
      paintFrame = null;
      paint();
    });
  };
  const cancelCommit = () => {
    const pending = deferredCommit;
    deferredCommit = null;
    pending?.cancel?.();
  };
  const stopAnimation = () => {
    const pending = animation;
    animation = null;
    if (pending?.flipPreview && preview === pending.flipPreview) preview = null;
    pending?.cancel?.();
  };
  const adopt = (target, renderer, sourceScene) => {
    if (isRasterRenderer(renderer)) scene = target;
    if (isWebGpuRenderer(renderer)) setGpuScene(target, sourceScene);
  };
  const prepare = (pending) => {
    if (!pending.targetScene) {
      pending.targetScene = prepareFlip(pending.locus, pending.sourceScene);
      commitFlip();
    }
    return pending.targetScene;
  };
  const finishFlip = (pending = flip) => {
    if (!pending || pending !== flip) return;
    pending.cancel?.(); pending.cancel = null;
    const target = prepare(pending);
    // Committing notifies hosts, which may replace or destroy the figure.
    if (pending !== flip) return;
    adopt(target, pending.renderer, pending.sourceScene);
    preview = null; flip = null;
    canvasBackend.clearFlip();
    schedulePaint();
    onFlipComplete(target);
  };
  return {
    get scene() { return scene; },
    get animation() { return animation; },
    get flip() { return flip; },
    get preview() { return preview; },
    // Interaction handlers supply sparse drag/trim/feature projections.
    set preview(value) { preview = value; },
    get busy() { return Boolean(animation || flip || paintFrame || deferredCommit); },
    clearScene() { scene = null; },
    cancelPaint,
    schedulePaint,
    cancelCommit,
    deferCommit(action) {
      cancelCommit();
      const pending = deferredCommit = {};
      pending.cancel = defer(() => {
        if (deferredCommit !== pending) return;
        deferredCommit = null;
        action();
      });
    },
    stopAnimation,
    finishFlip,
    startFlip(locus, sourceScene) {
      const { renderer, duration, labelTextFor } = options();
      if (renderer === "canvas") sourceScene = animation?.previousScene || scene || sourceScene;
      stopAnimation();
      const pending = flip = { locus, sourceScene, targetScene: null, renderer, cancel: null,
        clusterLabelText: labelTextFor(locus.clusterUid) };
      if (renderer === "canvas") {
        pending.cancel = canvasBackend.animateFlip(locus.uid, sourceScene, {
          duration,
          onPrepare: () => pending === flip ? prepare(pending) : null,
          onUpdate: (progress, immediate) => {
            if (pending !== flip) return;
            preview = createLocusFlipPreview(sourceScene, locus.uid, { progress, clusterLabelText: pending.clusterLabelText });
            if (immediate) paint(); else schedulePaint();
          },
          onComplete: () => { if (pending === flip) { finishFlip(pending); paint(); } },
        });
      } else if (!duration) finishFlip(pending);
      else pending.cancel = animate(duration, (progress) => {
        if (pending !== flip) return;
        preview = createLocusFlipPreview(sourceScene, locus.uid, { progress, clusterLabelText: labelTextFor(locus.clusterUid) });
        if (isWebGpuRenderer(renderer)) scene = sourceScene;
        schedulePaint();
      }, () => finishFlip(pending));
    },
    transitionTo(target, { animate: enabled, sourceScene, treeMotion, flippedLoci } = {}) {
      const { renderer, duration, labelTextFor, alignLabels, labelWidthFor } = options();
      const gpu = isWebGpuRenderer(renderer);
      const previousScene = gpu ? scene : animation?.previousScene || scene;
      stopAnimation();
      const flipPreview = gpu && previousScene === sourceScene && flippedLoci?.length
        ? createLocusFlipTransition(previousScene, target, flippedLoci, {
            clusterLabelTexts: new Map(flippedLoci.flatMap((uid) => {
              const cluster = previousScene.loci.get(uid)?.cluster.uid;
              return cluster === undefined ? [] : [[cluster, labelTextFor(cluster)]];
            })),
          }) : null;
      const finish = () => {
        if (animation?.flipPreview && preview === animation.flipPreview) preview = null;
        animation = null;
        adopt(target, renderer, sourceScene);
        paint();
      };
      if (!enabled || !previousScene || !duration) { finish(); return; }
      if (!gpu) scene = target;
      const pending = animation = { renderer, previousScene, targetScene: target, progress: 0, cancel: null,
        tree: treeMotion ? { ...treeMotion, targetScene: target } : null };
      pending.cancel = animate(duration, (progress) => {
        // Adopt the target once, in completion, to preserve retained geometry.
        if (animation !== pending || progress >= 1) return;
        pending.progress = progress;
        if (flipPreview) {
          preview = pending.flipPreview = locusFlipTransitionFrame(previousScene, flipPreview, progress, { alignLabels, labelWidthFor });
          scene = previousScene;
        } else if (gpu) scene = interpolateScene(previousScene, target, progress);
        paint();
      }, () => { if (animation === pending) finish(); });
    },
    cancel() {
      cancelPaint();
      const pending = flip;
      flip = null;
      pending?.cancel?.();
      cancelCommit();
      stopAnimation();
      preview = null;
      canvasBackend.clearFlip();
    },
  };
}
