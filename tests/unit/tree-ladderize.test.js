import test from "node:test";
import assert from "node:assert/strict";
import { normalizeChartData } from "../../src/data/normalize.mjs";
import { createChartIndex } from "../../src/data/index.mjs";
import { applyChartOperations } from "../../src/data/operations.mjs";
import { treeClusterOrder } from "../../src/tree/model.mjs";

function fixture() {
  return normalizeChartData({ clusters: ["a", "b", "c", "d", "e", "f"].map((uid) => ({ uid, loci: [] })), links: [], groups: [], tree: {
    root: "root", nodes: [
      { uid: "root", children: ["big", "f", "small"] },
      { uid: "big", children: ["pair", "c"] }, { uid: "pair", children: ["b", "a"] },
      { uid: "small", children: ["e", "d"] },
      ...["a", "b", "c", "d", "e", "f"].map((uid) => ({ uid, cluster: uid, branchLength: 1 })),
    ], presentation: { subtrees: { big: { rowsCollapsed: true } } },
  } });
}
const children = (tree, uid) => tree.nodes.find((node) => node.uid === uid).children;

test("ladderize sorts every clade by tip count, preserves ties, and has an exact inverse", () => {
  const data = fixture(), original = structuredClone(data.tree), index = createChartIndex(data);
  const result = applyChartOperations(data, index, [{ type: "tree.ladderize", direction: "ascending" }]);
  assert.deepEqual(children(data.tree, "root"), ["f", "small", "big"]);
  assert.deepEqual(children(data.tree, "big"), ["c", "pair"]);
  assert.deepEqual(children(data.tree, "pair"), ["b", "a"]);
  assert.deepEqual(data.tree.presentation, original.presentation);
  assert.deepEqual(treeClusterOrder(data.tree), ["f", "e", "d", "c", "b", "a"]);
  applyChartOperations(data, index, result.inverse);
  assert.deepEqual(data.tree, original);
  applyChartOperations(data, index, [{ type: "tree.ladderize", direction: "descending" }]);
  assert.deepEqual(children(data.tree, "root"), ["big", "small", "f"]);
});

test("subtree ladderization leaves other branches alone and rejects invalid edits atomically", () => {
  const data = fixture(), index = createChartIndex(data);
  applyChartOperations(data, index, [{ type: "tree.ladderize", nodeId: "big", direction: "ascending" }]);
  assert.deepEqual(children(data.tree, "root"), ["big", "f", "small"]);
  assert.deepEqual(children(data.tree, "big"), ["c", "pair"]);
  const before = structuredClone(data.tree);
  for (const operation of [
    { type: "tree.ladderize", nodeId: "missing", direction: "ascending" },
    { type: "tree.ladderize", nodeId: "a", direction: "ascending" },
    { type: "tree.ladderize", direction: "sideways" },
  ]) assert.throws(() => applyChartOperations(data, index, [operation]), /ladderization/);
  assert.deepEqual(data.tree, before);
});
