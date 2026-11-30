import { CompactLinkStore } from "./linkStore.mjs";
import { FactorisedMatches } from "./factorisedMatches.mjs";
import { endpointGeneId } from "../links/layout.mjs";

const factorId = (uid) => typeof uid === "string" && uid.startsWith("factorised:");
const validated = Symbol("validated mixed links");

// One chart can contain a factorised base and ordinary gene/span links. The
// factorised links come first in painter order, followed by explicit links.
export class MixedLinkStore {
  get [Symbol.for("clustermap.streamingLinks")]() { return true; }
  constructor({ matches, links }, mode = null) {
    if (!(matches instanceof FactorisedMatches) || !(links instanceof CompactLinkStore)) {
      throw new TypeError("Mixed links require factorised matches and a compact explicit link store.");
    }
    if (mode !== validated) for (const uid of links.keys()) if (factorId(uid)) throw new TypeError("Explicit link IDs cannot use the factorised: prefix.");
    this.matches = matches; this.links = links;
    Object.freeze(this);
  }
  get isUnedited() { return this.matches.isUnedited && this.links.isUnedited; }
  sharesBase(other) { return other instanceof MixedLinkStore && this.matches.sharesBase(other.matches) && this.links.sharesBase(other.links); }
  get(uid) { return factorId(uid) ? this.matches.get(uid) : this.links.get(uid); }
  has(uid) { return Boolean(this.get(uid)); }
  order(uid) {
    const order = factorId(uid) ? this.matches.order(uid) : this.links.order(uid);
    return order === undefined ? undefined : factorId(uid) ? [0, ...order] : [1, order];
  }
  *values() { yield* this.matches.values(); yield* this.links.values(); }
  withUpdates(updates) {
    return new MixedLinkStore({ matches: this.matches.withUpdates(updates.filter(({ uid }) => factorId(uid))),
      links: this.links.withUpdates(updates.filter(({ uid }) => !factorId(uid))) }, validated);
  }
  withDeleted(ids) {
    return new MixedLinkStore({ matches: this.matches.withDeleted(ids.filter(factorId)), links: this.links.withDeleted(ids.filter((uid) => !factorId(uid))) }, validated);
  }
  withRestored(records) {
    return new MixedLinkStore({ matches: this.matches.withRestored(records.filter(({ link }) => factorId(link.uid))),
      links: this.links.withRestored(records.filter(({ link }) => !factorId(link.uid))) }, validated);
  }
  snapshotEdits() { return { version: 1, matches: this.matches.snapshotEdits(), links: this.links.snapshotEdits() }; }
  applyEdits(snapshot) {
    if (!snapshot || snapshot.version !== 1) throw new TypeError("Invalid mixed link edit snapshot.");
    return new MixedLinkStore({ matches: this.matches.applyEdits(snapshot.matches), links: this.links.applyEdits(snapshot.links) }, validated);
  }
  forEachGroupConnection(visit, join, availableGenes = null) {
    this.matches.forEachGroupConnection(visit, join, availableGenes);
    for (const link of this.links.values()) {
      const query = endpointGeneId(link.query), target = endpointGeneId(link.target);
      if (query === undefined || target === undefined || availableGenes && (!availableGenes.has(query) || !availableGenes.has(target))) continue;
      visit(query); visit(target); join(query, target);
    }
  }
  identityExtent(availableGenes, availableLoci) {
    const extent = this.matches.identityExtent(availableGenes);
    let min = extent?.[0] ?? Infinity, max = extent?.[1] ?? -Infinity;
    const present = (endpoint) => endpoint.kind === "span" ? availableLoci.has(endpoint.locusId) : availableGenes.has(endpointGeneId(endpoint));
    for (const link of this.links.values()) {
      const value = Number(link.identity);
      if (present(link.query) && present(link.target) && Number.isFinite(value)) { min = Math.min(min, value); max = Math.max(max, value); }
    }
    return min === Infinity ? null : [min, max];
  }
}
