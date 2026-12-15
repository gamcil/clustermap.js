import { createTemplate, mountComponent } from "../../../ui/controls.mjs";
import { TREE_COLOURING_DEFAULTS, resolveTreePresentation, treeMetrics, validateTreePresentation } from "../../../tree/model.mjs";
import { canRerootTree } from "../../../tree/rooting.mjs";
import { textAsset } from "../../../ui/assets.mjs";

const [markup, css] = await Promise.all([
  textAsset(new URL("./tree-appearance.html", import.meta.url)),
  textAsset(new URL("./tree-appearance.css", import.meta.url)),
]);
const template = createTemplate(markup);
const palettes = { muted: TREE_COLOURING_DEFAULTS.palette, accessible: ["#0072b2", "#e69f00", "#009e73", "#cc79a7", "#d55e00", "#56b4e9"] };
const HTMLElementBase = globalThis.HTMLElement || class {};
const COLLAPSE_SLIDER_STEPS = 1000;
const COLLAPSE_PREVIEW_DELAY = 120;
const collapseStopsCache = new WeakMap();

function collapseHeightStops(tree) {
  if (!tree || tree.distance?.kind !== "mergeHeight") return { all: [0], positive: [] };
  const cached = collapseStopsCache.get(tree.nodes);
  if (cached) return cached;
  const metrics = treeMetrics(tree);
  if (!metrics.ultrametric) return { all: [0], positive: [] };
  const positive = [...new Set(metrics.canonical
    .filter((node) => node.children?.length)
    .map((node) => metrics.height - metrics.distances.get(node.uid))
    .filter((height) => Number.isFinite(height) && height > 0))].sort((a, b) => a - b);
  const stops = { all: [0, ...positive], positive, logMin: positive.length ? Math.log(positive[0]) : 0,
    logMax: positive.length ? Math.log(positive.at(-1)) : 0 };
  collapseStopsCache.set(tree.nodes, stops);
  return stops;
}

function collapseHeightAtPosition(stops, position) {
  if (position <= 0 || stops.positive.length === 0) return 0;
  const { positive, logMin, logMax } = stops;
  const target = Math.exp(logMin + (position - 1) / (COLLAPSE_SLIDER_STEPS - 1) * (logMax - logMin));
  let low = 0, high = positive.length - 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (positive[middle] < target) low = middle + 1;
    else high = middle;
  }
  if (low > 0 && Math.abs(Math.log(positive[low - 1] / target)) <= Math.abs(Math.log(positive[low] / target))) low--;
  return positive[low];
}

function collapseSliderPosition(stops, height) {
  if (!(height > 0) || stops.positive.length === 0) return 0;
  const { logMin, logMax } = stops;
  const fraction = logMax === logMin ? 0 : Math.max(0, Math.min(1, (Math.log(height) - logMin) / (logMax - logMin)));
  return Math.round(1 + fraction * (COLLAPSE_SLIDER_STEPS - 1));
}

function formatCollapseHeight(height) { return Number.isFinite(height) ? String(Number(height.toPrecision(3))) : "0"; }

class TreeAppearance extends HTMLElementBase {
  #state;
  #height;
  #slider;
  #previewing = false;
  #cancelled = false;
  #collapseHeight = 0;
  #collapseOriginalHeight = 0;
  #collapsePreview = false;
  #collapsePreviewApplied = false;
  #collapseLinePreviewApplied = false;
  #collapsePreviewTimer = null;

