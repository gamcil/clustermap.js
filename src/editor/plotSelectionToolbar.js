import { installDataEditorStyle } from "./shared/styles.mjs";
import { createTemplate } from "../ui/controls.mjs";
import { textAsset, installStyle } from "../ui/assets.mjs";
import { defineActionMenu } from "./components/action-menu/action-menu.js";
import { applyEditorTheme } from "./shared/theme.js";
import { isEditingEvent } from "../interaction/keyboard.mjs";

const toolbarTemplate = createTemplate(await textAsset(new URL("./components/plot-selection-toolbar/plot-selection-toolbar.html", import.meta.url)));
const css = await textAsset(new URL("./components/plot-selection-toolbar/plot-selection-toolbar.css", import.meta.url));

let activeToolbar = null;

/** Mount contextual plot actions without requiring the full data editor. */
export function mountPlotSelectionToolbar(chart, container, { editor = null } = {}) {
  if (!chart?.selection || !chart?.keep || !chart?.flipLoci || !chart?.trimLoci || !chart?.restoreLoci) throw new TypeError("A mounted ClusterMap chart is required.");
  if (!(container instanceof Element)) throw new TypeError("A plot container element is required.");
  const document = container.ownerDocument;
  const scope = container.getRootNode();
  defineActionMenu(); installDataEditorStyle(scope); installStyle(scope, "clinker-plot-selection-style", css);
  const root = document.createElement("div");
  root.className = "cm-ui cm-data-ui cm-plot-selection-toolbar";
  root.hidden = true;
  root.append(toolbarTemplate(document));
  const button = (action) => root.querySelector(`[data-action="${action}"]`);
  const flip = button("flip"), trim = button("trim"), restore = button("restore");
  const lociMenu = root.querySelector("[data-loci-menu]"), moreMenu = root.querySelector("[data-more-menu]");
  let observedMinimap = null;
  const position = () => {
    const minimap = container.querySelector("canvas.clusterMapMinimap");
    if (minimap !== observedMinimap) {
      if (observedMinimap) resizeObserver.unobserve(observedMinimap);
      observedMinimap = minimap;
      if (minimap) resizeObserver.observe(minimap);
    }
    if (root.hidden) return;
    const box = container.getBoundingClientRect(), toolbarBox = root.getBoundingClientRect();
    const view = { left: Math.max(box.left, 0), top: Math.max(box.top, 0),
      right: Math.min(box.right, document.defaultView.innerWidth), bottom: Math.min(box.bottom, document.defaultView.innerHeight) };
    const { kind, ids } = chart.selection();
    const bounds = chart.screenBounds({ [kind]: ids });
    const visible = bounds && bounds.right > view.left && bounds.left < view.right && bounds.bottom > view.top && bounds.top < view.bottom;
    const clamp = (value, min, max) => Math.max(min, Math.min(value, Math.max(min, max)));
    const margin = 8;
    let x = view.left + margin, y = view.top + margin;
    if (visible) {
      const left = Math.max(bounds.left, view.left), right = Math.min(bounds.right, view.right);
      const top = Math.max(bounds.top, view.top), bottom = Math.min(bounds.bottom, view.bottom);
      x = clamp((left + right - toolbarBox.width) / 2, view.left + margin, view.right - toolbarBox.width - margin);
      const above = top - toolbarBox.height - margin;
      y = above >= view.top + margin ? above : bottom + margin;
      y = clamp(y, view.top + margin, view.bottom - toolbarBox.height - margin);
    }
    const miniBox = minimap?.getBoundingClientRect();
    if (miniBox?.width && miniBox.height && x < miniBox.right && x + toolbarBox.width > miniBox.left &&
        y < miniBox.bottom && y + toolbarBox.height > miniBox.top) {
      const below = miniBox.bottom + margin, above = miniBox.top - toolbarBox.height - margin;
      y = below + toolbarBox.height <= view.bottom - margin ? below : clamp(above, view.top + margin, view.bottom - toolbarBox.height - margin);
    }
    root.style.left = `${x - box.left}px`;
    root.style.top = `${y - box.top}px`;
  };
  const resizeObserver = new ResizeObserver(position);
  resizeObserver.observe(container); resizeObserver.observe(root);
  const mutationObserver = new MutationObserver(position);
  mutationObserver.observe(container, { childList: true });
  let clusterActions;
  const lociFor = ({ kind, ids }) => kind === "loci" ? ids :
    (chart.visibleData()?.clusters || []).filter((cluster) => ids.includes(cluster.uid)).flatMap((cluster) => cluster.loci.map((locus) => locus.uid));
  const sync = () => {
    applyEditorTheme(root, chart);
    const { kind, ids } = chart.selection(), clusters = kind === "clusters";
    root.hidden = !ids.length;
    const noun = ids.length === 1 ? (clusters ? "cluster" : "locus") : kind;
    root.querySelector("strong").textContent = `${ids.length} ${noun} selected`;
    flip.textContent = clusters ? "Flip each locus" : "Flip"; trim.textContent = clusters ? "Trim each locus" : "Trim";
    button("edit").hidden = !editor; button("remove").setAttribute("aria-label", `Remove selected ${kind}`);
    moreMenu.hidden = false;
    if (clusterActions !== clusters) {
      if (clusters) lociMenu.prepend(flip, trim, restore);
      else { root.insertBefore(flip, lociMenu); root.insertBefore(trim, lociMenu); moreMenu.prepend(restore); }
      lociMenu.open = moreMenu.open = false;
      lociMenu.hidden = !clusters; clusterActions = clusters;
    }
    if (root.hidden) lociMenu.open = moreMenu.open = false;
    position();
  };
  const clear = () => chart.selection({ kind: chart.selection().kind, ids: [] });
  const activate = () => { activeToolbar = root; };
  root.addEventListener("click", (event) => {
    const action = event.target.closest("[data-action]")?.dataset.action;
    if (!action) return;
    const selection = chart.selection(), loci = lociFor(selection);
    if (action === "flip") chart.flipLoci(loci);
    else if (action === "trim") chart.trimLoci(loci);
    else if (action === "restore") chart.restoreLoci(loci);
    else if (action === "clear") clear();
    else if (action === "label") chart.labelGenes({ [selection.kind]: selection.ids });
    else if (action === "edit") editor?.editSelection(selection);
    else if (action === "focus") chart.focus({ [selection.kind]: selection.ids });
    else if (action === "keep") chart.keep({ [selection.kind]: selection.ids });
    else if (action === "remove" && document.defaultView.confirm(`Hide ${selection.ids.length} selected ${selection.kind} from the plot? This can be undone.`)) {
      chart.remove({ [selection.kind]: selection.ids });
    }
    for (const menu of root.querySelectorAll("clinker-action-menu[open]")) menu.open = false;
  });
  const onKeyDown = (event) => {
    if (["Shift", "Control", "Meta"].includes(event.key) && !isEditingEvent(event)) root.style.pointerEvents = "none";
    if (activeToolbar !== root || event.key !== "Escape" || event.defaultPrevented || !chart.selection().ids.length) return;
    if (isEditingEvent(event)) return;
    event.preventDefault(); clear();
  };
  const restorePointerEvents = () => { root.style.pointerEvents = ""; };
  const onKeyUp = (event) => { if (!event.shiftKey && !event.ctrlKey && !event.metaKey) restorePointerEvents(); };
  container.addEventListener("pointerdown", activate);
  container.addEventListener("focusin", activate);
  document.addEventListener("keydown", onKeyDown);
  document.addEventListener("keyup", onKeyUp);
  document.defaultView.addEventListener("blur", restorePointerEvents);
  document.defaultView.addEventListener("scroll", position, true);
  const unsubscribe = chart.on("change", (change) => {
    if (["theme.change", "config.change"].includes(change.type)) applyEditorTheme(root, chart);
    if (["config.change", "camera.change"].includes(change.type)) position();
    if (["selection.change", "state.replace", "data.apply", "data.replace"].includes(change.type)) sync();
  });
  container.append(root);
  sync();
  return () => {
    unsubscribe();
    resizeObserver.disconnect(); mutationObserver.disconnect();
    if (activeToolbar === root) activeToolbar = null;
    container.removeEventListener("pointerdown", activate);
    container.removeEventListener("focusin", activate);
    document.removeEventListener("keydown", onKeyDown);
    document.removeEventListener("keyup", onKeyUp);
    document.defaultView.removeEventListener("blur", restorePointerEvents);
    document.defaultView.removeEventListener("scroll", position, true);
    root.remove();
  };
}
