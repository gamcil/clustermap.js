import { domainColour, domainColourMap } from "../../../genes/domains.mjs";
import { DATA_EDITOR_CSS } from "../../shared/styles.mjs";
import { controlStyles } from "../../../ui/controlStyles.mjs";
import { RowSelection } from "../../shared/selection.mjs";
import { DATA_ROW_HEIGHT } from "../../shared/virtualRows.mjs";
import { ANNOTATION_PALETTES, resolveAnnotationScale } from "../../../annotations/model.mjs";
import { defineAnnotationEditor } from "../annotation-editor/annotation-editor.js";
import { createActionRunner, createTemplate, upgradeProperty, colourHex } from "../../../ui/controls.mjs";
import { applyEditorTheme, editorThemeStyles } from "../../shared/theme.js";
import { defineRecordTable } from "../record-table/record-table.js";
import { DataPanelModel, featureTreeRows } from "./model.js";
import { defineSelectionBar } from "../selection-bar/selection-bar.js";
import { defineViewSwitcher } from "../view-switcher/view-switcher.js";
import { defineSearchField } from "../search-field/search-field.js";
import { defineRecordActions } from "../record-actions/record-actions.js";
import { textAsset } from "../../../ui/assets.mjs";
import { createSequenceFeature, featureEditor } from "../../../features/editor.mjs";
import { visibilityIcon } from "../../../ui/visibilityIcon.mjs";

const [markup, css] = await Promise.all([
  textAsset(new URL("./data-panel.html", import.meta.url)),
  textAsset(new URL("./data-panel.css", import.meta.url)),
]);
const template = createTemplate(markup);

const HTMLElementBase = globalThis.HTMLElement || class {};

