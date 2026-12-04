import test from "node:test";
import assert from "node:assert/strict";
import { createLargeTestingData } from "../../fixtures/synthetic.mjs";
import { normalizeChartData } from "../../src/data/normalize.mjs";
import { createChartIndex } from "../../src/data/index.mjs";
import { createChartRuntime } from "../../src/chart/runtime.js";
import { minimapUsesTracksOnly } from "../../src/renderers/minimap.mjs";
import { createChartState, setClusterOffset } from "../../src/chart/state.mjs";

test("offscreen row edits stay lightweight and later match a complete scene", () => {
  const data = normalizeChartData(createLargeTestingData({ clusterCount: 30, genesPerCluster: 5 }));
  const state = createChartState(data);
  const runtime = createChartRuntime();
  runtime.setChartIndex(createChartIndex(data));
  runtime.setChartState(state);
  const scene = runtime.updateScene(data, { initialVisibleClusters: new Set(data.clusters.slice(0, 2).map(c => c.uid)) });
  const rows = data.clusters.slice(15, 17);
  for (const [index, row] of rows.entries()) setClusterOffset(state, row.uid, index ? -60 : 140);
  const moved = runtime.updateScene(data, { sourceScene: scene, changes: { clusters: rows.map(row => row.uid) } });
  assert.equal(moved.genes.size, scene.genes.size);
  assert.equal(moved.ensureRows(rows.map(row => row.uid)), 2);
  const complete = runtime.updateScene(data);
  for (const row of rows) for (const locus of row.loci) for (const gene of locus.genes) {
    assert.deepEqual(moved.genes.get(gene.uid).polygon, complete.genes.get(gene.uid).polygon);
  }
  for (const uid of moved.index.links.boundsById.keys()) {
    assert.deepEqual(moved.links.get(uid).anchors, complete.links.get(uid).anchors);
  }
});


test("minimap uses a track overview only for subpixel rows without links", () => {
  const partial = { ensureRows() {} }, full = {};
  assert.equal(minimapUsesTracksOnly(partial, { showLinks: false }, { scale: 0.01 }, 40), true);
  assert.equal(minimapUsesTracksOnly(partial, { showLinks: false }, { scale: 0.0125 }, 40), false);
  assert.equal(minimapUsesTracksOnly(partial, { showLinks: true }, { scale: 0.01 }, 40), false);
  assert.equal(minimapUsesTracksOnly(full, { showLinks: false }, { scale: 0.01 }, 40), false);
});
