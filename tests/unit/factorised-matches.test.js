import test from "node:test";
import assert from "node:assert/strict";
import { FactorisedMatches, factorisedLinkId } from "../../src/data/factorisedMatches.mjs";
import { createLinkGroups, createLinkVisibility, filterLinks } from "../../src/links/groups.mjs";
import { factorisedLinkIndex } from "../../src/data/factorisedIndex.mjs";
import { comparePainterOrder } from "../../src/scene/painterOrder.mjs";
import { createChartIndex } from "../../src/data/index.mjs";
import { clusterPairKey } from "../../src/links/layout.mjs";
import { applyChartOperations } from "../../src/data/operations.mjs";

test("fm1 fingerprints match the shared Clinker test vector and float32 scores", () => {
  const columns = { genes: ["gene-0-0-0", "gene-1-0-0"],
    geneClusterRanks: new Uint32Array([0, 1]), setOffsets: new Uint32Array([0, 2]), setGenes: new Uint32Array([0, 1]),
    querySet: new Uint32Array([0]), targetSet: new Uint32Array([0]), identity: new Float32Array([1]), similarity: new Float32Array([1]) };
  assert.equal(new FactorisedMatches(columns).fingerprint, "fm1-662dacc3075c27d7");
  columns.identity = new Float32Array([0.9]); columns.similarity = new Float32Array([0.95]);
  assert.equal(new FactorisedMatches(columns).fingerprint, "fm1-2956da085cf47c8c");
});
import { normalizeChartData } from "../../src/data/normalize.mjs";
import { createChartState } from "../../src/chart/state.mjs";
import { createChartRuntime } from "../../src/chart/runtime.js";
import { visibleChartData } from "../../src/data/visibility.mjs";
import { CompactLinkStore } from "../../src/data/linkStore.mjs";
import { MixedLinkStore } from "../../src/data/mixedLinkStore.mjs";
import { linkQuery } from "../../src/data/linkQuery.mjs";

function fixture() {
  return {
    genes: ["a", "b", "c", "d", "e", "f"],
    geneClusterRanks: new Uint32Array([0, 0, 1, 1, 2, 2]),
    setOffsets: new Uint32Array([0, 3, 6]),
    setGenes: new Uint32Array([0, 2, 4, 1, 3, 5]),
    querySet: new Uint32Array([1, 0, 0, 1]),
    targetSet: new Uint32Array([0, 0, 1, 1]),
    identity: new Float32Array([0.7, 0.8, 0.9, 1]),
    similarity: new Float32Array([0.8, 0.9, 0.95, 1]),
  };
}

function expanded(data, first, second) {
  const result = [];
  for (let i = 0; i < data.querySet.length; i++) {
    for (let q = data.setOffsets[data.querySet[i]]; q < data.setOffsets[data.querySet[i] + 1]; q++) {
      for (let t = data.setOffsets[data.targetSet[i]]; t < data.setOffsets[data.targetSet[i] + 1]; t++) {
        const query = data.setGenes[q], target = data.setGenes[t];
        const queryRank = data.geneClusterRanks[query], targetRank = data.geneClusterRanks[target];
        if (queryRank < targetRank && queryRank === Math.min(first, second) && targetRank === Math.max(first, second)) {
          const qid = data.genes[query], tid = data.genes[target];
          result.push({ uid: factorisedLinkId(qid, tid), query: { uid: qid }, target: { uid: tid }, identity: data.identity[i], similarity: data.similarity[i] });
        }
      }
    }
  }
  return result;
}

test("factorised lookup agrees with expansion for directed and self-set matches", () => {
  const data = fixture(), source = new FactorisedMatches(data);
  for (const [a, b] of [[0, 1], [1, 0], [0, 2], [1, 2], [1, 1], [0, 8]]) {
    assert.deepEqual([...source.linksForClusters(a, b)], expanded(data, a, b));
  }
  data.identity[0] = 0;
  data.setGenes[0] = 5;
  assert.deepEqual([...source.linksForClusters(0, 1)], expanded(fixture(), 0, 1));
});

