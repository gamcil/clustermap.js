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

function collapseCutStates(tree) {
  if (!tree || tree.distance?.kind !== "mergeHeight") return [{ height: 0, rows: 0 }];
  const metrics = treeMetrics(tree);
  if (!metrics.ultrametric) return [{ height: 0, rows: 0 }];
  const nodes = metrics.canonical.filter((node) => node.children?.length);
  const heightFor = (node) => Math.max(0, metrics.height - metrics.distances.get(node.uid));
  const heightByUid = new Map(nodes.map((node) => [node.uid, heightFor(node)]));
  const groups = new Map();
  for (const node of nodes) {
    const height = heightByUid.get(node.uid);
    if (!Number.isFinite(height)) continue;
    if (!groups.has(height)) groups.set(height, []);
    groups.get(height).push(node);
  }
  const leaves = tree.nodes.filter((node) => !node.children).length;
  const frontier = new Map(tree.nodes.filter((node) => !node.children).map((node) => [node.uid, 1]));
  let rows = leaves;
  const states = [{ height: 0, rows }];
  for (const [height, group] of [...groups].sort(([a], [b]) => a - b)) {
    states.push({ height, rows });
    for (const node of [...group].sort((a, b) => metrics.depths.get(b.uid) - metrics.depths.get(a.uid))) {
      frontier.set(node.uid, node.children.reduce((sum, child) => sum + frontier.get(child), 0));
    }
    for (const node of group) {
      const parent = metrics.parents.get(node.uid);
      if (parent !== undefined && heightByUid.get(parent) === height) continue;
      rows -= frontier.get(node.uid) - 1;
      frontier.set(node.uid, 1);
    }
  }
  states.push({ height: metrics.height + Math.max(1, metrics.height) * 0.001, rows: 1 });
  const byRows = [];
  for (const state of states) {
    if (byRows.at(-1)?.rows !== state.rows) byRows.push(state);
  }
  return byRows;
}

function collapseStateAtPosition(states, position) {
  if (position <= 0 || states.length < 2) return states[0];
  const targetRows = states[0].rows - position / COLLAPSE_SLIDER_STEPS * (states[0].rows - states.at(-1).rows);
  let low = 0, high = states.length - 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (states[middle].rows > targetRows) low = middle + 1;
    else high = middle;
  }
  if (low > 0 && Math.abs(states[low - 1].rows - targetRows) <= Math.abs(states[low].rows - targetRows)) low--;
  return states[low];
}

function collapseHeightAtPosition(states, position) { return collapseStateAtPosition(states, position).height; }

function collapseSliderPosition(states, height) {
  if (!(height > 0) || states.length < 2) return 0;
  let low = 0, high = states.length - 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (states[middle].height < height) low = middle + 1;
    else high = middle;
  }
  const rows = states[low].rows;
  const total = states[0].rows, collapsed = total - rows, collapsible = total - states.at(-1).rows;
  return collapsible ? Math.round(collapsed / collapsible * COLLAPSE_SLIDER_STEPS) : 0;
}

function formatCollapseHeight(height) { return Number.isFinite(height) ? String(Number(height.toPrecision(3))) : "0"; }

class TreeAppearance extends HTMLElementBase {
  #state;
  #height;
  #slider;
  #previewing = false;
  #cancelled = false;
  #collapseHeight = 0;
  #collapsePreview = false;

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
      const states = this.#state.collapseStates;
      this.#collapseHeight = collapseHeightAtPosition(states, Number(collapseSlider.value));
      collapseHeight.value = formatCollapseHeight(this.#collapseHeight);
      this.#collapsePreview = true;
      if (!this.#emit("collapse-preview", this.#collapseHeight)) this.#cancelCollapsePreview();
    };
    collapseSlider.onkeydown = (event) => { if (event.key === "Escape" && this.#collapsePreview) { this.#cancelCollapsePreview(); event.preventDefault(); } };
    collapseSlider.onpointercancel = () => this.#cancelCollapsePreview();
    root.querySelector("[data-collapse-line]").onchange = (event) => {
      if (!this.#emit("collapse-line", event.target.checked)) this.#sync();
    };
    const collapse = () => {
      if (!collapseHeight.reportValidity()) return;
      const previous = this.#collapseHeight;
      this.#collapseHeight = Number(collapseHeight.value); this.#collapsePreview = false;
      if (!this.#emit("collapse-height", this.#collapseHeight)) this.#collapseHeight = previous;
      this.#sync();
    };
    collapseSlider.onchange = collapse; collapseHeight.onchange = collapse;
    root.querySelector("[data-expand]").onclick = () => {
      const previous = this.#collapseHeight; this.#collapseHeight = 0;
      if (!this.#emit("collapse-height", null)) this.#collapseHeight = previous;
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
    if (!this.#collapsePreview) this.#collapseHeight = tree.presentation?.collapseCut?.height ?? 0;
    this.#state = { policy, height, compatible, visibleRows, collapseStates: collapseCutStates(tree), collapseLine: tree.presentation?.collapseCut?.showLine !== false, canRoot: canRerootTree(tree), canResetRoot: Boolean(tree.rooting),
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
    this.#collapsePreview = false; this.#emit("collapse-preview", null); this.#sync();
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
    const states = this.#state.collapseStates;
    const sliderPosition = collapseSliderPosition(states, this.#collapseHeight);
    Object.assign(collapseSlider, { min: "0", max: String(COLLAPSE_SLIDER_STEPS), step: "1", value: String(sliderPosition), disabled: states.length < 2 });
    collapseSlider.setAttribute("aria-valuetext", `${collapseStateAtPosition(states, sliderPosition).rows} visible rows`);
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
