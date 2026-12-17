// A deliberately small set of SBOL Visual 3 sequence-feature glyphs.
// Coordinates are in the same biological coordinate system as the locus.
export const SBOL_ROLES = Object.freeze({
  "SO:0000167": "promoter",
  "SO:0000315": "transcription_start_site",
  "SO:0000141": "terminator",
  "SO:0000139": "ribosome_entry_site",
  "SO:0000057": "operator",
  "SO:0000409": "binding_site",
});
const roleNames = new Set([...Object.values(SBOL_ROLES), "position_marker"]);
export const sbolRole = (role) => SBOL_ROLES[role] || (roleNames.has(role) ? role : null);

/** Project feature symbols into world coordinates, without changing source data. */
export function sbolFeatureGlyphs(locus, { preview = null, includeOffsets = true, shape = null, size = 1 } = {}) {
  const sourceFeatures = locus?.source?.features;
  const override = preview?.type === "feature-position" && preview.locusUid === locus?.source?.uid ? preview.feature : null;
  const features = override ? sourceFeatures?.map((feature) => feature.uid === override.uid ? { ...feature, ...override } : feature) : sourceFeatures;
  if (!features?.length) return [];
  const state = locus.state, origin = (locus.source.bio || locus.source).start;
  const length = (locus.source.bio || locus.source).end - origin;
  const displayedLength = state.end - state.start;
  if (!(displayedLength > 0)) return [];
  const factor = (locus.worldEnd - locus.worldStart) / displayedLength;
  const axis = preview?.type === "locus-flip" ? preview.axes?.get(locus.source.uid) : undefined;
  const flipScale = axis === undefined ? 1 : 1 - 2 * preview.progress;
  const dx = includeOffsets ? preview?.locusOffsets?.get(locus.source.uid) || 0 : 0;
  const clusterUid = locus.cluster?.uid ?? locus.source.clusterUid;
  const dy = includeOffsets ? preview?.clusterOffsets?.get(clusterUid) || 0 : 0;
  const trim = preview?.loci?.get(locus.source.uid);
  const glyphs = [];
  for (const feature of features) {
    const kind = sbolRole(feature.role);
    if (!kind || feature.hidden) continue;
    const start = feature.start - origin, end = feature.end - origin;
    const displayStart = state.flipped ? length - end : start;
    const displayEnd = state.flipped ? length - start : end;
    if (displayStart < state.start || displayEnd > state.end) continue;
    const display = (displayStart + displayEnd) / 2;
    let x = locus.worldStart + (display - state.start) * factor;
    if (trim && (locus.worldStart + (displayStart - state.start) * factor < trim.worldStart ||
        locus.worldStart + (displayEnd - state.start) * factor > trim.worldEnd)) continue;
    if (axis !== undefined) x = axis + (x - axis) * flipScale;
    x += dx;
    const y = locus.y + locus.track.y + dy;
    const direction = (feature.strand === -1 ? -1 : 1) * (state.flipped ? -1 : 1) * flipScale;
    let lines;
    if (kind === "promoter" || kind === "transcription_start_site") {
      const tip = x + 10 * direction;
      lines = [[[x, y], [x, y - 10], [tip, y - 10]],
        [[tip - 3 * direction, y - 13], [tip, y - 10], [tip - 3 * direction, y - 7]]];
    } else if (kind === "terminator") {
      lines = [[[x, y], [x, y - 10]], [[x - 5, y - 10], [x + 5, y - 10]]];
    } else if (kind === "ribosome_entry_site") {
      lines = [Array.from({ length: 13 }, (_, i) => {
        const angle = Math.PI - Math.PI * i / 12;
        return [x + 5 * Math.cos(angle), y - 6 * Math.sin(angle)];
      })];
    } else if (kind === "position_marker") {
      const direction = feature.markerSide === "below" ? 1 : -1;
      lines = [[[x, y], [x, y + direction * (feature.markerHeight ?? 10)]]];
    } else {
      lines = [[[x - 5, y - 5], [x - 5, y + 5], [x + 5, y + 5], [x + 5, y - 5]]];
    }
    const scale = size * (shape ? (shape.bodyHeight + 2 * shape.tipHeight) / 22 : 1);
    lines = lines.map((line) => line.map(([px, py]) => [x + (px - x) * scale, y + (py - y) * scale]));
    const text = kind === "position_marker" && feature.name
      ? { value: feature.name, x, y: y + (feature.markerSide === "below" ? 1 : -1) * ((feature.markerHeight ?? 10) + 2) * scale,
          fontSize: 10 * scale, anchor: feature.markerLabelAnchor || "middle", angle: feature.markerLabelAngle || 0,
          baseline: feature.markerSide === "below" ? "hanging" : "alphabetic" } : null;
    glyphs.push({ uid: feature.uid, role: kind, colour: feature.colour, label: feature.name || kind, lines, text });
  }
  return glyphs;
}