test("factorised lookup validates memberships and matches", () => {
  const bad = fixture(); bad.setGenes[1] = bad.setGenes[0];
  assert.throws(() => new FactorisedMatches(bad), /set members/);
  const duplicate = fixture(); duplicate.querySet[1] = 1; duplicate.targetSet[1] = 0;
  assert.throws(() => new FactorisedMatches(duplicate), /duplicate directed/);
  const offsets = fixture(); offsets.setOffsets[1] = 7;
  assert.throws(() => new FactorisedMatches(offsets), /offsets/);
  const scores = fixture(); scores.similarity[0] = 0.1;
  assert.throws(() => new FactorisedMatches(scores), /scores/);
});

test("factorised lookup creates only the requested links", () => {
  const size = 10000;
  const data = { genes: Array.from({ length: size }, (_, i) => `g${i}`),
    geneClusterRanks: Uint32Array.from({ length: size }, (_, i) => i),
    setOffsets: new Uint32Array([0, size]), setGenes: Uint32Array.from({ length: size }, (_, i) => i),
    querySet: new Uint32Array([0]), targetSet: new Uint32Array([0]),
    identity: new Float32Array([1]), similarity: new Float32Array([1]) };
  const source = new FactorisedMatches(data);
  assert.deepEqual([...source.linksForClusters(1, 9999)].map(({ query, target }) => [query.uid, target.uid]), [["g1", "g9999"]]);
});

test("stable pair IDs distinguish types and support exact lookup", () => {
  const data = fixture(); data.genes[0] = 'a,"'; data.genes[2] = 1;
  const source = new FactorisedMatches(data), links = [...source.linksForClusters(0, 1)];
  for (const link of links) assert.deepEqual(source.get(link.uid), link);
  assert.notEqual(factorisedLinkId("1", "2"), factorisedLinkId(1, "2"));
  assert.equal(source.get(factorisedLinkId(1, 'a,"')), undefined);
  assert.equal(source.get('factorised:["missing",1]'), undefined);
  assert.equal(source.get('factorised: [1,2]'), undefined);
});

test("transferred columns detach only after successful validation", () => {
  const bad = fixture(); bad.identity[0] = 2;
  assert.throws(() => FactorisedMatches.fromTransferred(bad), /scores/);
  assert.ok(bad.identity.byteLength);
  const data = fixture(), expected = expanded(data, 0, 1);
  const source = FactorisedMatches.fromTransferred(data);
  for (const column of Object.values(data).filter(ArrayBuffer.isView)) assert.equal(column.byteLength, 0);
  assert.deepEqual([...source.linksForClusters(0, 1)], expected);
});

test("multiple members in one cluster retain the expanded order", () => {
  const data = fixture();
  data.setOffsets = new Uint32Array([0, 4, 6]);
  data.setGenes = new Uint32Array([0, 1, 2, 4, 3, 5]);
  const source = new FactorisedMatches(data);
  for (const [a, b] of [[0, 1], [0, 2], [1, 2]]) {
    const expected = expanded(data, a, b);
    assert.deepEqual([...source.linksForClusters(a, b)], expected);
    for (const link of expected) assert.deepEqual(source.get(link.uid), link);
  }
  data.geneClusterRanks[2] = 3;
  assert.throws(() => new FactorisedMatches(data), /analysis order/);
});

