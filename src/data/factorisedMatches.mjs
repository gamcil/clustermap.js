import { clonePlainValue, isPlainObject, isRecordId, sameValue } from "../utils/values.mjs";
import { editableLinkFields as editableFields, validateRecordFields } from "./validation.mjs";

const transferColumns = Symbol("transfer columns");
const sharedBase = Symbol("shared base");
const linkPrefix = "factorised:";
const littleEndian = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

// JSON encodes types and escaping as well as the two separate IDs.
export function factorisedLinkId(query, target) {
  if (!isRecordId(query) || !isRecordId(target)) throw new TypeError("Factorised links require valid gene IDs.");
  return linkPrefix + JSON.stringify([query, target]);
}

// Internal building block for sequence-derived links. Cluster ranks refer to
// the original analysis order, never to the current display order.
export class FactorisedMatches {
  #genes; #geneIndex; #geneSet; #ranks; #offsets; #members; #query; #target; #identity; #similarity;
  #setsByCluster; #matchOffsets; #matchPositions; #targetOffsets; #targetPositions; #ranges;
  #updates; #deleted; #fingerprint;

  constructor(input, mode = null) {
    if (mode === sharedBase) {
      this.#genes = input.#genes; this.#geneIndex = input.#geneIndex; this.#geneSet = input.#geneSet;
      this.#ranks = input.#ranks; this.#offsets = input.#offsets; this.#members = input.#members;
      this.#query = input.#query; this.#target = input.#target; this.#identity = input.#identity; this.#similarity = input.#similarity;
      this.#setsByCluster = input.#setsByCluster; this.#matchOffsets = input.#matchOffsets;
      this.#matchPositions = input.#matchPositions; this.#targetOffsets = input.#targetOffsets;
      this.#targetPositions = input.#targetPositions; this.#ranges = input.#ranges;
      this.#updates = new Map(input.#updates); this.#deleted = new Set(input.#deleted);
      this.#fingerprint = input.#fingerprint;
      return;
    }
    const { genes, geneClusterRanks, setOffsets, setGenes, querySet, targetSet, identity, similarity } = input;
    const invalid = (message) => { throw new TypeError(`Invalid factorised matches: ${message}.`); };
    if (!Array.isArray(genes) || !genes.every(isRecordId) || new Set(genes).size !== genes.length) invalid("gene IDs must be unique");
    if (!(geneClusterRanks instanceof Uint32Array) || geneClusterRanks.length !== genes.length) invalid("gene cluster ranks must match genes");
    for (let i = 1; i < geneClusterRanks.length; i++) {
      if (geneClusterRanks[i] < geneClusterRanks[i - 1]) invalid("gene cluster ranks must follow original analysis order");
    }
    if (!(setOffsets instanceof Uint32Array) || !setOffsets.length || !(setGenes instanceof Uint32Array) ||
        setOffsets[0] !== 0 || setOffsets[setOffsets.length - 1] !== setGenes.length) invalid("invalid set offsets");
    const count = setOffsets.length - 1;
    if (!(querySet instanceof Uint32Array) || !(targetSet instanceof Uint32Array) ||
        !(identity instanceof Float32Array) || !(similarity instanceof Float32Array) ||
        [targetSet, identity, similarity].some((column) => column.length !== querySet.length)) invalid("match columns must have equal lengths and expected types");

    const geneSet = new Uint32Array(genes.length); geneSet.fill(0xffffffff);
    const ranges = [], setsByCluster = new Map();
    for (let set = 0; set < count; set++) {
      const start = setOffsets[set], end = setOffsets[set + 1];
      if (start > end || end > setGenes.length) invalid("set offsets must be nondecreasing");
      const byCluster = new Map();
      let previous = -1;
      for (let i = start; i < end; i++) {
        const gene = setGenes[i];
        if (gene >= genes.length || geneSet[gene] !== 0xffffffff || gene <= previous) invalid("set members must be unique and in original gene order");
        geneSet[gene] = set; previous = gene;
        const rank = geneClusterRanks[gene];
        let range = byCluster.get(rank);
        if (!range) {
          range = { start: i, end: i + 1 }; byCluster.set(rank, range);
          let sets = setsByCluster.get(rank);
          if (!sets) setsByCluster.set(rank, sets = []);
          sets.push(set);
        } else range.end = i + 1;
      }
      ranges.push(byCluster);
    }
    const matchOffsets = new Uint32Array(count + 1), targetOffsets = new Uint32Array(count + 1);
    for (let i = 0; i < querySet.length; i++) {
      const query = querySet[i], target = targetSet[i];
      if (query >= count || target >= count) invalid("match set index out of bounds");
      if (!Number.isFinite(identity[i]) || !Number.isFinite(similarity[i]) || identity[i] < 0 || identity[i] > similarity[i] || similarity[i] > 1) invalid("invalid match scores");
      if (matchOffsets[query + 1] === 0xffffffff) invalid("too many matches");
      matchOffsets[query + 1]++;
      if (targetOffsets[target + 1] === 0xffffffff) invalid("too many matches");
      targetOffsets[target + 1]++;
    }
    const indexMatches = (sets, offsets) => {
      for (let set = 0; set < count; set++) {
        const next = offsets[set] + offsets[set + 1];
        if (next > 0xffffffff) invalid("too many matches");
        offsets[set + 1] = next;
      }
      const positions = new Uint32Array(sets.length), nextPosition = offsets.slice();
      for (let i = 0; i < sets.length; i++) positions[nextPosition[sets[i]]++] = i;
      return positions;
    };
    const positions = indexMatches(querySet, matchOffsets), targetPositions = indexMatches(targetSet, targetOffsets);
    for (let set = 0; set < count; set++) {
      const targets = new Set();
      for (let i = matchOffsets[set]; i < matchOffsets[set + 1]; i++) {
        const target = targetSet[positions[i]];
        if (targets.has(target)) invalid("duplicate directed set pair");
        targets.add(target);
      }
    }
    let columns = { geneClusterRanks, setOffsets, setGenes, querySet, targetSet, identity, similarity };
    if (mode === transferColumns) {
      const arrays = Object.values(columns);
      if (arrays.some((column) => !(column.buffer instanceof ArrayBuffer))) invalid("transfer requires ArrayBuffers");
      columns = structuredClone(columns, { transfer: [...new Set(arrays.map((column) => column.buffer))] });
    } else columns = Object.fromEntries(Object.entries(columns).map(([key, value]) => [key, value.slice()]));
    this.#genes = [...genes]; this.#geneIndex = new Map(genes.map((id, i) => [id, i])); this.#geneSet = geneSet;
    this.#ranks = columns.geneClusterRanks; this.#offsets = columns.setOffsets; this.#members = columns.setGenes;
    this.#query = columns.querySet; this.#target = columns.targetSet;
    this.#identity = columns.identity; this.#similarity = columns.similarity;
    this.#setsByCluster = setsByCluster; this.#matchOffsets = matchOffsets; this.#matchPositions = positions;
    this.#targetOffsets = targetOffsets; this.#targetPositions = targetPositions; this.#ranges = ranges;
    this.#updates = new Map(); this.#deleted = new Set();
    this.#fingerprint = null;
  }

