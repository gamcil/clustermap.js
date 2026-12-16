import test from "node:test";
import assert from "node:assert/strict";
import { collapseSliderScale, collapseHeightAtPosition, collapseSliderPosition } from "../../src/tree/collapseScale.mjs";

test("collapse slider uses a continuous logarithmic scale with reachable endpoints", () => {
  const tree = { root: "r", distance: { kind: "mergeHeight" }, nodes: [
    { uid: "r", children: ["a", "b"] }, { uid: "a", cluster: "a", branchLength: 2 }, { uid: "b", cluster: "b", branchLength: 2 },
  ] };
  const scale = collapseSliderScale(tree);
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
  const scale = collapseSliderScale(tree);
  assert.equal(scale.min, 1);
  assert.ok(collapseSliderPosition(scale, 2) < 350);
  assert.notEqual(collapseHeightAtPosition(scale, 500), 2);
  assert.notEqual(collapseHeightAtPosition(scale, 500), 10);
});