test("sparse edits affect only one pair and round trip across equivalent bases", () => {
  const base = new FactorisedMatches(fixture());
  const links = [...base.linksForClusters(0, 1)];
  const edited = base.withUpdates([{ uid: links[0].uid, changes: { identity: 0.4, hidden: true, label: "edited" } }]);
  const removed = edited.withDeleted([links[1].uid]);
  assert.equal(base.get(links[0].uid).identity, links[0].identity);
  assert.equal(removed.get(links[0].uid).identity, 0.4);
  assert.equal(removed.get(links[1].uid), undefined);
  assert.deepEqual(removed.get(links[2].uid), links[2]);
  assert.equal([...removed.linksForClusters(1, 0)].length, links.length - 1);
  assert.deepEqual(removed.withRestored([links[1].uid]).get(links[1].uid), links[1]);
  const snapshot = JSON.parse(JSON.stringify(removed.snapshotEdits()));
  const restored = new FactorisedMatches(fixture()).applyEdits(snapshot);
  assert.deepEqual([...restored.linksForClusters(0, 1)], [...removed.linksForClusters(0, 1)]);
  assert.throws(() => removed.applyEdits(snapshot), /edited base/);
  const missing = fixture(); missing.genes[0] = "replaced";
  assert.throws(() => new FactorisedMatches(missing).applyEdits(snapshot), /snapshot/);
  const changedScore = fixture(); changedScore.identity[0] = 0.6;
  assert.throws(() => new FactorisedMatches(changedScore).applyEdits(snapshot), /base table/);
  assert.equal(edited.sharesBase(base), true);
  assert.equal(base.isUnedited, true);
  assert.equal(edited.isUnedited, false);
  assert.throws(() => base.withUpdates([{ uid: links[0].uid, changes: { query: {} } }]), /unsupported/);
});

test("factorised restoration compares records by value rather than property order", () => {
  const base = new FactorisedMatches(fixture()), link = [...base.values()][0];
  const deleted = base.withDeleted([link.uid]);
  const reordered = { target: link.target, query: link.query, similarity: link.similarity, identity: link.identity, uid: link.uid };
  assert.deepEqual(deleted.withRestored([{ index: 0, link: reordered }]).get(link.uid), link);
  assert.throws(() => deleted.withRestored([{ index: 0, link: { ...reordered, similarity: 0 } }]), /canonical/);
});

test("factorised visibility matches existing filtering for each cluster pair", () => {
  const data = fixture();
  data.setOffsets = new Uint32Array([0, 4, 6]);
  data.setGenes = new Uint32Array([0, 1, 2, 4, 3, 5]);
  const base = new FactorisedMatches(data);
  const source = base.withUpdates([{ uid: factorisedLinkId("a", "c"), changes: { identity: 0.1 } }]);
  const geneForUid = (uid) => ({ clusterUid: data.geneClusterRanks[data.genes.indexOf(uid)] });
  for (const bestOnly of [false, true]) for (const threshold of [0, 0.75, 0.95]) {
    const options = { groupForGene: () => 0, geneForUid, bestOnly, threshold };
    const visibility = createLinkVisibility(source, options);
    for (const [a, b] of [[0, 1], [0, 2], [1, 2], [0, 1]]) {
      const links = [...source.linksForClusters(a, b)];
      const expected = new Set(filterLinks(links, options).map((link) => link.uid));
      for (const link of links) assert.equal(visibility.has(link.uid), expected.has(link.uid));
    }
    assert.equal(visibility.has("invalid"), false);
  }
});

