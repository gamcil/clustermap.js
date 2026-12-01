import { CompactLinkStore } from "./linkStore.mjs";
import { FactorisedMatches } from "./factorisedMatches.mjs";

const factorId = (uid) => typeof uid === "string" && uid.startsWith("factorised:");
const validated = Symbol("validated mixed links");

// One chart can contain a factorised base and ordinary gene/span links. The
// factorised links come first in painter order, followed by explicit links.
export class MixedLinkStore {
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
  has(uid) { return (factorId(uid) ? this.matches : this.links).has(uid); }
  restoreRecord(uid) { return (factorId(uid) ? this.matches : this.links).restoreRecord(uid); }
  order(uid) {
    const order = factorId(uid) ? this.matches.order(uid) : this.links.order(uid);
    return order === undefined ? undefined : factorId(uid) ? [0, ...order] : [1, order];
  }
  *values() { yield* this.matches.values(); yield* this.links.values(); }
  #edit(method, entries, id) {
    if (!Array.isArray(entries)) throw new TypeError("Mixed link edits require an array.");
    const factor = [], explicit = [];
    for (const entry of entries) (factorId(id(entry)) ? factor : explicit).push(entry);
    if (!entries.length) return this;
    return new MixedLinkStore({ matches: factor.length ? this.matches[method](factor) : this.matches,
      links: explicit.length ? this.links[method](explicit) : this.links }, validated);
  }
  withUpdates(updates) { return this.#edit("withUpdates", updates, ({ uid }) => uid); }
  withDeleted(ids) { return this.#edit("withDeleted", ids, (uid) => uid); }
  withRestored(records) { return this.#edit("withRestored", records, ({ link }) => link.uid); }
  snapshotEdits() { return { version: 1, matches: this.matches.snapshotEdits(), links: this.links.snapshotEdits() }; }
  applyEdits(snapshot) {
    if (!snapshot || snapshot.version !== 1) throw new TypeError("Invalid mixed link edit snapshot.");
    return new MixedLinkStore({ matches: this.matches.applyEdits(snapshot.matches), links: this.links.applyEdits(snapshot.links) }, validated);
  }
  forEachGroupConnection(visit, join, availableGenes = null) {
    this.matches.forEachGroupConnection(visit, join, availableGenes);
    this.links.forEachGroupConnection(visit, join, availableGenes);
  }
  identityExtent(availableGenes, availableLoci) {
    const extents = [this.matches.identityExtent(availableGenes), this.links.identityExtent(availableGenes, availableLoci)].filter(Boolean);
    return extents.length ? [Math.min(...extents.map(([min]) => min)), Math.max(...extents.map(([, max]) => max))] : null;
  }
}
