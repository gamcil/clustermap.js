import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { collapseSliderScale, collapseHeightAtPosition, collapseSliderPosition } from "../../src/tree/collapseScale.mjs";
import { treeCladesBelowHeight } from "../../src/tree/model.mjs";

test("collapse slider uses a continuous logarithmic scale with reachable endpoints", () => {
  const tree = { root: "r", distance: { kind: "mergeHeight" }, nodes: [
    { uid: "r", children: ["a", "b"] }, { uid: "a", cluster: "a", branchLength: 2 }, { uid: "b", cluster: "b", branchLength: 2 },
  ] };
  const scale = collapseSliderScale(tree, "logarithmic");
  assert.equal(collapseHeightAtPosition(scale, 0), 0);
  assert.ok(collapseHeightAtPosition(scale, 1000) > 2);
  assert.equal(scale.min, 1);
  const middle = collapseHeightAtPosition(scale, 500);
  assert.ok(middle > scale.min && middle < scale.max);
  assert.equal(collapseSliderPosition(scale, middle), 500);
  const zero = structuredClone(tree); zero.nodes[1].branchLength = zero.nodes[2].branchLength = 0;
  assert.ok(collapseHeightAtPosition(collapseSliderScale(zero), 1000) > 0);
  delete tree.distance;
  assert.equal(collapseSliderScale(tree), null);
});

test("scale starts near the first positive merge without snapping to nodes", () => {
  const tree = { root: "r", distance: { kind: "mergeHeight" }, nodes: [
    { uid: "r", children: ["pair", "c"] }, { uid: "pair", children: ["a", "b"], branchLength: 8 },
    { uid: "a", cluster: "a", branchLength: 2 }, { uid: "b", cluster: "b", branchLength: 2 },
    { uid: "c", cluster: "c", branchLength: 10 },
  ] };
  const scale = collapseSliderScale(tree, "logarithmic");
  assert.equal(scale.min, 1);
  assert.ok(collapseSliderPosition(scale, 2) <= 501);
  assert.notEqual(collapseHeightAtPosition(scale, 500), 2);
  assert.notEqual(collapseHeightAtPosition(scale, 500), 10);
});

test("an isolated low merge does not push the middle of the tree to the slider end", () => {
  const tree = { root: "r", distance: { kind: "mergeHeight" }, nodes: [
    { uid: "r", children: ["upper", "d"] },
    { uid: "upper", children: ["lower", "c"], branchLength: 2 },
    { uid: "lower", children: ["a", "b"], branchLength: 7.999 },
    { uid: "a", cluster: "a", branchLength: 0.001 }, { uid: "b", cluster: "b", branchLength: 0.001 },
    { uid: "c", cluster: "c", branchLength: 8 }, { uid: "d", cluster: "d", branchLength: 10 },
  ] };
  const scale = collapseSliderScale(tree, "logarithmic");
  assert.equal(collapseSliderPosition(scale, 8), 501);
  assert.ok(collapseHeightAtPosition(scale, 500) < 8);
});

test("linear and merge-distribution scales expose distinct continuous cuts", async () => {
  const { clusteringDendrogram: tree } = JSON.parse(await readFile(new URL("../../fixtures/clinker-project-heatmap.json", import.meta.url), "utf8"));
  const linear = collapseSliderScale(tree, "linear"), merges = collapseSliderScale(tree, "merges");
  assert.deepEqual(collapseSliderScale(tree), linear);
  assert.ok(Math.abs(collapseHeightAtPosition(linear, 500) / linear.max - 0.5) < 1e-12);
  for (const scale of [linear, merges]) {
    assert.equal(collapseHeightAtPosition(scale, 0), 0);
    assert.ok(collapseHeightAtPosition(scale, 1000) > 3);
    for (const position of [1, 100, 250, 500, 750, 999, 1000]) {
      assert.ok(Math.abs(collapseSliderPosition(scale, collapseHeightAtPosition(scale, position)) - position) <= 1);
    }
  }
  const count = (scale) => treeCladesBelowHeight(tree, collapseHeightAtPosition(scale, 500)).length;
  assert.notEqual(count(linear), count(merges));
});
