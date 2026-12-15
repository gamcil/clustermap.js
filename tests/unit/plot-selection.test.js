import { dataSnapshot } from "../helpers/data-snapshot.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { normalizeChartData, validateTree } from "../../src/data/normalize.mjs";
import { createChartIndex } from "../../src/data/index.mjs";
import { visibleChartData, visibleTree } from "../../src/data/visibility.mjs";

test("row exclusion filters span links by locus and preserves the source", () => {
  const data = { clusters: [{ uid: "a", loci: [{ uid: "la", genes: [{ uid: "ga" }] }] },
    { uid: "b", loci: [{ uid: "lb", genes: [{ uid: "gb" }] }] },
    { uid: "c", loci: [{ uid: "lc", genes: [{ uid: "gc" }] }] }], groups: [], links: [
      { uid: "ab", query: { kind: "span", locusId: "la", start: 0, end: 2 }, target: { kind: "gene", geneId: "gb" } },
      { uid: "ac", query: { kind: "span", locusId: "la", start: 0, end: 2 }, target: { kind: "span", locusId: "lc", start: 0, end: 2 } },
    ] };
  const view = visibleChartData(data, { excludedClusters: new Set(["c"]), excludedLoci: new Set() });
  assert.deepEqual(view.links.map(({ uid }) => uid), ["ab"]);
  assert.equal(data.links.length, 2);
});
import { createChartState } from "../../src/chart/state.mjs";
import { setTreeClusterOrder, validateTreePresentation } from "../../src/tree/model.mjs";
import { clusterDisplayName } from "../../src/scene/clusterLabels.mjs";
import { serializeChartState, chartStateFromSnapshot } from "../../src/chart/snapshot.mjs";
import { createChartRuntime } from "../../src/chart/runtime.js";
import { plotSelectionOptions } from "../../src/interaction/controller.mjs";
import { RowSelection } from "../../src/editor/shared/selection.mjs";

const fixture = async () => normalizeChartData(JSON.parse(await readFile(new URL("../../fixtures/heatmap.json", import.meta.url), "utf8")));

test("tree pruning collapses unary chains, preserves distances and leaves the source intact", async () => {
  const data = await fixture();
  data.tree.presentation = { subtrees: { x: { branch: { colour: "#abcdef" } } } };
  const before = dataSnapshot(data), aliases = new Map();
  const clusters = data.clusters.filter((cluster) => cluster.uid !== "a");
  const tree = visibleTree(data.tree, new Set(clusters.map((cluster) => cluster.uid)), aliases);
  assert.equal(tree.nodes.some((node) => node.uid === "x"), false);
  assert.equal(tree.nodes.find((node) => node.uid === "b").branchLength, 7);
  assert.equal(aliases.get("x"), "b");
  assert.equal(tree.presentation.nodes.b.branch.colour, "#abcdef");
  validateTree(tree, clusters);
  const last = visibleTree(data.tree, new Set(["e"]));
  assert.equal(last.root, "e");
  assert.equal(last.nodes.length, 1);
  assert.equal(last.nodes[0].branchLength, undefined);
  assert.equal(last.nodes[0].support, undefined);
  validateTree(last, data.clusters.filter((cluster) => cluster.uid === "e"));
  assert.equal(visibleTree(data.tree, new Set()), null);
  assert.deepEqual(dataSnapshot(data), before);
});

test("tree pruning retains collapse on surviving clades and drops it on leaves", async () => {
  const data = await fixture();
  data.tree.presentation = { subtrees: { root: { collapsed: true }, x: { collapsed: true } } };
  const ids = new Set(data.clusters.map(({ uid }) => uid));
  const all = visibleTree(data.tree, ids);
  assert.equal(all.presentation.subtrees.x.collapsed, true);
  ids.delete("a");
  const pruned = visibleTree(data.tree, ids);
  assert.equal(pruned.presentation.subtrees.root.collapsed, true);
  assert.equal(pruned.presentation.subtrees.b, undefined);
  validateTree(pruned, data.clusters.filter(({ uid }) => ids.has(uid)));
  assert.equal(data.tree.presentation.subtrees.x.collapsed, true);
});

