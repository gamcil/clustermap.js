import { createTemplate, mountComponent } from "../../../ui/controls.mjs";
import { TREE_COLOURING_DEFAULTS, resolveTreePresentation, validateTreePresentation } from "../../../tree/model.mjs";
import { COLLAPSE_SLIDER_STEPS, collapseSliderScale, collapseHeightAtPosition, collapseSliderPosition } from "../../../tree/collapseScale.mjs";
import { canRerootTree } from "../../../tree/rooting.mjs";
import { textAsset } from "../../../ui/assets.mjs";

const [markup, css] = await Promise.all([
  textAsset(new URL("./tree-appearance.html", import.meta.url)),
  textAsset(new URL("./tree-appearance.css", import.meta.url)),
]);
const template = createTemplate(markup);
const palettes = { muted: TREE_COLOURING_DEFAULTS.palette, accessible: ["#0072b2", "#e69f00", "#009e73", "#cc79a7", "#d55e00", "#56b4e9"] };
const HTMLElementBase = globalThis.HTMLElement || class {};

function formatCollapseHeight(height) { return Number.isFinite(height) ? String(Number(height.toPrecision(3))) : "0"; }

class TreeAppearance extends HTMLElementBase {
  #state;
  #height;
  #slider;
  #previewing = false;
  #cancelled = false;
  #collapseHeight = 0;
  #collapseScaleMode = "logarithmic";
  #collapseOriginalHeight = 0;
  #collapsePreview = false;
  #collapseLinePreviewApplied = false;
  #collapseCancelled = false;
  #collapseKeyActive = false;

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
    root.querySelector("[data-collapse-scale]").onchange = (event) => {
      if (this.#collapsePreview) this.#cancelCollapsePreview();
      this.#collapseScaleMode = event.target.value;
      if (this.#state) this.#state.collapseStops = collapseSliderScale(this.#state.tree, this.#collapseScaleMode);
      this.#sync();
    };
    collapseSlider.oninput = () => {
      this.#collapseCancelled = false;
      if (!this.#collapsePreview) this.#collapseOriginalHeight = this.#collapseHeight;
      const stops = this.#state.collapseStops;
      this.#collapseHeight = collapseHeightAtPosition(stops, Number(collapseSlider.value));
      collapseHeight.value = formatCollapseHeight(this.#collapseHeight);
      this.#collapsePreview = true;
      if (!this.#emit("collapse-line-preview", this.#collapseHeight)) { this.#cancelCollapsePreview(); return; }
      this.#collapseLinePreviewApplied = true;
    };
    collapseSlider.onkeydown = (event) => {
      if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"].includes(event.key)) this.#collapseKeyActive = true;
      if (event.key === "Escape" && this.#collapsePreview) { this.#collapseCancelled = true; this.#cancelCollapsePreview(); event.preventDefault(); }
    };
    collapseSlider.onpointercancel = () => { this.#collapseCancelled = true; this.#cancelCollapsePreview(); };
    collapseSlider.onblur = () => { this.#collapseKeyActive = false; if (this.#collapsePreview) this.#cancelCollapsePreview(); };
    root.querySelector("[data-collapse-line]").onchange = (event) => {
      if (!this.#emit("collapse-line", event.target.checked)) this.#sync();
    };
    const commitCollapse = (height) => {
      const previous = this.#collapseHeight;
      this.#collapseHeight = height; this.#collapseOriginalHeight = height;
      this.#collapsePreview = false; this.#collapseLinePreviewApplied = false;
      if (!this.#emit("collapse-height", this.#collapseHeight)) this.#collapseHeight = this.#collapseOriginalHeight = previous;
      this.#sync();
    };
    collapseSlider.onchange = () => { if (!this.#collapseKeyActive && !this.#collapseCancelled) commitCollapse(this.#collapseHeight); };
    collapseSlider.onkeyup = (event) => {
      if (!this.#collapseKeyActive || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"].includes(event.key)) return;
      this.#collapseKeyActive = false;
      if (this.#collapsePreview && !this.#collapseCancelled) commitCollapse(this.#collapseHeight);
      this.#collapseCancelled = false;
    };
    collapseHeight.onchange = () => { if (collapseHeight.reportValidity()) commitCollapse(Number(collapseHeight.value)); };
    root.querySelector("[data-expand]").onclick = () => {
      this.#collapsePreview = false; this.#collapseLinePreviewApplied = false;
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
    const collapseLine = this.#collapsePreview ? this.#state?.collapseLine : tree.presentation?.collapseCut?.showLine !== false;
    this.#state = { tree, policy, height, compatible, visibleRows, collapseStops: collapseSliderScale(tree, this.#collapseScaleMode), collapseLine, canRoot: canRerootTree(tree), canResetRoot: Boolean(tree.rooting),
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
    const lineApplied = this.#collapseLinePreviewApplied;
    this.#collapsePreview = false;
    this.#collapseLinePreviewApplied = false;
    if (lineApplied) this.#emit("collapse-line-preview", null);
    this.#collapseHeight = this.#collapseOriginalHeight;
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
    root.querySelector("[data-collapse-scale]").value = this.#collapseScaleMode;
    Object.assign(collapseSlider, { min: "0", max: String(COLLAPSE_SLIDER_STEPS), step: "1", value: String(collapseSliderPosition(stops, this.#collapseHeight)), disabled: !stops });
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