  constructor() {
    super();
    const root = mountComponent(this, template, css);
    this.#height = root.querySelector("[data-height]"); this.#slider = root.querySelector('[type="range"]');
    root.querySelector("[data-enabled]").onchange = (event) => this.#change({ mode: event.target.checked ? "cutHeight" : "none" });
    this.#height.onchange = () => { if (this.#height.reportValidity()) this.#change({ cutHeight: Number(this.#height.value) }); };
    root.querySelector("[data-auto]").onclick = () => this.#change({ cutHeight: "auto" });
    root.querySelector("select").onchange = (event) => this.#change({ palette: palettes[event.target.value] || this.#state.policy.palette });
    root.querySelector("[data-line]").onchange = (event) => this.#change({ showCutLine: event.target.checked });
    const collapseHeight = root.querySelector("[data-collapse-height]"), collapseSlider = root.querySelector("[data-collapse-slider]");
    collapseSlider.oninput = () => {
      if (!this.#collapsePreview) this.#collapseOriginalHeight = this.#collapseHeight;
      const stops = this.#state.collapseStops;
      this.#collapseHeight = collapseHeightAtPosition(stops, Number(collapseSlider.value));
      collapseHeight.value = formatCollapseHeight(this.#collapseHeight);
      this.#collapsePreview = true;
      if (this.#state.collapseLine) {
        if (!this.#emit("collapse-line-preview", this.#collapseHeight)) this.#cancelCollapsePreview();
        else this.#collapseLinePreviewApplied = true;
      }
      clearTimeout(this.#collapsePreviewTimer);
      this.#collapsePreviewTimer = setTimeout(() => {
        this.#collapsePreviewTimer = null;
        if (!this.#collapsePreview) return;
        if (!this.#emit("collapse-preview", this.#collapseHeight)) this.#cancelCollapsePreview();
        else { this.#collapsePreviewApplied = true; this.#collapseLinePreviewApplied = false; }
      }, COLLAPSE_PREVIEW_DELAY);
    };
    collapseSlider.onkeydown = (event) => { if (event.key === "Escape" && this.#collapsePreview) { this.#cancelCollapsePreview(); event.preventDefault(); } };
    collapseSlider.onpointercancel = () => this.#cancelCollapsePreview();
    root.querySelector("[data-collapse-line]").onchange = (event) => {
      if (!this.#emit("collapse-line", event.target.checked)) this.#sync();
    };
    const commitCollapse = (height) => {
      clearTimeout(this.#collapsePreviewTimer); this.#collapsePreviewTimer = null;
      const previous = this.#collapseHeight;
      this.#collapseHeight = height; this.#collapseOriginalHeight = height;
      this.#collapsePreview = false; this.#collapsePreviewApplied = false; this.#collapseLinePreviewApplied = false;
      if (!this.#emit("collapse-height", this.#collapseHeight)) this.#collapseHeight = this.#collapseOriginalHeight = previous;
      this.#sync();
    };
    collapseSlider.onchange = () => commitCollapse(this.#collapseHeight);
    collapseHeight.onchange = () => { if (collapseHeight.reportValidity()) commitCollapse(Number(collapseHeight.value)); };
    root.querySelector("[data-expand]").onclick = () => {
      clearTimeout(this.#collapsePreviewTimer); this.#collapsePreviewTimer = null;
      this.#collapsePreview = false; this.#collapsePreviewApplied = false; this.#collapseLinePreviewApplied = false;
      const previous = this.#collapseHeight; this.#collapseHeight = 0;
      this.#collapseOriginalHeight = 0;
      if (!this.#emit("collapse-height", null)) this.#collapseHeight = this.#collapseOriginalHeight = previous;
      this.#sync();
    };
    root.querySelector("[data-reset]").onclick = () => this.#emit("reset-styles");
    root.querySelector("[data-reset-root]").onclick = () => this.#emit("reset-rooting");
    this.#slider.oninput = () => {
      this.#cancelled = false; this.#previewing = true; this.#height.value = this.#slider.value;
      if (!this.#emit("colouring-preview", { cutHeight: Number(this.#slider.value) })) this.#cancelPreview();
    };
    this.#slider.onchange = () => { if (!this.#cancelled) this.#change({ cutHeight: Number(this.#slider.value) }); };
    this.#slider.onkeydown = (event) => { if (event.key === "Escape") { this.#cancelPreview(); event.preventDefault(); } };
    this.#slider.onpointercancel = () => this.#cancelPreview();
  }

  set state({ tree, config, visibleRows }) {
    if (!tree) { if (this.#previewing) this.#cancelPreview(); this.#state = null; return; }
    const { policy, height } = resolveTreePresentation(tree, config);
    let compatible = tree.distance?.kind === "mergeHeight";
    try { validateTreePresentation({ ...tree, presentation: { ...tree.presentation, colouring: { ...policy, mode: "cutHeight" } } }, config); }
    catch { compatible = false; }
    if (!this.#collapsePreview) this.#collapseHeight = this.#collapseOriginalHeight = tree.presentation?.collapseCut?.height ?? 0;
    this.#state = { policy, height, compatible, visibleRows, collapseStops: collapseHeightStops(tree), collapseLine: tree.presentation?.collapseCut?.showLine !== false, canRoot: canRerootTree(tree), canResetRoot: Boolean(tree.rooting),
      hasCollapsedRows: Object.values(tree.presentation?.subtrees || {}).some((entry) => entry.rowsCollapsed),
      canReset: Boolean(Object.keys(tree.presentation?.nodes || {}).length || Object.keys(tree.presentation?.subtrees || {}).length) };
    this.#previewing = false; this.#sync();
  }
  set error(message) { const status = this.shadowRoot.querySelector("p"); status.textContent = message; status.hidden = !message; }
  disconnectedCallback() {
    if (this.#previewing) this.#cancelPreview();
    if (this.#collapsePreview) this.#cancelCollapsePreview();
  }
  #cancelCollapsePreview() {
    if (!this.#collapsePreview) return;
    clearTimeout(this.#collapsePreviewTimer); this.#collapsePreviewTimer = null;
    const applied = this.#collapsePreviewApplied;
    const lineApplied = this.#collapseLinePreviewApplied;
    this.#collapsePreview = false; this.#collapsePreviewApplied = false;
    this.#collapseLinePreviewApplied = false;
    if (applied) this.#emit("collapse-preview", null);
    else if (lineApplied) this.#emit("collapse-line-preview", null);
    else this.#collapseHeight = this.#collapseOriginalHeight;
    if (!applied && lineApplied) this.#collapseHeight = this.#collapseOriginalHeight;
    this.#sync();
  }

  #emit(type, detail) { return this.dispatchEvent(new CustomEvent(type, { detail, bubbles: true, composed: true, cancelable: true })); }
  #change(changes) { if (!this.#emit("colouring-change", changes)) this.#cancelPreview(); }
  #cancelPreview() {
    this.#cancelled = true; this.#previewing = false; this.#emit("colouring-preview", null); this.#sync();
  }
  #sync() {
    if (!this.#state) return;
    const { policy, height, compatible, visibleRows, canReset, canRoot, canResetRoot } = this.#state, root = this.shadowRoot;
    root.querySelector("fieldset").hidden = !compatible;
    root.querySelector("[data-collapse]").hidden = false;
    root.querySelector("[data-collapse-options]").hidden = !compatible;
    const collapseHeight = root.querySelector("[data-collapse-height]"), collapseSlider = root.querySelector("[data-collapse-slider]");
    if (root.activeElement !== collapseHeight) collapseHeight.value = formatCollapseHeight(this.#collapseHeight);
    const stops = this.#state.collapseStops;
    Object.assign(collapseSlider, { min: "0", max: String(COLLAPSE_SLIDER_STEPS), step: "1", value: String(collapseSliderPosition(stops, this.#collapseHeight)), disabled: stops.all.length < 2 });
    root.querySelector("[data-collapse-line]").checked = this.#state.collapseLine;
    root.querySelector("[data-collapse-count]").textContent = `${visibleRows ?? 0} visible rows`;
    root.querySelector("[data-expand]").disabled = !this.#state.hasCollapsedRows;
    root.querySelector("[data-enabled]").checked = policy.mode === "cutHeight";
    root.querySelector("[data-options]").hidden = policy.mode !== "cutHeight";
    const actual = policy.cutHeight === "auto" ? height * 0.7 : policy.cutHeight;
    this.#height.value = actual;
    Object.assign(this.#slider, { max: String(Math.max(height, actual) || 1), step: String(height / 1000 || 0.001), value: actual });
    root.querySelector("[data-auto]").setAttribute("aria-pressed", String(policy.cutHeight === "auto"));
    const palette = Object.keys(palettes).find((key) => JSON.stringify(palettes[key]) === JSON.stringify(policy.palette)) || "custom";
    root.querySelector('[value="custom"]').hidden = palette !== "custom";
    root.querySelector("select").value = palette;
    root.querySelector("[data-line]").checked = policy.showCutLine;
    root.querySelector("[data-reset]").disabled = !canReset;
    root.querySelector("[data-reset-root]").disabled = !canResetRoot;
    root.querySelector("[data-reset-root]").hidden = !canRoot;
  }
}

export function defineTreeAppearance() {
  if (!customElements.get("clinker-tree-appearance")) customElements.define("clinker-tree-appearance", TreeAppearance);
}