test("plot exclusions filter contents, links, keys and clade markers without deleting source data", async () => {
  const data = await fixture();
  data.links = [{ uid: "ab", query: { uid: "gene-a" }, target: { uid: "gene-b" }, identity: 1 }];
  data.annotationPanels.push({ uid: "clades", type: "groups", groups: [{ uid: "ab", nodeUid: "x" }] });
  const before = structuredClone(data);
  const state = createChartState(data, { excludedClusters: ["a"], excludedLoci: ["locus-c"] });
  const view = visibleChartData(data, state);
  assert.deepEqual(view.clusters.map((cluster) => cluster.uid), ["b", "d", "e"]);
  assert.equal(view.links.length, 0);
  for (const panel of view.annotationPanels.filter((panel) => panel.values)) {
    assert.equal(Object.hasOwn(panel.values, "a"), false);
    assert.equal(Object.hasOwn(panel.values, "c"), false);
  }
  assert.equal(view.annotationPanels.find((panel) => panel.uid === "clades").groups[0].nodeUid, "b");
  assert.equal(view.groups.some((group) => group.genes.includes("gene-a") || group.genes.includes("gene-c")), false);
  validateTree(view.tree, view.clusters);
  assert.deepEqual(dataSnapshot(data), before);
  assert.equal(visibleChartData(data, createChartState(data)), data);
});

test("exclusion snapshots retain hidden locus edits and allow compatible tree reorder", async () => {
  const data = await fixture();
  const state = createChartState(data, { excludedClusters: ["a"], excludedLoci: ["locus-c", "missing"] });
  state.loci.get("locus-a").end = 5000;
  state.loci.get("locus-a").flipped = true;
  const order = setTreeClusterOrder(data.tree, ["d", "b", "e"], { partial: true });
  state.clusterOrder = order;
  const snapshot = serializeChartState(state, data);
  const restored = chartStateFromSnapshot(data, JSON.parse(JSON.stringify(snapshot)));
  assert.deepEqual(serializeChartState(restored, data), snapshot);
  assert.equal(restored.loci.get("locus-a").end, 5000);
  assert.equal(restored.excludedLoci.has("missing"), false);
  const view = visibleChartData(data, restored);
  validateTree(view.tree, view.clusters);
  assert.deepEqual(restored.clusterOrder.filter((uid) => view.clusters.some((cluster) => cluster.uid === uid)), ["d", "b", "e"]);
  assert.throws(() => setTreeClusterOrder(data.tree, ["b", "d", "e"]), /contiguous/);
});

test("parent-row ranges select member genes and keep the original range anchor", () => {
  const selection = new RowSelection();
  const members = new Map([["a", [1, 2]], ["b", [3]], ["c", [4, 5]], ["d", [6]]]);
  const options = { orderedIds: [...members.keys()], idsFor: (key) => members.get(key) };
  selection.select("b", true, options);
  selection.select("c", true, { ...options, range: true });
  selection.select("d", true, { ...options, range: true });
  assert.deepEqual([...selection], [3, 4, 5, 6]);
  selection.select("c", false, { ...options, range: true });
  assert.deepEqual([...selection], [6]);
});

test("plot modifier keys distinguish single toggles from explicit ranges", () => {
  for (const modifiers of [{ shiftKey: true }, { ctrlKey: true }, { metaKey: true }]) {
    assert.deepEqual(plotSelectionOptions(modifiers), { range: false, subtract: false });
  }
  for (const modifiers of [{ shiftKey: true, ctrlKey: true }, { shiftKey: true, metaKey: true }]) {
    assert.deepEqual(plotSelectionOptions(modifiers), { range: true, subtract: false });
  }
  assert.deepEqual(plotSelectionOptions({ shiftKey: true, altKey: true }), { range: true, subtract: true });
});

test("selection pruning validates parent anchors separately from member gene IDs", () => {
  const selection = new RowSelection();
  const members = new Map([["cluster:a", [1]], ["cluster:b", [2]], ["cluster:c", [3]]]);
  const options = { orderedIds: [...members.keys()], idsFor: (key) => members.get(key) };
  selection.select("cluster:a", true, options);
  selection.prune([1, 2, 3], members.keys());
  selection.select("cluster:c", true, { ...options, range: true });
  assert.deepEqual([...selection], [1, 2, 3]);
  selection.prune([2, 3], ["cluster:b", "cluster:c"]);
  selection.select("cluster:c", false, { ...options, range: true });
  assert.deepEqual([...selection], [2]);
});

