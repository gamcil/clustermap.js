import test from "node:test";
import assert from "node:assert/strict";
import { collapseSliderScale, collapseHeightAtPosition, collapseSliderPosition } from "../../src/tree/collapseScale.mjs";

test("collapse slider maps height linearly, including expanded and fully collapsed endpoints", () => {
  const tree = { root: "r", distance: { kind: "mergeHeight" }, nodes: [
    { uid: "r", children: ["a", "b"] }, { uid: "a", cluster: "a", branchLength: 2 }, { uid: "b", cluster: "b", branchLength: 2 },
  ] };
  const scale = collapseSliderScale(tree);
  assert.equal(collapseHeightAtPosition(scale, 0), 0);
  assert.ok(collapseHeightAtPosition(scale, 1000) > 2);
  for (const position of [1, 100, 250, 500, 750, 1000]) {
    const height = collapseHeightAtPosition(scale, position);
    assert.ok(Math.abs(height / scale.max - position / 1000) < 1e-12);
    assert.equal(collapseSliderPosition(scale, height), position);
  }
  const zero = structuredClone(tree); zero.nodes[1].branchLength = zero.nodes[2].branchLength = 0;
  assert.ok(collapseHeightAtPosition(collapseSliderScale(zero), 1) > 0);
  assert.throws(() => collapseSliderScale(tree, "merges"), /linear/);
  delete tree.distance;
  assert.equal(collapseSliderScale(tree), null);
});