test("chart hierarchy lookup follows analysis ranks and respects hidden genes", () => {
  const data = fixture();
  data.setOffsets = new Uint32Array([0, 4, 6]);
  data.setGenes = new Uint32Array([0, 1, 2, 4, 3, 5]);
  const source = new FactorisedMatches(data);
  const clusters = [["third", ["e", "f"]], ["first", ["a", "b"]], ["second", ["c", "d"]]]
    .map(([uid, genes]) => ({ uid, loci: [{ genes: genes.map((uid) => ({ uid })) }] }));
  const index = factorisedLinkIndex(source, clusters);
  const chartIndex = createChartIndex({ links: source, clusters });
  assert.deepEqual([...index.linksForClusters("second", "first")], [...source.linksForClusters(0, 1)]);
  assert.deepEqual(chartIndex.linksByClusterPair.get(clusterPairKey("second", "first")),
    [...source.linksForClusters(0, 1)].map((link) => link.uid));
  assert.deepEqual(chartIndex.linksByGeneId.get("a"), [...source.linksForGene("a")]);
  for (const uid of data.genes) {
    const expected = [[0, 1], [0, 2], [1, 2]].flatMap(([a, b]) => expanded(data, a, b))
      .filter((link) => link.query.uid === uid || link.target.uid === uid);
    assert.deepEqual(new Set([...index.linksForGene(uid)].map((link) => link.uid)), new Set(expected.map((link) => link.uid)));
  }
  const visible = factorisedLinkIndex(source, clusters.map((c) => ({ ...c, loci: c.loci.map((l) => ({ ...l, genes: l.genes.filter((g) => g.uid !== "c") })) })));
  assert.ok([...visible.linksForClusters("first", "second")].every((link) => link.target.uid !== "c"));
  assert.deepEqual([...visible.linksForGene("c")], []);
  assert.throws(() => factorisedLinkIndex(source, [{ uid: "bad", loci: [{ genes: [{ uid: "a" }, { uid: "c" }] }] }]), /analysis order/);
});

test("factorised cluster lookup preserves numeric IDs and separator characters", () => {
  const source = new FactorisedMatches(fixture());
  const clusters = [[1, ["a", "b"]], ["1", ["c", "d"]], ["x\0y", ["e", "f"]]]
    .map(([uid, genes], i) => ({ uid, loci: [{ uid: `l${i}`, genes: genes.map((uid) => ({ uid })) }] }));
  const index = createChartIndex({ clusters, links: source });
  assert.deepEqual(index.linksByClusterPair.get(clusterPairKey(1, "1")), [...source.linksForClusters(0, 1)].map((link) => link.uid));
  assert.deepEqual(index.linksByClusterPair.get(clusterPairKey("1", "x\0y")), [...source.linksForClusters(1, 2)].map((link) => link.uid));
});

test("gene lookup preserves expanded match and member order", () => {
  const data = fixture();
  data.setOffsets = new Uint32Array([0, 4, 6]); data.setGenes = new Uint32Array([0, 1, 2, 4, 3, 5]);
  const source = new FactorisedMatches(data);
  const all = [];
  for (let m = 0; m < data.querySet.length; m++) {
    for (let q = data.setOffsets[data.querySet[m]]; q < data.setOffsets[data.querySet[m] + 1]; q++) {
      for (let t = data.setOffsets[data.targetSet[m]]; t < data.setOffsets[data.targetSet[m] + 1]; t++) {
        const a = data.setGenes[q], b = data.setGenes[t];
        if (data.geneClusterRanks[a] < data.geneClusterRanks[b]) all.push(factorisedLinkId(data.genes[a], data.genes[b]));
      }
    }
  }
  for (const uid of data.genes) {
    const expected = all.filter((id) => { const link = source.get(id); return link.query.uid === uid || link.target.uid === uid; });
    assert.deepEqual([...source.linksForGene(uid)].map((link) => link.uid), expected);
  }
  const sorted = [...all].reverse().sort((a, b) => comparePainterOrder(source.order(a), source.order(b)));
  assert.deepEqual(sorted, all);
});

test("binary column chunks are bounded, little endian and independently owned", () => {
  const data = fixture(), source = new FactorisedMatches(data);
  const genes = source.genes; genes[0] = "changed";
  assert.equal(source.genes[0], "a");
  for (const [name, length] of Object.entries(source.columnLengths)) {
    const chunks = [...source.columnChunks(name, 9)];
    assert.ok(chunks.every((chunk) => chunk.byteLength <= 8));
    const bytes = new Uint8Array(length * 4);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    const view = new DataView(bytes.buffer);
    for (let i = 0; i < length; i++) {
      const value = name === "identity" || name === "similarity" ? view.getFloat32(i * 4, true) : view.getUint32(i * 4, true);
      assert.equal(value, data[name][i]);
    }
    if (chunks[0]) chunks[0].fill(0);
    assert.deepEqual([...source.columnChunks(name, 9)].flatMap((chunk) => [...chunk]), [...bytes]);
  }
  assert.throws(() => [...source.columnChunks("unknown")], /Unknown/);
  assert.throws(() => [...source.columnChunks("identity", 3)], /at least four/);
});

