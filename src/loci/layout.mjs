import { domainVisible } from "../genes/domains.mjs";
import { resolveTrimIndicatorStyle } from "./trimIndicators.mjs";
import { sbolFeatureBounds, sbolFeatureGlyphs } from "../features/sbol.mjs";

/** Figure content excludes the hover region and trim handles. */
export function locusContentBounds(locus, { shape, trimIndicatorStyle = {}, scaleGenes = true, featureSize = 1, domainSettings = null }, geometry = locus) {
  const { x = 0, y = 0 } = geometry.offsets || {};
  const { fontSize } = resolveTrimIndicatorStyle(trimIndicatorStyle);
  const bounds = {
    minX: geometry.worldStart ?? locus.worldStart + x,
    maxX: geometry.worldEnd ?? locus.worldEnd + x,
    minY: locus.y + y,
    maxY: Math.max(
      locus.y + y + shape.tipHeight * 2 + shape.bodyHeight,
      ...(geometry.trimIndicators || locus.trimIndicators || [])
        .map((indicator) => locus.y + y + indicator.y + fontSize + 1)
    ),
  };
  if (domainSettings?.show !== false && domainSettings?.style === "overlay" && locus.genes?.some((gene) => gene.visible && gene.source.domains?.some((domain) => domainVisible(domain, domainSettings)))) {
    const centre = locus.y + y + shape.tipHeight + shape.bodyHeight / 2;
    const half = (shape.bodyHeight + 2 * shape.tipHeight) * (domainSettings.height ?? 1) / 2 + (domainSettings.borderWidth || 0) / 2;
    bounds.minY = Math.min(bounds.minY, centre - half); bounds.maxY = Math.max(bounds.maxY, centre + half);
  }
  const features = scaleGenes ? sbolFeatureBounds(sbolFeatureGlyphs(locus, { shape, size: featureSize })) : null;
  if (features) {
    bounds.minX = Math.min(bounds.minX, features.minX + x); bounds.maxX = Math.max(bounds.maxX, features.maxX + x);
    bounds.minY = Math.min(bounds.minY, features.minY + y); bounds.maxY = Math.max(bounds.maxY, features.maxY + y);
  }
  return bounds;
}

export function xDistance(scaleX, start, end) {
  return scaleX(end) - scaleX(start);
}

export function getLocusScaleValues(clusters, { scaleX, locusOffset, spacing, locusState }) {
  const domain = [], range = [];
  for (const cluster of clusters) {
    let value = 1, start, end;
    for (const [index, locus] of cluster.loci.entries()) {
      if (index > 0) value = range[range.length - 1] + end - start + spacing;
      const offset = locusOffset(locus.uid) || 0;
      const state = locusState ? locusState(locus) : locus;
      start = scaleX(state.start ?? locus.start);
      end = scaleX(state.end ?? locus.end);
      domain.push(locus.uid);
      range.push(value - start + offset);
    }
  }
  return { domain, range };
}
