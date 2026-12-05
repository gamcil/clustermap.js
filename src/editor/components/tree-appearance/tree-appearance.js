import { createTemplate, mountComponent } from "../../../ui/controls.mjs";
import { TREE_COLOURING_DEFAULTS, resolveTreePresentation, validateTreePresentation } from "../../../tree/model.mjs";
import { canRerootTree } from "../../../tree/rooting.mjs";
import { textAsset } from "../../../ui/assets.mjs";

const [markup, css] = await Promise.all([
  textAsset(new URL("./tree-appearance.html", import.meta.url)),
  textAsset(new URL("./tree-appearance.css", import.meta.url)),
]);
const template = createTemplate(markup);
const palettes = { muted: TREE_COLOURING_DEFAULTS.palette, accessible: ["#0072b2", "#e69f00", "#009e73", "#cc79a7", "#d55e00", "#56b4e9"] };
const HTMLElementBase = globalThis.HTMLElement || class {};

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
      this.#collapseHeight = Number(Number(collapseSlider.value).toPrecision(6));
      collapseHeight.value = this.#collapseHeight;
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
    this.#state = { policy, height, compatible, visibleRows, collapseLine: tree.presentation?.collapseCut?.showLine !== false, canRoot: canRerootTree(tree), canResetRoot: Boolean(tree.rooting),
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
    if (root.activeElement !== collapseHeight) collapseHeight.value = this.#collapseHeight;
    Object.assign(collapseSlider, { max: String(Math.max(height ? height * 1.001 : 1, this.#collapseHeight)), step: String(height / 1000 || 0.001), value: this.#collapseHeight });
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