test("chart link operations and their inverses retain sparse factorised edits", () => {
  const source = new FactorisedMatches(fixture());
  const clusters = [["first", ["a", "b"]], ["second", ["c", "d"]], ["third", ["e", "f"]]]
    .map(([uid, genes]) => ({ uid, loci: [{ uid: `${uid}-locus`, genes: genes.map((uid) => ({ uid })) }] }));
  const data = { links: source, clusters, groups: [] }, index = createChartIndex(data);
  const uid = factorisedLinkId("a", "c"), pair = clusterPairKey("first", "second");
  const updated = applyChartOperations(data, index, [{ type: "links.update", ids: [uid], changes: { label: "marked" } }]);
  assert.equal(index.linkById.get(uid).label, "marked");
  assert.equal(index.linksByGeneId.get("a").find((link) => link.uid === uid).label, "marked");
  assert.ok(index.linksByClusterPair.get(pair).includes(uid));
  const deleted = applyChartOperations(data, index, [{ type: "links.delete", ids: [uid] }]);
  assert.equal(index.linkById.get(uid), undefined);
  assert.ok(!index.linksByClusterPair.get(pair).includes(uid));
  applyChartOperations(data, index, deleted.inverse);
  assert.equal(index.linkById.get(uid).label, "marked");
  applyChartOperations(data, index, updated.inverse);
  assert.equal(index.linkById.get(uid).label, undefined);
});

test("rebinding edited factorised indexes reuses the existing hierarchy", () => {
  let reads = 0;
  const source = new FactorisedMatches(fixture());
  const clusters = [["first", ["a", "b"]], ["second", ["c", "d"]], ["third", ["e", "f"]]]
    .map(([uid, genes]) => ({ uid, loci: [{ uid: `${uid}-locus`, genes: genes.map((id) => ({ get uid() { reads++; return id; } })) }] }));
  const data = { links: source, clusters, groups: [] }, index = createChartIndex(data);
  const previous = index.linksByGeneId, uid = factorisedLinkId("a", "c");
  reads = 0;
  applyChartOperations(data, index, [{ type: "links.update", ids: [uid], changes: { label: "new" } }]);
  assert.equal(reads, 0);
  assert.equal(index.linksByGeneId.get("a").find((link) => link.uid === uid).label, "new");
  assert.equal(previous.get("a").find((link) => link.uid === uid).label, undefined);
});

test("scene projects factorised links only for adjacent clusters, including after reorder", () => {
  const source = new FactorisedMatches(fixture());
  const data = normalizeChartData({ clusters: [["first", ["a", "b"]], ["second", ["c", "d"]], ["third", ["e", "f"]]]
    .map(([uid, genes]) => ({ uid, loci: [{ uid: `${uid}-locus`, start: 0, end: 100,
      genes: genes.map((uid, i) => ({ uid, start: i * 20, end: i * 20 + 10, strand: 1 })) }] })),
    links: source, groups: [{ uid: "g", genes: fixture().genes }], config: { updateGroups: false } });
  const runtime = createChartRuntime(), state = createChartState(data);
  runtime.configure({ colourBar: { domain: { minMode: "data", maxMode: "data" } } });
  runtime.setChartIndex(createChartIndex(data)); runtime.setChartState(state);
  const scene = runtime.updateScene(data);
  assert.deepEqual(runtime.scales.score.domain(), source.identityExtent(new Set(fixture().genes)));
  const ac = factorisedLinkId("a", "c"), ae = factorisedLinkId("a", "e");
  assert.equal(scene.links.get(ac).visible, true);
  assert.equal(scene.links.get(ae).visible, false);
  state.clusterOrder = ["first", "third", "second"];
  const reordered = runtime.updateScene(data, { sourceScene: scene, changes: {} });
  assert.equal(reordered.links.get(ae).visible, true);
  assert.ok(reordered.index.links.boundsById.has(ae));
  assert.equal(scene.links.get(ae).visible, false);
  state.excludedClusters.add("second");
  const subset = visibleChartData(data, state);
  assert.equal(subset.links, source);
  const subsetIndex = createChartIndex(subset);
  assert.equal(subsetIndex.linksByClusterPair.get(clusterPairKey("first", "second")), undefined);
  assert.ok(subsetIndex.linksByClusterPair.get(clusterPairKey("first", "third")).includes(ae));
});

