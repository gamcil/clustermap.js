// Browser-only tooltip lifecycle shared by any chart renderer. Menu content is
// supplied by the caller because those controls may dispatch chart actions.
import { color } from "d3-color";
import { create, select } from "d3-selection";
import { createTreeControls } from "../tree/controls.mjs";
import { prepareUi } from "./controls.mjs";
import { showTopLayer, hideTopLayer } from "./topLayer.mjs";
import { visibilityIcon } from "./visibilityIcon.mjs";

export function createHtmlOverlay({
  tooltip,
  scales,
  actions,
  eventNamespace = ".clusterMapTooltip",
}) {
  const windowRef = tooltip.node()?.ownerDocument?.defaultView;
  const clickEvent = `click${eventNamespace}`;
  const keyEvent = `keydown${eventNamespace}`;
  let focusTarget = null;
  let treeMenu = false;
  let menuTree = null;

  const hide = (returnFocus = false) => {
    if (windowRef) select(windowRef).on(clickEvent, null).on(keyEvent, null);
    hideTopLayer(tooltip.node());
    tooltip.style("opacity", 0).style("pointer-events", "none").attr("aria-hidden", "true").property("inert", true);
    const wasTreeMenu = treeMenu;
    treeMenu = false;
    menuTree = null;
    if (returnFocus && focusTarget?.isConnected) focusTarget.focus?.({ preventScroll: true });
    focusTarget = null;
    if (wasTreeMenu) tooltip.html("");
  };

  const dismissOnOutsideClick = (event) => {
    const node = tooltip.node();
    if (event.button !== undefined && event.button !== 0) return;
    if (!node || event.target === node || node.contains(event.target) || event.composedPath?.().includes(node)) return;
    hide();
  };

  const position = (event) => {
    const bounds = tooltip.node().getBoundingClientRect();
    const rect = event.target?.getBoundingClientRect?.();
    const x = event.clientX ?? (rect ? rect.x + rect.width / 2 : 0);
    const y = event.clientY ?? (rect ? rect.y + rect.height : 0);
    tooltip
      .interrupt()
      .style("left", `${Math.max(8, Math.min(x - bounds.width / 2, (windowRef?.innerWidth || Infinity) - bounds.width - 8))}px`)
      .style("top", `${Math.max(8, Math.min(y + 12, (windowRef?.innerHeight || Infinity) - bounds.height - 8))}px`)
      .style("opacity", 1)
      .style("pointer-events", "all");
  };
  const show = (event, contents) => {
    prepareUi(contents.node());
    tooltip.html("").append(() => contents.node());
    tooltip.attr("aria-hidden", null).property("inert", false).style("position", "fixed");
    showTopLayer(tooltip.node());
    position(event);
    // Register as soon as the menu opens. Waiting until the pointer enters
    // the tooltip leaves context menus unable to dismiss on an outside click.
    if (windowRef) select(windowRef).on(clickEvent, dismissOnOutsideClick, { capture: true }).on(keyEvent, (key) => {
      if (key.key === "Escape") { key.preventDefault(); hide(treeMenu); }
    });
  };

  const geneContents = (gene, originEvent) => {
    const div = create("div").attr("class", "tooltip-contents cm-gene-tooltip");
    div.append("label").attr("for", "gene-label-input").text("Edit label");
    const text = div.append("input").attr("id", "gene-label-input").attr("type", "text")
      .attr("value", gene.label || gene.name || gene.uid);
    div.append("label").attr("for", "gene-qualifiers-input").text("Gene qualifiers");
    const select = div.append("select").attr("id", "gene-qualifiers-input").attr("multiple", true)
      .attr("size", 4);
    const names = gene.names || {};
    select.selectAll("option").data(Object.keys(names)).join("option")
      .text((key) => `${names[key]} [${key}]`).attr("value", (key) => names[key]);
    if (gene.domains?.length) {
      const domainColours = actions.domainColours();
      div.append("strong").text("Domains");
      div.append("small").attr("class", "cm-domain-help").text(`Gene offsets: 0-based, end exclusive · ${(gene.bio || gene).end - (gene.bio || gene).start} nt`);
      const list = div.append("div").attr("class", "cm-gene-domains");
      const orderDomains = (a, b) => a.domain.start - b.domain.start || a.domain.end - b.domain.end || a.index - b.index;
      const entries = gene.domains.map((domain, index) => ({ domain, index })).sort(orderDomains);
      entries.forEach(({ domain, index }) => {
        const card = list.append("div").datum({ domain, index }).attr("class", "cm-gene-domain-card");
        const section = card.append("details").attr("class", "cm-gene-domain");
        section.on("toggle", () => { if (!tooltip.property("inert")) position(originEvent); });
        const summary = section.append("summary");
        const title = summary.append("span").attr("class", "cm-domain-title");
        const setTitle = () => { const value = [domain.name, domain.accession, domain.source].filter(Boolean).join(" · ") || "Domain"; title.text(value).attr("title", value); };
        setTitle();
        const swatch = summary.append("span").attr("class", "cm-domain-swatch").attr("aria-hidden", "true")
          .style("background-color", actions.domainColour(domain, domainColours));
        const visibility = card.append("button").attr("type", "button").attr("class", "cm-domain-visibility");
        const icon = visibilityIcon(tooltip.node().ownerDocument, Boolean(domain.hidden));
        visibility.node().append(icon);
        const slash = icon.querySelector("[data-visibility-slash]");
        const updateVisibility = () => {
          const label = `${domain.hidden ? "Show" : "Hide"} ${domain.name || domain.accession || "domain"}`;
          visibility.attr("aria-label", label).attr("title", label);
          if (domain.hidden) slash.removeAttribute("display"); else slash.setAttribute("display", "none");
          card.classed("cm-domain-hidden", Boolean(domain.hidden));
        };
        updateVisibility();
        const fields = section.append("div").attr("class", "cm-gene-domain-fields");
        const status = fields.append("small").attr("class", "cm-domain-error").attr("role", "alert");
        const addField = (key, label, type, value) => {
          const row = fields.insert("label", ".cm-domain-error"); row.append("span").text(label);
          const input = row.append("input").attr("type", type).attr("aria-label", `${label} for ${domain.name || domain.accession || "domain"}`)
            .property("value", value ?? "");
          if (type === "number") input.attr("min", 0).attr("max", (gene.bio || gene).end - (gene.bio || gene).start).attr("step", 1).attr("required", true);
          input.on("change", (event) => {
            const raw = event.target.value;
            const next = type === "number" ? (raw === "" ? NaN : Number(raw)) : raw.trim() || null;
            try {
              actions.updateDomain(gene, index, { [key]: next }); status.text("");
              setTitle();
              swatch.style("background-color", actions.domainColour(domain, actions.domainColours()));
              updateVisibility();
              if (key === "start" || key === "end") list.selectAll(".cm-gene-domain-card").sort(orderDomains);
            } catch (error) { status.text(error.message); }
          });
        };
        addField("name", "Name", "text", domain.name);
        addField("accession", "Accession", "text", domain.accession);
        addField("source", "Source", "text", domain.source);
        addField("start", "Start", "number", domain.start);
        addField("end", "End", "number", domain.end);
        visibility.on("click", (event) => {
          event.stopPropagation();
          try { actions.updateDomain(gene, index, { hidden: !domain.hidden }); status.text(""); updateVisibility(); }
          catch (error) { status.text(error.message); }
        });
        const colourRow = fields.insert("label", ".cm-domain-error"); colourRow.append("span").text("Colour");
        const picker = color(actions.domainColour(domain, domainColours));
        colourRow.append("input").attr("type", "color").attr("aria-label", `Colour for ${domain.name || domain.accession || "domain"}`)
          .property("value", picker ? picker.formatHex() : "#000000")
          .on("change", (event) => { try { actions.updateDomain(gene, index, { colour: event.target.value }); swatch.style("background-color", event.target.value); status.text(""); } catch (error) { status.text(error.message); } });
      });
    }
    const groupId = scales.group(gene.uid);
    const group = div.append("div").attr("class", "cm-gene-property").style("margin-top", "2px");
    group.append("span").text("Similarity group: ");
    group.append("span").text(scales.name(groupId)).style("color", scales.colour(groupId)).style("font-weight", "bold");
    const colour = color(gene.colour || scales.colour(groupId));
    const pickerColour = colour ? colour.formatHex() : "#000000";
    const geneColour = div.append("label").attr("class", "cm-gene-property");
    geneColour.append("span").text("Choose gene colour:");
    geneColour.append("input")
      .attr("type", "color").attr("value", pickerColour).property("value", pickerColour)
      .on("change", (event) => actions.updateGene(gene, { colour: event.target.value }));
    const anchor = div.append("div").attr("class", "cm-gene-anchor").attr("role", "group").attr("aria-label", "Anchor on gene");
    anchor.append("span").text("Anchor on gene:");
    anchor.append("div").attr("class", "cm-gene-anchor-buttons").selectAll("button")
      .data([["left", "Left"], ["centre", "Centre"], ["right", "Right"]]).join("button")
      .attr("type", "button").text((option) => option[1]).on("click", (event, option) => actions.anchorGene(gene, option[0]));
    if (typeof actions.revealGene === "function") {
      div.append("button").text("Reveal in data editor").on("click", () => {
        actions.revealGene(gene);
        hide();
      });
    }
    text.on("input", (event) => { actions.updateGene(gene, { label: event.target.value }); select.attr("value", null); });
    select.on("change", (event) => { actions.updateGene(gene, { label: event.target.value }); text.attr("value", event.target.value); });
    return div;
  };

  const groupContents = (group) => {
    const div = create("div").attr("class", "tooltip-contents");
    div.append("label").text("Edit label");
    const text = div.append("input").attr("type", "text").attr("value", group.label || group.uid);
    div.append("label").text("Merge with...");
    const groups = actions.getGroups();
    const select = div.append("select").attr("multiple", true);
    select.selectAll("option").data(groups.filter((candidate) => candidate.uid !== group.uid)).join("option")
      .text((candidate) => candidate.label).attr("value", (candidate) => candidate.uid);
    div.append("button").text("Merge!").on("click", () => {
      const sourceIds = [...select.node().options]
        .filter((option) => option.selected)
        .map((option) => groups.find((candidate) => String(candidate.uid) === option.value)?.uid)
        .filter((uid) => uid !== undefined);
      if (sourceIds.length) actions.mergeGroups(group, sourceIds);
    });
    const colour = color(group.colour);
    const pickerColour = colour ? colour.formatHex() : "#000000";
    div.append("label").text("Choose group colour: ").append("input")
      .attr("type", "color").attr("value", pickerColour).property("value", pickerColour)
      .on("change", (event) => actions.updateGroup(group, { colour: event.target.value }));
    div.append("button").text("Hide group").on("click", () => actions.updateGroup(group, { hidden: true }));
    if (typeof actions.revealGroup === "function") {
      div.append("button").text("Reveal in data editor").on("click", () => {
        actions.revealGroup(group);
        hide();
      });
    }
    text.on("input", (event) => actions.updateGroup(group, { label: event.target.value }));
    return div;
  };

  const domainContents = (domain) => {
    const div = create("div").attr("class", "tooltip-contents");
    const targets = actions.domainTargets(domain);
    div.append("label").attr("for", "domain-legend-name").text("Domain name");
    div.append("input").attr("id", "domain-legend-name").attr("type", "text").property("value", domain.name || "")
      .on("change", (event) => actions.updateDomains(targets, { name: event.target.value.trim() || null }));
    if (domain.accession) div.append("div").text(`Accession: ${domain.accession}`);
    const row = div.append("label").attr("class", "cm-gene-property");
    row.append("span").text("Domain colour:");
    const value = color(domain.colour);
    row.append("input").attr("type", "color").attr("aria-label", "Domain colour")
      .property("value", value ? value.formatHex() : "#000000")
      .on("change", (event) => actions.updateDomains(targets, { colour: event.target.value }));
    div.append("button").text("Hide domain").on("click", () => { actions.updateDomains(targets, { hidden: true }); hide(); });
    return div;
  };

  return {
    node: tooltip.node(),
    hide,
    get isOpen() { return !tooltip.property("inert") && Number.parseFloat(tooltip.style("opacity")) > 0; },
    isMenuOpenFor: (tree) => !tooltip.property("inert") && (!treeMenu || menuTree === tree),
    enter: () => {
      tooltip
        .interrupt()
        .attr("aria-hidden", null).property("inert", false)
        .style("opacity", 1)
        .style("pointer-events", "all");
      // A chart must never replace another chart's window listener. The
      // namespace is supplied by the chart runtime and removed on dismissal.
      if (windowRef) select(windowRef).on(clickEvent, dismissOnOutsideClick, { capture: true });
    },
    // Menus remain open until an explicit outside click or Escape.
    leave: () => {},
    show,
    showGeneMenu: (event, gene) => { event.preventDefault(); show(event, geneContents(gene, event)); },
    showGroupMenu: (event, group) => { event.preventDefault(); show(event, groupContents(group)); },
    showDomainMenu: (event, domain) => { event.preventDefault(); show(event, domainContents(domain)); },
    showTreeMenu: (event, uid) => {
      event.preventDefault(); event.stopPropagation();
      focusTarget = event.target;
      const options = actions.treeControls();
      menuTree = options.tree;
      const controls = createTreeControls({ ...options, nodeUid: uid,
        document: tooltip.node().ownerDocument, styleRoot: tooltip.node().getRootNode(),
        onResize: () => { if (treeMenu) position(event); } });
      show(event, select(controls));
      treeMenu = true;
      if (windowRef) {
        select(windowRef).on(clickEvent, dismissOnOutsideClick, { capture: true }).on(keyEvent, (key) => {
          if (key.key === "Escape" && treeMenu) { key.preventDefault(); hide(true); }
        });
      }
      controls.querySelector("button, input, select")?.focus({ preventScroll: true });
    },
    dispose: () => {
      tooltip.interrupt();
      hide(treeMenu);
    },
  };
}
