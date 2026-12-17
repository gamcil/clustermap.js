import { showTopLayer, hideTopLayer } from "../ui/topLayer.mjs";
import { installDataEditorStyle } from "../editor/shared/styles.mjs";
import { defineAppearancePanel } from "../editor/components/appearance-panel/appearance-panel.js";
import { classifyControl } from "../ui/controls.mjs";
import { installStyle, textAsset } from "../ui/assets.mjs";
import { worldPoint } from "../scene/camera.mjs";
import { sbolFeatureGlyphs } from "../features/sbol.mjs";
import { createSequenceFeature, featureEditor } from "../features/editor.mjs";

const css = await textAsset(new URL("./overlay.css", import.meta.url));
const targets = [
  { key: "scaleBar", label: "Scale bar", section: "scale-bars", prefix: "scaleBar." },
  { key: "colourBar", label: "Identity scale", section: "scale-bars", prefix: "colourBar." },
  { key: "legend", label: "Legend", section: "legend" },
  { key: "tree", label: "Tree", section: "tree" },
];

const labelTarget = {
  label: "Cluster labels", section: "clusters-loci",
  paths: ["cluster.alignLabels", "cluster.labelAlignment", "cluster.hideLocusLabels", "cluster.hideLocusCoordinates",
    "cluster.nameFontSize", "cluster.lociFontSize"],
};
const plotTarget = {
  key: "plot", label: "Plot", sections: ["plot", "plot-navigation", "clusters-loci", "genes", "links"],
  paths: ["plot.", "cluster.spacing", "locus.", "gene.", "feature.", "link."],
};