test("shared highlight and hit geometry fits tight row gaps, including scene patches", async () => {
  const data = await fixture(), state = createChartState(data), runtime = createChartRuntime();
  runtime.setChartIndex(createChartIndex(data)); runtime.setChartState(state);
  const height = runtime.renderConfig.gene.shape.tipHeight * 2 + runtime.renderConfig.gene.shape.bodyHeight;
  for (const spacing of [40, 10, 4, 0]) {
    runtime.configure({ cluster: { spacing } });
    const scene = runtime.updateScene(data), loci = [...scene.loci.values()].sort((a, b) => a.y - b.y);
    const padding = Math.min(10, spacing / 4);
    assert.equal(loci[0].hover.y, -padding);
    assert.equal(loci[0].hover.height, height + padding * 2);
    for (let i = 1; i < loci.length; i++) {
      assert.ok(loci[i - 1].y + loci[i - 1].hover.y + loci[i - 1].hover.height <= loci[i].y + loci[i].hover.y);
    }
    state.loci.get("locus-a").end -= 1;
    const patched = runtime.updateScene(data, { sourceScene: scene, changes: { loci: ["locus-a"] }, synchronize: false });
    assert.equal(patched.loci.get("locus-a").hover.height, height + padding * 2);
  }
});

test("tree row collapse preserves source data, nested choices and a usable representative", async () => {
  const data = await fixture();
  data.tree.presentation = { subtrees: { x: { rowsCollapsed: true, rowRepresentative: "b" } } };
  const original = dataSnapshot(data);
  const view = visibleChartData(data, createChartState(data));
  assert.deepEqual(view.clusters.map((c) => c.uid), ["b", "c", "d", "e"]);
  assert.equal(view.clusters[0].name, "Example B");
  assert.equal(clusterDisplayName(view.clusters[0]), "Example B (2 regions)");
  assert.deepEqual(view.tree.nodes.find((n) => n.uid === "x").children, ["b"]);
  validateTree(view.tree, view.clusters);
  assert.deepEqual(dataSnapshot(data), original);
  const excluded = visibleChartData(data, createChartState(data, { excludedClusters: ["b"] }));
  assert.equal(excluded.clusters[0].uid, "a");
  assert.equal(clusterDisplayName(excluded.clusters[0]), "Example A");
  data.tree.presentation.subtrees.root = { rowsCollapsed: true, rowRepresentative: "e" };
  const outer = visibleChartData(data, createChartState(data));
  assert.deepEqual(outer.clusters.map((c) => c.uid), ["e"]);
  assert.equal(clusterDisplayName(outer.clusters[0]), "Example E (5 regions)");
  delete data.tree.presentation.subtrees.root;
  assert.deepEqual(visibleChartData(data, createChartState(data)).clusters.map((c) => c.uid), ["b", "c", "d", "e"]);
});

test("minimum genes filters before collapse and preserves manual exclusions", async () => {
  const data = await fixture();
  data.tree.presentation = { subtrees: { x: { rowsCollapsed: true, rowRepresentative: "b" } } };
  const b = data.clusters.find((cluster) => cluster.uid === "b");
  b.loci.forEach((locus) => { locus.genes = []; });
  const state = createChartState(data, { minimumGenes: 1, excludedClusters: ["c"] });
  const view = visibleChartData(data, state);
  assert.ok(view.clusters.some((cluster) => cluster.uid === "a"));
  assert.ok(!view.clusters.some((cluster) => cluster.uid === "b" || cluster.uid === "c"));
  state.minimumGenes = 0;
  const restored = visibleChartData(data, state);
  assert.ok(restored.clusters.some((cluster) => cluster.uid === "b"));
  assert.ok(!restored.clusters.some((cluster) => cluster.uid === "c"));
});

test("row collapse settings validate the representative against the subtree", async () => {
  const data = await fixture();
  data.tree.presentation = { subtrees: { x: { rowsCollapsed: true, rowRepresentative: "e" } } };
  assert.throws(() => validateTreePresentation(data.tree), /descendant cluster/);
  data.tree.presentation.subtrees.x.rowRepresentative = "a";
  assert.doesNotThrow(() => validateTreePresentation(data.tree));
});


test("reordering collapsed rows does not reorder hidden members", async () => {
  const data = await fixture();
  const before = [...data.tree.nodes.find((node) => node.uid === "x").children];
  const order = setTreeClusterOrder(data.tree, ["b", "c", "d", "e"], { partial: true, lockedSubtrees: new Set(["x"]) });
  assert.deepEqual(data.tree.nodes.find((node) => node.uid === "x").children, before);
  assert.deepEqual(order.filter((uid) => ["b", "c", "d", "e"].includes(uid)), ["b", "c", "d", "e"]);
});
