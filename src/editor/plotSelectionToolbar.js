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
    const box = container.getBoundingClientRect(), toolbarBox = root.getBoundingClientRect();
    const miniBox = minimap?.getBoundingClientRect();
    const overlaps = !root.hidden && miniBox?.width && miniBox.height &&
      toolbarBox.right + 8 > miniBox.left && miniBox.left < box.right;
    const top = overlaps ? `${Math.max(12, miniBox.bottom - box.top + 8)}px` : "12px";
    if (root.style.top !== top) root.style.top = top;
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
    moreMenu.hidden = !editor && clusters;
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
    else if (action === "edit") editor?.editSelection(selection);
    else if (action === "focus") chart.focus({ [selection.kind]: selection.ids });
    else if (action === "keep") chart.keep({ [selection.kind]: selection.ids });
    else if (action === "remove" && document.defaultView.confirm(`Hide ${selection.ids.length} selected ${selection.kind} from the plot? This can be undone.`)) {
      chart.remove({ [selection.kind]: selection.ids });
    }
    for (const menu of root.querySelectorAll("clinker-action-menu[open]")) menu.open = false;
  });
  const onKeyDown = (event) => {
    if (activeToolbar !== root || event.key !== "Escape" || event.defaultPrevented || !chart.selection().ids.length) return;
    if (isEditingEvent(event)) return;
    event.preventDefault(); clear();
  };
  container.addEventListener("pointerdown", activate);
  container.addEventListener("focusin", activate);
  document.addEventListener("keydown", onKeyDown);
  const unsubscribe = chart.on("change", (change) => {
    if (["theme.change", "config.change"].includes(change.type)) applyEditorTheme(root, chart);
    if (change.type === "config.change") position();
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
    root.remove();
  };
}