/** Interpolate matching feature geometry with the containing locus transition. */
export function interpolateSbolFeatures(previous, next, progress, options = {}) {
  const target = sbolFeatureGlyphs(next, options);
  if (!previous || progress >= 1) return target;
  const before = new Map(sbolFeatureGlyphs(previous, options).map((glyph) => [glyph.uid, glyph]));
  const mix = (a, b) => a + (b - a) * progress;
  return target.map((glyph) => {
    const prior = before.get(glyph.uid);
    if (!prior || prior.lines.length !== glyph.lines.length || prior.lines.some((line, i) => line.length !== glyph.lines[i].length)) return glyph;
    const lines = glyph.lines.map((line, i) => line.map(([x, y], j) => [mix(prior.lines[i][j][0], x), mix(prior.lines[i][j][1], y)]));
    const text = glyph.text && prior.text ? { ...glyph.text, x: mix(prior.text.x, glyph.text.x), y: mix(prior.text.y, glyph.text.y) } : glyph.text;
    return { ...glyph, lines, text };
  });
}

export function sbolFeatureBounds(glyphs) {
  let bounds = null;
  for (const glyph of glyphs) for (const line of glyph.lines) for (const [x, y] of line) {
    if (!bounds) bounds = { minX: x - 1, minY: y - 1, maxX: x + 1, maxY: y + 1 };
    else {
      bounds.minX = Math.min(bounds.minX, x - 1); bounds.maxX = Math.max(bounds.maxX, x + 1);
      bounds.minY = Math.min(bounds.minY, y - 1); bounds.maxY = Math.max(bounds.maxY, y + 1);
    }
  }
  for (const glyph of glyphs) if (bounds && glyph.text) {
    const { x, y, value, fontSize, anchor, angle, baseline } = glyph.text;
    const width = Math.max(fontSize, [...value].length * fontSize);
    const left = anchor === "start" ? 0 : anchor === "end" ? -width : -width / 2;
    const top = baseline === "hanging" ? 0 : -fontSize * 1.2;
    const radians = angle * Math.PI / 180, cos = Math.cos(radians), sin = Math.sin(radians);
    for (const px of [left, left + width]) for (const py of [top, top + fontSize * 1.4]) {
      const xx = x + px * cos - py * sin, yy = y + px * sin + py * cos;
      bounds.minX = Math.min(bounds.minX, xx); bounds.maxX = Math.max(bounds.maxX, xx);
      bounds.minY = Math.min(bounds.minY, yy); bounds.maxY = Math.max(bounds.maxY, yy);
    }
  }
  return bounds;
}

// Split the backbone at cup-shaped glyphs. Fixed slot count lets WebGPU update
// retained track geometry as a locus is trimmed or flipped during a preview.
export function sbolTrackSegments(locus, config, start, end, preview = null, includeOffsets = true, glyphOverride = null) {
  const source = locus.source?.features || [];
  const count = source.filter((f) => ["operator", "binding_site"].includes(sbolRole(f.role))).length +
    (source.some((f) => !["operator", "binding_site"].includes(sbolRole(f.role))) ? 1 : 0);
  const low = Math.min(start, end), high = Math.max(start, end);
  const glyphs = config.plot?.scaleGenes === false ? [] : glyphOverride || sbolFeatureGlyphs(locus, { preview, includeOffsets, shape: config.gene?.shape, size: config.feature?.size ?? 1 });
  const gaps = glyphs.filter((g) => g.role === "operator" || g.role === "binding_site").map((g) => {
    const xs = g.lines[0].map((point) => point[0]);
    return [Math.max(low, Math.min(...xs)), Math.min(high, Math.max(...xs))];
  }).filter(([a, b]) => b > a).sort((a, b) => a[0] - b[0]);
  const segments = []; let position = low;
  for (const [a, b] of gaps) { if (a > position) segments.push([position, a]); position = Math.max(position, b); }
  segments.push([position, high]);
  while (segments.length < count + 1) segments.push([high, high]);
  return segments;
}
