import test from "node:test";
import assert from "node:assert/strict";

test("the optional editor entry can be imported outside a browser", async () => {
  const editor = await import("../../src/editor.js");
  const core = await import("../../src/index.js");
  assert.equal(editor.ClusterMap, core.ClusterMap);
  assert.equal(editor.CompactLinkStore, core.CompactLinkStore);
  assert.equal(typeof editor.mountPlotSelectionToolbar, "function");
});
