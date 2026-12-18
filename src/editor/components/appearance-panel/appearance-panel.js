import { createTemplate, mountComponent, colourHex, createActionRunner, upgradeProperty, classifyControl } from "../../../ui/controls.mjs";
import { textAsset } from "../../../ui/assets.mjs";
import { defineViewSwitcher } from "../view-switcher/view-switcher.js";
import { defineSearchField } from "../search-field/search-field.js";
import { defineTreeAppearance } from "../tree-appearance/tree-appearance.js";
import { figureConfig } from "../../../ui/theme.mjs";
import { applyEditorTheme, editorThemeStyles } from "../../shared/theme.js";
import { getGenePolygonCoordinates } from "../../../genes/layout.mjs";
import { configSchema } from "../../../chart/config.js";

const [markup, css] = await Promise.all([
  textAsset(new URL("./appearance-panel.html", import.meta.url)),
  textAsset(new URL("./appearance-panel.css", import.meta.url)),
]);
const template = createTemplate(markup);
const HTMLElementBase = globalThis.HTMLElement || class {};

export class ClinkerAppearancePanelElement extends HTMLElementBase {
  static observedAttributes = ["hidden"];
  #chart = null;
  #unsubscribe = null;
  #config;
  #tree;
  #runEdit;
  #hasTree = false;
  #hasFeatures = false;
  #hasDomains = false;
  #legendTab = "groups";
  #filter = "";
  #section = null;
  #scopePrefix = null;
  #scopeSections = null;
  #scopePaths = null;
  #expanded = new Set();
  #sections;
  #navigation = 0;
  #popoverAdvanced = null;
  #popoverCategory = "general";

