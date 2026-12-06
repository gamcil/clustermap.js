import { installDataEditorStyle } from "../editor/shared/styles.mjs";
import { defineAppearancePanel } from "../editor/components/appearance-panel/appearance-panel.js";
import { classifyControl } from "../ui/controls.mjs";
import { installStyle, textAsset } from "../ui/assets.mjs";

const css = await textAsset(new URL("./overlay.css", import.meta.url));
const targets = [
  { key: "scaleBar", label: "Scale bar", section: "scale-bars", prefix: "scaleBar.", description: "These settings apply to the base-pair scale; its styling is also used by the tree scale." },
  { key: "colourBar", label: "Identity scale", section: "scale-bars", prefix: "colourBar.", description: "These settings apply to the figure’s identity scale." },
  { key: "legend", label: "Legend", section: "legend", description: "These settings apply to the whole legend." },
  { key: "tree", label: "Tree", section: "tree", description: "These settings apply to the whole tree." },
];

const labelTarget = {
  label: "Cluster labels", section: "clusters-loci",
  paths: ["cluster.alignLabels", "cluster.labelAlignment", "cluster.hideLocusLabels", "cluster.hideLocusCoordinates",
    "cluster.nameFontSize", "cluster.lociFontSize"],
  description: "These settings apply to all cluster labels.",
};
const plotTarget = {
  key: "plot", label: "Plot", sections: ["plot", "plot-navigation", "clusters-loci", "genes", "links"],
  paths: ["plot.", "cluster.spacing", "locus.", "gene.", "link."],
  description: "These settings apply to all clusters in the figure.",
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
  let context = null, surface = null, active = null, current = null, opener = null, anchor = null, cache = null, timer = null;
  const positionMenu = () => {
    if (!active || !anchor || menu.hidden) return;
    const rect = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(anchor.right + 8, win.innerWidth - rect.width - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(anchor.top, win.innerHeight - rect.height - 8))}px`;
  };
  const menuObserver = win.ResizeObserver ? new win.ResizeObserver(positionMenu) : null;
  menuObserver?.observe(menu);
  const hide = () => { clearTimeout(timer); timer = null; if (!active) { frame.hidden = true; current = null; } };
  const scheduleHide = () => { clearTimeout(timer); timer = setTimeout(hide, 250); };
  const close = (focus = false) => {
    const hadMenu = Boolean(active);
    active = null; menu.hidden = true; menu.replaceChildren(); frame.hidden = true; current = null;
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
    active = target; opener = button; anchor = button.getBoundingClientRect();
    context.onEditMenuOpen?.();
    menu.replaceChildren(); menu.setAttribute("aria-label", `${active.label} settings`);
    const header = doc.createElement("header"), title = doc.createElement("strong"), closeButton = doc.createElement("button");
    title.textContent = `${active.label} settings`; closeButton.type = "button"; closeButton.textContent = "×";
    closeButton.setAttribute("aria-label", "Close plot settings"); classifyControl(closeButton); closeButton.onclick = () => close(true);
    header.append(title, closeButton); menu.append(header);
    if (active.description) {
      const description = doc.createElement("p"); description.className = "cm-plot-edit-description";
      description.textContent = active.description; menu.append(description);
    }
    const appearance = doc.createElement("clinker-appearance-panel");
    appearance.setAttribute("data-plot-popover", "");
    if (active.sections) appearance.setAttribute("data-multi-section", "");
    appearance.section = active.section || null; appearance.scopeSections = active.sections || null;
    appearance.scopePaths = active.paths || null; appearance.scopePrefix = active.prefix || null;
    appearance.chart = chart; menu.append(appearance);
    menu.hidden = false;
    positionMenu();
    frame.hidden = true;
  };
  edit.onclick = () => openMenu(current, edit);
  const outside = (event) => { if (active && !event.composedPath().includes(menu) && !event.composedPath().includes(frame) && !event.composedPath().includes(opener)) close(); };
  const escape = (event) => {
    if (event.key === "Escape" && active) { event.preventDefault(); close(true); }
    else if (!active && ["Shift", "Control", "Meta", "Alt"].includes(event.key)) hide();
  };
  const gesture = () => { if (active) close(); else hide(); };
  frame.addEventListener("pointerenter", () => clearTimeout(timer)); frame.addEventListener("pointerleave", leave);
  win.addEventListener("click", outside); win.addEventListener("keydown", escape);
  const detach = () => { if (surface) { surface.removeEventListener("pointermove", move); surface.removeEventListener("pointerleave", leave); surface.removeEventListener("wheel", gesture); surface.removeEventListener("pointerdown", gesture); } };
  return {
    get isOpen() { return Boolean(active); },
    get hasHover() { return Boolean(current && !frame.hidden); },
    clearHover() { hide(); },
    update(next) {
      if (surface !== next.surface) { detach(); surface = next.surface; if (surface) { surface.addEventListener("pointermove", move); surface.addEventListener("pointerleave", leave); surface.addEventListener("wheel", gesture); surface.addEventListener("pointerdown", gesture); } }
      context = next; cache = null;
      if (!active) hide();
    },
    move,
    open(kind, button) { openMenu(kind === "labels" ? labelTarget : plotTarget, button); },
    refresh() { cache = null; if (!active) hide(); },
    dispose() { clearTimeout(timer); detach(); menuObserver?.disconnect(); win.removeEventListener("click", outside); win.removeEventListener("keydown", escape); menu.remove(); frame.remove(); },
  };
}
