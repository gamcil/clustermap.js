import test from "node:test";
import assert from "node:assert/strict";

test("the optional editor entry can be imported outside a browser", async () => {
  const editor = await import("../../src/editor.js");
  const core = await import("../../src/index.js");
  assert.equal(editor.ClusterMap, core.ClusterMap);
  assert.equal(editor.CompactLinkStore, core.CompactLinkStore);
  assert.equal(editor.FactorisedMatches, core.FactorisedMatches);
  assert.equal(editor.MixedLinkStore, core.MixedLinkStore);
  assert.equal(typeof editor.mountPlotSelectionToolbar, "function");
});

test("controls-only source and package entries preserve the legacy toolbar export", async () => {
  const controls = await import("../../src/editor-controls.js");
  const editor = await import("../../src/editor.js");
  assert.deepEqual(Object.keys(controls), ["mountPlotSelectionToolbar"]);
  assert.equal(controls.mountPlotSelectionToolbar, editor.mountPlotSelectionToolbar);
  const published = await import("clinker/editor/controls");
  const legacy = await import("clinker/editor");
  const core = await import("clinker");
  assert.deepEqual(Object.keys(published), ["mountPlotSelectionToolbar"]);
  assert.equal(published.mountPlotSelectionToolbar, legacy.mountPlotSelectionToolbar);
  for (const name of Object.keys(core)) assert.equal(legacy[name], core[name]);
});

test("published controls have no transitive core module dependency", async () => {
  const { readFile } = await import("node:fs/promises");
  const seen = new Set();
  const visit = async (url) => {
    if (seen.has(url.href)) return;
    seen.add(url.href);
    assert.notEqual(url.pathname.split("/").at(-1), "clustermap.mjs");
    const code = await readFile(url, "utf8");
    for (const [, reference] of code.matchAll(/(?:\bfrom\s*|\bimport\s*(?:\(\s*)?)["']([^"']+)["']/g)) {
      if (reference.startsWith(".")) await visit(new URL(reference, url));
    }
  };
  await visit(new URL("../../dist/editor-controls.mjs", import.meta.url));
});