test("data-derived score extents include sparse edits and exclude absent or deleted pairs", () => {
  const source = new FactorisedMatches(fixture());
  const ids = [...source.values()].map((link) => link.uid);
  const changed = source.withUpdates([{ uid: ids[0], changes: { identity: 0.2 } }]).withDeleted([ids[1]]);
  for (const genes of [null, new Set(["a", "c", "e"]), new Set(["a"])]) {
    const scores = [...changed.values()].filter((link) => !genes || genes.has(link.query.uid) && genes.has(link.target.uid))
      .map((link) => link.identity).filter(Number.isFinite);
    assert.deepEqual(changed.identityExtent(genes), scores.length ? [Math.min(...scores), Math.max(...scores)] : null);
  }
});

test("factorised homology groups agree with expansion after sparse deletions", () => {
  const data = fixture(); data.setOffsets = new Uint32Array([0, 4, 6]); data.setGenes = new Uint32Array([0, 1, 2, 4, 3, 5]);
  const base = new FactorisedMatches(data), all = [...base.values()];
  for (let mask = 0; mask < 256; mask++) {
    const deleted = all.filter((_, i) => mask & (1 << (i % 8))).map((link) => link.uid);
    const source = deleted.length ? base.withDeleted(deleted) : base;
    for (const available of [null, new Set(["a", "b", "c", "e"])]) {
      assert.deepEqual(createLinkGroups(source, [], available), createLinkGroups([...source.values()], [], available));
    }
  }
});

test("append transfers edits only when their directed pairs and scores survive", () => {
  const base = new FactorisedMatches(fixture()), ids = [...base.values()].map((link) => link.uid);
  const previous = base.withUpdates([{ uid: ids[0], changes: { label: "kept" } }]).withDeleted([ids[1]]);
  const data = fixture(); data.genes.push("new"); data.geneClusterRanks = new Uint32Array([0, 0, 1, 1, 2, 2, 3]);
  const appended = new FactorisedMatches(data).withEditsFrom(previous);
  assert.equal(appended.get(ids[0]).label, "kept"); assert.equal(appended.get(ids[1]), undefined);
  data.identity[0] = 0.6;
  assert.throws(() => new FactorisedMatches(data).withEditsFrom(previous), /changed or missing/);
  assert.throws(() => previous.withEditsFrom(base), /unedited base/);
});

