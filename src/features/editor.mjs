// Shared form used by the data panel and direct plot placement.
import { sbolFeatureGlyphs } from "./sbol.mjs";
const roles = [
  ["promoter", "Promoter"], ["transcription_start_site", "Transcription start site"],
  ["terminator", "Terminator"], ["ribosome_entry_site", "Ribosome entry site"],
  ["operator", "Operator"], ["binding_site", "Binding site"],
  ["position_marker", "Position marker"],
];

export function createSequenceFeature(chart, locusId, position = null) {
  const loci = chart.data().clusters.flatMap((cluster) => cluster.loci);
  const locus = loci.find((entry) => entry.uid === locusId) || loci[0];
  if (!locus) throw new Error("A locus is required to add a feature.");
  const used = new Set(loci.flatMap((entry) => (entry.features || []).map((feature) => feature.uid)));
  let uid;
  do { uid = globalThis.crypto?.randomUUID?.() ?? `feature-${Date.now()}-${Math.random().toString(36).slice(2)}`; } while (used.has(uid));
  const at = position ?? (locus.bio || locus).start;
  chart.patch([{ type: "features.set", locusId: locus.uid, features: [...(locus.features || []),
    { uid, role: "promoter", start: at, end: at, strand: 1 }] }]);
  return { locusId: locus.uid, featureId: uid };
}