/** Shared renderer-independent direct editing for figure decorations. */
export function createPlotOverlay({ container, chart }) {
  const doc = container.ownerDocument, win = doc.defaultView;
  defineAppearancePanel();
  installDataEditorStyle(container.getRootNode());
  installStyle(container.getRootNode(), "clustermap-annotation-ui-style", css);
  const make = (tag, className) => { const node = doc.createElement(tag); node.className = className; container.append(node); return node; };
  const frame = make("div", "cm-ui cm-data-ui cm-annotation-ui cm-plot-edit-frame");
  frame.hidden = true;
  const edit = doc.createElement("button"); edit.type = "button"; edit.textContent = "Edit";
  classifyControl(edit); edit.setAttribute("aria-haspopup", "dialog"); frame.append(edit);
  const menu = make("div", "cm-ui cm-data-ui cm-popover cm-annotation-ui cm-plot-edit-menu");
  menu.hidden = true; menu.setAttribute("role", "dialog");
  const handle = make("button", "cm-feature-move-handle");
  handle.type = "button"; handle.textContent = "↔"; handle.hidden = true;
  handle.setAttribute("aria-label", "Move sequence feature"); handle.title = "Drag to move; press Escape to cancel";
  let context = null, surface = null, active = null, current = null, opener = null, anchor = null, cache = null, timer = null, placing = false;
  let selectedFeature = null, featureDrag = null;
  const locateHandle = (locus, feature, delta = 0) => {
    if (!surface || !locus || !feature) { handle.hidden = true; return; }
    const camera = context.getCamera(), rect = surface.getBoundingClientRect(), bio = locus.source.bio || locus.source, state = locus.state;
    const midpoint = (feature.start + feature.end) / 2 - bio.start;
    const display = state.flipped ? bio.end - bio.start - midpoint : midpoint;
    const x = locus.worldStart + (display - state.start) / (state.end - state.start) * (locus.worldEnd - locus.worldStart);
    const size = chart.config().feature.size * (chart.config().gene.shape.bodyHeight + 2 * chart.config().gene.shape.tipHeight) / 22;
    handle.style.left = `${rect.left + camera.x + (x + delta) * camera.k}px`;
    const above = feature.role === "position_marker" && feature.markerSide !== "below" ? Math.max(14, (feature.markerHeight ?? 10) + (feature.name ? 14 : 4)) : 14;
    handle.style.top = `${rect.top + camera.y + (locus.y + locus.track.y - above * size) * camera.k - 17}px`;
    handle.hidden = false;
  };
  const positionMenu = () => {
    if (!active || !anchor || menu.hidden) return;
    const rect = menu.getBoundingClientRect();
    let left = anchor.right + 8;
    let top = anchor.top;
    if (active.key === "feature") {
      left = anchor.left;
      if (anchor.bottom + 8 + rect.height <= win.innerHeight - 8) top = anchor.bottom + 8;
      else if (anchor.top - 8 - rect.height >= 8) top = anchor.top - 8 - rect.height;
      else {
        // If neither vertical side fits, leave the glyph accessible from the
        // roomier horizontal side rather than covering it where possible.
        left = anchor.right + 8;
        if (left + rect.width > win.innerWidth - 8 && anchor.left >= win.innerWidth - anchor.right) left = anchor.left - rect.width - 8;
      }
    }
    menu.style.left = `${Math.max(8, Math.min(left, win.innerWidth - rect.width - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(top, win.innerHeight - rect.height - 8))}px`;
  };
  const menuObserver = win.ResizeObserver ? new win.ResizeObserver(positionMenu) : null;
  menuObserver?.observe(menu);
  const hide = () => { clearTimeout(timer); timer = null; if (!active) { frame.hidden = true; current = null; } };
  const scheduleHide = () => { clearTimeout(timer); timer = setTimeout(hide, 250); };
  const close = (focus = false) => {
    const hadMenu = Boolean(active);
    chart.previewSequenceFeature(null);
    featureDrag = null; selectedFeature = null; handle.hidden = true;
    active = null; placing = false; hideTopLayer(menu); menu.hidden = true; menu.replaceChildren(); frame.hidden = true; current = null;
    if (focus && hadMenu) (opener?.isConnected ? opener : surface)?.focus?.({ preventScroll: true });
    opener = null; anchor = null;
  };
  const rects = () => {
    const scene = context.getScene(), camera = context.getCamera(), box = surface.getBoundingClientRect();
    const key = [scene, camera.x, camera.y, camera.k, box.left, box.top, box.width, box.height];
    if (cache && key.every((value, i) => value === cache.key[i])) return cache.areas;
    const areas = targets.map((target) => ({ ...target, rect: chart.screenBounds({ [target.key]: true }) })).filter(({ rect }) => rect);
    cache = { key, areas }; return areas;
  };
  const place = (area) => {
    const bounds = surface.getBoundingClientRect(), rect = area.rect;
    const left = Math.max(bounds.left + 2, rect.left - 8, 0), top = Math.max(bounds.top + 30, rect.top - 8, 30);
    const right = Math.min(bounds.right - 2, rect.right + 8, win.innerWidth), bottom = Math.min(bounds.bottom - 2, rect.bottom + 8, win.innerHeight);
    if (right <= left || bottom <= top) { frame.hidden = true; return; }
    frame.hidden = false;
    Object.assign(frame.style, { left: `${left}px`, top: `${top}px`, width: `${right - left}px`, height: `${bottom - top}px` });
    edit.textContent = `Edit ${area.label.toLowerCase()}`;
    edit.setAttribute("aria-label", edit.textContent);
    frame.style.setProperty("--cm-edit-button-width", `${edit.offsetWidth}px`);
  };
  const move = (event) => {
    if (active || event.buttons || context.isBusy()) return;
    if (event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) { hide(); return; }
    const area = rects().find(({ rect }) => event.clientX >= rect.left - 8 && event.clientX <= rect.right + 8 && event.clientY >= rect.top - 8 && event.clientY <= rect.bottom + 8);
    if (!area || context.claimEditHover?.("decoration") === false) { hide(); return; }
    clearTimeout(timer);
    if (current?.key === area.key && !frame.hidden) return;
    current = area; place(area);
  };
  const leave = (event) => { if (!frame.contains(event.relatedTarget) && !menu.contains(event.relatedTarget)) scheduleHide(); };
  const openMenu = (target, button) => {
    if (!target) return;
    active = target; menu.dataset.settingsTarget = target.key || ""; opener = button; anchor = button.getBoundingClientRect();
    context.onEditMenuOpen?.();
    menu.replaceChildren(); menu.setAttribute("aria-label", `${active.label} settings`);
    const header = doc.createElement("header"), title = doc.createElement("strong"), closeButton = doc.createElement("button");
    title.textContent = `${active.label} settings`; closeButton.type = "button"; closeButton.textContent = "×";
    closeButton.setAttribute("aria-label", "Close plot settings"); classifyControl(closeButton); closeButton.onclick = () => close(true);
    header.append(title, closeButton); menu.append(header);
    const appearance = doc.createElement("clinker-appearance-panel");
    appearance.setAttribute("data-plot-popover", "");
    if (active.sections) appearance.setAttribute("data-multi-section", "");
    appearance.section = active.section || null; appearance.scopeSections = active.sections || null;
    appearance.scopePaths = active.paths || null; appearance.scopePrefix = active.prefix || null;
    appearance.chart = chart; menu.append(appearance);
    menu.hidden = false; showTopLayer(menu);
    positionMenu();
    frame.hidden = true;
  };
  const openFeature = (locus, featureId, position, event) => {
    if (featureId === null) featureId = createSequenceFeature(chart, locus.source.uid, position).featureId;
    active = { key: "feature", label: "Sequence feature" }; menu.dataset.settingsTarget = "feature"; placing = false;
    selectedFeature = { locusId: locus.source.uid, featureId };
    anchor = { left: event.clientX, right: event.clientX, top: event.clientY };
    menu.replaceChildren(); menu.setAttribute("aria-label", "Sequence feature settings");
    menu.append(featureEditor({ chart, document: doc, locusId: locus.source.uid, featureId, position, onDone: () => close() }));
    menu.hidden = false; showTopLayer(menu); frame.hidden = true;
    const selectedLocus = context.getScene().loci.get(locus.source.uid);
    locateHandle(selectedLocus, selectedLocus?.source.features?.find((feature) => feature.uid === featureId));
    const config = chart.config(), camera = context.getCamera(), surfaceRect = surface.getBoundingClientRect();
    const glyph = selectedLocus && sbolFeatureGlyphs(selectedLocus, { shape: config.gene.shape, size: config.feature.size }).find((item) => item.uid === featureId);
    if (glyph) {
      const xs = glyph.lines.flatMap((line) => line.map(([x]) => surfaceRect.left + camera.x + x * camera.k));
      const ys = glyph.lines.flatMap((line) => line.map(([, y]) => surfaceRect.top + camera.y + y * camera.k));
      const handleRect = handle.getBoundingClientRect();
      anchor = { left: Math.min(...xs, handleRect.left), right: Math.max(...xs, handleRect.right),
        top: Math.min(...ys, handleRect.top), bottom: Math.max(...ys, handleRect.bottom) };
    }
    positionMenu();
  };
  const segmentDistance = (point, a, b) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], length = dx * dx + dy * dy;
    const t = length ? Math.max(0, Math.min(1, ((point.x - a[0]) * dx + (point.y - a[1]) * dy) / length)) : 0;
    return Math.hypot(point.x - a[0] - t * dx, point.y - a[1] - t * dy);
  };
  const clickSurface = (event) => {
    if (!context || event.button || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
    if (active && !placing) return;
    const camera = context.getCamera(), point = worldPoint(surface, event, camera), scene = context.getScene(), config = chart.config();
    if (placing) {
      if (config.plot.scaleGenes === false) return;
      const locus = [...scene.loci.values()].filter((entry) => point.x >= entry.worldStart && point.x <= entry.worldEnd)
        .sort((a, b) => Math.abs(point.y - a.y - a.track.y) - Math.abs(point.y - b.y - b.track.y))[0];
      if (!locus || Math.abs(point.y - locus.y - locus.track.y) > 20 / camera.k) return;
      const bio = locus.source.bio || locus.source, state = locus.state;
      const display = state.start + (point.x - locus.worldStart) / (locus.worldEnd - locus.worldStart) * (state.end - state.start);
      const coordinate = Math.round(bio.start + (state.flipped ? bio.end - bio.start - display : display));
      event.preventDefault(); event.stopImmediatePropagation(); openFeature(locus, null, coordinate, event); return;
    }
    if (config.plot.scaleGenes === false) return;
    const margin = 15 * config.feature.size * (config.gene.shape.bodyHeight + 2 * config.gene.shape.tipHeight) / 22 + 5 / camera.k;
    for (const locus of scene.loci.values()) {
      const extraHeight = Math.max(15, ...((locus.source.features || []).map((feature) => feature.role === "position_marker" ? feature.markerHeight || 10 : 0))) * config.feature.size * (config.gene.shape.bodyHeight + 2 * config.gene.shape.tipHeight) / 22 + 5 / camera.k;
      if (!locus.source.features?.length || point.x < locus.worldStart - margin || point.x > locus.worldEnd + margin ||
          Math.abs(point.y - locus.y - locus.track.y) > extraHeight) continue;
      for (const glyph of sbolFeatureGlyphs(locus, { shape: config.gene.shape, size: config.feature.size })) {
      if (glyph.lines.some((line) => line.some((p, i) => i && segmentDistance(point, line[i - 1], p) <= 5 / camera.k))) {
        event.preventDefault(); event.stopImmediatePropagation(); openFeature(locus, glyph.uid, null, event); return;
      }
      }
    }
  };
  edit.onclick = () => openMenu(current, edit);
  const outside = (event) => { if (event.composedPath().includes(handle) || (placing && event.composedPath().includes(surface))) return; if (active && !event.composedPath().includes(menu) && !event.composedPath().includes(frame) && !event.composedPath().includes(opener)) close(); };
  const escape = (event) => {
    if (event.key === "Escape" && featureDrag) { event.preventDefault(); chart.previewSequenceFeature(null); featureDrag = null;
      const locus = context.getScene().loci.get(selectedFeature?.locusId); locateHandle(locus, locus?.source.features?.find((item) => item.uid === selectedFeature?.featureId)); }
    else if (event.key === "Escape" && active) { event.preventDefault(); close(true); }
    else if (!active && ["Shift", "Control", "Meta", "Alt"].includes(event.key)) hide();
  };
  const gesture = () => { if (placing) return; if (active) close(); else hide(); };
  frame.addEventListener("pointerenter", () => clearTimeout(timer)); frame.addEventListener("pointerleave", leave);
  handle.addEventListener("pointerdown", (event) => {
    if (event.button || !selectedFeature) return;
    const locus = context.getScene().loci.get(selectedFeature.locusId), feature = locus?.source.features?.find((item) => item.uid === selectedFeature.featureId);
    if (!locus || !feature) return;
    event.preventDefault(); event.stopPropagation(); handle.setPointerCapture(event.pointerId);
    featureDrag = { pointerId: event.pointerId, originX: event.clientX, locus, feature: { ...feature }, delta: 0 };
  });
  handle.addEventListener("pointermove", (event) => {
    if (!featureDrag || featureDrag.pointerId !== event.pointerId) return;
    event.preventDefault(); event.stopPropagation();
    const { locus, feature, originX } = featureDrag, bio = locus.source.bio || locus.source, state = locus.state;
    const worldScale = (locus.worldEnd - locus.worldStart) / (state.end - state.start);
    const direction = state.flipped ? -1 : 1;
    const requested = Math.round((event.clientX - originX) / context.getCamera().k / worldScale * direction);
    const delta = Math.max(bio.start - feature.start, Math.min(bio.end - feature.end, requested));
    featureDrag.delta = delta;
    chart.previewSequenceFeature({ locusId: locus.source.uid, featureId: feature.uid, start: feature.start + delta, end: feature.end + delta });
    locateHandle(locus, feature, delta * worldScale * direction);
  });
  handle.addEventListener("pointerup", (event) => {
    if (!featureDrag || featureDrag.pointerId !== event.pointerId) return;
    event.preventDefault(); event.stopPropagation();
    const { locus, feature, delta } = featureDrag; featureDrag = null;
    chart.previewSequenceFeature(null);
    if (delta) {
      const features = locus.source.features.map((entry) => entry.uid === feature.uid ? { ...entry, start: feature.start + delta, end: feature.end + delta } : entry);
      chart.patch([{ type: "features.set", locusId: locus.source.uid, features }]);
      openFeature(context.getScene().loci.get(locus.source.uid), feature.uid, null, event);
    } else locateHandle(locus, feature);
  });
  handle.addEventListener("pointercancel", () => { if (featureDrag) { featureDrag = null; chart.previewSequenceFeature(null); const locus = context.getScene().loci.get(selectedFeature?.locusId); locateHandle(locus, locus?.source.features?.find((item) => item.uid === selectedFeature?.featureId)); } });
  handle.addEventListener("click", (event) => { event.preventDefault(); event.stopPropagation(); });
  win.addEventListener("click", outside); win.addEventListener("keydown", escape);
  const detach = () => { if (surface) { surface.removeEventListener("pointermove", move); surface.removeEventListener("pointerleave", leave); surface.removeEventListener("wheel", gesture); surface.removeEventListener("pointerdown", gesture); surface.removeEventListener("click", clickSurface, true); } };
  return {
    get isOpen() { return Boolean(active); },
    get hasHover() { return Boolean(current && !frame.hidden); },
    clearHover() { hide(); },
    update(next) {
      if (surface !== next.surface) { detach(); surface = next.surface; if (surface) { surface.addEventListener("pointermove", move); surface.addEventListener("pointerleave", leave); surface.addEventListener("wheel", gesture); surface.addEventListener("pointerdown", gesture); surface.addEventListener("click", clickSurface, true); } }
      context = next; cache = null;
      if (selectedFeature && !featureDrag) { const locus = context.getScene().loci.get(selectedFeature.locusId); locateHandle(locus, locus?.source.features?.find((item) => item.uid === selectedFeature.featureId)); }
      if (!active) hide();
    },
    move,
    open(kind, button) { openMenu(kind === "labels" ? labelTarget : plotTarget, button); },
    startFeaturePlacement(button) {
      if (chart.config().plot.scaleGenes === false) return false;
      close(); active = { key: "feature-placement" }; opener = button;
      anchor = button.getBoundingClientRect(); menu.replaceChildren(); menu.setAttribute("aria-label", "Place sequence feature");
      const instruction = doc.createElement("p"); instruction.textContent = "Click a locus to place the feature, or press Escape to cancel.";
      const cancel = doc.createElement("button"); cancel.type = "button"; cancel.textContent = "Cancel"; cancel.onclick = () => close(true);
      menu.append(instruction, cancel); menu.hidden = false; showTopLayer(menu); placing = true; positionMenu(); return true;
    },
    refresh() { cache = null; if (!active) hide(); },
    dispose() { clearTimeout(timer); detach(); menuObserver?.disconnect(); win.removeEventListener("click", outside); win.removeEventListener("keydown", escape); menu.remove(); frame.remove(); handle.remove(); },
  };
}
