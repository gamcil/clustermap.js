import { clusterLabelLayout } from "../scene/clusterLabels.mjs";
import { ANNOTATION_DEFAULTS, ANNOTATION_PALETTES, resolveAnnotationScale,
  annotationPanelsForFrame, annotationPanelBounds, hitTestAnnotationCell } from "../annotations/model.mjs";

/** Own plot editing controls and overlays for one mounted chart at a time. */
export function createPlotEditingUi({ chart, getData, getScene, getPreview, getCamera, getConfig, isBusy,
  otherMenuOpen, hideTreeActions, load = () => import("../annotations/overlay.mjs") }) {
  let container = null, surface = null, generation = 0;
  let annotationOverlay = null, annotationUiContext = null, annotationUiLoad = null;
  let annotationPointer = null;
  let plotOverlay = null, plotUiContext = null, plotUiLoad = null, plotUiTrigger = null, plotSettingsToolbar = null;
  let figureControlScene = null, figureControlRows = [], figureControlLabels = new Map();
  let figureControlRegions = {}, figureControlTimer = null, detachFigureHover = () => {}, hideFigureControls = () => {};
  const isOpen = () => Boolean(plotOverlay?.isOpen || annotationOverlay?.isOpen);
  const clearPlotUiTrigger = () => {
    if (plotUiTrigger) plotUiTrigger.surface.removeEventListener("pointermove", plotUiTrigger.handler);
    plotUiTrigger = null;
  };
  const onEditMenuOpen = () => {
    annotationPointer = null;
    hideFigureControls(); hideTreeActions(); plotOverlay?.clearHover(); annotationOverlay?.clearHover();
  };
  const claimEditHover = (owner) => {
    if (otherMenuOpen()) return false;
    if (owner === "decoration" && (annotationOverlay?.hasHover || annotationOverlay?.isOpen)) return false;
    if (owner === "annotation" && plotOverlay?.isOpen) return false;
    hideFigureControls();
    if (owner === "annotation") plotOverlay?.clearHover();
    return true;
  };
  function loadPlotUi() {
    if (!plotUiContext || !container) return Promise.resolve(null);
    if (plotOverlay) return Promise.resolve(plotOverlay);
    if (plotUiLoad) return plotUiLoad;
    clearPlotUiTrigger();
    const mounted = generation;
    const pending = Promise.resolve().then(load).then(({ createPlotOverlay }) => {
      if (mounted !== generation || !plotUiContext || !container) return null;
      plotOverlay = createPlotOverlay({ container, chart });
      plotOverlay.update(plotUiContext);
      return plotOverlay;
    }).catch((error) => {
      if (mounted === generation) console.error("Could not load plot editing controls", error);
      return null;
    }).finally(() => { if (plotUiLoad === pending) plotUiLoad = null; });
    plotUiLoad = pending;
    return pending;
  }
  function usePlotUi(action) {
    const mounted = generation;
    return loadPlotUi().then((overlay) => {
      if (overlay && mounted === generation && overlay === plotOverlay) action(overlay);
    });
  }
  function updateAnnotations(enabled) {
    if (!enabled) {
      annotationPointer = null;
      annotationUiContext = null;
      annotationOverlay?.dispose(); annotationOverlay = null;
      return;
    }
    annotationUiContext = { surfaces: [surface], getScene, getPreview, getCamera, isBusy, claimEditHover, onEditMenuOpen };
    if (annotationOverlay) { annotationOverlay.update(annotationUiContext); return; }
    if (annotationUiLoad) return;
    const mounted = generation;
    const pending = Promise.resolve().then(load).then(({ createAnnotationOverlay }) => {
      if (mounted !== generation || !annotationUiContext || !container) return;
      annotationOverlay = createAnnotationOverlay({ container, annotationApi: {
        ANNOTATION_DEFAULTS, ANNOTATION_PALETTES, resolveAnnotationScale,
        annotationPanelsForFrame, annotationPanelBounds, hitTestAnnotationCell },
        editData: (panelUid) => !container.dispatchEvent(new CustomEvent("clustermap:edit-annotation", {
          bubbles: true, cancelable: true, detail: { chart, panelUid },
        })),
        getData, patch: (operations) => chart.patch(operations) });
      annotationOverlay.update(annotationUiContext);
      if (annotationPointer?.surface === surface) annotationOverlay.move(annotationPointer.event);
      annotationPointer = null;
    }).catch((error) => {
      if (mounted === generation) console.error("Could not load optional annotation controls", error);
    }).finally(() => { if (annotationUiLoad === pending) annotationUiLoad = null; });
    annotationUiLoad = pending;
  }
  function createToolbar() {
    const host = container, mounted = generation;
    const toolbar = container.ownerDocument.createElement("div");
    toolbar.className = "cm-plot-settings-toolbar";
    toolbar.setAttribute("role", "group"); toolbar.setAttribute("aria-label", "Figure settings");
    for (const kind of ["labels", "plot"]) {
      const button = container.ownerDocument.createElement("button");
      button.type = "button"; button.textContent = kind === "labels" ? "Edit labels" : "Edit plot"; button.dataset.kind = kind;
      button.setAttribute("aria-label", `Edit ${kind === "labels" ? "cluster labels" : "plot"}`);
      button.setAttribute("aria-haspopup", "dialog");
      button.onclick = () => { if (mounted === generation) usePlotUi((overlay) => overlay.open(kind, button)); };
      toolbar.append(button);
    }
    const reveal = (kind) => {
      if (mounted !== generation) return;
      clearTimeout(figureControlTimer); figureControlTimer = null;
      for (const button of toolbar.querySelectorAll("button")) button.toggleAttribute("data-revealed", button.dataset.kind === kind);
    };
    hideFigureControls = () => reveal(null);
    const hideLater = () => {
      if (mounted !== generation) return;
      clearTimeout(figureControlTimer); figureControlTimer = setTimeout(() => reveal(null), 350);
    };
    let touchStart = null;
    const regionAt = (event) => {
      const button = event.target.closest?.(".cm-plot-settings-toolbar button");
      if (button) return button.dataset.kind;
      const contains = (rect) => rect && event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom;
      return contains(figureControlRegions.labels) ? "labels" : contains(figureControlRegions.plot) ? "plot" : null;
    };
    const hover = (event) => {
      if (mounted !== generation) return;
      if (annotationUiContext && !annotationOverlay) annotationPointer = !event.buttons && !isBusy() && surface?.contains(event.target) ? {
        surface, event: { currentTarget: surface, clientX: event.clientX, clientY: event.clientY, buttons: event.buttons },
      } : null;
      if (event.pointerType === "touch") {
        if (touchStart && Math.hypot(event.clientX - touchStart.x, event.clientY - touchStart.y) > 8) { touchStart = null; reveal(null); }
        return;
      }
      if (isOpen() || otherMenuOpen()) { reveal(null); return; }
      const button = event.target.closest?.(".cm-plot-settings-toolbar button");
      if (button) { plotOverlay?.clearHover(); annotationOverlay?.clearHover(); reveal(button.dataset.kind); return; }
      if (event.buttons || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) { reveal(null); return; }
      if (plotOverlay?.hasHover || annotationOverlay?.hasHover) { reveal(null); return; }
      const kind = regionAt(event);
      if (kind) reveal(kind); else hideLater();
    };
    const touch = (event) => {
      if (mounted !== generation) return;
      annotationPointer = null;
      if (event.pointerType !== "touch" || isOpen() || otherMenuOpen()) return;
      touchStart = { x: event.clientX, y: event.clientY };
      const kind = regionAt(event);
      if (kind) { plotOverlay?.clearHover(); annotationOverlay?.clearHover(); }
      reveal(kind);
    };
    const touchEnd = () => { touchStart = null; };
    const touchCancel = () => { touchStart = null; reveal(null); };
    const leave = (event) => {
      if (mounted !== generation) return;
      annotationPointer = null;
      if (event.pointerType !== "touch") hideLater();
    };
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

  // Anchor the controls to whole visible regions, independently of individual rows.
  function position() {
    const scene = getScene();
    if (!plotSettingsToolbar || plotSettingsToolbar.hidden || !scene?.bounds || !surface?.isConnected || !getCamera()) return;
    const box = surface.getBoundingClientRect(), host = container.getBoundingClientRect(), camera = getCamera();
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
      const root = container, nearby = root.parentElement || root;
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
    const label = clusterLabelLayout(getConfig());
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
        const measured = chart.screenBounds({ clusterLabels: [row.source.uid] });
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


  function dispose() {
    generation++;
    clearPlotUiTrigger();
    annotationUiContext = plotUiContext = null;
    annotationPointer = null;
    annotationUiLoad = plotUiLoad = null;
    annotationOverlay?.dispose(); annotationOverlay = null;
    plotOverlay?.dispose(); plotOverlay = null;
    detachFigureHover(); detachFigureHover = () => {};
    hideFigureControls = () => {};
    figureControlTimer = null;
    plotSettingsToolbar?.remove(); plotSettingsToolbar = null;
    figureControlScene = null; figureControlRows = []; figureControlLabels.clear(); figureControlRegions = {};
    container = surface = null;
  }
  return {
    get isOpen() { return isOpen(); },
    position,
    refresh() { annotationPointer = null; annotationOverlay?.refresh(); plotOverlay?.refresh(); },
    dispose,
    placeSequenceFeature(button) { usePlotUi((overlay) => overlay.startFeaturePlacement(button)); },
    update(next) {
      if (container !== next.container) { dispose(); container = next.container; }
      if (surface !== next.surface) annotationPointer = null;
      surface = next.surface;
      updateAnnotations(next.annotationsEnabled && next.data.clusters?.length);
      plotUiContext = { surface, getScene, getCamera, isBusy, claimEditHover, onEditMenuOpen };
      if (!plotSettingsToolbar) createToolbar();
      plotSettingsToolbar.hidden = !next.data.clusters?.length;
      position();
      if (plotOverlay) plotOverlay.update(plotUiContext);
      else if (!plotUiLoad && next.data.clusters?.some((cluster) => cluster.loci?.some((locus) => locus.features?.length))) loadPlotUi();
      else if (!plotUiLoad && plotUiTrigger?.surface !== surface) {
        clearPlotUiTrigger();
        const target = surface, mounted = generation;
        const handler = (event) => {
          if (mounted !== generation || surface !== target) return;
          clearPlotUiTrigger();
          const point = { clientX: event.clientX, clientY: event.clientY, buttons: event.buttons,
            shiftKey: event.shiftKey, ctrlKey: event.ctrlKey, metaKey: event.metaKey, altKey: event.altKey };
          loadPlotUi().then((overlay) => { if (overlay && mounted === generation && surface === target) overlay.move(point); });
        };
        plotUiTrigger = { surface: target, handler };
        target.addEventListener("pointermove", handler);
      }
    },
  };
}