  constructor() {
    super();
    const root = mountComponent(this, template, editorThemeStyles + css);
    this.#tree = root.querySelector("clinker-tree-appearance");
    this.#runEdit = createActionRunner((message) => {
      const status = root.querySelector(".error"); status.textContent = message; status.hidden = !message;
    });
    const runTreeEdit = createActionRunner((message) => { this.#tree.error = message; });
    root.querySelector("[data-minimum-genes]").onchange = (event) => {
      if (event.target.reportValidity()) this.#runEdit(() => this.#chart.minimumGenes(Number(event.target.value)));
      this.#render();
    };
    const runPreview = createActionRunner((message) => { if (message) this.#tree.error = message; });
    const colouring = (changes) => [{ type: "tree.presentation.update", scope: "tree", changes: { colouring: changes } }];
    this.#tree.addEventListener("colouring-change", (event) => { if (!runTreeEdit(() => this.#chart.patch(colouring(event.detail)))) event.preventDefault(); });
    this.#tree.addEventListener("colouring-preview", (event) => { if (!runPreview(() => this.#chart?.previewTreePresentation(event.detail ? colouring(event.detail) : null))) event.preventDefault(); });
    this.#tree.addEventListener("collapse-line-preview", (event) => { if (!runPreview(() => this.#chart.previewCollapseTree(event.detail, { debounce: 120, showLine: true }))) event.preventDefault(); });
    this.#tree.addEventListener("collapse-line", (event) => { if (!runTreeEdit(() => this.#chart.patch([{ type: "tree.presentation.update", scope: "tree", changes: { collapseCut: { showLine: event.detail } } }]))) event.preventDefault(); });
    this.#tree.addEventListener("collapse-height", (event) => { if (!runTreeEdit(() => this.#chart.collapseTree(event.detail))) event.preventDefault(); });
    this.#tree.addEventListener("reset-styles", (event) => { if (!runTreeEdit(() => this.#chart.patch([{ type: "tree.presentation.reset", scope: "manual" }]))) event.preventDefault(); });
    this.#tree.addEventListener("ladderize", (event) => { if (!runTreeEdit(() => this.#chart.ladderizeTree({ direction: event.detail }))) event.preventDefault(); });
    this.#tree.addEventListener("reset-rooting", (event) => { if (!runTreeEdit(() => this.#chart.patch([{ type: "tree.reroot.reset" }]))) event.preventDefault(); });
    this.#sections = [...root.querySelectorAll("fieldset")].map((box) => ({ box, key: box.dataset.appearanceSection, details: box.querySelector("details"),
      fields: [...box.querySelectorAll("[data-config]")].map((control) => ({ control, row: control.closest("label"), advanced: Boolean(control.closest("details")),
        search: `${box.querySelector("legend").textContent} ${control.getAttribute("aria-label")} ${control.dataset.config}`.toLowerCase() })) }));
    const segmentedPaths = new Set(["legend.position", "link.asLine", "link.straight", "link.anchor", "cluster.labelAlignment", "gene.domains.style", "gene.domains.geneFill", "plot.scaleGenes", "colourBar.domain.minMode", "colourBar.domain.maxMode"]);
    for (const select of root.querySelectorAll("select[data-config]")) {
      if (!segmentedPaths.has(select.dataset.config)) continue;
      const switcher = this.ownerDocument.createElement("clinker-view-switcher");
      switcher.setAttribute("compact", ""); switcher.setAttribute("label", select.getAttribute("aria-label"));
      switcher.dataset.configPath = select.dataset.config;
      for (const option of select.options) switcher.append(option.cloneNode(true));
      switcher.addEventListener("value-change", (event) => {
        select.value = event.detail.value;
        select.dispatchEvent(new Event("change", { bubbles: true }));
      });
      select.hidden = true; select.after(switcher);
    }
    for (const input of root.querySelectorAll('input[type="number"][data-config]')) {
      const schema = input.dataset.config.split(".").reduce((current, key) => current?.[key], configSchema);
      if (!schema || typeof schema.value !== "number") continue;
      const minimum = schema.range?.[0] ?? (schema.signed ? null : schema.positive ? Number.MIN_VALUE : 0);
      const maximum = schema.range?.[1];
      if (minimum !== null) input.min = String(minimum);
      if (maximum !== undefined) input.max = String(maximum);
      if (schema.integer) input.step = "1";
    }
    const legend = root.querySelector('[data-appearance-section="legend"]');
    const position = legend.querySelector('[data-config="legend.position"]').closest("label");
    const show = legend.querySelector('[data-config="legend.show"]').closest("label");
    show.after(position);
    const tabs = this.ownerDocument.createElement("clinker-view-switcher");
    tabs.setAttribute("label", "Legend section"); tabs.setAttribute("value", "groups"); tabs.dataset.legendTabs = "";
    for (const [value, text] of [["groups", "Groups"], ["domains", "Domains"]]) {
      const option = this.ownerDocument.createElement("option"); option.value = value; option.textContent = text; tabs.append(option);
    }
    position.after(tabs);
    tabs.addEventListener("value-change", (event) => { this.#legendTab = event.detail.value; this.#sync(); });
    const search = root.querySelector("clinker-search-field");
    search.addEventListener("input", () => { this.#filter = search.value.trim().toLowerCase(); this.#sync(); });
    root.querySelector("[data-clear-label-scope]").addEventListener("click", () => this.#runEdit(() => this.#chart.geneLabelScope({ mode: "selected", clusters: [], loci: [], genes: [] })));
    root.addEventListener("click", (event) => {
      const details = event.target.closest("summary")?.parentElement;
      if (!details || event.defaultPrevented || this.#filter) return;
      const key = details.dataset.appearanceSection;
      if (!key) return;
      if (details.open) this.#expanded.delete(key); else this.#expanded.add(key);
    });
    root.addEventListener("change", (event) => {
      const input = event.target;
      if (!input.matches("[data-config]")) return;
      if (!input.reportValidity()) return;
      const schema = input.dataset.config.split(".").reduce((current, key) => current?.[key], configSchema);
      const value = input.type === "checkbox" ? input.checked : input.type === "number" ? Number(input.value) :
        input.tagName === "SELECT" && typeof schema?.value === "boolean" ? input.value === "true" : input.value;
      const config = input.dataset.config.split(".").reduceRight((value, key) => ({ [key]: value }), value);
      if (!this.#runEdit(() => this.#chart.config(config))) this.#syncField(input, true);
    });
    upgradeProperty(this, "chart");
    upgradeProperty(this, "section");
    upgradeProperty(this, "scopePrefix");
    upgradeProperty(this, "scopeSections");
    upgradeProperty(this, "scopePaths");
  }

  get chart() { return this.#chart; }
  get sections() { return this.#sections.map(({ key }) => key); }
  get section() { return this.#section; }
  set section(value) {
    if (value !== null && !this.#sections.some(({ key }) => key === value)) throw new TypeError(`Unknown appearance section: ${value}`);
    this.#section = value; this.#render();
  }

  get scopePrefix() { return this.#scopePrefix; }
  set scopePrefix(value) { this.#scopePrefix = value || null; this.#render(); }

  get scopeSections() { return this.#scopeSections; }
  set scopeSections(value) { this.#scopeSections = value?.length ? [...value] : null; this.#render(); }
  get scopePaths() { return this.#scopePaths; }
  set scopePaths(value) { this.#scopePaths = value?.length ? [...value] : null; this.#render(); }

  async openSection(section = null, { focus = true } = {}) {
    const target = section === null ? this.#sections[0] : this.#sections.find(({ key }) => key === section);
    if (!target || !this.isConnected || !this.#chart) return false;
    const navigation = ++this.#navigation;
    this.hidden = false;
    this.#filter = "";
    this.shadowRoot.querySelector("clinker-search-field").value = "";
    if (target.details) this.#expanded.add(target.details.dataset.appearanceSection);
    this.#render();
    await new Promise((resolve) => this.ownerDocument.defaultView.requestAnimationFrame(resolve));
    // A later navigation, close or tab switch must not steal focus back.
    if (navigation !== this.#navigation || !this.isConnected || !target.box.getClientRects().length) return false;
    const control = target.fields.find(({ control }) => !control.disabled)?.control;
    (control || target.box).scrollIntoView({ block: "nearest" });
    target.box.classList.remove("cm-appearance-highlight");
    void target.box.offsetWidth;
    target.box.classList.add("cm-appearance-highlight");
    if (focus) control?.focus({ preventScroll: true });
    return true;
  }
  set chart(value) {
    if (value === this.#chart) return;
    this.#navigation++;
    this.#chart?.previewTreePresentation?.(null);
    this.#unsubscribe?.(); this.#unsubscribe = null;
    this.#chart = value || null;
    applyEditorTheme(this, this.#chart);
    this.#subscribe(); this.#render();
  }
  connectedCallback() {
    this.#preparePlotPopover();
    this.#tree.toggleAttribute("data-plot-popover", this.hasAttribute("data-plot-popover"));
    this.classList.add("cm-ui", "cm-data-ui");
    applyEditorTheme(this, this.#chart);
    this.#subscribe(); this.#render();
  }
  #preparePlotPopover() {
    if (!this.hasAttribute("data-multi-section") || this.#popoverAdvanced || !this.#scopeSections) return;
    const root = this.shadowRoot, settings = root.querySelector(".settings"), empty = root.querySelector(".empty");
    const details = this.ownerDocument.createElement("details"), summary = this.ownerDocument.createElement("summary");
    details.className = "cm-popover-advanced"; summary.textContent = "Advanced"; classifyControl(summary); details.append(summary);
    const categories = [["general", "General"], ["clusters-loci", "Clusters & loci"], ["genes", "Genes"], ["links", "Links"]];
    const navigation = this.ownerDocument.createElement("nav");
    navigation.className = "cm-popover-categories";
    navigation.setAttribute("aria-label", "Plot settings categories");
    const buttons = categories.map(([key, label]) => {
      const button = this.ownerDocument.createElement("button");
      button.type = "button"; button.textContent = label;
      button.addEventListener("click", () => { this.#popoverCategory = key; details.open = false; this.#sync(); });
      navigation.append(button); return { key, button };
    });
    settings.insertBefore(navigation, empty);
    const groups = [];
    for (const key of this.#scopeSections) {
      const section = this.#sections.find((entry) => entry.key === key);
      if (!section) continue;
      settings.insertBefore(section.box, empty);
      const group = this.ownerDocument.createElement("div"), heading = this.ownerDocument.createElement("strong");
      group.className = "cm-popover-advanced-group";
      heading.textContent = section.box.querySelector("legend").textContent; group.append(heading);
      const fields = [];
      for (const field of section.fields) {
        if (field.advanced) {
          group.append(field.row); field.advanced = true; fields.push(field);
        }
      }
      if (fields.length) { details.append(group); groups.push({ group, fields, key }); }
    }
    settings.insertBefore(details, empty);
    this.#popoverAdvanced = { details, groups, buttons };
  }

  disconnectedCallback() {
    this.#navigation++;
    this.#chart?.previewTreePresentation?.(null);
    this.#unsubscribe?.(); this.#unsubscribe = null;
  }
  attributeChangedCallback() { if (this.isConnected && !this.hidden) this.#render(); }
  #subscribe() {
    if (this.#unsubscribe || !this.isConnected || !this.#chart?.on) return;
    this.#unsubscribe = this.#chart.on("change", (change) => {
      if (change.type === "theme.change") applyEditorTheme(this, this.#chart);
      else if (["config.change", "data.replace", "data.apply", "state.replace", "tree.replace", "tree.preview"].includes(change.type)) this.#render();
    });
  }
  #render() {
    if (!this.isConnected) return;
    const config = this.#chart?.config?.();
    this.shadowRoot.querySelector(".toolbar").hidden = !config || Boolean(this.#section || this.#scopeSections);
    this.shadowRoot.querySelector(".settings").hidden = !config;
    if (!config) { this.#config = null; this.#hasTree = false; this.#tree.state = { tree: null }; return; }
    if (this.hidden) return;
    this.#config = figureConfig(config);
    const minimum = this.shadowRoot.querySelector("[data-minimum-genes]");
    if (this.shadowRoot.activeElement !== minimum) minimum.value = this.#chart.minimumGenes();
    const counts = this.#chart.rowVisibilityCounts();
    this.shadowRoot.querySelector("[data-row-visibility]").textContent = `${counts.visible} rows shown · ${counts.eligible} eligible of ${counts.source} source rows`;
    const data = this.#chart.data();
    this.#hasFeatures = Boolean(data?.clusters?.some((cluster) => cluster.loci?.some((locus) => locus.features?.length)));
    this.shadowRoot.querySelector("[data-no-features]").hidden = this.#hasFeatures;
    this.#hasDomains = Boolean(data?.clusters?.some((cluster) => cluster.loci?.some((locus) => locus.genes?.some((gene) => gene.domains?.length))));
    const tree = data?.tree;
    this.#hasTree = Boolean(tree); this.#tree.state = { tree, config: this.#config.tree, visibleRows: this.#chart.visibleData()?.clusters.length };
    this.#sync();
  }

  #syncField(control, force = false) {
    const path = control.dataset.config, value = path.split(".").reduce((current, key) => current?.[key], this.#config);
    if (control.type === "checkbox") control.checked = Boolean(value);
    else if (force || control !== this.shadowRoot.activeElement) control.value = control.type === "color" ? colourHex(value) : value ?? "";
    const bound = path === "colourBar.domain.min" ? "min" : path === "colourBar.domain.max" ? "max" : null;
    control.disabled = Boolean((bound && this.#config?.colourBar?.domain?.[`${bound}Mode`] === "data") ||
      (path === "feature.size" && !this.#hasFeatures) || (path.startsWith("gene.domains.") && (!this.#hasDomains || (path !== "gene.domains.show" && !this.#config?.gene?.domains?.show))));
    const switcher = control.nextElementSibling;
    if (switcher?.localName === "clinker-view-switcher") {
      switcher.value = String(value ?? "");
      for (const option of switcher.querySelectorAll("option")) if (option.disabled !== control.disabled) option.disabled = control.disabled;
    }
  }

  #sync() {
    let visible = 0;
    const tabs = this.shadowRoot.querySelector("[data-legend-tabs]");
    tabs.hidden = !this.#hasDomains || Boolean(this.#filter);
    tabs.value = this.#legendTab;
    const category = (key) => key === "plot" || key === "plot-navigation" ? "general" : key;
    for (const { box, details, fields } of this.#sections) {
      for (const { control, row, search } of fields) {
        this.#syncField(control);
        const path = control.dataset.config;
        const domainLegend = path.startsWith("legend.domains.");
        const commonLegend = ["legend.show", "legend.position", "legend.marginLeft", "legend.marginTop"].includes(path);
        const inactiveLegend = path.startsWith("legend.") && !commonLegend && this.#hasDomains && !this.#filter && (domainLegend !== (this.#legendTab === "domains"));
        const inactiveGeneSetting = !this.#filter && ((path.startsWith("gene.label.") && path !== "gene.label.show" && !this.#config.gene.label.show) ||
          (path.startsWith("gene.domains.") && path !== "gene.domains.show" && (!this.#hasDomains || !this.#config.gene.domains.show)));
        const inactiveSetting = !this.#filter && (((path === "colourBar.domain.min" || path === "colourBar.domain.max") && this.#config.colourBar.domain[`${path.endsWith("min") ? "min" : "max"}Mode`] === "data") ||
          (path === "link.padding" && this.#config.link.anchor !== "edge") ||
          (path.startsWith("locus.trimIndicators.") && path !== "locus.trimIndicators.show" && !this.#config.locus.trimIndicators.show) ||
          (path.startsWith("plot.minimap.") && path !== "plot.minimap.show" && !this.#config.plot.minimap.show));
        row.hidden = Boolean(inactiveSetting || inactiveGeneSetting || inactiveLegend || (domainLegend && !this.#hasDomains) || (this.#scopePrefix && !control.dataset.config.startsWith(this.#scopePrefix)) || (this.#scopePaths && !this.#scopePaths.some((path) => control.dataset.config === path || (path.endsWith(".") && control.dataset.config.startsWith(path)))) || (this.#filter && !search.includes(this.#filter)));
        row.classList.toggle("cm-appearance-match", Boolean(this.#filter && !row.hidden));
      }
      if (box.dataset.appearanceSection === "plot-navigation") {
        box.querySelector("[data-scale-label]").textContent = this.#config.plot.scaleGenes ? "Width per 1 kb" : "Width per gene";
        box.querySelector("[data-packed-hint]").hidden = this.#config.plot.scaleGenes || Boolean(this.#filter);
      }
      if (box.dataset.appearanceSection === "clusters-loci") {
        const minimumRow = box.querySelector("[data-minimum-genes]").closest("label");
        minimumRow.hidden = Boolean((this.#scopePaths && !this.hasAttribute("data-multi-section")) || this.#scopePrefix || (this.#filter && !"minimum genes rows".includes(this.#filter)));
        box.querySelector("[data-row-visibility]").hidden = minimumRow.hidden;
      }
      for (const group of box.querySelectorAll("[data-settings-group]")) {
        group.hidden = [...group.querySelectorAll("label")].every((row) => row.hidden);
      }
      if (box.dataset.appearanceSection === "genes") {
        for (const group of box.querySelectorAll("[data-gene-group]")) {
          group.hidden = [...group.querySelectorAll("label")].every((row) => row.hidden);
        }
        const scope = this.#config.gene.label.scope;
        const scopeHint = box.querySelector("[data-label-scope]");
        scopeHint.parentElement.hidden = !this.#config.gene.label.show || scope.mode !== "selected" || Boolean(this.#filter);
        scopeHint.textContent = `${scope.clusters.length} clusters · ${scope.loci.length} loci · ${scope.genes.length} genes`;
        const shape = this.#config.gene.shape;
        const preview = box.querySelector("[data-gene-preview]");
        const length = Math.max(100, shape.tipLength * 2 + 20), height = shape.bodyHeight + 2 * shape.tipHeight;
        preview.setAttribute("viewBox", "0 0 180 60");
        const scale = Math.min(1, 132 / (length + shape.strokeWidth), 36 / Math.max(1, height + shape.strokeWidth));
        preview.querySelector("[data-diagram]").setAttribute("transform", `translate(${90 - length * scale / 2} ${29 - height * scale / 2}) scale(${scale})`);
        const arrow = preview.querySelector("polygon");
        arrow.setAttribute("points", getGenePolygonCoordinates({ start: 0, end: length, strand: 1 }, { scaleX: (value) => value, shape }).join(" "));
        arrow.setAttribute("stroke", shape.stroke); arrow.setAttribute("stroke-width", shape.strokeWidth);
        const tick = 4, left = -8, right = length + 8, bottom = height + 8, shaft = Math.max(0, length - shape.tipLength);
        preview.querySelector('[data-guide="body"]').setAttribute("d", `M${left - tick} ${shape.tipHeight}h${tick * 2}M${left} ${shape.tipHeight}v${shape.bodyHeight}M${left - tick} ${shape.tipHeight + shape.bodyHeight}h${tick * 2}`);
        preview.querySelector('[data-guide="tip-height"]').setAttribute("d", `M${right - tick} 0h${tick * 2}M${right} 0v${shape.tipHeight}M${right - tick} ${shape.tipHeight}h${tick * 2}`);
        preview.querySelector('[data-guide="tip-length"]').setAttribute("d", `M${shaft} ${bottom - tick}v${tick * 2}M${shaft} ${bottom}h${length - shaft}M${length} ${bottom - tick}v${tick * 2}`);
      }
      const sectionFields = this.#popoverAdvanced ? fields.filter(({ advanced }) => !advanced) : fields;
      const minimumVisible = box.dataset.appearanceSection === "clusters-loci" && !box.querySelector("[data-minimum-genes]").closest("label").hidden;
      box.hidden = Boolean((this.#section && box.dataset.appearanceSection !== this.#section) || (this.#scopeSections && !this.#scopeSections.includes(box.dataset.appearanceSection))) || (this.#popoverAdvanced && category(box.dataset.appearanceSection) !== this.#popoverCategory) || (sectionFields.every(({ row }) => row.hidden) && !minimumVisible);
      if (!box.hidden) visible++;
      if (details) {
        details.hidden = Boolean(this.#popoverAdvanced) || !fields.some(({ advanced, row }) => advanced && !row.hidden);
        details.open = Boolean(this.#filter) || this.#expanded.has(details.dataset.appearanceSection);
      }
    }
    if (this.#popoverAdvanced) {
      for (const { key, button } of this.#popoverAdvanced.buttons) button.setAttribute("aria-pressed", String(key === this.#popoverCategory));
      for (const { group, fields, key } of this.#popoverAdvanced.groups) group.hidden = category(key) !== this.#popoverCategory || fields.every(({ row }) => row.hidden);
      this.#popoverAdvanced.details.hidden = this.#popoverAdvanced.groups.every(({ group }) => group.hidden);
    }
    const empty = this.shadowRoot.querySelector(".empty");
    empty.hidden = visible > 0; empty.textContent = `No appearance settings match “${this.#filter}”.`;
    this.#tree.hidden = !this.#hasTree || Boolean((this.#section && this.#section !== "tree") || (this.#scopeSections && !this.#scopeSections.includes("tree"))) || Boolean(this.#filter && !/tree|clade|colour|color|annotation|branch|cut|palette/.test(this.#filter));
  }
}

export function defineAppearancePanel() {
  defineSearchField(); defineTreeAppearance(); defineViewSwitcher();
  if (!customElements.get("clinker-appearance-panel")) customElements.define("clinker-appearance-panel", ClinkerAppearancePanelElement);
}
