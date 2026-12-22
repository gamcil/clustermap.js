import test from "node:test";
import assert from "node:assert/strict";
import { createChartModel } from "../../src/chart/model.mjs";
import { normalizeChartData } from "../../src/data/normalize.mjs";

const data = (uid) => normalizeChartData({ clusters: [{ uid, loci: [] }], links: [], groups: [], config: { updateGroups: false } });

test("gesture history belongs to the installed figure and can be cancelled", () => {
  const model = createChartModel();
  const first = model.prepare(data("a")); model.install(first);
  model.beginInteraction(first.state);
  first.state.clusterOffsets.set("a", 10);
  const change = model.finishInteraction(first.state);
  assert.equal(change.kind, "state");
  assert.deepEqual(change.redo.clusterOffsets, [["a", 10]]);
  assert.equal(model.finishInteraction(first.state), null);
  model.beginInteraction(first.state);
  model.cancelInteraction();
  first.state.clusterOffsets.set("a", 20);
  assert.equal(model.finishInteraction(first.state), null);
  model.beginInteraction(first.state);
  const replacement = model.prepare(data("b")); model.install(replacement);
  assert.equal(model.finishInteraction(replacement.state), null);
});
