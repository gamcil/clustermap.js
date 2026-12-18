import { domainColour, domainColourMap, domainIdentity } from "../genes/domains.mjs";
import { createOrganizationControls } from "../ui/organizationControls.mjs";
import { sbolRole } from "../features/sbol.mjs";
import { color as parseColour } from "d3-color";
import { createTreeNodeActions } from "../tree/nodeActions.mjs";
import { CompactLinkStore } from "../data/linkStore.mjs";
import { FactorisedMatches } from "../data/factorisedMatches.mjs";
import { MixedLinkStore } from "../data/mixedLinkStore.mjs";
import { linkQuery } from "../data/linkQuery.mjs";
import { projectBlob, projectObject } from "./projectBlob.mjs";
import { textFont } from "../scene/text.mjs";
import { includeBounds } from "../scene/bounds.mjs";
import { setTreeClusterOrder, treeClusterOrder, validateTreePresentation, treeCladesBelowHeight, invalidateTreePresentation } from "../tree/model.mjs";
import { createFigureSurface } from "../renderers/figure.mjs";
import { previewSvgCollapseLine } from "../tree/svg.mjs";
import { measureTreeLayout } from "../scene/measure.mjs";
import { visibleChartData } from "../data/visibility.mjs";
import { normalizeOrganizationView } from "../data/organization.mjs";
import { animate as runAnimation, afterPaint } from "../renderers/animation.mjs";
import { select } from "d3-selection";
import { transition as createTransition } from "d3-transition";
import { zoomIdentity } from "d3-zoom";
import {
  createChartState,
  commitPreviewClusterOrder,
  commitPreviewLocusOffset,
  commitPreviewLocusState,
  getCamera,
  getClusterOrder,
  getLocusOffset,
  isDragging,
  finalizeLocusTrim,
  flipLocus,
  setCamera,
  setDragging,
  setPreviewLocusOffset,
  setPreviewClusterOrder,
  setPreviewClusterPosition,
  previewLocusTrim,
  restoreLocusBounds,
  trimLocusToGeneBounds,
} from "./state.mjs";
import { createChartIndex, recordForId } from "../data/index.mjs";
import { selectionRange } from "../interaction/selection.mjs";
import { normalizeChartData, validateTree } from "../data/normalize.mjs";
import { ANNOTATION_DEFAULTS, ANNOTATION_PALETTES, resolveAnnotationScale,
  annotationPanelsForFrame, annotationPanelBounds, hitTestAnnotationCell, validateAnnotationPanels } from "../annotations/model.mjs";
import { updateSvgAnnotationViewport } from "../annotations/render.mjs";
import { applyChartOperations } from "../data/operations.mjs";
import { isTreePresentationOperation, isTreeTopologyOperation, inverseTreeOperation, applyTreeOperation } from "../tree/operations.mjs";
import { fitCameraForBounds, worldViewport, worldPoint } from "../scene/camera.mjs";
import { clusterLabelLayout } from "../scene/clusterLabels.mjs";
import { applyTheme, resolveTheme } from "../ui/theme.mjs";
import { validateUiAppearance } from "../ui/appearance.mjs";
import { createHtmlOverlay } from "../ui/overlay.js";
import { createInteractionController } from "../interaction/controller.mjs";
import {
  hitTestCanvas,
  renderCanvas,
  CANVAS_LAYERS,
} from "../renderers/canvas.js";
import { renderSvg } from "../renderers/svg.js";
import { createMinimapProjection, createRasterMinimap, minimapUsesTracksOnly } from "../renderers/minimap.mjs";
import { createRasterInteraction } from "../interaction/raster.mjs";
import { createRasterMotion } from "../interaction/motion.mjs";
import {
  interpolateScene,
  createClusterDragPreview,
  canPreviewLocusFlip,
  createLocusFlipPreview,
  createLocusFlipTransition,
  locusFlipTransitionFrame,
  createLocusOffsetsPreview,
  createLocusTrimPreview,
} from "../scene/preview.mjs";
import { exportChartSvg, renderTiledChartPng, captureChartViewportPng } from "../renderers/export.mjs";
import { createChartRuntime } from "./runtime.js";
import { createCanvasBackend } from "../renderers/canvasBackend.mjs";
import { createWebGpuBackend } from "../renderers/webgpuBackend.mjs";
import { createRendererLifecycle } from "../renderers/lifecycle.mjs";
import { ensureSvgSurface } from "../renderers/svgSurface.mjs";
import { ensureRasterSurface } from "../renderers/rasterSurface.mjs";
import { syncCameraZoom } from "../interaction/zoom.mjs";
import { createRasterInteractionBindings } from "../interaction/rasterBindings.mjs";
import {
  isCanvasRenderer,
  isRasterRenderer,
  isWebGpuRenderer,
} from "../renderers/mode.mjs";
import { chartStateFromSnapshot } from "./snapshot.mjs";
import { createChartModel } from "./model.mjs";
import { configurationEffects } from "./config.js";
import { clonePlainValue, isPlainObject } from "../utils/values.mjs";

let nextChartInstance = 0;
const projectFormat = "clinker-project";
const projectVersion = 1;
// Unknown changes must refilter rather than claim that a cache is reusable.
function sceneCommitForImpact(sourceScene, impact) {
  if (!sourceScene) return null;
  if (impact.presentationOnly) return { sourceScene, changes: {
    presentationOnly: true, ...(impact.clusterLabels ? { clusterLabels: true } : {}),
  } };
  return impact.refilterLinks === false ? { changes: { reuseLinkFilter: true } } : null;
}
const previousConfigPatch = (config, patch) => Object.fromEntries(
  Object.entries(patch || {})
    .filter(([key]) => Object.hasOwn(config || {}, key))
    .map(([key, value]) => [key,
      isPlainObject(value) && isPlainObject(config[key])
        ? previousConfigPatch(config[key], value)
        : clonePlainValue(config[key]),
    ])
);
const serializableConfig = (value) => {
  if (typeof value === "function" || value === undefined) return undefined;
  if (Array.isArray(value)) return value.map(serializableConfig);
  if (isPlainObject(value)) return Object.fromEntries(Object.entries(value)
    .map(([key, child]) => [key, serializableConfig(child)])
    .filter(([, child]) => child !== undefined));
  return value;
};