export function featureEditor({ chart, document, locusId, featureId = null, position = null, onDone = () => {}, onCommit = (action) => action() }) {
  const data = chart.data();
  const loci = data.clusters.flatMap((cluster) => cluster.loci.map((locus) => ({ locus, cluster })));
  const chosen = loci.find(({ locus }) => locus.uid === locusId) || loci[0];
  if (!chosen) throw new Error("A locus is required to add a feature.");
  const existing = chosen.locus.features?.find((feature) => feature.uid === featureId);
  const form = document.createElement("form"); form.className = "cm-feature-editor";
  const heading = document.createElement("strong"); heading.textContent = existing ? "Edit sequence feature" : "Add sequence feature"; form.append(heading);
  const row = (label, input) => { const wrapper = document.createElement("label"), text = document.createElement("span"); text.textContent = label; input.setAttribute("aria-label", label); wrapper.append(text, input); form.append(wrapper); return input; };
  const select = document.createElement("select");
  for (const { locus, cluster } of loci) { const option = document.createElement("option"); option.value = String(locus.uid); option.textContent = `${cluster.name || cluster.uid} — ${locus.name || locus.uid}`; select.append(option); }
  select.value = String(chosen.locus.uid); select.disabled = Boolean(existing); row("Locus", select);
  const type = document.createElement("select");
  for (const [value, label] of roles) { const option = document.createElement("option"); option.value = value; option.textContent = label; type.append(option); }
  const aliases = { "SO:0000167": "promoter", "SO:0000315": "transcription_start_site", "SO:0000141": "terminator", "SO:0000139": "ribosome_entry_site", "SO:0000057": "operator", "SO:0000409": "binding_site" };
  const initialRole = aliases[existing?.role] || existing?.role || "promoter";
  type.value = initialRole; row("Type", type);
  const preview = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  preview.setAttribute("viewBox", "0 0 40 32"); preview.setAttribute("width", "40"); preview.setAttribute("height", "32");
  preview.setAttribute("aria-label", "Symbol preview"); preview.classList.add("cm-feature-symbol-preview");
  type.closest("label").classList.add("cm-feature-type-row"); type.before(preview);
  const drawPreview = () => {
    const locus = { source: { uid: "preview", start: 0, end: 100, features: [{ uid: "preview", role: type.value, start: 50, end: 50, strand: 1 }] },
      state: { start: 0, end: 100, flipped: false }, worldStart: 0, worldEnd: 40, y: 0, track: { y: 20 } };
    const glyph = sbolFeatureGlyphs(locus)[0], path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", glyph.lines.map((line) => line.map(([x, y], i) => `${i ? "L" : "M"}${x},${y}`).join("")).join(""));
    path.setAttribute("fill", "none"); path.setAttribute("stroke", "currentColor"); path.setAttribute("stroke-width", "1.5");
    preview.replaceChildren(path);
  };
  type.addEventListener("change", drawPreview); drawPreview();
  const coordinateMode = document.createElement("select");
  for (const [value, label] of [["point", "Single position"], ["interval", "Start and end"]]) { const option = document.createElement("option"); option.value = value; option.textContent = label; coordinateMode.append(option); }
  coordinateMode.value = existing && existing.start !== existing.end ? "interval" : "point";
  row("Coordinates", coordinateMode);
  const number = (label, value) => { const input = document.createElement("input"); input.type = "number"; input.step = "any"; input.required = true; input.value = value; return row(label, input); };
  const start = number("Start", existing?.start ?? position ?? (chosen.locus.bio || chosen.locus).start);
  const end = number("End", existing?.end ?? position ?? (chosen.locus.bio || chosen.locus).start);
  const coordinateLabel = start.closest("label").querySelector("span");
  const syncCoordinates = () => {
    const point = coordinateMode.value === "point";
    coordinateLabel.textContent = point ? "Position" : "Start";
    start.setAttribute("aria-label", point ? "Position" : "Start");
    end.closest("label").hidden = point; end.required = !point;
  };
  coordinateMode.addEventListener("change", syncCoordinates); syncCoordinates();
  const strand = document.createElement("select");
  for (const [value, label] of [[1, "Forward"], [-1, "Reverse"], [0, "Unspecified"]]) { const option = document.createElement("option"); option.value = String(value); option.textContent = label; strand.append(option); }
  strand.value = String(existing?.strand ?? 1); row("Direction", strand);
  const name = document.createElement("input"); name.type = "text"; name.value = existing?.name || ""; row("Name (optional)", name);
  const colour = document.createElement("input"); colour.type = "text"; colour.value = existing?.colour || ""; colour.placeholder = "Default"; row("Colour (optional)", colour);
  const markerHeight = number("Marker height", existing?.markerHeight ?? 10); markerHeight.min = "0.1";
  const choice = (label, choices, value) => {
    const input = document.createElement("select");
    for (const [key, title] of choices) { const option = document.createElement("option"); option.value = key; option.textContent = title; input.append(option); }
    input.value = value; return row(label, input);
  };
  const markerSide = choice("Marker side", [["above", "Above"], ["below", "Below"]], existing?.markerSide || "above");
  const markerLabelAnchor = choice("Label anchor", [["start", "Start"], ["middle", "Middle"], ["end", "End"]], existing?.markerLabelAnchor || "middle");
  const markerLabelAngle = number("Label angle (degrees)", existing?.markerLabelAngle ?? 0);
  const markerInputs = [markerHeight, markerSide, markerLabelAnchor, markerLabelAngle];
  const syncMarker = () => { for (const input of markerInputs) input.closest("label").hidden = type.value !== "position_marker"; };
  type.addEventListener("change", syncMarker); syncMarker();
  const error = document.createElement("p"); error.setAttribute("role", "alert"); form.append(error);
  const actions = document.createElement("div"); actions.className = "cm-feature-editor-actions"; form.append(actions);
  const cancel = document.createElement("button"); cancel.type = "button"; cancel.textContent = "Close"; cancel.onclick = () => onDone(); actions.append(cancel);
  if (existing) {
    const remove = document.createElement("button"); remove.type = "button"; remove.textContent = "Delete feature";
    remove.onclick = () => {
      try { chart.patch([{ type: "features.set", locusId: chosen.locus.uid, features: (chosen.locus.features || []).filter((entry) => entry.uid !== existing.uid) }]); onDone(); }
      catch (exception) { error.textContent = exception.message; }
    };
    actions.append(remove);
  }
  const commit = (mergeKey) => {
    if (!existing || !start.value || (coordinateMode.value === "interval" && !end.value)) return;
    try {
      const locus = loci.find(({ locus }) => String(locus.uid) === select.value)?.locus;
      const uid = existing.uid;
      const features = locus.features || [];
      const feature = { ...(existing || {}), uid, role: type.value === initialRole ? existing.role : type.value,
        start: Number(start.value), end: Number(coordinateMode.value === "point" ? start.value : end.value), strand: Number(strand.value) };
      if (type.value === "position_marker") {
        const height = Number(markerHeight.value), angle = Number(markerLabelAngle.value);
        if (!markerHeight.value || !Number.isFinite(height) || height <= 0 || !markerLabelAngle.value || !Number.isFinite(angle)) throw new Error("Enter a positive marker height and a valid label angle.");
        Object.assign(feature, { markerHeight: height, markerSide: markerSide.value, markerLabelAnchor: markerLabelAnchor.value, markerLabelAngle: angle });
      }
      if (name.value.trim()) feature.name = name.value.trim(); else delete feature.name;
      if (colour.value.trim()) feature.colour = colour.value.trim(); else delete feature.colour;
      const current = features.find((entry) => entry.uid === uid);
      if (!current || JSON.stringify(current) === JSON.stringify(feature)) { error.textContent = ""; return; }
      onCommit(() => chart.patch([{ type: "features.set", locusId: locus.uid, features: features.map((entry) => entry.uid === uid ? feature : entry) }], { mergeKey }));
      error.textContent = "";
    } catch (exception) { error.textContent = exception.message; }
  };
  for (const input of [start, end, name, colour, coordinateMode, type, strand, ...markerInputs]) {
    let mergeKey = null;
    input.addEventListener("focus", () => { mergeKey = Symbol("feature field edit"); });
    input.addEventListener("blur", () => { mergeKey = null; });
    input.addEventListener(input.tagName === "SELECT" ? "change" : "input", () => commit(mergeKey));
  }
  form.onsubmit = (event) => event.preventDefault();
  return form;
}