test("mixed links share chart indexes, filtering, grouping, edits and snapshots", () => {
  const matches = new FactorisedMatches(fixture());
  const links = new CompactLinkStore({ genes: ["a", "c"], query: new Uint32Array([0, 0]), target: new Uint32Array([1, 1]),
    identity: new Float32Array([0.99, 0.8]), similarity: new Float32Array([1, 1]),
    spans: { loci: ["l0", "l1"], kinds: new Uint8Array([0, 3]), orientation: new Int8Array([0, -1]),
      queryStart: new Float64Array([0, 1]), queryEnd: new Float64Array([0, 5]),
      targetStart: new Float64Array([0, 2]), targetEnd: new Float64Array([0, 6]) } });
  const mixed = new MixedLinkStore({ matches, links });
  const clusters = [["c0", ["a", "b"]], ["c1", ["c", "d"]], ["c2", ["e", "f"]]]
    .map(([uid, genes], i) => ({ uid, loci: [{ uid: `l${i}`, genes: genes.map((uid) => ({ uid, clusterUid: `c${i}` })) }] }));
  const data = { clusters, links: mixed, groups: [] }, index = createChartIndex(data);
  const explicitIndex = createChartIndex({ ...data, links });
  let reads = 0;
  const getAt = links.getAt.bind(links);
  links.getAt = (position) => { reads++; return getAt(position); };
  const first = linkQuery(links, explicitIndex).forClusters("c0", "c1").next();
  assert.equal(first.value.uid, "link-0");
  assert.equal(reads, 1, "scoped iteration materializes only consumed links");
  delete links.getAt;
  const ids = index.linksByClusterPair.get(clusterPairKey("c0", "c1"));
  const query = linkQuery(mixed, index);
  assert.deepEqual([...query.forClusters("c1", "c0")].map(({ uid }) => uid), ids);
  assert.deepEqual([...query.forGene("a")], index.linksByGeneId.get("a"));
  assert.deepEqual([...query.forClusters("missing", "c0")], []);
  const subsetIndex = createChartIndex({ ...data, clusters: [clusters[0]] });
  assert.ok([...linkQuery(mixed, subsetIndex).forGene("a")].some(({ uid }) => uid === "link-0"));
  assert.deepEqual([...linkQuery(mixed, subsetIndex, { visible: true }).forGene("a")], []);
  assert.ok(ids.includes("link-0")); assert.ok(ids.includes("link-1"));
  const expectedGroups = createLinkGroups([...mixed.values()]);
  links.getAt = () => { throw new Error("grouping materialized an explicit link"); };
  assert.deepEqual(createLinkGroups(mixed), expectedGroups);
  delete links.getAt;
  const availableGenes = new Set(["a", "b", "c", "d", "e", "f"]), availableLoci = new Set(["l0", "l1", "l2"]);
  assert.deepEqual(mixed.identityExtent(availableGenes, availableLoci), [0.699999988079071, 1]);
  const opts = { geneForUid: (uid) => index.geneById.get(uid), locusForUid: (uid) => {
    const locus = index.locusById.get(uid); return locus && { ...locus, clusterUid: clusters.find((c) => c.loci.includes(locus)).uid };
  }, groupForGene: () => 0, bestOnly: true, threshold: 0 };
  const expected = new Set(filterLinks(ids.map((uid) => mixed.get(uid)), opts).map(({ uid }) => uid));
  const visible = createLinkVisibility(mixed, opts, mixed, index);
  for (const uid of ids) assert.equal(visible.has(uid), expected.has(uid));
  const factor = ids.find((uid) => uid.startsWith("factorised:"));
  assert.equal(mixed.withUpdates([{ uid: factor, changes: { hidden: true } }]).links, links);
  assert.equal(mixed.withUpdates([{ uid: "link-0", changes: { hidden: true } }]).matches, matches);
  assert.equal(mixed.withDeleted([factor]).links, links);
  assert.equal(mixed.withDeleted(["link-0"]).matches, matches);
  const result = applyChartOperations(data, index, [{ type: "links.delete", ids: [factor, "link-1"] }]);
  assert.equal(query.has(factor), true);
  assert.ok([...query.forClusters("c0", "c1")].some(({ uid }) => uid === factor));
  assert.equal([...linkQuery(data.links, index).forClusters("c0", "c1")].some(({ uid }) => uid === factor), false);
  assert.equal(index.linkById.has(factor), false); assert.equal(index.linkById.has("link-1"), false);
  const snapshot = data.links.snapshotEdits();
  assert.equal(mixed.applyEdits(snapshot).has("link-1"), false);
  applyChartOperations(data, index, result.inverse);
  assert.ok(index.linkById.has(factor)); assert.ok(index.linkById.has("link-1"));
});