export default function clusterMap() {
  /* A ClusterMap plot. */

  let container = null;
  const figureSurface = createFigureSurface();
  function updateFigureSurface() {
    if (container) figureSurface.update(container, runtime.getScene(), runtime.renderConfig,
      plotData?.tree, getCamera(chartState), scenePreview);
  }
  let annotationOverlay = null;
  let themeMedia = null;
  let fontSet = null;
  function fontsChanged() {
    if (!container || !model.data) return;
    runtime.invalidateTextMetrics();
    sceneCommit = null;
    if (retainedOverlay?.isOpen) updateFromOverlayMenu(() => redraw({ animate: false }));
    else redraw({ animate: false });
  }
  let uiAppearance = "auto";
  function refreshUiAppearance() {
    applyTheme(container?.node(), uiAppearance);
    emitChange({ type: "theme.change", theme: resolveTheme(uiAppearance).mode });
  }
  function systemThemeChanged() {
    if (uiAppearance === "auto") refreshUiAppearance();
  }
  let annotationUiContext = null, annotationUiLoad = null;
  let zoom = null;
  let canvasZoom = null;
  let hasInitialView = false;
  let chartState = null;
  let canvasHoverLocusUid = null;
  let rasterScene = null, rasterAnimation = null;
  let scenePreview = null;
  let previewPaintFrame = null;
  let locusFlip = null;
  let cancelClusterCommit = null;
  let sceneCommit = null;
  let rasterCanvas = null, overlayCanvas = null, minimapCanvas = null;
  let collapseLineLayout = null, collapseLineCanvas = null;
  function paintCollapseLine(refresh = false) {
    if (!container || !rasterCanvas || !isRasterRenderer(runtime.config.plot.renderer)) {
      collapseLineCanvas?.remove(); collapseLineCanvas = null; collapseLineLayout = null; return;
    }
    if (!collapseLineCanvas) {
      collapseLineCanvas = container.node().ownerDocument.createElement("canvas");
      collapseLineCanvas.className = "clusterMapCollapseLine";
      container.node().appendChild(collapseLineCanvas);
    }
    const surface = rasterCanvas.getBoundingClientRect(), host = container.node().getBoundingClientRect();
    const ratio = globalThis.devicePixelRatio || 1, canvas = collapseLineCanvas;
    Object.assign(canvas.style, { left: `${surface.left - host.left}px`, top: `${surface.top - host.top}px`, width: `${surface.width}px`, height: `${surface.height}px` });
    const width = Math.round(surface.width * ratio), height = Math.round(surface.height * ratio);
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const context = canvas.getContext("2d");
    context.setTransform(ratio, 0, 0, ratio, 0, 0); context.clearRect(0, 0, surface.width, surface.height);
    if (refresh) collapseLineLayout = measureTreeLayout(context, plotData?.tree, runtime.getScene(), runtime.renderConfig);
    if (!collapseLineLayout) return;
    const cut = treePresentationPreview ? model.data?.tree?.presentation?.collapseCut : plotData?.tree?.presentation?.collapseCut;
    const mark = cut?.height !== undefined && cut.showLine !== false ? collapseLineLayout.collapseLineForHeight(cut.height, Boolean(treePresentationPreview)) : null;
    if (!mark) return;
    const camera = getCamera(chartState);
    context.translate(camera.x, camera.y); context.scale(camera.k, camera.k);
    context.strokeStyle = mark.colour; context.lineWidth = mark.width; context.setLineDash([4, 3]);
    context.beginPath(); context.moveTo(mark.x1, mark.y1); context.lineTo(mark.x2, mark.y2); context.stroke();
    context.setLineDash([]); context.fillStyle = mark.colour; context.font = `${mark.label.fontSize}px ${mark.label.fontFamily}`;
    context.textAlign = "center"; context.textBaseline = "bottom"; context.fillText(mark.label.text, mark.label.x, mark.label.y);
  }
  const model = createChartModel();
  let plotData = null, plotIndex = null;
  let plotDataDirty = true, organization = null;
  const displayClusterOrder = () => {
    const ids = new Set(plotData.clusters.map((cluster) => cluster.uid));
    const order = organization?.order || getClusterOrder(chartState), known = new Set(order);
    return [...order.filter((uid) => ids.has(uid)), ...plotData.clusters.map((cluster) => cluster.uid).filter((uid) => !known.has(uid))];
  };
  let figureMeasurementContext = null;
  let highlightGeneIds = new Set();
  let highlightLinkIds = new Set();
  let highlightOwner = null;
  let plotSelection = { kind: "loci", ids: new Set() };
  let selectionAnchor = null;
  const noSelection = new Set();
  const selectedLocusIds = () => plotSelection.kind === "loci" ? plotSelection.ids : noSelection;
  const selectedClusterIds = () => plotSelection.kind === "clusters" ? plotSelection.ids : noSelection;
  const selectedLoci = () => plotSelection.kind === "loci" ? plotSelection.ids : new Set(
    [...plotSelection.ids].flatMap((uid) => runtime.lookup.clusterData(uid)?.loci.map((locus) => locus.uid) || [])
  );
  let disposeRasterInteraction = () => {};
  let rasterHitSurface = null;
  let retainedOverlay = null;
  let plotOverlay = null, plotUiContext = null, plotUiLoad = null, plotUiTrigger = null, plotSettingsToolbar = null;
  let figureControlScene = null, figureControlRows = [], figureControlLabels = new Map();
  let figureControlRegions = {}, figureControlTimer = null, detachFigureHover = () => {}, hideFigureControls = () => {};
  const onEditMenuOpen = () => {
    hideFigureControls(); treeNodeActions?.hide(); plotOverlay?.clearHover(); annotationOverlay?.clearHover();
  };
  const claimEditHover = (owner) => {
    if (retainedOverlay?.isOpen) return false;
    if (owner === "decoration" && (annotationOverlay?.hasHover || annotationOverlay?.isOpen)) return false;
    if (owner === "annotation" && plotOverlay?.isOpen) return false;
    hideFigureControls();
    if (owner === "annotation") plotOverlay?.clearHover();
    return true;
  };
  const clearPlotUiTrigger = () => {
    if (plotUiTrigger) plotUiTrigger.surface.removeEventListener("pointermove", plotUiTrigger.handler);
    plotUiTrigger = null;
  };
  let treeNodeActions = null, organizationControls = null;
  function updateOrganizationControls() {
    if (!container || !organization) { organizationControls?.dispose(); organizationControls = null; return; }
    organizationControls ||= createOrganizationControls(container.node(), (id) =>
      my.expandOrganizationGroup(id, !organization.expanded.includes(id)));
    organizationControls.update({ view: organization, scene: runtime.getScene(), camera: getCamera(chartState),
      config: runtime.renderConfig, surface: chartSurface(), clusters: model.data.clusters, excluded: chartState.excludedClusters });
  }
  let updatingOverlayMenu = false;
  function updateFromOverlayMenu(action) {
    const previous = updatingOverlayMenu;
    updatingOverlayMenu = true;
    try { return action(); }
    finally { updatingOverlayMenu = previous; }
  }
  const changeListeners = new Set();
  let readiness = null;
  let renderRevision = 0;
  function cancelReadiness(message) {
    if (readiness && !readiness.done) {
      readiness.done = true;
      readiness.cancelPaint?.();
      readiness.reject(new DOMException(message, "AbortError"));
    }
    readiness = null;
  }
  function startReadiness() {
    cancelReadiness("Chart data was replaced.");
    const state = { done: false, revision: 0 };
    state.promise = new Promise((resolve, reject) => { state.resolve = resolve; state.reject = reject; });
    // The host may choose not to observe readiness before replacing the chart.
    state.promise.catch(() => {});
    readiness = state;
  }
  function failReadiness(error) {
    if (readiness && !readiness.done) { readiness.done = true; readiness.reject(error); }
  }
  function scheduleReadiness() {
    const state = readiness;
    if (!state || state.done || !container) return;
    const revision = ++state.revision;
    state.cancelPaint?.();
    const status = my.rendererStatus();
    if (status.state === "error") { failReadiness(new Error(status.reason)); return; }
    if (status.state !== "active" && status.state !== "fallback") return;
    const work = status.active === "webgpu" ? webgpuBackend.whenWorkDone() : Promise.resolve();
    Promise.resolve(work).then(() => {
      if (readiness !== state || state.done || state.revision !== revision) return;
      state.cancelPaint = afterPaint(() => {
        if (readiness === state && !state.done && state.revision === revision) {
          state.done = true; state.resolve();
        }
      });
    }, (error) => {
      if (readiness === state && !state.done && state.revision === revision) failReadiness(error);
    });
  }
  const stateSnapshots = model.snapshots;
  let pendingInteractionState = null;
  const runtime = createChartRuntime({ idPrefix: `chart-${nextChartInstance++}-`,
    measureText: (text, { textBaseline = "alphabetic", ...style }) => {
      if (!container) return null;
      figureMeasurementContext ||= container.node().ownerDocument.createElement("canvas").getContext("2d");
      const context = figureMeasurementContext;
      context.save();
      context.font = textFont(style);
      context.textAlign = "left"; context.textBaseline = textBaseline;
      const metrics = context.measureText(text);
      context.restore();
      return metrics;
    },
  });
  const canvasBackend = createCanvasBackend();
  const webgpuBackend = createWebGpuBackend({ paintFallback: canvasBackend.paint,
    onStatus: () => { if (container && runtime.config.plot.renderer === "webgpu") {
      emitChange({ type: "renderer.change", renderer: my.rendererStatus() });
      scheduleReadiness();
    } } });
  const rendererLifecycle = createRendererLifecycle({
    svg: { paint: renderSvg, destroy: () => container?.selectAll("svg.clusterMap *").interrupt() },
    canvas: canvasBackend,
    webgpu: webgpuBackend,
  });
  const rasterMinimap = createRasterMinimap();
  const rasterMotion = createRasterMotion({
    schedulePaint: () => scheduleScenePaint(),
    getCamera: () => getCamera(chartState),
    getRenderer: () => runtime.config.plot.renderer,
    getAdaptiveResolution: () => runtime.config.plot.adaptiveResolution,
  });
  const anchorGene = (gene, { flipMismatchedLoci = false, position = "centre" } = {}) => {
    beginInteractionState();
    const sourceScene = runtime.getScene();
    const result = runtime.anchorGene(gene, { flipMismatchedLoci, position });
    const { changes, flippedLoci } = result;
    if (sourceScene && (changes.length || flippedLoci.size)) {
      sceneCommit = {
        sourceScene,
        changes: { loci: [...flippedLoci], clusters: changes.map(({ clusterUid }) => clusterUid) },
      };
    }
    redraw({ flippedLoci: [...flippedLoci] });
    commitInteractionState();
    return result;
  };
  const interactionController = createInteractionController({
    clusterRows: () => runtime.scales.y.range(),
    getClusterOrder: displayClusterOrder,
    getClusterPosition: (uid) => runtime.getScene().clusters.get(uid).y,
    getTree: () => plotData?.tree || null,
    getLocusOffset: (uid) => getLocusOffset(chartState, uid),
    selectedLocusIds: () => [...selectedLocusIds()],
    selectedClusterIds,
    setDragging: (dragging) => {
      if (dragging) beginInteractionState();
      setDragging(chartState, dragging);
    },
    previewClusterDrag: (uid, position, order, positions = new Map([[uid, position]])) => {
      if (organization) return;
      cancelClusterCommit?.();
      cancelClusterCommit = null;
      for (const [clusterUid, clusterPosition] of positions) {
        setPreviewClusterPosition(chartState, clusterUid, clusterPosition);
      }
      if (order) setPreviewClusterOrder(chartState, order);
      if (runtime.getScene()) {
        scenePreview = createClusterDragPreview(runtime.getScene(), {
          clusterUid: uid,
          position,
          positions,
          order: displayClusterOrder(),
          rows: runtime.scales.y.range(),
        });
        scheduleScenePaint();
        return;
      }
      redraw({ animate: false });
    },
    commitClusterOrder: () => {
      const sourceScene = runtime.getScene();
      const preview = scenePreview?.type === "cluster-drag" ? scenePreview : null;
      // A plain label click starts a drag too. Repainting on release can replace
      // the text under the pointer before the browser dispatches its click.
      if (!preview) { commitInteractionState(); return; }
      const order = displayClusterOrder();
      const rows = runtime.scales.y.range();
      if (sourceScene) sceneCommit = { sourceScene, changes: {} };
      commitPreviewClusterOrder(chartState);
      const lockedSubtrees = new Set(Object.entries(model.data.tree?.presentation?.subtrees || {})
        .filter(([, entry]) => entry.rowsCollapsed).map(([uid]) => uid));
      const treeOrder = setTreeClusterOrder(model.data.tree, order, {
        partial: chartState.excludedClusters.size > 0 || lockedSubtrees.size > 0, lockedSubtrees,
      });
      if (treeOrder) chartState.clusterOrder = treeOrder;
      plotDataDirty = true;
      if (sourceScene && isRasterRenderer(runtime.config.plot.renderer)) {
        // Paint the destination row once before the committed projection runs.
        // This avoids a release-time blank/stale frame while a large chart is
        // rebuilding its authoritative scene and indexes.
        scenePreview = createClusterDragPreview(sourceScene, {
          clusterUid: preview.clusterUid,
          position: rows[order.indexOf(preview.clusterUid)],
          order,
          rows,
        });
        scheduleScenePaint();
        cancelClusterCommit?.();
        cancelClusterCommit = afterPaint(() => {
          cancelClusterCommit = null;
          cancelSceneWork();
          redraw({ animate: false });
        });
        commitInteractionState();
        return;
      }
      cancelSceneWork();
      redraw({ animate: false });
      commitInteractionState();
    },
    previewLocusOffsets: (offsets) => {
      for (const [uid, offset] of offsets) setPreviewLocusOffset(chartState, uid, offset);
      if (runtime.getScene()) {
        scenePreview = createLocusOffsetsPreview(runtime.getScene(), offsets, {
          alignLabels: runtime.config.cluster.alignLabels,
        });
        scheduleScenePaint();
        return;
      }
      redraw({ animate: false });
    },
    commitLocusOffset: (ids) => {
      const loci = Array.isArray(ids) ? ids : [ids];
      commitLocusEdit(loci, () => {
        for (const uid of loci) commitPreviewLocusOffset(chartState, uid);
      });
    },
    previewLocusTrim: (locus, edge, position) => {
      const result = previewLocusTrim(chartState, locus, {
        edge,
        position,
        // Pointer positions are in chart-world space. Gene-state boundaries
        // are locus-local, so project them through the locus and cluster
        // translations as well; otherwise trimming drifts after anchoring or
        // dragging a locus horizontally.
        coordinateFor: (coordinate) =>
          runtime.scales.x(coordinate) +
          runtime.scales.locus(locus.uid) +
          runtime.scales.offset(locus.clusterUid),
        scaleGenes: runtime.config.plot.scaleGenes,
      });
      if (runtime.getScene()) {
        // Updating scales is inexpensive and gives the sparse projection the
        // packed x offsets for this temporary locus state. Deliberately avoid
        // rebuilding data, indexes, or the complete scene until release.
        runtime.updateScales(plotData, { geometryOnly: true });
        scenePreview = createLocusTrimPreview(runtime.getScene(), locus.uid, result.state, {
          localXFor: runtime.scales.locus,
          scaleX: runtime.scales.x,
          alignLabels: runtime.config.cluster.alignLabels,
          shape: runtime.config.gene.shape,
          trimIndicatorStyle: runtime.config.locus.trimIndicators,
          clusterLabelText: runtime.locusTextForCluster(locus.clusterUid),
          labelWidthFor: runtime.measureClusterLabel,
        });
        scheduleScenePaint();
        return result;
      }
      redraw({ animate: false, synchronize: false });
      return result;
    },
    commitLocusTrim: (locus) => {
      commitLocusEdit([locus.uid], () => {
        finalizeLocusTrim(chartState, locus);
        commitPreviewLocusState(chartState, locus);
      });
    },
    cancelInteraction: () => { pendingInteractionState = null; },
    flipLocus: (locus) => {
      // Do not mutate the retained source underneath an in-flight flip.
      if (locusFlip && locusFlip.renderer !== "canvas") return;
      if (locusFlip) finishLocusFlip();
      beginInteractionState();
      flipLocus(chartState, locus);
      const flipSource = runtime.getScene();
      if (flipSource && !canPreviewLocusFlip(flipSource, locus.uid)) {
        sceneCommit = { sourceScene: flipSource, changes: { loci: [locus.uid] } };
        redraw({ flippedLoci: [locus.uid] });
        commitInteractionState();
        return;
      }
      if (isCanvasRenderer(runtime.config.plot.renderer) && runtime.getScene()) {
        const sourceScene = rasterAnimation?.previousScene || rasterScene || runtime.getScene();
        stopRasterAnimation();
        const pending = { locus, sourceScene, targetScene: null, renderer: "canvas", cancel: null,
          clusterLabelText: runtime.locusTextForCluster(locus.clusterUid) };
        locusFlip = pending;
        pending.cancel = canvasBackend.animateFlip(locus.uid, sourceScene, {
          duration: runtime.config.plot.transitionDuration,
          onPrepare: () => commitLocusFlip(pending),
          onUpdate: (progress, immediate) => {
            scenePreview = createLocusFlipPreview(sourceScene, locus.uid, {
              progress, clusterLabelText: pending.clusterLabelText,
            });
            if (immediate) paintScene();
            else scheduleScenePaint();
          },
          onComplete: () => { finishLocusFlip(pending); paintScene(); },
        });
        return;
      }
      if (runtime.getScene()) {
        const useGpu = isWebGpuRenderer(runtime.config.plot.renderer);
        const sourceScene = runtime.getScene();
        const pending = { locus, sourceScene, targetScene: null, renderer: runtime.config.plot.renderer, cancel: null };
        locusFlip = pending;
        const duration = runtime.config.plot.transitionDuration;
        const finish = () => {
          finishLocusFlip(pending);
        };
        if (!duration) {
          finish();
          return;
        }
        pending.cancel = runAnimation(duration, (progress) => {
          scenePreview = createLocusFlipPreview(sourceScene, locus.uid, {
            progress,
            clusterLabelText: runtime.locusTextForCluster(locus.clusterUid),
          });
          if (useGpu) rasterScene = sourceScene;
          scheduleScenePaint();
        }, finish);
        return;
      }
      redraw();
      commitInteractionState();
    },
  });

  function commitLocusEdit(loci, updateState) {
    const sourceScene = runtime.getScene();
    if (sourceScene) sceneCommit = { sourceScene, changes: { loci } };
    updateState();
    cancelSceneWork();
    redraw({ animate: false });
    commitInteractionState();
  }

  function cancelSceneWork() {
    if (previewPaintFrame !== null) cancelAnimationFrame(previewPaintFrame);
    locusFlip?.cancel?.();
    cancelClusterCommit?.();
    stopRasterAnimation();
    scenePreview = null;
    canvasBackend.clearFlip();
    previewPaintFrame = null;
    locusFlip = null;
    cancelClusterCommit = null;
  }

  function commitLocusFlip(pending) {
    if (!pending.targetScene) {
      pending.targetScene = runtime.updateScene(plotData, {
        sourceScene: pending.sourceScene, changes: { loci: [pending.locus.uid] },
      });
      commitInteractionState();
    }
    return pending.targetScene;
  }

  function finishLocusFlip(pending = locusFlip) {
    if (!pending || pending !== locusFlip) return;
    pending.cancel?.();
    pending.cancel = null;
    const scene = commitLocusFlip(pending);
    if (pending !== locusFlip) return;
    if (isRasterRenderer(pending.renderer)) rasterScene = scene;
    if (isWebGpuRenderer(pending.renderer)) webgpuBackend.setScene(scene, {
      sourceScene: pending.sourceScene, scales: runtime.scales, config: runtime.renderConfig,
    });
    scenePreview = null;
    locusFlip = null;
    canvasBackend.clearFlip();
    scheduleScenePaint();
    scheduleMinimapBase(scene);
  }

  function scheduleScenePaint() {
    if (previewPaintFrame !== null || !container || !runtime.getScene()) return;
    previewPaintFrame = requestAnimationFrame(() => {
      previewPaintFrame = null;
      paintScene();
    });
  }

  function zoomExtent() {
    return [runtime.config.plot.minZoom, runtime.config.plot.maxZoom];
  }

  function constrainZoom(scale) {
    const [minimum, maximum] = zoomExtent();
    return Math.max(minimum, Math.min(maximum, scale));
  }

  function my(selection, options) {
    selection.each(function (data) {
      const prepared = prepareData(normalizeChartData(data, runtime.config.tree));
      container = select(this).attr("width", "100%").attr("height", "100%");
      installData(prepared);
      redraw(options);
    });
  }

  function prepareData(data, state = null, options = {}) {
    return model.prepare(data, chartState, state, options);
  }

  function installData({ data, index, state }) {
    startReadiness();
    cancelSceneWork();
    cancelTreePresentationPreview();
    sceneCommit = null;
    model.install({ data, index });
    organization = null; runtime.setDisplayOrder(null);
    plotDataDirty = true;
    chartState = state;
    runtime.setChartIndex(index);
    runtime.setChartState(chartState);
  }

  function emitChange(change) {
    for (const listener of [...changeListeners]) {
      try {
        listener({ ...change, data: dataReadView(model.data, model.index),
          ...(change.config ? { config: clonePlainValue(change.config) } : {}) });
      }
      catch (error) {
        if (globalThis.reportError) globalThis.reportError(error);
        else console.error("ClusterMap change listener failed", error);
      }
    }
  }

  function emitHistoryChange() {
    emitChange({ type: "history.change", ...model.historyStatus() });
  }

  function clearHistory(emit = true) {
    model.clearHistory();
    pendingInteractionState = null;
    if (emit) emitHistoryChange();
  }

  function commitEdit(complete, { render = { animate: false }, notify = true, replay = null } = {}) {
    if (render && container && model.data) redraw(render);
    const { change = null, event } = complete();
    if (replay) {
      model.completeReplay(replay);
    } else if (change) {
      model.commit(change);
    }
    if (notify) {
      emitChange(event);
      if (change || replay) emitHistoryChange();
    }
    return event;
  }

  // Pointer interactions update transient preview state continuously, but are
  // one logical edit when released. Keep the compact, exportable state before
  // the gesture and compare it after the committed layout has synchronized.
  function beginInteractionState() {
    finishLocusFlip();
    if (!pendingInteractionState && chartState && model.data) {
      pendingInteractionState = stateSnapshots.serialize(chartState, model.data);
    }
  }

  function commitInteractionState() {
    const before = pendingInteractionState;
    pendingInteractionState = null;
    if (!before || !chartState || !model.data) return;
    const after = stateSnapshots.serialize(chartState, model.data);
    if (JSON.stringify(before) === JSON.stringify(after)) return;
    commitEdit(() => ({ change: { kind: "state", undo: before, redo: after },
      event: { type: "state.change", state: after } }), { render: false });
  }

  function collapsedRowsKey(tree = model.data?.tree) {
    return JSON.stringify(Object.entries(tree?.presentation?.subtrees || {})
      .filter(([, entry]) => entry.rowsCollapsed)
      .map(([uid, entry]) => [uid, entry.rowRepresentative ?? null]).sort(([a], [b]) => a.localeCompare(b)));
  }

  function applyPatch(operations, { record = true, automaticGroups, notify = true, state = null, groups = null, mergeKey = null } = {}) {
    const sourceScene = runtime.getScene();
    const previousRows = collapsedRowsKey();
    const sceneRows = collapsedRowsKey(plotData?.tree);
    sceneCommit = null;
    const result = model.applyPatch(operations, chartState, runtime.config.tree, { record, automaticGroups, state, groups });
    if (result.refilterLinks) runtime.invalidateLinkFilter();
    plotDataDirty = true;
    if (result.stateChanged) {
      chartState = result.state;
      runtime.setChartState(chartState);
    }
    if (!result.restoringAutomatic && previousRows === collapsedRowsKey() && sceneRows === collapsedRowsKey()) sceneCommit = sceneCommitForImpact(sourceScene, result.effects);
    return commitEdit(() => ({ change: result.history ? { ...result.history, ...(mergeKey ? { mergeKey } : {}),
      ...(result.history.undoState ? { redoState: stateSnapshots.serialize(chartState, model.data) } : {}),
    } : null, event: { type: "data.apply", operations: result.operations } }), { notify });
  }

  let treePresentationPreview = null;
  let collapsePreviewTimer = null;
  function cancelTreePresentationPreview() {
    clearTimeout(collapsePreviewTimer); collapsePreviewTimer = null;
    if (!treePresentationPreview) return false;
    const previousRows = collapsedRowsKey();
    if (model.data?.tree === treePresentationPreview.tree) applyTreeOperation(model.data.tree, treePresentationPreview.undo);
    if (previousRows !== collapsedRowsKey()) sceneCommit = null;
    plotDataDirty = true;
    treePresentationPreview = null;
    return true;
  }

  function setState(snapshot, { record = true, notify = true } = {}) {
    if (record) finishLocusFlip();
    const before = record && chartState ? stateSnapshots.serialize(chartState, model.data) : null;
    const replacement = chartStateFromSnapshot(model.data, snapshot);
    // A layout-only replacement leaves the unfiltered data and link index
    // unchanged. Excluded views still need rebuilding, including their tree.
    const reuseVisibleData = !plotDataDirty && chartState && !chartState.excludedClusters.size &&
      !chartState.excludedLoci.size && !replacement.excludedClusters.size && !replacement.excludedLoci.size &&
      !chartState.minimumGenes && !replacement.minimumGenes;
    sceneCommit = reuseVisibleData ? { changes: { reuseLinkFilter: true } } : null;
    pendingInteractionState = null;
    cancelSceneWork();
    chartState = replacement;
    if (!reuseVisibleData) plotDataDirty = true;
    runtime.setChartState(chartState);
    hasInitialView = true;
    return commitEdit(() => {
      const after = stateSnapshots.serialize(chartState, model.data);
      return { change: record ? { kind: "state", undo: before, redo: after } : null,
        event: { type: "state.replace", state: after } };
    }, { notify });
  }

  function applyConfiguration(options, { record = true, notify = true } = {}) {
    // Validate only explicitly supplied targets: older snapshots may retain
    // targets for records deleted later and must remain undoable.
    const labelScope = options?.gene?.label?.scope;
    if (record && labelScope && model.index) {
      for (const [key, map] of [["clusters", model.index.clusterById], ["loci", model.index.locusById], ["genes", model.index.geneById]]) {
        if (Array.isArray(labelScope[key])) for (const id of labelScope[key]) if (!map.has(id)) throw new TypeError(`Unknown ${key} ID: ${id}`);
      }
    }
    if (locusFlip) {
      runtime.validateConfiguration(options, model.data?.tree);
      finishLocusFlip();
    }
    const sourceScene = runtime.getScene();
    const previousEffective = { ...runtime.config };
    const before = record && model.data ? previousConfigPatch(runtime.config, options) : null;
    runtime.configure(options, model.data?.tree);
    const effects = configurationEffects(previousEffective, runtime.config);
    cancelTreePresentationPreview();
    sceneCommit = sceneCommitForImpact(sourceScene, effects);
    return commitEdit(() => ({
      change: before ? { kind: "config", undo: before, redo: clonePlainValue(options) } : null,
      event: { type: "config.change", config: runtime.config },
    }), { notify });
  }

  function highlightedGeneIds() {
    if (plotSelection.kind === "clusters") return highlightGeneIds;
    const loci = selectedLoci();
    if (!loci.size) return highlightGeneIds;
    const ids = new Set(highlightGeneIds);
    for (const locusUid of loci) {
      for (const gene of model.index?.locusById.get(locusUid)?.genes || []) ids.add(gene.uid);
    }
    return ids;
  }

  function selectionIds(kind, ids) {
    const records = kind === "clusters" ? (plotIndex || model.index)?.clusterById : (plotIndex || model.index)?.locusById;
    if (!records) return new Set(ids);
    const selected = new Set();
    for (const uid of ids) {
      const record = recordForId(records, uid);
      if (record && !chartState.excludedClusters.has(kind === "clusters" ? record.uid : record.clusterUid) &&
          (kind === "clusters" || !chartState.excludedLoci.has(record.uid))) selected.add(record.uid);
    }
    return selected;
  }

  function selectPlotRecord(kind, uid, { range = false, subtract = false } = {}) {
    const order = kind === "clusters" ? displayClusterOrder() : displayClusterOrder().flatMap((id) =>
      runtime.lookup.clusterData(id).loci.map((locus) => locus.uid));
    const selected = selectionRange(order, kind === plotSelection.kind ? selectionAnchor : null, uid, range);
    const ids = new Set(plotSelection.kind === kind ? plotSelection.ids : []);
    if (selected.ranged) {
      for (const id of selected.ids) {
        if (subtract) ids.delete(id); else ids.add(id);
      }
    } else if (subtract || ids.has(uid)) ids.delete(uid);
    else ids.add(uid);
    my.selection({ kind, ids });
    if (ids.size) selectionAnchor = selected.anchor;
  }

  function locusForId(uid) {
    return recordForId(model.index?.locusById, uid);
  }

  const chooseLegendColour = (group) => {
    const picker = container.select("input.colourPicker");
    picker.on("change", () => {
      my.patch([{
        type: "groups.update",
        ids: [group.uid],
        changes: { colour: picker.node().value },
      }]);
    });
    picker.node().click();
  };
  const setScaleBarLength = (providedValue) => {
    const value = Number(
      providedValue ?? prompt("Enter new length (bp):", runtime.config.scaleBar.basePair)
    );
    if (Number.isFinite(value) && value > 0) my.config({ scaleBar: { basePair: value } });
  };
  const renameRecord = (event, type, record) => {
    if (event.defaultPrevented) return;
    const field = type === "clusters" ? "name" : "label";
    const value = prompt("Enter new value:", record[field] || record.uid);
    if (value) my.patch([{ type: `${type}.update`, ids: [record.uid], changes: { [field]: value } }]);
  };
  // Both renderers delegate mutations to the same controller. Raster input
  // adapts stable IDs back to source records at its boundary; SVG already
  // receives those records through its D3 joins.
  const rendererInteractions = {
    ...interactionController,
    renameCluster: (event, cluster) => {
      if (!event.shiftKey && !event.ctrlKey && !event.metaKey) renameRecord(event, "clusters", cluster);
    },
    isDragging: () => isDragging(chartState),
    rotateTreeNode: (uid) => {
      if (!container) return;
      const node = model.data.tree?.nodes.find((entry) => entry.uid === uid);
      if (!node?.children) return;
      beginInteractionState();
      const treeMotion = {
        previousTree: {
          ...plotData.tree,
          nodes: plotData.tree.nodes.map((entry) => ({
            ...entry,
            children: entry.children ? [...entry.children] : undefined,
          })),
        },
        previousScene: runtime.getScene(),
      };
      sceneCommit = collapsedRowsKey() === "[]" ? { sourceScene: runtime.getScene(), changes: {} } : null;
      node.children.reverse();
      plotDataDirty = true;
      chartState = createChartState(model.data, chartState);
      runtime.setChartState(chartState);
      redraw({ treeMotion });
      commitInteractionState();
    },
    showTreeActions: (event, uid) => {
      if (!container || plotOverlay?.isOpen || annotationOverlay?.isOpen || retainedOverlay?.isOpen) return;
      if (!treeNodeActions) treeNodeActions = createTreeNodeActions(container.node(), {
        rotate: (id) => rendererInteractions.rotateTreeNode(id),
        toggle: (id) => rendererInteractions.activateTreeNode(id),
        isCollapsed: (id) => Boolean(model.data.tree?.presentation?.subtrees?.[id]?.rowsCollapsed),
      });
      treeNodeActions.show(event, uid);
    },
    hideTreeActions: () => treeNodeActions?.scheduleHide(),
    focusTreeActions: () => treeNodeActions?.focus(),
    activateTreeNode: (uid) => {
      const collapsed = model.data.tree?.presentation?.subtrees?.[uid]?.rowsCollapsed;
      my.patch([{ type: "tree.presentation.update", scope: "subtree", ids: [uid],
        changes: { rowsCollapsed: collapsed ? null : true } }]);
    },
    toggleLocusSelection: (locus, options) => selectPlotRecord("loci", locus.uid, options),
    toggleClusterSelection: (uid, options) => selectPlotRecord("clusters", uid, options),
    onGeneClick: (event, gene) => {
      // Selection modifiers belong to the containing locus.
      if (event.shiftKey || event.ctrlKey || event.metaKey) return;
      (runtime.config.gene.shape.onClick || ((_, record) => anchorGene(record)))(event, gene);
    },
    showTreeMenu: (...args) => { treeNodeActions?.hide(); retainedOverlay?.showTreeMenu(...args); },
    showClusterTreeMenu: (event, cluster) => {
      const uid = cluster.uid ?? cluster;
      const group = organization?.groups.find((entry) => entry.members.includes(uid));
      if (group) {
        event.preventDefault(); event.stopPropagation();
        const expanded = organization.expanded.includes(group.id);
        const contents = container.node().ownerDocument.createElement("div");
        contents.className = "tooltip-contents";
        const button = contents.ownerDocument.createElement("button"); button.type = "button";
        button.textContent = expanded ? "Collapse group" : "Expand group";
        button.onclick = () => { retainedOverlay.hide(); my.expandOrganizationGroup(group.id, !expanded); };
        contents.append(button); retainedOverlay?.show(event, select(contents));
        return;
      }
      const leaf = plotData?.tree?.nodes.find((node) => node.cluster === uid);
      if (leaf) retainedOverlay?.showTreeMenu(event, leaf.uid);
    },
    showGeneMenu: (...args) => retainedOverlay?.showGeneMenu(...args),
    showGroupMenu: (...args) => retainedOverlay?.showGroupMenu(...args),
    setScaleBarLength,
    chooseLegendColour,
    legendColour: (event, group) => {
      if (runtime.config.legend.onClickSymbol) {
        runtime.config.legend.onClickSymbol(event, group);
      } else {
        chooseLegendColour(group);
      }
    },
    legendText: (event, group) =>
      runtime.config.legend.onClickText ? runtime.config.legend.onClickText(event, group) : renameRecord(event, "groups", group),
    legendMenu: (event, group) => retainedOverlay.showGroupMenu(event, group),
    domainLegendMenu: (event, domain) => retainedOverlay.showDomainMenu(event, domain),
  };

  const targetForEvent = (canvasNode, event) =>
    hitTestCanvas({
      // A canvas can only have one rendering context. WebGPU owns the
      // visible surface, so use its transparent 2D text/chrome overlay
      // for the metric-dependent portions of hit testing instead.
      canvas: rasterHitSurface,
      scene: runtime.getScene(),
      camera: getCamera(chartState),
      config: runtime.renderConfig,
      event,
      tree: plotData.tree,
      treeDragging: isDragging(chartState),
    });
  const locusForTarget = (target) =>
    target?.locusUid || runtime.lookup.geneData(target?.geneUid)?.locusUid || null;
  const rasterBindings = createRasterInteractionBindings({
    interactions: rendererInteractions,
    getGene: runtime.lookup.geneData,
    getLocus: runtime.lookup.locusData,
  });
  const rasterInteraction = createRasterInteraction({
    targetForEvent,
    worldPoint: (surface, event) =>
      worldPoint(surface, event, getCamera(chartState)),
    locusForTarget,
    setHoverLocus: (locusUid) => {
      if (canvasHoverLocusUid === locusUid) return false;
      canvasHoverLocusUid = locusUid;
      scheduleScenePaint();
      return true;
    },
    warmLocus: (uid) => { if (isCanvasRenderer(runtime.config.plot.renderer)) canvasBackend.warmLocus(uid); },
    beginMotion: rasterMotion.begin,
    endMotion: rasterMotion.end,
    setCursor: (surface, cursor) => select(surface).style("cursor", cursor),
    ...rasterBindings,
  });

  function sceneFrame(scene) {
    const treeMotion = rasterAnimation?.tree;
    return {
      scene, camera: getCamera(chartState), config: runtime.renderConfig,
      scales: runtime.scales, pixelRatio: rasterMotion.pixelRatio(), tree: plotData.tree,
      hideCollapseLine: isRasterRenderer(runtime.config.plot.renderer),
      preview: scenePreview, hoverLocusUid: canvasHoverLocusUid,
      suppressLocusHover: scenePreview?.type === "locus-flip",
      previousTree: treeMotion?.previousTree, previousTreeScene: treeMotion?.previousScene,
      treeTargetScene: treeMotion?.targetScene, treeProgress: treeMotion ? rasterAnimation.progress : 1,
      highlightGeneIds: highlightedGeneIds(), highlightLinkIds, highlightLocusIds: selectedLoci(),
      highlightClusterIds: selectedClusterIds(),
    };
  }

  function paintScene() {
    if (previewPaintFrame !== null) cancelAnimationFrame(previewPaintFrame);
    previewPaintFrame = null;
    if (!container || !runtime.getScene()) return;
    if (isRasterRenderer(runtime.config.plot.renderer)) return paintRaster();
    return paintSvg();
  }

  function paintSvg({ presentationOnly = false, previousScene = null, animate = false, treeMotion = null } = {}) {
    paintCollapseLine();
    const svg = container?.select("svg.clusterMap");
    if (!svg || svg.empty()) return;
    updateFigureSurface();
    return rendererLifecycle.paint("svg", { ...sceneFrame(runtime.getScene()),
      plot: svg.select("g.clusterMapG"), data: plotData, presentationOnly, previousScene, animate,
      previousTree: treeMotion?.previousTree, previousTreeScene: treeMotion?.previousScene,
      annotationViewport: hasInitialView ? worldViewport(getCamera(chartState), svg.node().getBoundingClientRect()) : null,
      transition: animate ? createTransition().duration(runtime.config.plot.transitionDuration) : null,
      ids: runtime.ids, interactions: rendererInteractions });
  }

  function recordBounds({ genes = [], links = [], loci = [], clusters = [] } = {}, { visibleOnly = false } = {}) {
    const scene = runtime.getScene();
    if (!container || !scene) return null;
    let bounds = null;
    const include = (candidate) => { bounds = includeBounds(bounds, candidate); };
    for (const [kind, ids] of Object.entries({ genes, loci, clusters })) {
      for (const uid of ids) {
        const record = scene[kind].get(uid);
        if (!visibleOnly || kind !== "genes" || record?.visible) include(record?.bounds);
      }
    }
    for (const uid of links) {
      const rendered = scene.links.get(uid);
      if (visibleOnly && (!runtime.renderConfig.link.show || !rendered?.visible)) continue;
      if (rendered?.bounds) {
        include(rendered.bounds);
        continue;
      }
      // The data editor intentionally includes links that are hidden by a
      // threshold or best-match setting. They have no scene ribbon, but
      // their endpoints remain useful, focusable context.
      const link = model.index?.linkById.get(uid);
      include(scene.genes.get(link?.query.uid)?.bounds);
      include(scene.genes.get(link?.target.uid)?.bounds);
    }
    return bounds;
  }

  function chartSurface() {
    return isRasterRenderer(runtime.config.plot.renderer) ? rasterCanvas : container?.select("svg.clusterMap").node();
  }

  function focusCamera(ids = {}) {
    const bounds = recordBounds(ids);
    const node = chartSurface();
    if (!bounds || !node) return false;
    const viewport = node.getBoundingClientRect();
    const camera = fitCameraForBounds({
      bounds,
      viewport,
      padding: 56,
      constrainScale: constrainZoom,
    });
    if (!camera) return false;
    my.camera(camera);
    return true;
  }

  function paintRaster() {
    const renderer = runtime.config.plot.renderer;
    const animation = rasterAnimation?.renderer === "canvas" ? rasterAnimation : null;
    const scene = (locusFlip?.renderer === "canvas" ? locusFlip.sourceScene : null) || rasterScene || runtime.getScene();
    if (!rasterCanvas || !scene) return null;
    updateFigureSurface();
    const result = rendererLifecycle.paint(renderer, { ...sceneFrame(scene),
      canvas: rasterCanvas, overlayCanvas, dimensions: rasterCanvas.getBoundingClientRect(),
      previousScene: animation?.previousScene, progress: animation?.progress });
    paintCollapseLine(true);
    paintMinimap();
    return result;
  }

  function paintMinimap() {
    if (!minimapCanvas) return;
    rasterMinimap.paint({ minimap: minimapCanvas, surface: rasterCanvas,
      camera: getCamera(chartState), pixelRatio: globalThis.devicePixelRatio || 1 });
  }

  function renderMinimapBase({ canvas, scene, projection }) {
    const options = runtime.config.plot.minimap;
    // At less than half a pixel per row, tracks give a useful overview
    // without projecting every offscreen gene into the live scene.
    const tracksOnly = minimapUsesTracksOnly(scene, options, projection, runtime.config.cluster.spacing);
    const pixelRatio = globalThis.devicePixelRatio || 1;
    const config = tracksOnly ? { ...runtime.renderConfig, locus: { ...runtime.renderConfig.locus,
      trackBar: { ...runtime.renderConfig.locus.trackBar,
        stroke: Math.max(runtime.renderConfig.locus.trackBar.stroke, 1 / (projection.scaleY * pixelRatio)) } } }
      : runtime.renderConfig;
    renderCanvas({ canvas, scene, tree: plotData.tree, treeTrackAnchor: false,
      camera: { x: projection.x, y: projection.y, k: projection.scaleY, kx: projection.scaleX, ky: projection.scaleY },
      config, scales: runtime.scales, dimensions: projection, fullScene: true,
      trackOpacity: tracksOnly ? Math.min(1, 0.5 * projection.frame.height * pixelRatio / scene.clusters.size) : 1,
      layers: CANVAS_LAYERS.filter((layer) => layer !== "geneLabels" && layer !== "chrome" &&
        (!tracksOnly || layer !== "genes") && (options.showLinks || layer !== "links" && layer !== "linkLabels")),
      pixelRatio });
  }

  function scheduleMinimapBase(scene) {
    const options = runtime.config.plot.minimap;
    if (!minimapCanvas || !options?.show) return;
    const bounds = plotData.tree && runtime.config.tree.show
      ? figureSurface.bounds(container.node(), scene, runtime.renderConfig, plotData.tree)
      : scene.figureBounds || scene.bounds;
    const projection = createMinimapProjection({ bounds, width: options.width, height: options.height });
    if (bounds !== scene.figureBounds) scene = { ...scene, figureBounds: bounds };
    rasterMinimap.scheduleBase({ scene, minimap: minimapCanvas, options,
      renderBase: renderMinimapBase, onPaint: paintMinimap });
  }

  function stopRasterAnimation() {
    if (rasterAnimation?.flipPreview && scenePreview === rasterAnimation.flipPreview) scenePreview = null;
    rasterAnimation?.cancel();
    rasterAnimation = null;
  }

  function animateRaster(scene, animate, sourceScene, treeMotion, flippedLoci) {
    const renderer = runtime.config.plot.renderer;
    const useWebGpu = isWebGpuRenderer(renderer);
    const previousScene = useWebGpu ? rasterScene : rasterAnimation?.previousScene || rasterScene;
    stopRasterAnimation();
    const duration = runtime.config.plot.transitionDuration;
    // Retain GPU geometry for pure locus flips; fall back for other changes.
    const flipPreview = useWebGpu && previousScene === sourceScene && flippedLoci?.length
      ? createLocusFlipTransition(previousScene, scene, flippedLoci, {
          clusterLabelTexts: new Map(flippedLoci.flatMap((uid) => {
            const cluster = previousScene.loci.get(uid)?.cluster.uid;
            return cluster === undefined ? [] : [[cluster, runtime.locusTextForCluster(cluster)]];
          })),
        }) : null;
    const finish = () => {
      if (rasterAnimation?.flipPreview && scenePreview === rasterAnimation.flipPreview) scenePreview = null;
      rasterAnimation = null;
      rasterScene = scene;
      if (useWebGpu) webgpuBackend.setScene(scene, { sourceScene, scales: runtime.scales, config: runtime.renderConfig });
      paintScene();
    };
    if (!animate || !previousScene || !duration) { finish(); return; }
    if (!useWebGpu) rasterScene = scene;
    const transition = rasterAnimation = { renderer, previousScene, progress: 0, cancel: null,
      tree: treeMotion ? { ...treeMotion, targetScene: scene } : null };
    transition.cancel = runAnimation(duration, (progress) => {
      // Completion adopts the target scene and paints it in the same frame.
      // Painting it here first discards the retained animation geometry.
      if (rasterAnimation !== transition || progress >= 1) return;
      rasterAnimation.progress = progress;
      if (flipPreview) {
        scenePreview = rasterAnimation.flipPreview = locusFlipTransitionFrame(previousScene, flipPreview, progress, {
          alignLabels: runtime.config.cluster.alignLabels, labelWidthFor: runtime.measureClusterLabel,
        });
        rasterScene = previousScene;
      } else if (useWebGpu) rasterScene = interpolateScene(previousScene, scene, progress);
      paintScene();
    }, () => { if (rasterAnimation === transition) finish(); });
  }

  const minimapInteractions = {
    getSurface: () => rasterCanvas,
    getCamera: () => getCamera(chartState),
    moveCamera: (camera) => {
      const mainCanvas = rasterCanvas;
      if (!camera || !mainCanvas) return;
      // Go through D3 rather than mutating its private __zoom state. This
      // keeps the next wheel/pan gesture continuous with minimap navigation.
      select(mainCanvas).call(
        canvasZoom.transform,
        zoomIdentity.translate(camera.x, camera.y).scale(camera.k)
      );
      paintMinimap();
    },
    beginMotion: rasterMotion.begin,
    endMotion: rasterMotion.end,
    setCursor: (surface, cursor) => select(surface).style("cursor", cursor),
  };

  function redraw(options) {
    renderRevision++;
    try { redrawImpl(options); scheduleReadiness(); }
    catch (error) { failReadiness(error); throw error; }
  }
  function redrawImpl({ animate = true, synchronize = true, treeMotion = null, flippedLoci = null } = {}) {
    if (!model.data || !container) return;
    treeNodeActions?.hide();
    finishLocusFlip();
    const fonts = container.node().ownerDocument.fonts;
    if (fontSet !== fonts) {
      fontSet?.removeEventListener("loadingdone", fontsChanged);
      fontSet?.removeEventListener("loadingerror", fontsChanged);
      fontSet = fonts;
      fontSet?.addEventListener("loadingdone", fontsChanged);
      fontSet?.addEventListener("loadingerror", fontsChanged);
    }
    applyTheme(container.node(), uiAppearance);
    if (globalThis.getComputedStyle(container.node()).position === "static") container.style("position", "relative");
    container.style("isolation", "isolate");
    if (!themeMedia && globalThis.matchMedia) {
      themeMedia = globalThis.matchMedia("(prefers-color-scheme: dark)");
      themeMedia.addEventListener("change", systemThemeChanged);
    }
    const previousScene = runtime.getScene();
    const committedScene = sceneCommit;
    sceneCommit = null;
    if (!updatingOverlayMenu || !retainedOverlay?.isMenuOpenFor(model.data.tree)) {
      retainedOverlay?.hide(true);
    }
    if (plotDataDirty) {
      plotData = visibleChartData(model.data, chartState, organization);
      runtime.setDisplayOrder(organization?.order || null);
      plotIndex = plotData === model.data ? model.index : createChartIndex(plotData);
      runtime.setChartIndex(plotIndex);
      plotDataDirty = false;
    }
    plotSelection.ids = selectionIds(plotSelection.kind, plotSelection.ids);
    if (!plotSelection.ids.size) selectionAnchor = null;
    const data = plotData;

    const useCanvas = isCanvasRenderer(runtime.config.plot.renderer);
    const useWebGpu = isWebGpuRenderer(runtime.config.plot.renderer);
    const useRaster = isRasterRenderer(runtime.config.plot.renderer);
    rendererLifecycle.select(runtime.config.plot.renderer);
    if (rasterAnimation?.renderer !== runtime.config.plot.renderer) stopRasterAnimation();
    if (rasterCanvas?.dataset.renderer !== runtime.config.plot.renderer) rasterScene = null;
    if (!useRaster) { disposeRasterInteraction(); disposeRasterInteraction = () => {}; }
    const minimapOptions = runtime.config.plot.minimap || {};
    // The overview is a separate 2D canvas, so it works for both raster
    // backends. WebGPU owns only the main plot surface.
    const showMinimap = useRaster && minimapOptions.show;
    if (!useCanvas) cancelSceneWork();
    if (!showMinimap) rasterMinimap.clear();

    const svgSurface = ensureSvgSurface({
      container,
      data,
      ids: runtime.ids,
      zoom,
      zoomExtent,
      onZoom: (event, viewport) => {
        treeNodeActions?.hide();
        setCamera(chartState, event.transform);
        if (changeListeners.size && my.selection().ids.length) emitChange({ type: "camera.change" });
        positionFigureControls();
        updateOrganizationControls();
        applyCamera(viewport);
        updateFigureSurface();
        const svgNode = viewport.node()?.ownerSVGElement;
        // Raster mode has no SVG plot group. Camera synchronization still
        // dispatches its zoom callback, including while restoring a project.
        if (!isRasterRenderer(runtime.config.plot.renderer) && svgNode) updateSvgAnnotationViewport(viewport.select("g.clusterMapG"), runtime.getScene(), scenePreview,
          worldViewport(getCamera(chartState), svgNode.getBoundingClientRect()));
        annotationOverlay?.refresh();
        plotOverlay?.refresh();
      },
      onZoomStart: (surface) => surface.attr("cursor", "grabbing"),
      onZoomEnd: (surface) => surface.attr("cursor", "grab"),
    });
    const { svg } = svgSurface;
    zoom = svgSurface.zoom;
    const rasterSurface = ensureRasterSurface({
      container,
      data,
      renderer: runtime.config.plot.renderer,
      showRaster: useRaster,
      showWebGpu: useWebGpu,
      showMinimap,
      minimap: minimapOptions,
      zoom: canvasZoom,
      zoomExtent,
      onZoom: (event) => {
        treeNodeActions?.hide();
        setCamera(chartState, event.transform);
        if (changeListeners.size && my.selection().ids.length) emitChange({ type: "camera.change" });
        positionFigureControls();
        updateOrganizationControls();
        annotationOverlay?.refresh();
        plotOverlay?.refresh();
        scheduleScenePaint();
      },
      onZoomStart: (surface) => {
        rasterMotion.begin();
        select(surface).style("cursor", "grabbing");
      },
      onZoomEnd: (surface) => {
        select(surface).style("cursor", "grab");
        rasterMotion.end();
      },
    });
    const { canvas, webgpuOverlay, minimap } = rasterSurface;
    rasterCanvas = canvas.node(); overlayCanvas = webgpuOverlay.node(); minimapCanvas = minimap.node();
    canvasZoom = rasterSurface.zoom;
    svg.style("display", useRaster ? "none" : null);
    if (retainedOverlay?.node !== svgSurface.tooltip.node()) {
      retainedOverlay?.dispose();
      retainedOverlay = createHtmlOverlay({
        tooltip: svgSurface.tooltip,
        scales: runtime.scales,
        eventNamespace: `.${runtime.ids.root}-tooltip`,
        actions: {
          redraw,
          treeControls: () => ({ tree: model.data.tree, clusters: model.data.clusters, config: runtime.renderConfig.tree,
            patch: (ops) => ops.some(isTreeTopologyOperation) ? my.patch(ops) : updateFromOverlayMenu(() => my.patch(ops)),
            rotate: (uid) => updateFromOverlayMenu(() => rendererInteractions.rotateTreeNode(uid)) }),
          updateGene: (gene, changes) => updateFromOverlayMenu(() => my.patch([
            { type: "genes.update", ids: [gene.uid], changes },
          ])),
          domainColours: () => domainColourMap(model.data),
          domainColour,
          updateDomain: (gene, index, changes) => updateFromOverlayMenu(() => my.patch([
            { type: "domains.update", geneId: gene.uid, index, changes },
          ])),
          domainTargets: (domain) => model.data.clusters.flatMap((cluster) => cluster.loci.flatMap((locus) => locus.genes.flatMap((gene) =>
            (gene.domains || []).flatMap((item, index) => domainIdentity(item) === domainIdentity(domain) && (item.source || "") === (domain.source || "") ? [{ geneId: gene.uid, index }] : [])))),
          updateDomains: (targets, changes) => {
            const update = () => my.patch(targets.map(({ geneId, index }) => ({ type: "domains.update", geneId, index, changes })));
            return changes.hidden ? update() : updateFromOverlayMenu(update);
          },
          updateGroup: (group, changes) => {
            const update = () => my.patch([{ type: "groups.update", ids: [group.uid], changes }]);
            return changes.hidden === true ? update() : updateFromOverlayMenu(update);
          },
          mergeGroups: (target, sourceIds) => my.patch([{
            type: "groups.merge",
            targetId: target.uid,
            sourceIds,
          }]),
          anchorGene: (gene, position) => anchorGene(gene, { flipMismatchedLoci: true, position }),
          get revealGene() { return runtime.config.gene.shape.onReveal; },
          get revealGroup() { return runtime.config.legend.onReveal; },
          getGroups: () => model.data.groups,
        },
      });
      container
        .select("div.tooltip")
        .on("mouseenter", retainedOverlay.enter)
        .on("mouseleave", retainedOverlay.leave);
    }
    rasterHitSurface = useWebGpu ? webgpuOverlay.node() : canvas.node();
    if (useRaster) {
      canvasZoom.filter(function (event) { return rasterInteraction.zoomFilter(this, event); });
      disposeRasterInteraction = rasterInteraction.bind(canvas);

      if (showMinimap) rasterMinimap.bind(minimap, minimapInteractions);
    }
    // The currently displayed renderer can change without changing the chart
    // camera. Keep D3's per-surface gesture state aligned before a newly
    // created SVG or canvas receives its first interaction.
    const camera = getCamera(chartState);
    syncCameraZoom({ surface: svg, zoom, camera });
    syncCameraZoom({ surface: canvas, zoom: canvasZoom, camera });
    applyCamera(svg.select("g.clusterMapViewport"));

    const presentationOnly = Boolean(committedScene?.changes.presentationOnly);
    const scene = runtime.updateScene(data, { ...committedScene, synchronize, sourceData: model.data });

    if (useRaster) {
      if (!hasInitialView) fitInitialView(canvas, scene);
      scheduleMinimapBase(scene);
      animateRaster(scene, hasInitialView && animate, committedScene?.sourceScene, treeMotion, flippedLoci);
    } else {
      paintSvg({ presentationOnly, previousScene, animate: hasInitialView && animate, treeMotion });

      if (!hasInitialView) fitInitialView(svg, scene);
    }
    updateFigureSurface();
    updateOrganizationControls();
    if (runtime.config.annotations.enabled && plotData.clusters?.length) {
      annotationUiContext = {
        surfaces: [useRaster ? canvas.node() : svg.node()],
        getScene: () => runtime.getScene(), getPreview: () => scenePreview,
        getCamera: () => getCamera(chartState),
        isBusy: () => isDragging(chartState) || Boolean(rasterAnimation), claimEditHover, onEditMenuOpen,
      };
      if (annotationOverlay) annotationOverlay.update(annotationUiContext);
      else if (!annotationUiLoad) {
        annotationUiLoad = import("../annotations/overlay.mjs").then(({ createAnnotationOverlay }) => {
          if (!annotationUiContext) return;
          annotationOverlay = createAnnotationOverlay({ container: container.node(), annotationApi: {
            ANNOTATION_DEFAULTS, ANNOTATION_PALETTES, resolveAnnotationScale,
            annotationPanelsForFrame, annotationPanelBounds, hitTestAnnotationCell },
            editData: (panelUid) => !container.node().dispatchEvent(new CustomEvent("clustermap:edit-annotation", {
              bubbles: true, cancelable: true, detail: { chart: my, panelUid },
            })),
            getData: () => model.data,
            patch: (operations) => my.patch(operations) });
          annotationOverlay.update(annotationUiContext);
        }).catch((error) => console.error("Could not load optional annotation controls", error))
          .finally(() => { annotationUiLoad = null; });
      }
    } else {
      annotationUiContext = null;
      annotationOverlay?.dispose(); annotationOverlay = null;
    }
    plotUiContext = { surface: useRaster ? canvas.node() : svg.node(), getScene: () => runtime.getScene(),
      getCamera: () => getCamera(chartState), isBusy: () => isDragging(chartState) || Boolean(rasterAnimation), claimEditHover, onEditMenuOpen };
    if (!plotSettingsToolbar) {
      const toolbar = container.node().ownerDocument.createElement("div");
      toolbar.className = "cm-plot-settings-toolbar";
      toolbar.setAttribute("role", "group"); toolbar.setAttribute("aria-label", "Figure settings");
      for (const kind of ["labels", "plot"]) {
        const button = container.node().ownerDocument.createElement("button");
        button.type = "button"; button.textContent = kind === "labels" ? "Edit labels" : "Edit plot"; button.dataset.kind = kind;
        button.setAttribute("aria-label", `Edit ${kind === "labels" ? "cluster labels" : "plot"}`);
        button.setAttribute("aria-haspopup", "dialog");
        button.onclick = () => loadPlotUi().then((overlay) => overlay?.open(kind, button));
        toolbar.append(button);
      }
      const host = container.node();
      const reveal = (kind) => {
        clearTimeout(figureControlTimer); figureControlTimer = null;
        for (const button of toolbar.querySelectorAll("button")) button.toggleAttribute("data-revealed", button.dataset.kind === kind);
      };
      hideFigureControls = () => reveal(null);
      const hideLater = () => { clearTimeout(figureControlTimer); figureControlTimer = setTimeout(() => reveal(null), 350); };
      let touchStart = null;
      const regionAt = (event) => {
        const button = event.target.closest?.(".cm-plot-settings-toolbar button");
        if (button) return button.dataset.kind;
        const contains = (rect) => rect && event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom;
        return contains(figureControlRegions.labels) ? "labels" : contains(figureControlRegions.plot) ? "plot" : null;
      };
      const hover = (event) => {
        if (event.pointerType === "touch") {
          if (touchStart && Math.hypot(event.clientX - touchStart.x, event.clientY - touchStart.y) > 8) { touchStart = null; reveal(null); }
          return;
        }
        if (plotOverlay?.isOpen || annotationOverlay?.isOpen || retainedOverlay?.isOpen) { reveal(null); return; }
        const button = event.target.closest?.(".cm-plot-settings-toolbar button");
        if (button) { plotOverlay?.clearHover(); annotationOverlay?.clearHover(); reveal(button.dataset.kind); return; }
        if (event.buttons || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) { reveal(null); return; }
        if (plotOverlay?.hasHover || annotationOverlay?.hasHover) { reveal(null); return; }
        const kind = regionAt(event);
        if (kind) reveal(kind); else hideLater();
      };
      const touch = (event) => {
        if (event.pointerType !== "touch" || plotOverlay?.isOpen || annotationOverlay?.isOpen || retainedOverlay?.isOpen) return;
        touchStart = { x: event.clientX, y: event.clientY };
        const kind = regionAt(event);
        if (kind) { plotOverlay?.clearHover(); annotationOverlay?.clearHover(); }
        reveal(kind);
      };
      const touchEnd = () => { touchStart = null; };
      const touchCancel = () => { touchStart = null; reveal(null); };
      const leave = (event) => { if (event.pointerType !== "touch") hideLater(); };
      host.addEventListener("pointermove", hover);
      host.addEventListener("pointerleave", leave);
      host.addEventListener("pointerdown", touch);
      host.addEventListener("pointerup", touchEnd);
      host.addEventListener("pointercancel", touchCancel);
      detachFigureHover = () => {
        clearTimeout(figureControlTimer); hideFigureControls = () => {}; host.removeEventListener("pointermove", hover); host.removeEventListener("pointerleave", leave);
        host.removeEventListener("pointerdown", touch); host.removeEventListener("pointerup", touchEnd); host.removeEventListener("pointercancel", touchCancel);
      };
      host.append(toolbar); plotSettingsToolbar = toolbar;
    }
    plotSettingsToolbar.hidden = !data.clusters?.length;
    positionFigureControls();
    if (plotOverlay) plotOverlay.update(plotUiContext);
    else if (!plotUiLoad && data.clusters?.some((cluster) => cluster.loci?.some((locus) => locus.features?.length))) {
      loadPlotUi();
    }
    else if (!plotUiLoad && plotUiTrigger?.surface !== plotUiContext.surface) {
      clearPlotUiTrigger();
      const surface = plotUiContext.surface;
      const handler = (event) => {
        clearPlotUiTrigger();
        const point = { clientX: event.clientX, clientY: event.clientY, buttons: event.buttons,
          shiftKey: event.shiftKey, ctrlKey: event.ctrlKey, metaKey: event.metaKey, altKey: event.altKey };
        loadPlotUi().then((overlay) => { if (overlay && plotUiContext?.surface === surface) overlay.move(point); });
      };
      plotUiTrigger = { surface, handler };
      surface.addEventListener("pointermove", handler);
    }
  }

  // Anchor the controls to whole visible regions, independently of individual rows.
  function positionFigureControls() {
    const scene = runtime.getScene(), surface = chartSurface();
    if (!plotSettingsToolbar || plotSettingsToolbar.hidden || !scene?.bounds || !surface?.isConnected || !chartState) return;
    const box = surface.getBoundingClientRect(), host = container.node().getBoundingClientRect(), camera = getCamera(chartState);
    if (!box.width || !box.height || !camera.k) return;
    if (figureControlScene !== scene) {
      figureControlScene = scene;
      figureControlRows = [...scene.clusters.values()].sort((a, b) => a.y - b.y);
      figureControlLabels.clear();
    }
    const labels = plotSettingsToolbar.querySelector('[data-kind="labels"]');
    const plot = plotSettingsToolbar.querySelector('[data-kind="plot"]');
    const bounds = scene.bounds;
    const x1 = box.left + camera.x + bounds.minX * camera.k, x2 = box.left + camera.x + bounds.maxX * camera.k;
    const y1 = box.top + camera.y + bounds.minY * camera.k, y2 = box.top + camera.y + bounds.maxY * camera.k;
    const position = (button, right, top, left = null) => {
      button.hidden = false;
      const width = button.offsetWidth, height = button.offsetHeight;
      let x = Math.max(box.left + 4, Math.min(right - width, box.right - width - 4));
      let y = Math.max(box.top + 4, Math.min(top - height - 4, box.bottom - height - 4));
      // If there is no room above a label column, put the control beside it
      // rather than covering the first label's click and drag target.
      if (left !== null && top - height - 4 < box.top + 4) {
        if (right + width + 8 <= box.right) x = right + 4;
        else if (left - width - 8 >= box.left) x = left - width - 4;
      }
      const root = container.node(), nearby = root.parentElement || root;
      const obstacles = [root.querySelector("canvas.clusterMapMinimap"), nearby.querySelector(".cm-plot-selection-toolbar")];
      for (const element of obstacles) {
        const other = element?.getBoundingClientRect();
        if (!other?.width || !other.height || x >= other.right || x + width <= other.left || y >= other.bottom || y + height <= other.top) continue;
        if (other.bottom + height + 4 <= box.bottom) y = other.bottom + 4;
        else if (other.left - width - 4 >= box.left) x = other.left - width - 4;
      }
      if (left !== null && y + height > top && x < right && x + width > left) {
        if (right + width + 8 <= box.right) x = right + 4;
        else if (left - width - 8 >= box.left) x = left - width - 4;
      }
      button.style.left = `${x - host.left}px`; button.style.top = `${y - host.top}px`;
    };
    plot.hidden = x2 < box.left || x1 > box.right || y2 < box.top || y1 > box.bottom;
    figureControlRegions.plot = plot.hidden ? null : { left: Math.max(x1, box.left), right: Math.min(x2, box.right),
      top: Math.max(y1, box.top), bottom: Math.min(y2, box.bottom) };
    if (!plot.hidden) position(plot, Math.min(x2, box.right - 4), Math.max(y1, box.top));
    const label = clusterLabelLayout(runtime.renderConfig);
    const minY = -camera.y / camera.k - label.bottom;
    const maxY = box.height / camera.k - camera.y / camera.k - label.top;
    let low = 0, high = figureControlRows.length;
    while (low < high) { const mid = (low + high) >>> 1; if (figureControlRows[mid].y < minY) low = mid + 1; else high = mid; }
    let end = low;
    while (end < figureControlRows.length && figureControlRows[end].y <= maxY) end++;
    let labelBounds = null, labelLeft = Infinity, labelRight = -Infinity;
    // Sample visible rows to find the column edges, and cache measurements in
    // world coordinates so panning does not repeatedly measure text.
    const step = Math.max(1, Math.ceil((end - low) / 16));
    for (let i = low; i < end; i += step) {
      const row = figureControlRows[i];
      const anchor = box.left + camera.x + (row.x + row.info.x) * camera.k;
      if ((row.info.anchor === "end" && anchor < box.left) || (row.info.anchor === "start" && anchor > box.right)) continue;
      let world = figureControlLabels.get(row.source.uid);
      if (!world) {
        const measured = my.screenBounds({ clusterLabels: [row.source.uid] });
        if (!measured) continue;
        world = { left: (measured.left - box.left - camera.x) / camera.k, right: (measured.right - box.left - camera.x) / camera.k,
          top: (measured.top - box.top - camera.y) / camera.k };
        figureControlLabels.set(row.source.uid, world);
      }
      const candidate = { left: box.left + camera.x + world.left * camera.k, right: box.left + camera.x + world.right * camera.k,
        top: box.top + camera.y + world.top * camera.k };
      if (candidate.right < box.left || candidate.left > box.right) continue;
      labelBounds ||= candidate;
      labelLeft = Math.min(labelLeft, candidate.left); labelRight = Math.max(labelRight, candidate.right);
    }
    labels.hidden = !labelBounds;
    figureControlRegions.labels = labels.hidden ? null : { left: Math.max(box.left, labelLeft - 8), right: Math.min(box.right, labelRight + 8),
      top: Math.max(box.top, box.top + camera.y + (figureControlRows[low].y + label.top) * camera.k),
      bottom: Math.min(box.bottom, box.top + camera.y + (figureControlRows[end - 1].y + label.bottom) * camera.k) };
    if (labelBounds) position(labels, Math.min(labelRight, box.right - 4), Math.max(labelBounds.top, box.top), labelLeft);
  }

  function loadPlotUi() {
    if (plotOverlay) return Promise.resolve(plotOverlay);
    if (!plotUiLoad) plotUiLoad = import("../annotations/overlay.mjs").then(({ createPlotOverlay }) => {
      if (!plotUiContext || !container) return null;
      plotOverlay = createPlotOverlay({ container: container.node(), chart: my });
      plotOverlay.update(plotUiContext);
      return plotOverlay;
    }).catch((error) => { console.error("Could not load plot editing controls", error); return null; })
      .finally(() => { plotUiLoad = null; });
    return plotUiLoad;
  }

  my.placeSequenceFeature = (button) => {
    if (!button?.getBoundingClientRect) throw new TypeError("A placement control is required.");
    loadPlotUi().then((overlay) => overlay?.startFeaturePlacement(button));
    return my;
  };

  function fitInitialView(surface, scene) {
    const node = surface.node();
    if (!node) return;
    const raster = isRasterRenderer(runtime.config.plot.renderer);
    const cameraZoom = raster ? canvasZoom : zoom;
    if (!raster && !cameraZoom) return;
    const viewport = node.getBoundingClientRect();
    if (!viewport.width || !viewport.height) return;
    let bounds;
    if (raster) {
      bounds = figureSurface.bounds(node, scene, runtime.renderConfig, plotData.tree);
    } else {
      const box = surface.select("g.clusterMapG").node()?.getBBox();
      if (!box) return;
      bounds = { minX: box.x, maxX: box.x + box.width, minY: box.y, maxY: box.y + box.height };
    }
    const camera = fitCameraForBounds({
      bounds,
      viewport,
      // Oversized raster figures stay readable and crop from the top.
      minimumReadableScale: raster ? 1 : 0,
      constrainScale: constrainZoom,
    });
    if (!camera) return;
    if (cameraZoom) surface.call(cameraZoom.transform, zoomIdentity.translate(camera.x, camera.y).scale(camera.k));
    else setCamera(chartState, camera);
    hasInitialView = true;
  }

  function applyCamera(selection) {
    const { x, y, k } = getCamera(chartState);
    selection.attr("transform", `translate(${x}, ${y}) scale(${k})`);
  }

  // Host preference: deliberately absent from figure configuration/history.
  my.uiAppearance = function (mode) {
    if (!arguments.length) return uiAppearance;
    validateUiAppearance(mode);
    if (uiAppearance !== mode) { uiAppearance = mode; refreshUiAppearance(); }
    return my;
  };
  my.config = function (_) {
    if (!arguments.length) return clonePlainValue(runtime.config);
    applyConfiguration(_);
    return my;
  };
  /** Set or inspect persistent gene-label targets without changing the transient selection. */
  my.geneLabelScope = function (scope) {
    if (!arguments.length) return clonePlainValue(runtime.config.gene.label.scope);
    runtime.validateConfiguration({ gene: { label: { scope } } }, model.data?.tree);
    if (!model.index) throw new Error("Cannot set gene label targets before data is loaded.");
    for (const [key, map] of [["clusters", model.index.clusterById], ["loci", model.index.locusById], ["genes", model.index.geneById]]) {
      for (const id of scope[key] || []) if (!map.has(id)) throw new TypeError(`Unknown ${key} ID: ${id}`);
    }
    applyConfiguration({ gene: { label: { scope } } });
    return my;
  };
  /** Add targets to the labelled scope and enable labels in one undoable edit. */
  my.labelGenes = function (targets) {
    if (!targets || typeof targets !== "object" || Array.isArray(targets) || Object.keys(targets).some((key) => !["clusters", "loci", "genes"].includes(key))) throw new TypeError("Label targets must contain clusters, loci or genes.");
    if (!model.index) throw new Error("Cannot label genes before data is loaded.");
    const current = runtime.config.gene.label.scope;
    const scope = { mode: "selected" };
    for (const [key, map] of [["clusters", model.index.clusterById], ["loci", model.index.locusById], ["genes", model.index.geneById]]) {
      const ids = targets[key] ?? [];
      if (!Array.isArray(ids) || new Set(ids).size !== ids.length || ids.some((id) => !map.has(id))) throw new TypeError(`Invalid ${key} label targets.`);
      scope[key] = [...new Set([...(current.mode === "selected" ? current[key].filter((id) => map.has(id)) : []), ...ids])];
    }
    applyConfiguration({ gene: { label: { show: true, scope } } });
    return my;
  };
  const dataViews = new WeakMap(), visibleDataViews = new WeakMap();
  const dataReadView = (data, index, visible = false) => {
    if (!data) return data;
    const views = visible ? visibleDataViews : dataViews;
    let cached = views.get(data);
    if (!cached || cached.links !== data.links || cached.genes !== index.linksByGeneId || cached.pairs !== index.linksByClusterPair ||
        cached.geneById !== index.geneById || cached.locusById !== index.locusById) {
      const links = data.links, query = linkQuery(links, index, { visible });
      cached = { links, genes: index.linksByGeneId, pairs: index.linksByClusterPair, geneById: index.geneById, locusById: index.locusById,
        view: new Proxy(data, { get: (target, key, receiver) =>
          key === "links" ? query : Reflect.get(target, key, receiver) }) };
      views.set(data, cached);
    }
    return cached.view;
  };
  my.data = function (data) {
    if (!arguments.length) return dataReadView(model.data, model.index);
    if (!container) throw new Error("Cannot replace chart data before the chart is mounted.");
    const prepared = prepareData(normalizeChartData(data, runtime.config.tree));
    installData(prepared);
    container.datum(data);
    redraw();
    clearHistory(false);
    emitChange({ type: "data.replace" });
    emitHistoryChange();
    return my;
  };
  /** Supplied presentation-only organization; null returns to the committed tree order. */
  my.organizationView = function (view) {
    if (!arguments.length) return organization ? clonePlainValue(organization) : null;
    if (!container || !model.data) throw new Error("A mounted chart is required.");
    const next = view === null ? null : normalizeOrganizationView(view, model.data.clusters);
    cancelTreePresentationPreview(); cancelSceneWork();
    organization = next; plotDataDirty = true; sceneCommit = null;
    redraw({ animate: false });
    emitChange({ type: "organization.change", organization: my.organizationView() });
    return my;
  };
  /** Expand or collapse one supplied display group without changing the source data. */
  my.expandOrganizationGroup = function (id, expanded = true) {
    if (!organization || !organization.groups.some((group) => group.id === id)) throw new TypeError("Unknown organization group.");
    if (typeof expanded !== "boolean") throw new TypeError("Expanded must be a boolean.");
    const next = new Set(organization.expanded);
    if (expanded) next.add(id); else next.delete(id);
    if (next.size === organization.expanded.length && organization.expanded.every((value) => next.has(value))) return my;
    organization = { ...organization, expanded: [...next] };
    plotDataDirty = true; sceneCommit = null; cancelSceneWork(); redraw({ animate: false });
    emitChange({ type: "organization.change", organization: my.organizationView() });
    return my;
  };
  /** Wait for the initial interactive drawing and a browser paint opportunity. */
  my.whenReady = () => readiness?.promise ?? Promise.reject(new Error("Chart is not mounted."));
  /** Wait for the current committed rendering and animations to settle. */
  my.whenIdle = async () => {
    await my.whenReady();
    const originalContainer = container?.node(), originalReadiness = readiness;
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    while (true) {
      if (!container || container.node() !== originalContainer || !originalContainer?.isConnected || readiness !== originalReadiness) throw new DOMException("Chart was replaced or destroyed.", "AbortError");
      const revision = renderRevision;
      await frame();
      const svg = container?.node()?.querySelector("svg.clusterMap");
      const transitioning = svg && [svg, ...svg.querySelectorAll("*")].some((node) => node.__transition && Object.keys(node.__transition).length);
      if (transitioning || rasterAnimation || locusFlip || cancelClusterCommit || previewPaintFrame || revision !== renderRevision) continue;
      const status = my.rendererStatus();
      if (status?.state === "error") throw new Error(status.reason || "Renderer failed.");
      if (status?.state !== "active" && status?.state !== "fallback") continue;
      if (status.active === "webgpu") await webgpuBackend.whenWorkDone();
      await frame();
      if (!container || container.node() !== originalContainer || !originalContainer?.isConnected || readiness !== originalReadiness) throw new DOMException("Chart was replaced or destroyed.", "AbortError");
      if (revision === renderRevision && !rasterAnimation && !locusFlip && !cancelClusterCommit && !previewPaintFrame) return;
    }
  };
  my.visibleData = () => dataReadView(plotData, plotIndex, true);
  my.minimumGenes = function (value) {
    if (!arguments.length) return chartState?.minimumGenes ?? 0;
    if (!Number.isSafeInteger(value) || value < 0) throw new TypeError("Minimum genes must be a non-negative integer.");
    if (!chartState || !model.data) throw new Error("Cannot filter rows before the chart has rendered.");
    if (chartState.minimumGenes !== value) {
      const snapshot = stateSnapshots.serialize(chartState, model.data);
      snapshot.minimumGenes = value;
      setState(snapshot);
    }
    return my;
  };
  my.rowVisibilityCounts = function () {
    if (!model.data || !chartState) return { source: 0, eligible: 0, visible: 0 };
    const eligible = model.data.clusters.filter((cluster) => !chartState.excludedClusters.has(cluster.uid) &&
      cluster.loci.reduce((count, locus) => count + (chartState.excludedLoci.has(locus.uid) ? 0 : locus.genes.length), 0) >= chartState.minimumGenes).length;
    return { source: model.data.clusters.length, eligible, visible: plotData?.clusters.length ?? 0 };
  };
  /** Requested renderer and the actual WebGPU fallback state. */
  my.rendererStatus = () => {
    if (!container) return null;
    const requested = runtime.config.plot.renderer;
    if (requested !== "webgpu") return { requested, active: requested, state: "active", reason: null };
    const { state, reason } = webgpuBackend.status();
    return { requested, active: state === "active" ? "webgpu" : state === "fallback" ? "canvas" : null,
      state, reason };
  };
  /** Replace only the tree; biological data and chart indexes remain owned by the chart. */
  my.tree = function (tree) {
    if (!arguments.length) return model.data?.tree ? clonePlainValue(model.data.tree) : null;
    if (!container || !model.data) throw new Error("Cannot replace the tree before the chart has rendered.");
    const next = tree == null ? null : clonePlainValue(tree);
    if (next) {
      validateTree(next, model.data.clusters);
      validateTreePresentation(next, runtime.config.tree);
    }
    validateAnnotationPanels(model.data.annotationPanels, model.data.clusters, { tree: next });
    finishLocusFlip();
    cancelTreePresentationPreview();
    cancelSceneWork();
    const sourceScene = runtime.getScene();
    const hadCollapsedRows = Object.values(model.data.tree?.presentation?.subtrees || {}).some((entry) => entry.rowsCollapsed);
    const hasCollapsedRows = Object.values(next?.presentation?.subtrees || {}).some((entry) => entry.rowsCollapsed);
    if (next) model.data.tree = next;
    else delete model.data.tree;
    if (next) chartState.clusterOrder = treeClusterOrder(next);
    // With exclusions, regenerate the pruned tree and annotation aliases.
    // Otherwise plotData is model.data and the biological indexes remain valid.
    plotDataDirty = plotData !== model.data || hadCollapsedRows || hasCollapsedRows;
    sceneCommit = !plotDataDirty && sourceScene ? { sourceScene, changes: {} } : null;
    redraw({ animate: false });
    clearHistory(false);
    emitChange({ type: "tree.replace" });
    emitHistoryChange();
    return my;
  };
  my.remove = function ({ clusters = [], loci = [] } = {}) {
    if (!container || !chartState || !model.index) throw new Error("Cannot remove records before the chart has rendered.");
    const validate = (ids, records, kind) => {
      if (!Array.isArray(ids) || ids.some((uid) => !records.has(uid))) throw new TypeError(`Unknown ${kind} IDs.`);
    };
    validate(clusters, model.index.clusterById, "cluster");
    validate(loci, model.index.locusById, "locus");
    finishLocusFlip();
    cancelTreePresentationPreview();
    const snapshot = stateSnapshots.serialize(chartState, model.data);
    snapshot.excludedClusters = [...new Set([...(snapshot.excludedClusters || []), ...clusters])];
    snapshot.excludedLoci = [...new Set([...(snapshot.excludedLoci || []), ...loci])];
    if (snapshot.excludedClusters.length !== chartState.excludedClusters.size ||
        snapshot.excludedLoci.length !== chartState.excludedLoci.size) setState(snapshot);
    return my;
  };
  /** Keep selected visible clusters and loci, excluding the rest from the plot. */
  my.keep = function (targets = { [plotSelection.kind]: [...plotSelection.ids] }) {
    if (!container || !chartState || !model.index) throw new Error("Cannot keep records before the chart has rendered.");
    const { clusters = [], loci = [] } = targets || {};
    if (!Array.isArray(clusters) || !Array.isArray(loci)) throw new TypeError("Cluster and locus IDs must be arrays.");
    const clusterIds = new Set(clusters), locusIds = new Set(loci);
    if (!clusterIds.size && !locusIds.size) return my;
    const visibleClusters = new Set(plotData.clusters.map((cluster) => cluster.uid));
    const visibleLoci = new Set(plotData.clusters.flatMap((cluster) => cluster.loci.map((locus) => locus.uid)));
    if ([...clusterIds].some((uid) => !visibleClusters.has(uid)) || [...locusIds].some((uid) => !visibleLoci.has(uid))) {
      throw new TypeError("Keep requires visible cluster and locus IDs.");
    }
    const excludedClusters = [], excludedLoci = [];
    for (const cluster of plotData.clusters) {
      if (clusterIds.has(cluster.uid)) continue;
      if (!cluster.loci.some((locus) => locusIds.has(locus.uid))) excludedClusters.push(cluster.uid);
      else for (const locus of cluster.loci) if (!locusIds.has(locus.uid)) excludedLoci.push(locus.uid);
    }
    return my.remove({ clusters: excludedClusters, loci: excludedLoci });
  };
  /** A serializable layout and camera snapshot for project persistence. */
  my.state = function (snapshot) {
    if (!arguments.length) return chartState ? stateSnapshots.serialize(chartState, model.data) : null;
    if (!container || !model.data) {
      throw new Error("Cannot replace chart state before the chart has rendered.");
    }
    setState(snapshot);
    return my;
  };
  /** Move the camera without replacing layout state or changing history. */
  my.camera = function (camera) {
    if (!arguments.length) return chartState ? { ...getCamera(chartState) } : null;
    if (!container || !chartState) throw new Error("Cannot set the camera before the chart has rendered.");
    if (!camera || typeof camera !== "object" ||
        ![camera.x, camera.y, camera.k].every(Number.isFinite) || camera.k <= 0) {
      throw new TypeError("Camera requires finite x/y and a positive scale.");
    }
    renderRevision++;
    const next = { x: camera.x, y: camera.y, k: camera.k };
    const svg = container.select("svg.clusterMap");
    const canvas = container.select("canvas.clusterMapCanvas");
    // Each surface maintains its own D3 gesture transform. Synchronize both so
    // switching renderer or starting the next gesture cannot restore an old view.
    setCamera(chartState, next);
    syncCameraZoom({ surface: svg, zoom, camera: next });
    syncCameraZoom({ surface: canvas, zoom: canvasZoom, camera: next });
    if (!isRasterRenderer(runtime.config.plot.renderer) && !svg.empty()) {
      const viewport = svg.select("g.clusterMapViewport");
      applyCamera(viewport);
      updateFigureSurface();
      updateSvgAnnotationViewport(viewport.select("g.clusterMapG"), runtime.getScene(), scenePreview,
        worldViewport(getCamera(chartState), svg.node().getBoundingClientRect()));
      positionFigureControls(); updateOrganizationControls(); annotationOverlay?.refresh(); plotOverlay?.refresh();
    }
    hasInitialView = true;
    return my;
  };
  /** Frame the figure without changing layout or history. Padding is in world units. */
  my.fitFigure = function ({ padding = 20, minimumReadableScale = null } = {}) {
    if (!container || !chartState) throw new Error("Cannot fit the figure before the chart has rendered.");
    if (!Number.isFinite(padding) || padding < 0 ||
        (minimumReadableScale !== null && (!Number.isFinite(minimumReadableScale) || minimumReadableScale < 0))) {
      throw new TypeError("Figure padding and minimum readable scale must be finite and nonnegative.");
    }
    const node = chartSurface();
    const bounds = figureSurface.bounds(container.node(), runtime.getScene(), runtime.renderConfig, plotData?.tree);
    if (!node || !bounds) return my;
    const camera = fitCameraForBounds({
      bounds: { minX: bounds.minX - padding, maxX: bounds.maxX + padding,
        minY: bounds.minY - padding, maxY: bounds.maxY + padding },
      viewport: node.getBoundingClientRect(),
      padding: 0,
      maximumFitScale: Infinity,
      minimumReadableScale: minimumReadableScale ?? (isRasterRenderer(runtime.config.plot.renderer) ? 1 : 0),
      constrainScale: constrainZoom,
    });
    if (camera) my.camera(camera);
    return my;
  };
  // All export forms use committed tree presentation, even during a preview.
  // Blob exports share source records; object snapshots own their data.
  function projectContent(data) {
    if (treePresentationPreview && data?.tree) {
      const tree = structuredClone(data.tree);
      applyTreeOperation(tree, treePresentationPreview.undo);
      data = { ...data, tree };
    }
    return { data, config: serializableConfig(runtime.config),
      state: chartState ? stateSnapshots.serialize(chartState, model.data) : null };
  }

  function projectForExport({ base, extensions = {} } = {}) {
    if (!model.data) throw new Error("Cannot export a project before the chart has rendered.");
    if (!isPlainObject(extensions)) throw new TypeError("Project extensions must be a plain object.");
    const fields = {};
    for (const key of Object.keys(extensions)) {
      const descriptor = Object.getOwnPropertyDescriptor(extensions, key);
      if (!("value" in descriptor)) throw new TypeError("Project export does not support accessors.");
      if (key === "linkEdits") continue;
      Object.defineProperty(fields, key, { value: descriptor.value, enumerable: true });
    }
    const links = model.data.links;
    let data = model.data, linkEdits;
    if (base !== undefined) {
      if (!(base instanceof CompactLinkStore || base instanceof FactorisedMatches || base instanceof MixedLinkStore) || !base.isUnedited ||
          !(links instanceof CompactLinkStore || links instanceof FactorisedMatches || links instanceof MixedLinkStore) || !links.sharesBase(base)) {
        throw new TypeError("Project export requires its original unedited link base.");
      }
      const { links: omitted, ...rest } = model.data;
      data = rest;
      linkEdits = links.snapshotEdits();
    } else {
      if (links instanceof FactorisedMatches || links instanceof MixedLinkStore) throw new TypeError("Project export requires the original link base.");
    }
    return { ...fields, format: projectFormat, version: projectVersion, ...projectContent(data),
      ...(linkEdits ? { linkEdits } : {}) };
  }

  /** Export one project format, optionally referencing a host-owned link base. */
  my.exportProject = (options) => projectObject(projectForExport(options));
  my.exportProjectBlob = (options) => projectBlob(projectForExport(options));

  /** Restore a project into the mounted chart or mount it directly. */
  my.loadProject = function (snapshot, { base, container: target } = {}) {
    if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) {
      throw new TypeError("A project snapshot must be an object.");
    }
    if (snapshot.format !== projectFormat || snapshot.version !== projectVersion) {
      throw new TypeError("Unsupported ClusterMap project snapshot.");
    }
    if (!snapshot.data || !snapshot.config) {
      throw new TypeError("A project snapshot requires data and config.");
    }
    if (target !== undefined && (!target || target.nodeType !== 1)) throw new TypeError("Project container must be an element.");
    if (!container && !target) throw new Error("A container is required to load a project before mounting.");
    if (container && target && target !== container.node()) throw new TypeError("A mounted chart cannot be moved to another container.");
    let data = snapshot.data;
    if (Object.hasOwn(snapshot, "linkEdits")) {
      if (!isPlainObject(data) || Object.hasOwn(data, "links") ||
          !(base instanceof CompactLinkStore || base instanceof FactorisedMatches || base instanceof MixedLinkStore)) {
        throw new TypeError("Project link edits require their original link base.");
      }
      data = { ...data, links: base.applyEdits(snapshot.linkEdits) };
    } else if (base !== undefined) throw new TypeError("Project does not contain link edits for a base.");
    const candidate = runtime.validateConfiguration(snapshot.config);
    const prepared = normalizeChartData(data, candidate.tree);
    const state = snapshot.state ? chartStateFromSnapshot(prepared, snapshot.state) : createChartState(prepared);
    runtime.validateConfiguration(snapshot.config, prepared.tree);
    // A project contains the committed groups, including their presentation.
    // Normal data imports still derive groups, and later structural edits
    // continue to refresh them when automatic grouping is enabled.
    const replacement = prepareData(prepared, state, { preserveGroups: Array.isArray(data.groups) });
    runtime.configure(snapshot.config, prepared.tree);
    if (target) container = select(target).attr("width", "100%").attr("height", "100%");
    installData(replacement);
    // Saved offsets are already expressed at the project's scale. Do not
    // reproject them from the scale of the previously mounted chart.
    runtime.adoptConfiguredScale();
    container.datum(prepared);
    hasInitialView = Boolean(snapshot.state);
    clearHistory(false);
    redraw({ animate: false });
    emitChange({ type: "data.replace" });
    emitChange({ type: "config.change", config: runtime.config });
    if (snapshot.state && changeListeners.size) emitChange({ type: "state.replace", state: stateSnapshots.serialize(chartState, model.data) });
    emitHistoryChange();
    return my;
  };
  // Do not name this `apply`: D3 invokes callable charts through
  // Function.prototype.apply when mounting them.
  my.patch = (operations, { mergeKey = null } = {}) => {
    if (!container || !model.data || !model.index) {
      throw new Error("Cannot patch chart data before the chart has rendered.");
    }
    finishLocusFlip();
    my.previewSequenceFeature(null);
    cancelTreePresentationPreview();
    applyPatch(operations, { mergeKey });
    return my;
  };
  /** Preview an existing symbol without changing project data or history. */
  my.previewSequenceFeature = (value) => {
    if (!value) {
      if (scenePreview?.type === "feature-position") { scenePreview = null; scheduleScenePaint(); }
      return my;
    }
    const locus = model.index?.locusById.get(value.locusId);
    const feature = locus?.features?.find((entry) => entry.uid === value.featureId), bio = locus?.bio || locus;
    if (!feature || !Number.isFinite(value.start) || !Number.isFinite(value.end) || value.start < bio.start || value.end > bio.end || value.end < value.start) return my;
    const role = value.role ?? feature.role, strand = value.strand ?? feature.strand;
    if (!sbolRole(role) || ![-1, 0, 1].includes(strand) ||
        (["promoter", "transcription_start_site"].includes(sbolRole(role)) && strand === 0) ||
        (value.colour != null && !parseColour(value.colour))) return my;
    if (scenePreview && scenePreview.type !== "feature-position") return my;
    scenePreview = { type: "feature-position", locusUid: value.locusId,
      feature: { uid: value.featureId, start: value.start, end: value.end, role, strand,
        name: value.name ?? feature.name, colour: value.colour === undefined ? feature.colour : value.colour } };
    scheduleScenePaint(); return my;
  };
  my.rotateTreeNode = (uid) => { cancelTreePresentationPreview(); rendererInteractions.rotateTreeNode(uid); return my; };
  /** Recursively order a clade by descendant leaf count. */
  my.ladderizeTree = ({ nodeId, direction = "ascending" } = {}) => my.patch([
    { type: "tree.ladderize", ...(nodeId === undefined ? {} : { nodeId }), direction },
  ]);
  /** Transient tree styles; patch commits once, null cancels the preview. */
  my.previewTreePresentation = (operations, { lineOnly = false } = {}) => {
    const tree = model.data?.tree;
    if (!operations && !treePresentationPreview) return my;
    if (!tree) throw new Error("Tree presentation preview requires a loaded tree.");
    if (operations && (!Array.isArray(operations) || operations.some((op) => !isTreePresentationOperation(op)))) {
      throw new TypeError("Only tree presentation operations can be previewed.");
    }
    if (lineOnly) {
      const op = operations?.[0], cut = op?.changes?.collapseCut;
      if (operations?.length !== 1 || op.type !== "tree.presentation.update" || op.scope !== "tree" ||
          Object.keys(op.changes || {}).length !== 1 || !cut ||
          Object.keys(cut).some((key) => !["height", "showLine"].includes(key)) ||
          (cut.height !== undefined && (!Number.isFinite(cut.height) || cut.height < 0)) ||
          (cut.showLine !== undefined && typeof cut.showLine !== "boolean")) {
        throw new TypeError("Line-only preview requires a valid collapse cut update.");
      }
      if (!treePresentationPreview) treePresentationPreview = { tree, undo: inverseTreeOperation(tree) };
      tree.presentation = { ...tree.presentation, collapseCut: { ...tree.presentation?.collapseCut, ...cut } };
      invalidateTreePresentation(tree);
      plotDataDirty = true;
      if (isRasterRenderer(runtime.config.plot.renderer)) paintCollapseLine();
      else {
        const svg = container?.select("svg.clusterMap");
        if (svg && svg.style("display") !== "none") previewSvgCollapseLine(svg.select("g.clusterMapG"),
          tree.presentation?.collapseCut?.showLine === false ? null : tree.presentation?.collapseCut?.height ?? null);
      }
      return my;
    }
    finishLocusFlip();
    cancelTreePresentationPreview();
    const sourceScene = runtime.getScene();
    const sceneRows = collapsedRowsKey(plotData?.tree);
    if (sourceScene) sceneCommit = { sourceScene, changes: { presentationOnly: true } };
    if (operations) {
      const undo = inverseTreeOperation(tree);
      try { applyChartOperations(model.data, model.index, operations, runtime.config.tree); }
      catch (error) { redraw({ animate: false }); throw error; }
      if (sceneRows !== collapsedRowsKey()) sceneCommit = null;
      treePresentationPreview = { tree, undo };
      plotDataDirty = true;
    }
    if (sceneRows !== collapsedRowsKey()) sceneCommit = null;
    redraw({ animate: false });
    return my;
  };
  my.canUndo = () => model.historyStatus().canUndo;
  my.canRedo = () => model.historyStatus().canRedo;
  my.clearHistory = () => {
    clearHistory();
    return my;
  };
  function replayHistory(direction) {
    finishLocusFlip();
    const cancelled = cancelTreePresentationPreview();
    const change = model.peek(direction);
    if (!change) { if (cancelled) redraw({ animate: false }); return my; }
    const value = change[direction];
    let event;
    if (change.kind === "patch") {
      event = applyPatch(value, { record: false, notify: false,
        automaticGroups: direction === "undo" ? change.groupsAutomaticBefore : change.groupsAutomaticAfter,
        groups: direction === "undo" ? change.undoGroups : change.redoGroups,
        state: direction === "undo" ? change.undoState : change.redoState });
    } else if (change.kind === "config") {
      event = applyConfiguration(value, { record: false, notify: false });
    } else if (change.kind === "state" && value) {
      event = setState(value, { record: false, notify: false });
    }
    commitEdit(() => ({ event }), { render: false, replay: direction });
    return my;
  }
  my.undo = () => replayHistory("undo");
  my.redo = () => replayHistory("redo");
  my.highlight = function (ids, { owner = null } = {}) {
    if (!arguments.length) return [...highlightGeneIds];
    const isScopedHighlight = ids && typeof ids === "object" && !Array.isArray(ids) && typeof ids[Symbol.iterator] !== "function";
    const nextGenes = new Set(isScopedHighlight ? ids.genes || [] : ids || []);
    const nextLinks = new Set(isScopedHighlight ? ids.links || [] : []);
    const clearing = !nextGenes.size && !nextLinks.size;
    if (clearing && owner !== null && highlightOwner !== owner) return my;
    highlightOwner = clearing ? null : owner;
    if (
      nextGenes.size === highlightGeneIds.size &&
      [...nextGenes].every((uid) => highlightGeneIds.has(uid)) &&
      nextLinks.size === highlightLinkIds.size &&
      [...nextLinks].every((uid) => highlightLinkIds.has(uid))
    ) return my;
    highlightGeneIds = nextGenes;
    highlightLinkIds = nextLinks;
    if (!container || !model.data) return my;
    if (isRasterRenderer(runtime.config.plot.renderer)) scheduleScenePaint();
    else redraw({ animate: false });
    return my;
  };
  /** Transient plot selection: one record kind at a time. */
  my.selection = function (selection) {
    if (!arguments.length) return { kind: plotSelection.kind, ids: [...plotSelection.ids] };
    const { kind = "loci", ids = [] } = selection || {};
    if (!["loci", "clusters"].includes(kind)) throw new TypeError("Selection kind must be loci or clusters.");
    const next = selectionIds(kind, ids);
    if (kind === plotSelection.kind && next.size === plotSelection.ids.size &&
        [...next].every((uid) => plotSelection.ids.has(uid))) return my;
    if (kind !== plotSelection.kind || !next.size) selectionAnchor = null;
    plotSelection = { kind, ids: next };
    canvasBackend.clearFlip();
    if (container && model.data) {
      if (isRasterRenderer(runtime.config.plot.renderer)) scheduleScenePaint();
      else redraw({ animate: false });
    }
    emitChange({ type: "selection.change", selection: my.selection() });
    emitChange({ type: "loci.select", locusIds: [...selectedLocusIds()] });
    positionFigureControls();
    return my;
  };
  my.locusSelection = function (ids) {
    return arguments.length ? my.selection({ kind: "loci", ids }) : [...selectedLocusIds()];
  };
  my.clusterSelection = function (ids) {
    return arguments.length ? my.selection({ kind: "clusters", ids }) : [...selectedClusterIds()];
  };
  function editLoci(action, update, ids = selectedLoci(), animate = false) {
    if (!container || !model.data || !model.index || !chartState) {
      throw new Error(`Cannot ${action} loci before the chart has rendered.`);
    }
    if (!ids || typeof ids === "string" || typeof ids[Symbol.iterator] !== "function") throw new TypeError("Locus IDs must be iterable.");
    const locusIds = [...new Set(ids)];
    const loci = locusIds.map(locusForId);
    if (loci.some((locus) => !locus)) throw new TypeError("Unknown locus IDs.");
    if (!loci.length) return my;
    finishLocusFlip();
    const sourceScene = runtime.getScene();
    const before = stateSnapshots.serialize(chartState, model.data);
    let changed = false;
    for (const locus of loci) changed = update(chartState, locus) || changed;
    if (!changed) return my;
    cancelSceneWork();
    if (sourceScene) sceneCommit = { sourceScene, changes: { loci: loci.map((locus) => locus.uid) } };
    commitEdit(() => ({ change: { kind: "state", undo: before, redo: stateSnapshots.serialize(chartState, model.data) },
      event: { type: `loci.${action}`, locusIds: loci.map((locus) => locus.uid) } }),
    { render: { animate, flippedLoci: action === "flip" ? loci.map((locus) => locus.uid) : null } });
    return my;
  }
  /** Set explicit horizontal offsets in figure units as one undoable edit. */
  my.setOffsets = ({ clusters = [], loci = [] } = {}) => {
    if (!container || !model.index || !chartState) throw new Error("Cannot position records before the chart has rendered.");
    const validate = (entries, index, kind) => {
      if (!Array.isArray(entries)) throw new TypeError(`${kind} offsets must be an array.`);
      const seen = new Set();
      for (const entry of entries) {
        if (!Array.isArray(entry) || entry.length !== 2 || !index.has(entry[0]) || !Number.isFinite(entry[1]) || seen.has(entry[0])) throw new TypeError(`Invalid ${kind} offset.`);
        seen.add(entry[0]);
      }
    };
    validate(clusters, model.index.clusterById, "cluster"); validate(loci, model.index.locusById, "locus");
    const snapshot = stateSnapshots.serialize(chartState, model.data);
    for (const [key, entries] of [["clusterOffsets", clusters], ["locusOffsets", loci]]) {
      const offsets = new Map(snapshot[key]); for (const [id, value] of entries) offsets.set(id, value);
      snapshot[key] = [...offsets];
    }
    if (clusters.length || loci.length) setState(snapshot);
    return my;
  };
  /** Reorder all clusters using their stable IDs. */
  my.reorderClusters = (ids) => {
    if (!container || !model.index || !chartState) throw new Error("Cannot reorder clusters before the chart has rendered.");
    if (!Array.isArray(ids) || ids.length !== model.index.clusterById.size || new Set(ids).size !== ids.length || ids.some((id) => !model.index.clusterById.has(id))) throw new TypeError("Cluster order must contain every cluster ID exactly once.");
    if (model.data.tree) {
      const tree = clonePlainValue(model.data.tree); setTreeClusterOrder(tree, ids);
      const actual = treeClusterOrder(tree);
      if (actual.length !== ids.length || actual.some((id, index) => id !== ids[index])) throw new TypeError("Cluster order is incompatible with the tree topology.");
    }
    const snapshot = stateSnapshots.serialize(chartState, model.data); snapshot.clusterOrder = [...ids]; setState(snapshot); return my;
  };
  /** Align matching genes to a reference gene; report affected records. */
  my.anchorGene = (geneId, { position = "centre", flipMismatchedLoci = false } = {}) => {
    if (!container || !model.data || !model.index || !chartState) throw new Error("Cannot anchor before the chart has rendered.");
    const gene = recordForId(model.index.geneById, geneId);
    if (!gene) throw new TypeError("Unknown gene ID.");
    if (!plotIndex?.geneById?.has(gene.uid)) throw new TypeError("Anchor gene is not in the visible plot.");
    if (!["left", "centre", "right"].includes(position)) throw new TypeError("Anchor position must be left, centre or right.");
    if (typeof flipMismatchedLoci !== "boolean") throw new TypeError("flipMismatchedLoci must be a boolean.");
    const result = anchorGene(gene, { position, flipMismatchedLoci });
    return { changes: result.changes.map(({ clusterUid, offset, gene: match }) => ({ clusterId: clusterUid, geneId: match.uid, offset })), flippedLoci: [...result.flippedLoci] };
  };
  /** Flip supplied loci, or the current selection, as one operation. */
  my.flipLoci = (ids) => editLoci("flip", flipLocus, ids, true);
  /** Trim selected loci to their displayed outermost genes as one edit. */
  my.trimLoci = (ids) => editLoci("trim", trimLocusToGeneBounds, ids);
  /** Trim a locus to explicit displayed gene boundaries. */
  my.trimLocusToGenes = (locusId, { left, right } = {}) => {
    if (!container || !model.index || !chartState) throw new Error("Cannot trim before the chart has rendered.");
    const locus = model.index.locusById.get(locusId);
    const leftGene = model.index.geneById.get(left), rightGene = model.index.geneById.get(right);
    if (!locus || !leftGene || !rightGene || leftGene.locusUid !== locusId || rightGene.locusUid !== locusId) throw new TypeError("Trim boundaries must be genes in the specified locus.");
    const leftState = chartState.genes.get(left), rightState = chartState.genes.get(right);
    if (!leftState || !rightState || leftState.start > rightState.start || leftState.start > rightState.end) throw new TypeError("Trim genes must be in displayed left-to-right order.");
    const current = chartState.loci.get(locusId), snapshot = stateSnapshots.serialize(chartState, model.data);
    const entries = new Map(snapshot.loci);
    entries.set(locusId, { start: leftState.start, end: rightState.end, flipped: Boolean(current.flipped), trimLeft: left, trimRight: right });
    snapshot.loci = [...entries]; setState(snapshot); return my;
  };
  /** Restore selected loci to their full bounds as one edit. */
  my.restoreLoci = (ids) => editLoci("restore", restoreLocusBounds, ids);
  function collapseTreeOperations(height) {
    const tree = model.data?.tree;
    if (!tree) throw new Error("Cannot collapse rows without a tree.");
    const wanted = new Set(height === null ? [] : treeCladesBelowHeight(tree, height));
    const current = new Set(Object.entries(tree.presentation?.subtrees || {})
      .filter(([, entry]) => entry.rowsCollapsed).map(([uid]) => uid));
    const clear = [...current].filter((uid) => !wanted.has(uid));
    const add = [...wanted].filter((uid) => !current.has(uid));
    const operations = [];
    if (clear.length) operations.push({ type: "tree.presentation.update", scope: "subtree", ids: clear, changes: { rowsCollapsed: null } });
    if (add.length) operations.push({ type: "tree.presentation.update", scope: "subtree", ids: add, changes: { rowsCollapsed: true } });
    const oldHeight = tree.presentation?.collapseCut?.height;
    if (oldHeight !== (height === null ? undefined : height)) operations.push({ type: "tree.presentation.update", scope: "tree", changes: { collapseCut: { height } } });
    return operations;
  }
  /** Replace row collapses with the maximal clades below a merge-height cut. */
  my.collapseTree = function (height = null) {
    const cancelled = cancelTreePresentationPreview();
    const operations = collapseTreeOperations(height);
    if (operations.length) my.patch(operations);
    else if (cancelled) redraw({ animate: false });
    return my;
  };
  /** Preview a cut without adding history; null cancels it. */
  my.previewCollapseTree = function (height, { lineOnly = false, showLine = false, debounce = 0 } = {}) {
    if (!Number.isFinite(debounce) || debounce < 0) throw new TypeError("Collapse preview debounce must be a non-negative number.");
    clearTimeout(collapsePreviewTimer); collapsePreviewTimer = null;
    if (height !== null && debounce > 0) {
      my.previewCollapseTree(height, { lineOnly: true, showLine });
      collapsePreviewTimer = setTimeout(() => {
        collapsePreviewTimer = null;
        my.previewCollapseTree(height, { showLine });
      }, debounce);
      return my;
    }
    if (height !== null && lineOnly) {
      my.previewTreePresentation([{ type: "tree.presentation.update", scope: "tree",
        changes: { collapseCut: { height, ...(showLine ? { showLine: true } : {}) } } }], { lineOnly: true });
      return my;
    }
    cancelTreePresentationPreview();
    if (height === null) redraw({ animate: false });
    else {
      const operations = collapseTreeOperations(height);
      if (showLine) operations.push({ type: "tree.presentation.update", scope: "tree", changes: { collapseCut: { height, showLine: true } } });
      my.previewTreePresentation(operations);
    }
    emitChange({ type: "tree.preview" });
    return my;
  };
  /** Compatibility alias for a temporary line-only collapse preview. */
  my.previewCollapseTreeLine = function (height = null) {
    return my.previewCollapseTree(height, { lineOnly: true, showLine: true });
  };
  /** Frame supplied record IDs without changing their selection. */
  my.focus = function (ids) {
    const isScoped = ids && typeof ids === "object" && !Array.isArray(ids) && typeof ids[Symbol.iterator] !== "function";
    focusCamera(isScoped ? ids : { genes: ids || [] });
    return my;
  };
  /** Current committed record bounds in viewport CSS pixels, without clipping. */
  my.screenBounds = function (ids = {}) {
    let bounds = recordBounds(ids, { visibleOnly: true });
    const node = chartSurface(), scene = runtime.getScene();
    if (!node?.isConnected) return null;
    if (ids.figure) bounds = includeBounds(bounds, figureSurface.bounds(container.node(), scene, runtime.renderConfig, plotData?.tree));
    bounds = includeBounds(bounds, figureSurface.targetBounds(container.node(), scene, runtime.renderConfig, plotData?.tree, ids));
    if (!bounds) return null;
    const surface = node.getBoundingClientRect(), camera = getCamera(chartState);
    if (!surface.width || !surface.height || !camera) return null;
    const left = surface.left + camera.x + bounds.minX * camera.k;
    const top = surface.top + camera.y + bounds.minY * camera.k;
    const right = surface.left + camera.x + bounds.maxX * camera.k;
    const bottom = surface.top + camera.y + bounds.maxY * camera.k;
    return { left, top, right, bottom, width: right - left, height: bottom - top };
  };
  my.on = (type, listener) => {
    if (type !== "change") throw new TypeError(`Unsupported chart event: ${type}`);
    if (typeof listener !== "function") throw new TypeError("Chart event listeners must be functions.");
    changeListeners.add(listener);
    return () => changeListeners.delete(listener);
  };
  /** Latest computed layout, excluding transient animation and drag geometry. */
  my.figureBounds = () => figureSurface.bounds(container?.node(), runtime.getScene(), runtime.renderConfig, plotData?.tree);
  my.exportSvg = ({ padding = 20 } = {}) => {
    finishLocusFlip();
    return exportChartSvg({
      data: plotData,
      scene: runtime.getScene(),
      config: runtime.renderConfig,
      scales: runtime.scales,
      ids: runtime.ids,
      padding,
    });
  };
  /** Export the complete committed figure as a tiled PNG Blob. */
  my.exportPng = async ({ padding = 20, scale = 1, maxWidth = 1600, maxHeight = 1600, tileSize = 1024 } = {}) => {
    if (!Number.isFinite(padding) || padding < 0) throw new TypeError("PNG padding must be a non-negative finite number.");
    for (const [name, value] of Object.entries({ scale, maxWidth, maxHeight })) {
      if (!Number.isFinite(value) || value <= 0 || (name !== "scale" && value < 1)) throw new TypeError(`${name} must be a positive finite number${name === "scale" ? "" : " of at least 1"}.`);
    }
    if (!Number.isInteger(tileSize) || tileSize < 64 || tileSize > 4096) throw new TypeError("PNG tileSize must be an integer between 64 and 4096.");
    const node = container?.node();
    if (!node || !runtime.getScene()) throw new Error("Cannot export a PNG before the chart has rendered.");
    finishLocusFlip();
    const scene = runtime.getScene(), config = runtime.renderConfig, tree = plotData?.tree;
    const bounds = figureSurface.bounds(node, scene, config, tree);
    return renderTiledChartPng({ documentRef: node.ownerDocument, scene, tree, config, scales: runtime.scales, bounds,
      padding, scale, maxWidth, maxHeight, tileSize });
  };
  /** Capture the current camera viewport from the active rendering surface. */
  my.exportViewportPng = async ({ scale = 1, maxWidth = 1600, maxHeight = 1600 } = {}) => {
    for (const [name, value] of Object.entries({ scale, maxWidth, maxHeight })) {
      if (!Number.isFinite(value) || value <= 0 || (name !== "scale" && value < 1)) throw new TypeError(`${name} must be a positive finite number${name === "scale" ? "" : " of at least 1"}.`);
    }
    await my.whenIdle();
    const surface = chartSurface();
    if (!surface) throw new Error("Cannot capture a viewport before the chart has rendered.");
    const webgpu = runtime.config.plot.renderer === "webgpu";
    return captureChartViewportPng({ surface, overlay: webgpu ? overlayCanvas : null,
      collapseLine: isRasterRenderer(runtime.config.plot.renderer) ? container.node().querySelector("canvas.clusterMapCollapseLine") : null,
      background: runtime.renderConfig.figureStyle.background, scale, maxWidth, maxHeight });
  };
  my.destroy = () => {
    cancelReadiness("Chart was destroyed.");
    figureSurface.clear();
    fontSet?.removeEventListener("loadingdone", fontsChanged);
    fontSet?.removeEventListener("loadingerror", fontsChanged);
    fontSet = null;
    themeMedia?.removeEventListener("change", systemThemeChanged); themeMedia = null;
    annotationUiContext = null;
    annotationOverlay?.dispose(); annotationOverlay = null;
    plotUiContext = null; clearPlotUiTrigger(); plotOverlay?.dispose(); plotOverlay = null;
    detachFigureHover(); detachFigureHover = () => {};
    plotSettingsToolbar?.remove(); plotSettingsToolbar = null;
    figureControlScene = null; figureControlRows = []; figureControlLabels.clear(); figureControlRegions = {};
    stateSnapshots.reset();
    cancelTreePresentationPreview();
    disposeRasterInteraction();
    rasterHitSurface = null;
    disposeRasterInteraction = () => {};
    retainedOverlay?.dispose();
    retainedOverlay = null;
    treeNodeActions?.dispose(); treeNodeActions = null;
    organizationControls?.dispose(); organizationControls = null;
    cancelSceneWork();
    rasterMotion.dispose();
    collapseLineCanvas?.remove(); collapseLineCanvas = null; collapseLineLayout = null;
    rasterMinimap.clear();
    rendererLifecycle.destroy();
    container
      ?.selectAll([
        "svg.clusterMap",
        "div.clusterMapFigureSurface",
        "div.clusterMapFigureDimensions",
        "input.colourPicker",
        "div.tooltip",
        "canvas.clusterMapCanvas",
        "canvas.clusterMapWebGpuOverlay",
        "canvas.clusterMapMinimap",
      ].join(", "))
      .interrupt()
      .remove();
    container = null;
    plotData = plotIndex = null;
    organization = null;
    plotDataDirty = true;
    figureMeasurementContext = null;
    zoom = null;
    canvasZoom = null;
    hasInitialView = false;
    canvasHoverLocusUid = null;
    rasterScene = null;
    rasterCanvas = overlayCanvas = minimapCanvas = null;
    sceneCommit = null;
    model.clear();
    chartState = null;
    clearHistory(false);
    runtime.reset();
    highlightGeneIds.clear();
    highlightLinkIds.clear();
    highlightOwner = null;
    plotSelection.ids.clear();
    selectionAnchor = null;
    changeListeners.clear();
    return my;
  };

  return my;
}
