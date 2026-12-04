import test from "node:test";
import assert from "node:assert/strict";
import { createLargeTestingData } from "../../fixtures/synthetic.mjs";
import { normalizeChartData } from "../../src/data/normalize.mjs";
import { createChartIndex } from "../../src/data/index.mjs";
import { createChartRuntime } from "../../src/chart/runtime.js";
import { cameraForMinimapPoint, createMinimapProjection, minimapUsesTracksOnly, minimapViewport } from "../../src/renderers/minimap.mjs";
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
  assert.equal(minimapUsesTracksOnly(partial, { showLinks: false }, { scaleY: 0.01 }, 40), true);
  assert.equal(minimapUsesTracksOnly(partial, { showLinks: false }, { scaleY: 0.0125 }, 40), false);
  assert.equal(minimapUsesTracksOnly(partial, { showLinks: true }, { scaleY: 0.01 }, 40), false);
  assert.equal(minimapUsesTracksOnly(full, { showLinks: false }, { scaleY: 0.01 }, 40), false);
});


test("a stretched minimap maps the viewport and pointer independently on each axis", () => {
  const projection = createMinimapProjection({
    bounds: { minX: 100, maxX: 300, minY: -1000, maxY: 9000 }, width: 220, height: 160,
  });
  assert.deepEqual(projection.frame, { x: 4, y: 4, width: 212, height: 152 });
  const camera = { x: -150, y: -4000, k: 1 };
  const viewport = { width: 100, height: 1000 };
  const visible = minimapViewport(projection, camera, viewport);
  assert.ok(Math.abs(visible.x - 57) < 1e-9);
  assert.ok(Math.abs(visible.y - 80) < 1e-9);
  assert.ok(Math.abs(visible.width - 106) < 1e-9);
  assert.ok(Math.abs(visible.height - 15.2) < 1e-9);
  const centered = cameraForMinimapPoint(projection, { x: 110, y: 87.6 }, viewport, camera);
  assert.ok(Math.abs(centered.x - camera.x) < 1e-9);
  assert.ok(Math.abs(centered.y - camera.y) < 1e-9);
  assert.equal(centered.k, camera.k);
});