  // Validation happens before ownership moves; all caller views are detached.
  static fromTransferred(input) { return new FactorisedMatches(input, transferColumns); }

  // Provide independently owned chunks so an archive writer can save the
  // immutable base without allocating another full set of columns.
  get genes() { return this.#genes.slice(); }
  get isUnedited() { return !this.#updates.size && !this.#deleted.size; }
  sharesBase(other) {
    return other instanceof FactorisedMatches && this.#members === other.#members && this.#ranks === other.#ranks &&
      this.#offsets === other.#offsets && this.#query === other.#query && this.#target === other.#target &&
      this.#identity === other.#identity && this.#similarity === other.#similarity;
  }
  // Like CompactLinkStore's fingerprint, this is a mismatch check, not an
  // authentication or cryptographic integrity guarantee.
  get fingerprint() {
    if (this.#fingerprint) return this.#fingerprint;
    let first = 0x811c9dc5, second = 0x9e3779b9;
    const add = (bytes) => { for (let i = 0; i < bytes.length; i++) {
      const byte = bytes[i];
      first = Math.imul(first ^ byte, 0x01000193); second = Math.imul(second ^ byte, 0x85ebca6b);
    } };
    add(new TextEncoder().encode(JSON.stringify(this.#genes)));
    for (const [name, length] of Object.entries(this.columnLengths)) {
      add(new TextEncoder().encode(`${name}:${length};`));
      for (const chunk of this.columnChunks(name)) add(chunk);
    }
    return this.#fingerprint = `fm1-${(first >>> 0).toString(16).padStart(8, "0")}${(second >>> 0).toString(16).padStart(8, "0")}`;
  }
  get columnLengths() {
    return { geneClusterRanks: this.#ranks.length, setOffsets: this.#offsets.length,
      setGenes: this.#members.length, querySet: this.#query.length, targetSet: this.#target.length,
      identity: this.#identity.length, similarity: this.#similarity.length };
  }

  // A data-derived colour scale needs score extrema, not the expanded links.
  identityExtent(availableGenes = null) {
    const minimumRank = new Float64Array(this.#offsets.length - 1).fill(Infinity);
    const maximumRank = new Float64Array(this.#offsets.length - 1).fill(-Infinity);
    for (let set = 0; set < minimumRank.length; set++) {
      for (let i = this.#offsets[set]; i < this.#offsets[set + 1]; i++) {
        const gene = this.#members[i];
        if (availableGenes && !availableGenes.has(this.#genes[gene])) continue;
        minimumRank[set] = Math.min(minimumRank[set], this.#ranks[gene]);
        maximumRank[set] = Math.max(maximumRank[set], this.#ranks[gene]);
      }
    }
    const changed = new Map();
    for (const uid of new Set([...this.#deleted, ...this.#updates.keys()])) {
      const position = this.#find(uid);
      if (!position) continue;
      let ids = changed.get(position[0]);
      if (!ids) changed.set(position[0], ids = new Set());
      ids.add(uid);
    }
    let min = Infinity, max = -Infinity;
    const include = (identity) => {
      if (!Number.isFinite(identity)) return;
      min = Math.min(min, identity); max = Math.max(max, identity);
    };
    for (const [uid] of this.#updates) {
      const link = this.get(uid);
      if (link && (!availableGenes || availableGenes.has(link.query.uid) && availableGenes.has(link.target.uid))) include(link.identity);
    }
    for (let match = 0; match < this.#query.length; match++) {
      const query = this.#query[match], target = this.#target[match];
      if (!(minimumRank[query] < maximumRank[target])) continue;
      const touched = changed.get(match);
      if (!touched) { include(this.#identity[match]); continue; }
      let unchanged = false;
      for (let q = this.#offsets[query]; q < this.#offsets[query + 1] && !unchanged; q++) {
        const queryGene = this.#members[q], queryId = this.#genes[queryGene];
        if (availableGenes && !availableGenes.has(queryId)) continue;
        for (let t = this.#offsets[target]; t < this.#offsets[target + 1]; t++) {
          const targetGene = this.#members[t], targetId = this.#genes[targetGene];
          if (this.#ranks[queryGene] >= this.#ranks[targetGene] || availableGenes && !availableGenes.has(targetId)) continue;
          if (!touched.has(factorisedLinkId(queryId, targetId))) { unchanged = true; break; }
        }
      }
      if (unchanged) include(this.#identity[match]);
    }
    return min === Infinity ? null : [min, max];
  }
  *columnChunks(name, chunkSize = 1024 * 1024) {
    const columns = { geneClusterRanks: this.#ranks, setOffsets: this.#offsets, setGenes: this.#members,
      querySet: this.#query, targetSet: this.#target, identity: this.#identity, similarity: this.#similarity };
    const column = Object.hasOwn(columns, name) && columns[name];
    if (!column) throw new TypeError("Unknown factorised match column.");
    if (!Number.isSafeInteger(chunkSize) || chunkSize < 4) throw new TypeError("Column chunk size must be at least four bytes.");
    const chunkBytes = Math.floor(chunkSize / 4) * 4;
    const bytes = new Uint8Array(column.buffer, column.byteOffset, column.byteLength);
    for (let offset = 0; offset < bytes.length; offset += chunkBytes) {
      const chunk = bytes.slice(offset, offset + chunkBytes);
      if (!littleEndian) for (let i = 0; i < chunk.length; i += 4) {
        [chunk[i], chunk[i + 3]] = [chunk[i + 3], chunk[i]];
        [chunk[i + 1], chunk[i + 2]] = [chunk[i + 2], chunk[i + 1]];
      }
      yield chunk;
    }
  }

  get(uid) {
    if (this.#deleted.has(uid)) return;
    const position = this.#find(uid);
    return position && this.#record(...position);
  }
  has(uid) { return this.order(uid) !== undefined; }
  restoreRecord(uid) { return { index: 0, link: this.get(uid) }; }

  // Stream in analysis order for explicit browsing; never retain all links.
  *values() {
    for (let match = 0; match < this.#query.length; match++) {
      const query = this.#query[match], target = this.#target[match];
      for (let q = this.#offsets[query]; q < this.#offsets[query + 1]; q++) {
        const queryGene = this.#members[q];
        let low = this.#offsets[target], high = this.#offsets[target + 1];
        while (low < high) {
          const middle = Math.floor((low + high) / 2);
          if (this.#ranks[this.#members[middle]] <= this.#ranks[queryGene]) low = middle + 1;
          else high = middle;
        }
        for (let t = low; t < this.#offsets[target + 1]; t++) {
          const targetGene = this.#members[t];
          const record = this.#record(match, queryGene, targetGene);
          if (!this.#deleted.has(record.uid)) yield record;
        }
      }
    }
  }

  // Supply enough edges for connected components without expanding the join.
  // visit() preserves the first-appearance order of the expanded links.
  forEachGroupConnection(visit, join, availableGenes = null) {
    const deletedByMatch = new Map();
    for (const uid of this.#deleted) {
      const position = this.#find(uid);
      if (!position) continue;
      let deleted = deletedByMatch.get(position[0]);
      if (!deleted) deletedByMatch.set(position[0], deleted = new Set());
      deleted.add(uid);
    }
    const members = Array.from({ length: this.#offsets.length - 1 }, (_, set) => {
      const result = [];
      for (let i = this.#offsets[set]; i < this.#offsets[set + 1]; i++) {
        const gene = this.#members[i];
        if (!availableGenes || availableGenes.has(this.#genes[gene])) result.push(gene);
      }
      return result;
    });
    const blocked = (deleted, q, t) => deleted?.has(factorisedLinkId(this.#genes[q], this.#genes[t]));
    const connect = (q, t) => { visit(this.#genes[q]); visit(this.#genes[t]); join(this.#genes[q], this.#genes[t]); };
    for (let match = 0; match < this.#query.length; match++) {
      const queries = members[this.#query[match]], targets = members[this.#target[match]];
      if (!queries.length || !targets.length || this.#ranks[queries[0]] >= this.#ranks[targets.at(-1)]) continue;
      const deleted = deletedByMatch.get(match);
      if (!deleted) {
        // The earliest query reaches every eligible target; every later query
        // can join through the last target. This is a spanning tree.
        const first = queries[0];
        for (const target of targets) if (this.#ranks[first] < this.#ranks[target]) connect(first, target);
        const last = targets.at(-1);
        for (let i = 1; i < queries.length; i++) {
          if (this.#ranks[queries[i]] >= this.#ranks[last]) break;
          connect(queries[i], last);
        }
        continue;
      }
      // Establish the same endpoint order as the expanded traversal. A target
      // is removed once visited or once later queries can no longer reach it.
      const pending = new Set(targets);
      for (const query of queries) {
        let first;
        for (const target of targets) {
          if (this.#ranks[query] < this.#ranks[target] && !blocked(deleted, query, target)) { first = target; break; }
        }
        if (first === undefined) continue;
        visit(this.#genes[query]);
        for (const target of pending) {
          if (this.#ranks[query] >= this.#ranks[target]) { pending.delete(target); continue; }
          if (!blocked(deleted, query, target)) { visit(this.#genes[target]); pending.delete(target); }
        }
      }
      // Traverse the remaining bipartite graph. Successor indexes remove each
      // discovered endpoint once; only deleted edges are skipped repeatedly.
      const successor = (length) => {
        const next = Uint32Array.from({ length: length + 1 }, (_, i) => i);
        const find = (i) => { let root = i; while (next[root] !== root) root = next[root];
          while (next[i] !== i) { const old = next[i]; next[i] = root; i = old; } return root; };
        return { find, remove: (i) => { next[i] = find(i + 1); } };
      };
      const qNext = successor(queries.length), tNext = successor(targets.length), queue = [];
      while (qNext.find(0) < queries.length) {
        const start = qNext.find(0); qNext.remove(start); queue.push([0, start]);
        for (let cursor = 0; cursor < queue.length; cursor++) {
          const [side, index] = queue[cursor];
          if (side === 0) {
            const query = queries[index];
            let low = 0, high = targets.length;
            while (low < high) { const mid = Math.floor((low + high) / 2);
              if (this.#ranks[targets[mid]] <= this.#ranks[query]) low = mid + 1; else high = mid; }
            for (let i = tNext.find(low); i < targets.length;) {
              if (blocked(deleted, query, targets[i])) { i = tNext.find(i + 1); continue; }
              join(this.#genes[query], this.#genes[targets[i]]); tNext.remove(i); queue.push([1, i]); i = tNext.find(i);
            }
          } else {
            const target = targets[index];
            for (let i = qNext.find(0); i < queries.length && this.#ranks[queries[i]] < this.#ranks[target];) {
              if (blocked(deleted, queries[i], target)) { i = qNext.find(i + 1); continue; }
              join(this.#genes[queries[i]], this.#genes[target]); qNext.remove(i); queue.push([0, i]); i = qNext.find(i);
            }
          }
        }
        queue.length = 0;
      }
    }
  }

  // The three coordinates preserve expansion order without assigning a
  // potentially unsafe integer position to every implied link.
  order(uid) { return this.#deleted.has(uid) ? undefined : this.#find(uid); }

  clusterRanksForLink(uid) {
    const record = this.get(uid);
    if (!record) return;
    return [this.#ranks[this.#geneIndex.get(record.query.uid)], this.#ranks[this.#geneIndex.get(record.target.uid)]];
  }

  clusterRankForGene(uid) {
    const gene = this.#geneIndex.get(uid);
    return gene === undefined ? undefined : this.#ranks[gene];
  }

  *linksForGene(uid) {
    const gene = this.#geneIndex.get(uid);
    if (gene === undefined) return;
    const set = this.#geneSet[gene];
    if (set === 0xffffffff) return;
    let q = this.#matchOffsets[set], t = this.#targetOffsets[set];
    const qEnd = this.#matchOffsets[set + 1], tEnd = this.#targetOffsets[set + 1];
    while (q < qEnd || t < tEnd) {
      const queryMatch = q < qEnd ? this.#matchPositions[q] : Infinity;
      const targetMatch = t < tEnd ? this.#targetPositions[t] : Infinity;
      const match = Math.min(queryMatch, targetMatch);
      if (queryMatch === match) q++;
      if (targetMatch === match) t++;
      const queryRange = this.#ranges[this.#query[match]], targetRange = this.#ranges[this.#target[match]];
      // A self-set match can involve this gene on either side, but never both.
      for (const [rank, range] of queryRange) if (targetMatch === match && rank < this.#ranks[gene]) {
        for (let i = range.start; i < range.end; i++) {
          const record = this.#record(match, this.#members[i], gene);
          if (!this.#deleted.has(record.uid)) yield record;
        }
      }
      for (const [rank, range] of targetRange) if (queryMatch === match && rank > this.#ranks[gene]) {
        for (let i = range.start; i < range.end; i++) {
          const record = this.#record(match, gene, this.#members[i]);
          if (!this.#deleted.has(record.uid)) yield record;
        }
      }
    }
  }

  #find(uid) {
    if (typeof uid !== "string" || !uid.startsWith(linkPrefix)) return;
    let pair;
    try { pair = JSON.parse(uid.slice(linkPrefix.length)); } catch { return; }
    if (!Array.isArray(pair) || pair.length !== 2 || !pair.every(isRecordId) || factorisedLinkId(...pair) !== uid) return;
    const query = this.#geneIndex.get(pair[0]), target = this.#geneIndex.get(pair[1]);
    if (query === undefined || target === undefined || this.#ranks[query] >= this.#ranks[target]) return;
    const querySet = this.#geneSet[query], targetSet = this.#geneSet[target];
    if (querySet === 0xffffffff || targetSet === 0xffffffff) return;
    for (let i = this.#matchOffsets[querySet]; i < this.#matchOffsets[querySet + 1]; i++) {
      const match = this.#matchPositions[i];
      if (this.#target[match] === targetSet) return [match, query, target];
    }
  }

  #record(match, query, target) {
    const queryId = this.#genes[query], targetId = this.#genes[target];
    const uid = factorisedLinkId(queryId, targetId);
    return { uid, query: { uid: queryId }, target: { uid: targetId },
      identity: this.#identity[match], similarity: this.#similarity[match], ...clonePlainValue(this.#updates.get(uid)) };
  }

  withUpdates(updates) {
    if (!Array.isArray(updates)) throw new TypeError("Factorised link updates must be an array.");
    const next = new FactorisedMatches(this, sharedBase);
    for (const { uid, changes } of updates) {
      if (!this.get(uid)) throw new TypeError(`Unknown factorised link ID ${uid}.`);
      if (!isPlainObject(changes) || !Object.keys(changes).length || Object.keys(changes).some((key) => !editableFields.has(key))) {
        throw new TypeError("Factorised link update contains unsupported fields.");
      }
      validateRecordFields(changes, (message) => { throw new TypeError(`Invalid factorised link update: ${message}.`); });
      next.#updates.set(uid, { ...next.#updates.get(uid), ...clonePlainValue(changes) });
    }
    return next;
  }

  withDeleted(ids) {
    if (!Array.isArray(ids)) throw new TypeError("Factorised link deletion requires IDs.");
    const next = new FactorisedMatches(this, sharedBase);
    for (const uid of ids) {
      if (!this.get(uid)) throw new TypeError(`Unknown factorised link ID ${uid}.`);
      next.#deleted.add(uid);
    }
    return next;
  }

  withRestored(ids) {
    if (!Array.isArray(ids)) throw new TypeError("Factorised link restoration requires IDs.");
    const next = new FactorisedMatches(this, sharedBase);
    for (const entry of ids) {
      const uid = typeof entry === "object" && entry !== null ? entry.link?.uid : entry;
      if (!next.#deleted.has(uid)) throw new TypeError(`Unknown deleted factorised link ID ${uid}.`);
      if (typeof entry === "object" && entry !== null) {
        const position = next.#find(uid), original = position && next.#record(...position);
        if (!original || !sameValue(original, entry.link)) {
          throw new TypeError("Factorised links can only restore deleted canonical records.");
        }
      }
      next.#deleted.delete(uid);
    }
    return next;
  }

  // Snapshot only changed links; IDs identify pairs across reordered inputs.
  snapshotEdits() {
    const deleted = [...this.#deleted];
    const updates = [];
    for (const [uid, changes] of this.#updates) {
      if (this.#deleted.has(uid)) continue;
      updates.push([uid, Object.entries(changes).map(([key, value]) => value === undefined ? [key] : [key, value])]);
    }
    return { version: 1, base: this.fingerprint, deleted, updates };
  }

  applyEdits(snapshot) {
    if (this.#updates.size || this.#deleted.size || !isPlainObject(snapshot) || snapshot.version !== 1 ||
        !Array.isArray(snapshot.deleted) || !Array.isArray(snapshot.updates)) {
      throw new TypeError("Invalid factorised link edit snapshot or edited base.");
    }
    if (snapshot.base !== this.fingerprint) throw new TypeError("Factorised link snapshot does not match its base table.");
    const seen = new Set(), updates = [];
    for (const uid of snapshot.deleted) {
      if (seen.has(uid) || !this.get(uid)) throw new TypeError("Invalid factorised link deletion snapshot.");
      seen.add(uid);
    }
    for (const entry of snapshot.updates) {
      if (!Array.isArray(entry) || entry.length !== 2 || seen.has(entry[0]) || !this.get(entry[0]) ||
          !Array.isArray(entry[1]) || !entry[1].length) throw new TypeError("Invalid factorised link update snapshot.");
      const changes = {};
      for (const field of entry[1]) {
        if (!Array.isArray(field) || field.length < 1 || field.length > 2 || !editableFields.has(field[0]) || Object.hasOwn(changes, field[0])) {
          throw new TypeError("Invalid factorised link update field.");
        }
        changes[field[0]] = field[1];
      }
      seen.add(entry[0]); updates.push({ uid: entry[0], changes });
    }
    return this.withUpdates(updates).withDeleted(snapshot.deleted);
  }

  // Reanalysis may append genes and therefore change the base fingerprint.
  // Carry an edit only if its same directed pair and original scores survive.
  withEditsFrom(previous) {
    if (!this.isUnedited || !(previous instanceof FactorisedMatches)) {
      throw new TypeError("Factorised edit transfer requires an unedited base and a previous source.");
    }
    const ids = new Set([...previous.#updates.keys(), ...previous.#deleted]);
    for (const uid of ids) {
      const oldPosition = previous.#find(uid), newPosition = this.#find(uid);
      if (!oldPosition || !newPosition || previous.#identity[oldPosition[0]] !== this.#identity[newPosition[0]] ||
          previous.#similarity[oldPosition[0]] !== this.#similarity[newPosition[0]]) {
        throw new TypeError(`Cannot transfer factorised edits for changed or missing link ${uid}.`);
      }
    }
    const updates = [...previous.#updates].map(([uid, changes]) => ({ uid, changes }));
    return this.withUpdates(updates).withDeleted([...previous.#deleted]);
  }

  // Match order, then query member order, then target member order, matching
  // Clinker's expansion. Reversing display rows does not reverse the link.
  *linksForClusters(first, second) {
    if (first === second) return;
    const queryRank = Math.min(first, second), targetRank = Math.max(first, second);
    const candidates = [];
    for (const set of this.#setsByCluster.get(queryRank) || []) {
      for (let i = this.#matchOffsets[set]; i < this.#matchOffsets[set + 1]; i++) {
        const match = this.#matchPositions[i];
        if (this.#ranges[this.#target[match]].has(targetRank)) candidates.push(match);
      }
    }
    candidates.sort((a, b) => a - b);
    for (const match of candidates) {
      const query = this.#ranges[this.#query[match]].get(queryRank);
      const target = this.#ranges[this.#target[match]].get(targetRank);
      for (let q = query.start; q < query.end; q++) for (let t = target.start; t < target.end; t++) {
        const uid = factorisedLinkId(this.#genes[this.#members[q]], this.#genes[this.#members[t]]);
        if (!this.#deleted.has(uid)) yield this.#record(match, this.#members[q], this.#members[t]);
      }
    }
  }
}
