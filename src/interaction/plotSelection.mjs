import { recordForId } from "../data/index.mjs";
import { selectionRange } from "./selection.mjs";

const sameIds = (left, right) => left.size === right.size && [...left].every((id) => right.has(id));

/** Own transient selection, its range anchor and scoped gene/link highlights. */
export function createPlotSelection({ getIndex, getSourceIndex = getIndex, getState, getOrder }) {
  let kind = "loci", ids = new Set(), anchor = null;
  let genes = new Set(), links = new Set(), highlightOwner = null;
  const empty = new Set();
  const visibleIds = (type, values) => {
    const index = getIndex(), state = getState();
    const records = type === "clusters" ? index?.clusterById : index?.locusById;
    if (!records) return new Set(values);
    const result = new Set();
    for (const value of values) {
      const record = recordForId(records, value);
      if (record && !state?.excludedClusters.has(type === "clusters" ? record.uid : record.clusterUid) &&
          (type === "clusters" || !state?.excludedLoci.has(record.uid))) result.add(record.uid);
    }
    return result;
  };
  const select = (value) => {
    const { kind: nextKind = "loci", ids: values = [] } = value || {};
    if (!["loci", "clusters"].includes(nextKind)) throw new TypeError("Selection kind must be loci or clusters.");
    const next = visibleIds(nextKind, values);
    if (kind === nextKind && sameIds(next, ids)) return false;
    if (kind !== nextKind || !next.size) anchor = null;
    kind = nextKind; ids = next;
    return true;
  };
  const selectedLoci = () => kind === "loci" ? ids : new Set([...ids].flatMap((uid) =>
    getIndex()?.clusterById.get(uid)?.loci.map((locus) => locus.uid) || []));
  return {
    get kind() { return kind; },
    get locusIds() { return kind === "loci" ? ids : empty; },
    get clusterIds() { return kind === "clusters" ? ids : empty; },
    get linkHighlights() { return links; },
    selection: () => ({ kind, ids: [...ids] }),
    highlights: () => [...genes],
    select,
    selectedLoci,
    geneHighlights() {
      if (kind === "clusters" || !ids.size) return genes;
      const result = new Set(genes);
      for (const uid of ids) for (const gene of getSourceIndex()?.locusById.get(uid)?.genes || []) result.add(gene.uid);
      return result;
    },
    toggle(type, uid, { range = false, subtract = false } = {}) {
      const clusters = getOrder();
      const order = type === "clusters" ? clusters : clusters.flatMap((id) => getIndex().clusterById.get(id).loci.map((locus) => locus.uid));
      const selected = selectionRange(order, kind === type ? anchor : null, uid, range);
      const next = new Set(kind === type ? ids : []);
      if (selected.ranged) {
        for (const id of selected.ids) { if (subtract) next.delete(id); else next.add(id); }
      } else if (subtract || next.has(uid)) next.delete(uid);
      else next.add(uid);
      const changed = select({ kind: type, ids: next });
      // Finish the gesture state before the coordinator notifies host listeners.
      if (ids.size) anchor = selected.anchor;
      return changed;
    },
    reconcile() {
      const next = visibleIds(kind, ids), changed = !sameIds(next, ids);
      if (changed) ids = next;
      if (!ids.size || (anchor !== null && !visibleIds(kind, [anchor]).size)) anchor = null;
      return changed;
    },
    highlight(value, { owner = null } = {}) {
      const scoped = value && typeof value === "object" && !Array.isArray(value) && typeof value[Symbol.iterator] !== "function";
      const nextGenes = new Set(scoped ? value.genes || [] : value || []);
      const nextLinks = new Set(scoped ? value.links || [] : []);
      const clearing = !nextGenes.size && !nextLinks.size;
      if (clearing && owner !== null && highlightOwner !== owner) return false;
      highlightOwner = clearing ? null : owner;
      if (sameIds(nextGenes, genes) && sameIds(nextLinks, links)) return false;
      genes = nextGenes; links = nextLinks;
      return true;
    },
    reset() {
      ids = new Set(); anchor = null;
      genes = new Set(); links = new Set(); highlightOwner = null;
    },
  };
}
