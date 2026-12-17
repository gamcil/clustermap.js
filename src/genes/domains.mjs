// Domains are 5'-to-3' offsets into the source gene, in nucleotide units.
// Their coordinates remain independent of the current display orientation.
// Allocate colours per domain identity across the complete input, avoiding
// hash collisions between visible domains while keeping filtering stable.
const palette = ["#4e79a7", "#f28e2b", "#b07aa1", "#59a14f", "#e15759", "#76b7b2", "#edc949", "#ff9da7", "#9c755f", "#86bcb6", "#d37295", "#8cd17d", "#b6992d", "#499894", "#d4a6c8", "#fabfd2", "#79706e", "#a0cbe8", "#ffbe7d", "#d7b5a6", "#b6c967", "#ce8b59", "#9d9fd4", "#e2b46b"];
export const domainSource = (domain) => domain.source || "";
export const domainVisible = (domain, settings = {}) => !domain.hidden && !(settings.hiddenSources || []).includes(domainSource(domain));
export const domainIdentity = (domain) => String(domain.accession || domain.name || "domain");
function hashIdentity(key) {
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 16777619);
  return hash >>> 0;
}
export function domainColourMap(data) {
  const identities = new Set();
  for (const cluster of data?.clusters || []) for (const locus of cluster.loci || []) for (const gene of locus.genes || [])
    for (const domain of gene.domains || []) identities.add(domainIdentity(domain));
  const result = new Map(), used = new Set();
  for (const key of [...identities].sort()) {
    const base = hashIdentity(key) % palette.length;
    let index = base;
    while (used.has(index) && used.size < palette.length) index = (index + 1) % palette.length;
    used.add(index); result.set(key, palette[index]);
  }
  return result;
}
export function domainColour(domain, colours = null) {
  if (domain.colour) return domain.colour;
  const key = domainIdentity(domain);
  return colours?.get(key) || palette[hashIdentity(key) % palette.length];
}
function clipEdge(points, edge, keepLeft, axis = 0) {
  const inside = (point) => keepLeft ? point[axis] <= edge : point[axis] >= edge;
  const output = [];
  for (let i = 0; i < points.length; i++) {
    const a = points[(i + points.length - 1) % points.length], b = points[i];
    const aInside = inside(a), bInside = inside(b);
    if (aInside !== bInside) {
      const t = (edge - a[axis]) / (b[axis] - a[axis]);
      output.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
    }
    if (bInside) output.push(b);
  }
  return output;
}
export function domainGeneFill(gene, settings, fallback) {
  if (settings?.show === false) return fallback;
  if (settings?.geneFill === "neutral") return "#eeeeee";
  if (settings?.geneFill === "mixed" && gene.domains?.some((domain) => domainVisible(domain, settings))) return "#eeeeee";
  return fallback;
}
export function geneDomainPolygons(gene, { local = false, previous = null, target = null, progress = 1, colours = null, settings = {} } = {}) {
  const domains = gene?.source?.domains;
  if (!domains?.length) return [];
  const bio = gene.source.bio || gene.source, length = bio.end - bio.start;
  const polygon = local ? gene.localPolygon : gene.polygon;
  if (!(length > 0) || !polygon?.length) return [];
  const points = []; for (let i = 0; i < polygon.length; i += 2) points.push([polygon[i], polygon[i + 1]]);
  const left = Math.min(...points.map(([x]) => x)), right = Math.max(...points.map(([x]) => x));
  const forward = gene.display.strand === 1;
  return domains.flatMap((domain, index) => {
    if (!domainVisible(domain, settings)) return [];
    const a = domain.start / length, b = domain.end / length;
    let x1 = left + (forward ? a : 1 - b) * (right - left), x2 = left + (forward ? b : 1 - a) * (right - left);
    if (previous && target && progress < 1) {
      const extent = (layout) => {
        const coords = local ? layout.localPolygon : layout.polygon;
        if (!coords?.length) return null;
        const xs = coords.filter((_, i) => i % 2 === 0), min = Math.min(...xs), max = Math.max(...xs);
        return layout.display.strand === 1 ? [min + a * (max - min), min + b * (max - min)] : [min + (1 - b) * (max - min), min + (1 - a) * (max - min)];
      };
      const from = extent(previous), to = extent(target);
      if (from && to) { x1 = from[0] + (to[0] - from[0]) * progress; x2 = from[1] + (to[1] - from[1]) * progress; }
    }
    // Height is relative to the whole arrow, including its tip. Clipping the
    // inset to the arrow preserves its outline at any configured tip height.
    const bodyTop = points[0][1], bodyBottom = points[points.length - 1][1];
    const centre = (bodyTop + bodyBottom) / 2;
    const overlay = settings.style === "overlay", height = settings.height ?? 1;
    const halfBand = (Math.max(...points.map((point) => point[1])) - Math.min(...points.map((point) => point[1]))) * height / 2;
    let clipped = overlay ? [[x1, centre - halfBand], [x2, centre - halfBand], [x2, centre + halfBand], [x1, centre + halfBand]] : clipEdge(clipEdge(points, x1, false), x2, true);
    if (!overlay) clipped = clipEdge(clipEdge(clipped, centre - halfBand, false, 1), centre + halfBand, true, 1);
    return clipped.length >= 3 ? [{ source: domain, key: index, colour: domainColour(domain, colours), points: clipped.flat() }] : [];
  });
}