export class ClinkerDataPanelElement extends HTMLElementBase {
  #chart = null;
  #runEdit = createActionRunner((message) => {
    const status = this.shadowRoot.querySelector("[data-editor-error]");
    if (status) { status.textContent = message; status.hidden = !message; }
    if (this.#table) this.#table.error = message;
  });
  #annotationEditor = null;
  #unsubscribe = null;
  #editing = false;
  #pendingEdit = null;
  #kind = "groups";
  #featureEdit = null;
  #featureCollapsed = new Set();
  #domainCollapsed = new Set();
  #geneView = "tree";
  #selected = new RowSelection();
  #table = null;
  #actions = null;
  #selectionBar = null;
  #model = new DataPanelModel();
  #filter = "";
  #linkPage = 0;
  #memberGroupId = null;
  #expanded = new Set();
  #sort = {
    genes: { key: "label", direction: 1 },
    links: { key: "source", direction: 1 },
  };

  constructor() {
    super();
    const root = this.attachShadow({ mode: "open" });
    const style = this.ownerDocument.createElement("style"); style.id = "cm-data-editor-style"; style.textContent = controlStyles + DATA_EDITOR_CSS + editorThemeStyles + css;
    root.append(style);
    this.#bind();
    upgradeProperty(this, "chart");
  }

  connectedCallback() {
    this.classList.add("cm-ui", "cm-data-ui");
    if (!this.#table) this.#renderShell();
    this.#subscribe(); this.#syncTheme(); this.#refreshData();
    const edit = this.#pendingEdit; this.#pendingEdit = null; edit?.();
  }

  disconnectedCallback() {
    this.#chart?.previewSequenceFeature?.(null);
    this.#unsubscribe?.(); this.#unsubscribe = null;
    this.#table?.reset();
    this.#chart?.highlight?.([], { owner: this });
  }

  get chart() { return this.#chart; }
  set chart(value) {
    if (value === this.#chart) return;
    this.#chart?.previewSequenceFeature?.(null);
    this.#unsubscribe?.(); this.#unsubscribe = null;
    this.#table?.cancelHover(); this.#chart?.highlight?.([], { owner: this });
    this.#chart = value || null;
    this.#subscribe(); this.#syncTheme(); this.#refreshData({ replace: true });
  }

  #syncTheme() {
    applyEditorTheme(this, this.#chart);
  }

  #subscribe() {
    if (this.#unsubscribe || !this.isConnected || !this.#chart?.on) return;
    this.#unsubscribe = this.#chart.on("change", (change) => {
      if (["data.apply", "data.replace", "state.replace"].includes(change.type)) {
        if (this.#editing) return;
        this.#refreshData({ replace: change.type === "data.replace" });
      } else if (change.type === "config.change" && this.#kind === "domains") this.#renderData();
      else if (change.type === "theme.change") this.#syncTheme();
    });
  }

  editAnnotations(panelUid) {
    if (!this.isConnected) { this.#pendingEdit = () => this.editAnnotations(panelUid); return this; }
    this.#kind = "annotations";
    this.#selected.clear();
    this.#renderData();
    if (panelUid) this.#annotationEditor?.select(panelUid);
    return this;
  }

  editSelection({ kind, ids }) {
    if (!this.isConnected) {
      const selection = { kind, ids: [...ids] };
      this.#pendingEdit = () => this.editSelection(selection); return this;
    }
    this.#kind = "genes"; this.#geneView = "tree";
    this.#filter = ""; this.#memberGroupId = null;
    const selected = new Set(ids), genes = [];
    for (const row of this.#view().branches) {
      if (!selected.has(row[kind === "clusters" ? "cluster" : "locus"]?.uid)) continue;
      this.#expanded.add(row.key);
      if (row.parentKey) this.#expanded.add(row.parentKey);
      if (row.locus) genes.push(...row.selectIds);
    }
    this.#selected.clear(); this.#selected.setMany(genes);
    this.#renderData();
    const first = this.#view().rows.findIndex((row) => row.selectIds?.some((id) => this.#selected.has(id)));
    this.shadowRoot.querySelector(".cm-editor__table").scrollTop = Math.max(0, first) * DATA_ROW_HEIGHT;
    return this;
  }

  #renderShell() {
    this.shadowRoot.append(template(this.ownerDocument));
    this.#annotationEditor = this.shadowRoot.querySelector("clinker-annotation-editor");
    this.#table = this.shadowRoot.querySelector("clinker-record-table");
    this.#table.addEventListener("record-action", (event) => this.#recordAction(event));
    this.#selectionBar = this.shadowRoot.querySelector("clinker-selection-bar");
    this.#selectionBar.addEventListener("clear-selection", () => this.#clearDataSelection());
    this.#selectionBar.addEventListener("select-all", (event) => {
      this.#selected.setMany(event.detail.ids); this.#renderData();
    });
    this.#actions = this.shadowRoot.querySelector("clinker-record-actions");
    this.#actions.addEventListener("selection-action", (event) => this.#command(event.detail.command, event.detail.value));
  }

  #bind() {
    this.shadowRoot.addEventListener("click", (event) => {
      const command = event.target.closest("[data-command]")?.dataset.command;
      if (command) this.#command(command);
    });
    this.shadowRoot.addEventListener("value-change", (event) => {
      if (event.target.matches("[data-kind-picker]")) {
        if (this.#kind === "features") { this.#chart?.previewSequenceFeature?.(null); this.#featureEdit = null; }
        this.#kind = event.detail.value;
        this.#linkPage = 0;
        if (this.#kind !== "genes") this.#memberGroupId = null;
        this.#selected.clear();
      } else if (event.target.matches("[data-gene-view]")) this.#geneView = event.detail.value;
      else return;
      this.shadowRoot.querySelector(".cm-editor__table")?.scrollTo({ top: 0 });
      this.#renderData();
    });
    this.shadowRoot.addEventListener("input", (event) => {
      if (event.target.matches("[data-filter]")) this.#setDataFilter(event.target.value);
    });
    this.shadowRoot.addEventListener("keydown", (event) => {
      if (event.defaultPrevented) return;
      if (event.key === "Escape") this.#clearDataSelection();
    });
  }

  #recordAction(event) {
    if (event.defaultPrevented) return;
    const { action, id, key, type, changes, row } = event.detail;
    if (action === "select") this.#selectRow(id, event.detail.checked, event.detail.range);
    else if (action === "sort") {
      const current = this.#sort[this.#kind];
      this.#sort[this.#kind] = { key, direction: current?.key === key ? -current.direction : 1 };
      this.#linkPage = 0;
      this.#table.scrollTo({ top: 0 }); this.#renderData();
    } else if (action === "toggle") {
      if (this.#expanded.has(key)) this.#expanded.delete(key); else this.#expanded.add(key);
      this.#renderData();
    } else if (action === "update") {
      if (!this.#apply({ type: `${type}.update`, ids: [id], changes })) event.preventDefault();
    } else if (action === "remove") this.#removeRecords(type, [id]);
    else if (action === "reorder") this.#moveGroup(id, this.#model.data.groups.findIndex((group) => group.uid === id) + event.detail.direction);
    else if (action === "place") this.#placeGroup(id, event.detail.targetId, event.detail.after);
    else if (action === "hover") this.#highlight(row);
  }

  #command(command, value) {
    if (command === "previous-link-page" || command === "next-link-page") {
      this.#linkPage += command === "previous-link-page" ? -1 : 1;
      this.#table.scrollTo({ top: 0 });
      this.#renderData();
      return;
    }
    if (command === "remove-loci" || command === "remove-clusters") {
      const kind = command === "remove-loci" ? "loci" : "clusters";
      this.#removeRecords(kind, this.#model.selectedParents(kind, this.#selected));
      return;
    }
    if (command === "delete" || command === "delete-groups") {
      if (command === "delete-groups") this.#deleteSelected("groups", this.#selectedGroups().map((group) => group.uid));
      else this.#deleteSelected();
    } else if (command === "new-group" || command === "new-group-for-selection") {
      const label = window.prompt("Name for the new homology group");
      if (label?.trim()) {
        const geneIds = command === "new-group-for-selection" ? [...this.#selected] : [];
        this.#apply({ type: "groups.create", group: { uid: this.#nextGroupUid(), label: label.trim() }, geneIds }, geneIds.length > 0);
      }
    } else if (command === "assign") {
      if (value) this.#apply({ type: "groups.assignGenes", groupId: this.#model.groupId(value), geneIds: [...this.#selected] });
    } else if (command === "unassign") {
      this.#apply({ type: "groups.unassignGenes", geneIds: [...this.#selected] });
    } else if (command === "label-genes") {
      this.#runEdit(() => this.#chart.labelGenes({ genes: [...this.#selected] }));
    } else if (command === "focus") {
      if (this.#selected.size) this.#chart?.focus?.(this.#model.plotTarget(this.#kind, this.#selected));
    } else if (command === "update") {
      this.#apply({ type: `${this.#kind}.update`, ids: [...this.#selected], changes: value });
    } else if (command === "merge") {
      const targetId = this.#model.groupId(value);
      if (targetId !== undefined) {
        const sourceIds = this.#selectedGroups().map((group) => group.uid);
        this.#apply({ type: "groups.merge", targetId, sourceIds }, true);
      }
    } else if (command === "group-position") {
      this.#moveGroup(this.#selectedGroups()[0]?.uid, value);
    } else if (command === "view-members") {
      const groupId = this.#selectedGroups()[0]?.uid;
      if (groupId !== undefined) this.#viewGroupMembers(groupId);
    } else if (command === "toggle-tree") {
      this.#toggleTree();
    } else if (command === "clear-member-filter") {
      this.#memberGroupId = null;
      this.#renderData();
    }
  }

  #apply(operation, clearSelection = false) {
    if (!this.#chart?.patch) return false;
    return this.#edit(() => this.#chart.patch([operation]), clearSelection);
  }

  #edit(action, clearSelection) {
    this.#editing = true;
    const accepted = this.#runEdit(() => { action(); if (clearSelection) this.#selected.clear(); });
    this.#editing = false;
    if (accepted) this.#refreshData();
    return accepted;
  }

  #refreshData({ replace = false } = {}) {
    const data = this.#chart?.visibleData?.() || this.#chart?.data?.() || null;
    this.#model.data = data;
    if (!data?.groups.some((group) => group.uid === this.#memberGroupId)) this.#memberGroupId = null;
    if (replace) {
      this.#annotationEditor?.reset();
      this.#table?.reset();
      this.#selected.clear(); this.#expanded.clear(); this.#memberGroupId = null; this.#linkPage = 0;
      this.#featureCollapsed.clear(); this.#domainCollapsed.clear();
      this.#initializeExpanded();
    } else if (this.#kind !== "features" && this.#kind !== "domains") this.#selected.prune(this.#model.existingIds(this.#kind, this.#selected), this.#view().byKey.keys());
    this.#renderData();
  }

  #initializeExpanded() {
    const geneCount = this.#model.recordIds("genes").length;
    if (!geneCount || geneCount > 500) return;
    this.#expandTree("tree"); this.#expandTree("groups");
  }

  #expandTree(view) {
    for (const row of this.#view({ kind: "genes", geneView: view }).branches) this.#expanded.add(row.key);
  }

  #nextGroupUid() {
    const used = new Set((this.#model.data?.groups || []).map((group) => String(group.uid)));
    let index = used.size + 1;
    while (used.has(`group-${index}`)) index += 1;
    return `group-${index}`;
  }

  #selectRow(id, checked, range) {
    const { byKey } = this.#view();
    this.#selected.select(id, checked, { range, orderedIds: [...byKey.keys()],
      idsFor: (key) => byKey.get(key).selectIds || [byKey.get(key).id] });
    this.#renderData();
  }

  #view(options = {}) {
    return this.#model.view({ kind: this.#kind, geneView: this.#geneView, filter: this.#filter,
      memberGroupId: this.#memberGroupId, sort: this.#sort[this.#kind], page: this.#linkPage, expanded: this.#expanded, ...options });
  }

  #setDataFilter(text) {
    this.#filter = text.trim().toLowerCase();
    this.#linkPage = 0;
    this.shadowRoot.querySelector(".cm-editor__table")?.scrollTo({ top: 0 });
    this.#renderData();
  }

  #clearDataSelection() {
    if (this.#kind === "annotations") this.#annotationEditor?.clearSelection();
    else { this.#selected.clear(); this.#renderData(); }
  }

  #renderData() {
    if (!this.isConnected || !this.#table) return;
    this.#table.cancelHover(); this.#highlight();
    const annotations = this.#kind === "annotations";
    const features = this.#kind === "features", domains = this.#kind === "domains";
    this.shadowRoot.querySelector("[data-kind-picker]").value = this.#kind;
    this.shadowRoot.querySelector("[data-gene-view]").value = this.#geneView;
    this.#annotationEditor.hidden = !annotations;
    this.shadowRoot.querySelector("[data-record-toolbar]").hidden = annotations || features;
    this.shadowRoot.querySelector("[data-domain-expand]").hidden = !domains;
    if (domains) {
      this.shadowRoot.querySelector("[data-gene-view]").hidden = true;
      this.shadowRoot.querySelector('[data-command="toggle-tree"]').hidden = true;
      this.shadowRoot.querySelector('[data-command="new-group"]').hidden = true;
    }
    this.shadowRoot.querySelector("[data-filter]").value = this.#filter;
    this.shadowRoot.querySelector("[data-filter]").setAttribute("placeholder", {
      groups: "Search group names or subtitles", genes: "Search genes, loci, clusters or groups",
      links: "Search endpoint names or link labels", domains: "Search domains or genes",
    }[this.#kind] || "Search records");
    this.shadowRoot.querySelector("[data-record-editor]").hidden = annotations || features || domains;
    const featurePanel = this.shadowRoot.querySelector("[data-feature-editor]");
    featurePanel.hidden = !features && !domains;
    if (domains) { this.#renderDomains(featurePanel); return; }
    if (features) { this.#renderFeatures(featurePanel); return; }
    if (annotations) {
      this.#table?.reset();
      this.#annotationEditor.state = { data: this.#chart?.data?.() || { clusters: [] }, annotationApi: { ANNOTATION_PALETTES, resolveAnnotationScale }, clusters: this.#model.data?.clusters || [],
        patch: (operations) => this.#chart.patch(operations) };
      return;
    }
    const data = this.#model.data;

    if (!data) {
      this.#table.state = { attached: false };
      this.#selectionBar.state = { selection: this.#selected, ids: [], summary: "No chart attached.", noun: this.#kind.slice(0, -1) };
      this.#actions.state = { kind: this.#kind, count: 0, groups: [], allGroups: [], loci: [], clusters: [] };
      return;
    }
    const geneView = this.shadowRoot.querySelector("[data-gene-view]");
    const memberFilter = this.shadowRoot.querySelector("[data-member-filter]");
    const { rows, ids, parentCount, memberGroup, hasCollapsed, paged, page, pageCount, total, streaming, hasMore } = this.#view();
    const pager = this.shadowRoot.querySelector("[data-link-pages]");
    pager.hidden = !paged;
    if (paged) {
      this.#linkPage = page;
      pager.querySelector("[data-link-page-label]").textContent = streaming
        ? `Page ${page + 1}${hasMore ? " · more links available" : " · last page"} · search and sorting apply to this page`
        : `Page ${page + 1} of ${pageCount} · ${total.toLocaleString()} matching links`;
      pager.querySelector('[data-command="previous-link-page"]').disabled = page === 0;
      pager.querySelector('[data-command="next-link-page"]').disabled = page + 1 >= pageCount;
    }
    memberFilter.hidden = !memberGroup || this.#kind !== "genes";
    this.shadowRoot.querySelector("[data-record-tools]").hidden = memberFilter.hidden;
    if (memberGroup) this.shadowRoot.querySelector("[data-member-label]").textContent = memberGroup.label || memberGroup.name || memberGroup.uid;
    geneView.hidden = this.#kind !== "genes";
    this.shadowRoot.querySelector('[data-command="new-group"]').hidden = this.#kind !== "groups";
    const isTree = this.#kind === "genes" && this.#geneView !== "list";
    const treeButton = this.shadowRoot.querySelector('[data-command="toggle-tree"]');
    treeButton.hidden = !isTree || Boolean(this.#filter);
    if (isTree) {
      treeButton.textContent = hasCollapsed ? "Expand visible" : "Collapse all";
      treeButton.title = hasCollapsed ? "Expand all currently visible branches" : "Collapse every tree branch";
    }
    this.#table.state = { kind: this.#kind, geneView: this.#geneView, rows, selection: this.#selected, sort: this.#sort[this.#kind] };
    const summaryText = isTree
      ? `${parentCount.toLocaleString()} ${this.#geneView === "groups" ? "group" : "cluster/locus"} rows · ${ids.length.toLocaleString()} genes${this.#filter ? " matching search" : ""}.`
      : `${rows.length.toLocaleString()} visible ${this.#kind}${paged ? " on this page" : ""}${memberGroup && this.#kind === "genes" ? " in selected group" : ""}${this.#filter ? " matching search" : ""}.`;
    this.#selectionBar.state = { selection: this.#selected, ids, summary: summaryText,
      noun: this.#kind.slice(0, -1), selectSuffix: isTree ? " genes" : "" };
    const parentRemoval = this.#kind === "genes" && this.#geneView === "tree" && this.#chart?.remove;
    this.#actions.state = { kind: this.#kind, count: this.#selected.size, groups: this.#selectedGroups(), allGroups: data.groups,
      loci: parentRemoval ? this.#model.selectedParents("loci", this.#selected) : [], clusters: parentRemoval ? this.#model.selectedParents("clusters", this.#selected) : [] };
  }

  #renderDomains(panel) {
    panel.replaceChildren();
    const data = this.#chart?.data();
    if (!data) { panel.textContent = "No chart attached."; return; }
    const coloursForData = domainColourMap(data);
    const colourFor = (domain) => domainColour(domain, coloursForData);
    const groups = new Map();
    for (const cluster of data.clusters) for (const locus of cluster.loci) for (const gene of locus.genes) {
      for (const [index, domain] of (gene.domains || []).entries()) {
        const key = JSON.stringify([domain.source || "", ...(domain.accession ? ["accession", domain.accession] : domain.name ? ["name", domain.name] : ["anonymous", gene.uid, index])]);
        if (!groups.has(key)) groups.set(key, { key, domain, occurrences: [] });
        groups.get(key).occurrences.push({ cluster, locus, gene, domain, index });
      }
    }
    const sources = [...new Set([...groups.values()].map(({ domain }) => domain.source || ""))].sort();
    if (sources.length) {
      const controls = this.ownerDocument.createElement("div"); controls.className = "cm-domain-sources";
      const title = this.ownerDocument.createElement("strong"); title.textContent = "Sources:"; controls.append(title);
      for (const source of sources) {
        const label = this.ownerDocument.createElement("label"), checkbox = this.ownerDocument.createElement("input");
        checkbox.type = "checkbox"; checkbox.checked = !this.#chart.config().gene.domains.hiddenSources.includes(source);
        checkbox.setAttribute("aria-label", `Show ${source || "Unknown source"} domains`);
        checkbox.onchange = () => { const hidden = new Set(this.#chart.config().gene.domains.hiddenSources); if (checkbox.checked) hidden.delete(source); else hidden.add(source); this.#runEdit(() => this.#chart.config({ gene: { domains: { hiddenSources: [...hidden] } } })); };
        label.append(checkbox, this.ownerDocument.createTextNode(source || "Unknown source")); controls.append(label);
      }
      panel.append(controls);
    }
    const expand = this.shadowRoot.querySelector("[data-domain-expand]");
    const body = this.ownerDocument.createElement("div"); body.className = "cm-feature-body"; panel.append(body);
    const table = this.ownerDocument.createElement("clinker-data-table"), head = this.ownerDocument.createElement("div"), rows = this.ownerDocument.createElement("div");
    table.className = "cm-feature-table"; table.setAttribute("role", "region"); table.setAttribute("aria-label", "Domains");
    head.slot = "header"; head.className = "cm-data-head cm-domain-head"; table.append(head, rows); body.append(table);
    table.header = { columns: ["Domain / gene", "Accession", "Start (0-based nt)", "End (exclusive nt)", "Colour"].map((label) => ({ label })), sort: null };
    const cell = (row, value) => { const element = this.ownerDocument.createElement("span"); element.className = "cm-data-cell"; element.textContent = value; row.append(element); return element; };
    const visibilityButton = (hidden, label, action, mixed = false) => {
      const button = this.ownerDocument.createElement("button"); button.type = "button"; button.className = "cm-domain-eye";
      button.setAttribute("aria-label", `${hidden ? "Show" : "Hide"} ${label}`);
      button.title = mixed ? `Some occurrences are hidden; hide all ${label}` : `${hidden ? "Show" : "Hide"} ${label}`;
      if (mixed) button.dataset.mixed = "";
      button.append(visibilityIcon(this.ownerDocument, hidden)); button.onclick = action; return button;
    };
    const update = (row, entry) => {
      row.replaceChildren(); const { group, occurrence } = entry;
      if (!occurrence) {
        const { domain } = group, colours = new Set(group.occurrences.map(({ domain }) => colourFor(domain)));
        const names = new Set(group.occurrences.map(({ domain }) => domain.name).filter(Boolean));
        row.className = "cm-data-row cm-domain-branch";
        const first = cell(row, ""), toggle = this.ownerDocument.createElement("button"); toggle.type = "button"; toggle.className = "cm-feature-toggle";
        toggle.textContent = entry.open ? "▾" : "▸"; toggle.disabled = Boolean(this.#filter.trim());
        toggle.setAttribute("aria-label", `${entry.open ? "Collapse" : "Expand"} ${domain.name || domain.accession || "domain"}`); toggle.setAttribute("aria-expanded", String(entry.open));
        toggle.onclick = () => { if (this.#domainCollapsed.has(group.key)) this.#domainCollapsed.delete(group.key); else this.#domainCollapsed.add(group.key); refresh(); };
        const name = this.ownerDocument.createElement("clinker-editable-field"); name.className = "cm-domain-name";
        name.setAttribute("label", `Domain name for ${domain.name || domain.accession || "domain"}${domain.source ? ` (${domain.source})` : ""}`);
        name.setAttribute("placeholder", "Domain name"); name.setAttribute("required", "");
        name.value = domain.name || domain.accession || "";
        let committingName = false;
        name.addEventListener("value-commit", (event) => {
          if (committingName) return;
          const value = event.detail.value.trim();
          if (!value) { name.setCustomValidity("Enter a domain name."); event.preventDefault(); return; }
          const operations = group.occurrences.map(({ gene, index, domain: item }) => ({
            type: "domains.update", geneId: gene.uid, index,
            changes: { name: value, ...(!item.accession && !item.colour ? { colour: colourFor(item) } : {}) },
          }));
          committingName = true;
          try { if (!this.#edit(() => this.#chart.patch(operations))) { name.setCustomValidity("Could not update domain name."); event.preventDefault(); } }
          finally { committingName = false; }
        });
        const suffix = this.ownerDocument.createElement("span"); suffix.className = "cm-domain-name-suffix";
        suffix.textContent = `${domain.source ? ` · ${domain.source}` : ""}${names.size > 1 ? " (names vary)" : ""} (${entry.count})`;
        first.append(toggle, name, suffix);
        const hidden = group.occurrences.every(({ domain }) => domain.hidden);
        const mixed = !hidden && group.occurrences.some(({ domain }) => domain.hidden);
        first.append(visibilityButton(hidden, domain.name || domain.accession || "domain", () => this.#runEdit(() => this.#chart.patch(group.occurrences.map(({ gene, index }) => ({ type: "domains.update", geneId: gene.uid, index, changes: { hidden: !hidden } })))), mixed));
        cell(row, domain.accession || "—"); cell(row, "—"); cell(row, "—");
        const colour = cell(row, ""); colour.classList.add("cm-domain-colour");
        const input = this.ownerDocument.createElement("input"); input.type = "color"; input.className = "cm-field";
        input.value = colourHex(colourFor(domain)); input.setAttribute("aria-label", `Colour for ${domain.name || domain.accession || "domain"}`);
        if (colours.size > 1) input.title = "Mixed colours; choosing a colour applies it to every occurrence";
        input.onchange = () => this.#runEdit(() => this.#chart.patch([{ type: "domains.recolour", colour: input.value,
          targets: group.occurrences.map(({ gene, index }) => ({ geneId: gene.uid, index })) }]));
        colour.append(input);
        if (colours.size > 1) {
          const mixed = this.ownerDocument.createElement("span"); mixed.className = "cm-domain-colour-mixed"; mixed.textContent = "Mixed";
          colour.append(mixed);
        }
        return row;
      }
      const { cluster, locus, gene, domain } = occurrence;
      row.className = "cm-data-row cm-domain-occurrence";
      const geneCell = cell(row, "");
      const geneName = this.ownerDocument.createElement("span"); geneName.className = "cm-feature-branch-label";
      geneName.textContent = `${cluster.name || cluster.uid} / ${locus.name || locus.uid} / ${gene.name || gene.uid}`; geneCell.append(geneName);
      geneCell.append(visibilityButton(Boolean(domain.hidden), `${domain.name || domain.accession || "domain"} in ${gene.name || gene.uid} (${cluster.name || cluster.uid} / ${locus.name || locus.uid})`, () => this.#runEdit(() => this.#chart.patch([{ type: "domains.update", geneId: gene.uid, index: occurrence.index, changes: { hidden: !domain.hidden } }]))));
      cell(row, domain.name && domain.name !== group.domain.name ? domain.name : "—");
      for (const key of ["start", "end"]) {
        const offsets = cell(row, ""); offsets.classList.add("cm-domain-offset");
        const field = this.ownerDocument.createElement("clinker-editable-field");
        field.setAttribute("label", `${key === "start" ? "Start" : "End"} offset for ${domain.name || domain.accession || "domain"} in ${gene.name || gene.uid}`);
        field.setAttribute("type", "number"); field.setAttribute("min", "0"); field.setAttribute("max", String((gene.bio || gene).end - (gene.bio || gene).start)); field.setAttribute("step", "1"); field.setAttribute("required", "");
        field.value = domain[key];
        field.addEventListener("value-commit", (event) => {
          const accepted = this.#apply({ type: "domains.update", geneId: gene.uid, index: occurrence.index, changes: { [key]: Number(event.detail.value) } });
          if (!accepted) { field.setCustomValidity("Enter a valid offset within the gene and interval."); event.preventDefault(); }
        });
        offsets.append(field);
      }
      cell(row, colourFor(domain) !== colourFor(group.domain) ? colourFor(domain) : "—");
      return row;
    };
    table.renderer = { container: rows, key: ({ group, occurrence }) => JSON.stringify([group.key, occurrence ? occurrence.gene.uid : null, occurrence?.index]),
      createRow: (entry) => update(this.ownerDocument.createElement("div"), entry), updateRow: update, headerHeight: () => head.offsetHeight };
    const projection = () => {
      const needle = this.#filter.trim().toLowerCase(), result = [], branches = [];
      const contains = (...values) => values.some((value) => String(value ?? "").toLowerCase().includes(needle));
      for (const group of groups.values()) {
        const parent = needle && contains(group.domain.name, group.domain.accession, group.domain.source);
        const matches = group.occurrences.filter(({ cluster, locus, gene, domain }) => !needle || parent || contains(cluster.name, cluster.uid, locus.name, locus.uid, gene.name, gene.uid, domain.name, domain.accession, domain.source));
        if (!matches.length) continue;
        const open = Boolean(needle) || !this.#domainCollapsed.has(group.key);
        branches.push(group); result.push({ group, open, count: matches.length });
        if (open) for (const occurrence of matches) result.push({ group, occurrence });
      }
      return { result, branches };
    };
    const refresh = () => { const { result, branches } = projection(); table.rows = result;
      expand.textContent = branches.some(({ key }) => this.#domainCollapsed.has(key)) ? "Expand visible" : "Collapse visible";
      expand.disabled = !branches.length || Boolean(this.#filter.trim()); };
    expand.onclick = () => { const { branches } = projection(), open = branches.some(({ key }) => this.#domainCollapsed.has(key));
      for (const { key } of branches) { if (open) this.#domainCollapsed.delete(key); else this.#domainCollapsed.add(key); } refresh(); };
    refresh();
  }

  #renderFeatures(panel) {
    panel.replaceChildren();
    const chart = this.#chart, data = chart?.data();
    if (!data) { panel.textContent = "No chart attached."; return; }
    const loci = data.clusters.flatMap((cluster) => cluster.loci.map((locus) => ({ cluster, locus })));
    const toolbar = this.ownerDocument.createElement("div"); toolbar.className = "cm-editor__toolbar"; panel.append(toolbar);
    const add = this.ownerDocument.createElement("button"); add.textContent = "Add sequence feature"; add.disabled = !loci.length;
    add.onclick = () => { chart.previewSequenceFeature(null); this.#featureEdit = createSequenceFeature(chart, loci[0].locus.uid); this.#renderFeatures(panel); }; toolbar.append(add);
    const place = this.ownerDocument.createElement("button"); place.textContent = "Place on plot";
    place.disabled = !loci.length || chart.config().plot.scaleGenes === false;
    if (place.disabled) place.title = "Enable scaled genes to place sequence features.";
    place.onclick = () => { chart.previewSequenceFeature(null); chart.placeSequenceFeature(place); }; toolbar.append(place);
    const body = this.ownerDocument.createElement("div"); body.className = "cm-feature-body"; panel.append(body);
    if (this.#featureEdit) {
      const inspector = this.ownerDocument.createElement("aside"); inspector.className = "cm-feature-inspector"; body.append(inspector);
      inspector.append(featureEditor({ chart, document: this.ownerDocument, ...this.#featureEdit,
        onCommit: (action) => {
          this.#editing = true;
          try { action(); } finally { this.#editing = false; }
          const entry = loci.find(({ locus }) => locus.uid === this.#featureEdit?.locusId);
          const feature = entry?.locus.features?.find((item) => item.uid === this.#featureEdit?.featureId);
          const row = feature && [...panel.querySelectorAll(".cm-feature-list-row")].find((node) => node.dataset.featureId === String(feature.uid));
          if (row) update(row, { ...entry, feature });
        },
        onDone: () => { this.#featureEdit = null; this.#refreshData(); } }));
    }
    const table = this.ownerDocument.createElement("clinker-data-table"), head = this.ownerDocument.createElement("div"), rows = this.ownerDocument.createElement("div");
    table.className = "cm-feature-table"; table.setAttribute("role", "region"); table.setAttribute("aria-label", "Sequence features");
    head.slot = "header"; head.className = "cm-data-head cm-feature-head"; table.append(head, rows); body.append(table);
    table.header = { columns: ["Locus / feature", "Type", "Position", "Actions"].map((label) => ({ label })), sort: null };
    const update = (row, { cluster, locus, feature, count, open }) => {
      row.replaceChildren();
      if (!feature) {
        delete row.dataset.featureId; row.className = "cm-data-row cm-feature-branch";
        const toggle = this.ownerDocument.createElement("button"); toggle.type = "button";
        toggle.className = "cm-feature-toggle"; toggle.textContent = open ? "▾" : "▸";
        toggle.disabled = Boolean(filter.value.trim());
        toggle.setAttribute("aria-label", `${open ? "Collapse" : "Expand"} ${cluster.name || cluster.uid} / ${locus.name || locus.uid}`);
        toggle.setAttribute("aria-expanded", String(open));
        toggle.onclick = () => { if (this.#featureCollapsed.has(locus.uid)) this.#featureCollapsed.delete(locus.uid); else this.#featureCollapsed.add(locus.uid); refreshRows(); };
        const title = this.ownerDocument.createElement("span"); title.className = "cm-feature-branch-label";
        title.textContent = `${cluster.name || cluster.uid} / ${locus.name || locus.uid} (${count})`;
        row.append(toggle, title); return row;
      }
      row.dataset.featureId = String(feature.uid); row.className = "cm-data-row cm-feature-list-row";
      for (const text of [feature.name || feature.role.replaceAll("_", " "), feature.role.replaceAll("_", " "),
        feature.start === feature.end ? feature.start : `${feature.start}–${feature.end}`]) {
        const cell = this.ownerDocument.createElement("span"); cell.className = "cm-data-cell"; cell.textContent = text; row.append(cell);
      }
      const actions = this.ownerDocument.createElement("div"); actions.className = "cm-feature-actions";
      const edit = this.ownerDocument.createElement("button"); edit.textContent = "Edit"; edit.setAttribute("aria-label", `Edit ${feature.name || feature.role}`);
      edit.onclick = () => { chart.previewSequenceFeature(null); this.#featureEdit = { locusId: locus.uid, featureId: feature.uid }; this.#renderFeatures(panel); };
      const remove = this.ownerDocument.createElement("button"); remove.textContent = "Delete"; remove.setAttribute("aria-label", `Delete ${feature.name || feature.role}`);
      remove.onclick = () => chart.patch([{ type: "features.set", locusId: locus.uid, features: locus.features.filter((entry) => entry.uid !== feature.uid) }]);
      actions.append(edit, remove); row.append(actions); return row;
    };
    table.renderer = { container: rows, key: ({ type, locus, feature }) => JSON.stringify([type, feature ? feature.uid : locus.uid]),
      createRow: (entry) => { const row = this.ownerDocument.createElement("div"); row.className = "cm-data-row cm-feature-list-row"; return update(row, entry); },
      updateRow: update, headerHeight: () => head.offsetHeight };
    const filter = this.ownerDocument.createElement("input"); filter.type = "search"; filter.placeholder = "Search sequence features";
    filter.setAttribute("aria-label", "Search sequence features");
    const expand = this.ownerDocument.createElement("button"); expand.type = "button";
    const refreshRows = () => {
      const projection = featureTreeRows(loci, { collapsed: this.#featureCollapsed, filter: filter.value });
      table.rows = projection.rows;
      const hasCollapsed = projection.branches.some(({ locus }) => this.#featureCollapsed.has(locus.uid));
      expand.textContent = hasCollapsed ? "Expand visible" : "Collapse visible";
      expand.disabled = !projection.branches.length || Boolean(filter.value.trim());
    };
    expand.onclick = () => {
      const branches = featureTreeRows(loci, { collapsed: this.#featureCollapsed }).branches;
      const expandAll = branches.some(({ locus }) => this.#featureCollapsed.has(locus.uid));
      for (const { locus } of branches) { if (expandAll) this.#featureCollapsed.delete(locus.uid); else this.#featureCollapsed.add(locus.uid); }
      refreshRows();
    };
    filter.oninput = refreshRows;
    toolbar.append(expand, filter); refreshRows();
  }

  #selectedGroups() {
    if (this.#kind === "groups") return (this.#model.data?.groups || []).filter((group) => this.#selected.has(group.uid));
    if (this.#kind !== "genes" || this.#geneView !== "groups") return [];
    return this.#view().rows.filter((row) => row.type === "gene-group" && row.group?.genes?.length &&
      row.group.genes.every((id) => this.#selected.has(id))).map((row) => row.group);
  }

  #removeRecords(kind, ids) {
    if (!ids.length || !window.confirm(`Remove ${ids.length} ${kind} and all their genes from the plot? This can be undone.`)) return;
    this.#edit(() => this.#chart.remove({ [kind]: ids }), true);
  }

  #deleteSelected(kind = this.#kind, ids = [...this.#selected]) {
    if (!ids.length || !window.confirm(`Delete ${ids.length} selected ${kind}?${kind === "groups" ? " Their genes will remain in the plot." : ""}`)) return;
    this.#apply({ type: `${kind}.delete`, ids }, true);
  }

  #moveGroup(uid, index) {
    const ids = this.#model.data.groups.map((group) => group.uid), from = ids.indexOf(uid);
    if (from < 0 || !Number.isFinite(index)) return;
    const to = Math.max(0, Math.min(ids.length - 1, Math.trunc(index)));
    if (to === from) return;
    ids.splice(from, 1);
    ids.splice(to, 0, uid);
    this.#apply({ type: "groups.reorder", ids });
  }

  #viewGroupMembers(groupId) {
    this.#memberGroupId = groupId;
    this.#kind = "genes";
    this.#geneView = "list";
    this.#selected.clear();
    this.shadowRoot.querySelector(".cm-editor__table")?.scrollTo({ top: 0 });
    this.#renderData();
  }

  #placeGroup(uid, targetUid, after) {
    const ids = this.#model.data.groups.map((group) => group.uid);
    const from = ids.indexOf(uid), target = ids.indexOf(targetUid);
    if (from < 0 || target < 0 || uid === targetUid) return;
    this.#moveGroup(uid, target + Number(after) - Number(from < target));
  }

  #toggleTree() {
    if (this.#view().hasCollapsed) this.#expandTree(this.#geneView);
    else this.#expanded.clear();
    this.#renderData();
  }

  #highlight(row) {
    this.#chart?.highlight?.(this.#model.plotTarget(this.#kind, row ? row.selectIds || [row.id] : this.#selected), { owner: this });
  }

}

export function defineDataPanel() {
  defineSelectionBar(); defineViewSwitcher(); defineSearchField(); defineRecordActions(); defineRecordTable(); defineAnnotationEditor();
  if (!customElements.get("clinker-data-panel")) customElements.define("clinker-data-panel", ClinkerDataPanelElement);
}
