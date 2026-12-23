import test from "node:test";
import assert from "node:assert/strict";
import { cameraForMinimapPoint, createMinimapProjection, minimapUsesTracksOnly, minimapViewport } from "../../src/renderers/minimap.mjs";
import { createRasterMinimap } from "../../src/renderers/minimap.mjs";

function scheduledOverview() {
  const frames = [], draws = [], cancelled = [];
  const context = new Proxy({}, { get: (target, key) => target[key] ?? (() => {}) });
  const view = { minimap: { isConnected: true, getContext: () => context },
    surface: { getBoundingClientRect: () => ({ width: 500, height: 300 }) }, camera: { x: 0, y: 0, k: 1 },
    config: { plot: { minimap: { show: true, width: 200, height: 100, showLinks: false } },
      cluster: { spacing: 50 }, locus: { trackBar: { stroke: 1 } }, tree: { show: true } }, scales: {} };
  const scene = { clusters: new Map([["a", {}], ["b", {}]]), bounds: { minX: 0, maxX: 200, minY: 0, maxY: 100 } };
  const measured = { minX: -300, maxX: 200, minY: -50, maxY: 200 };
  const minimap = createRasterMinimap({ getView: () => view, measureBounds: () => measured,
    render: (frame) => draws.push(frame), requestFrame: (frame) => frames.push(frame),
    cancelFrame: (id) => cancelled.push(id), createCanvas: () => ({}), beginMotion() {}, endMotion() {} });
  return { minimap, view, scene, measured, frames, draws, cancelled };
}

test("minimap draws a complete overview with tree bounds and optional links", () => {
  const f = scheduledOverview();
  f.view.tree = { root: "root" };
  f.minimap.schedule(f.scene); f.frames[0]();
  const draw = f.draws[0];
  assert.equal(draw.tree, f.view.tree);
  assert.equal(draw.scene.figureBounds, f.measured);
  assert.equal(f.scene.figureBounds, undefined, "tree measurements do not mutate the scene");
  assert.equal(draw.scales, f.view.scales);
  assert.equal(draw.fullScene, true);
  assert.equal(draw.treeTrackAnchor, false);
  assert.ok(draw.layers.includes("genes"));
  for (const layer of ["links", "linkLabels", "geneLabels", "chrome"]) assert.ok(!draw.layers.includes(layer));
  f.view.config.plot.minimap.showLinks = true;
  f.minimap.schedule(f.scene); f.frames[1]();
  for (const layer of ["links", "linkLabels"]) assert.ok(f.draws[1].layers.includes(layer));
});

test("subpixel minimap rows use visible tracks without changing figure styling", () => {
  const f = scheduledOverview();
  f.scene.bounds.maxY = 100000;
  const original = structuredClone(f.view.config);
  f.minimap.schedule(f.scene); f.frames[0]();
  const draw = f.draws[0];
  assert.ok(!draw.layers.includes("genes"));
  assert.ok(draw.config.locus.trackBar.stroke > original.locus.trackBar.stroke);
  assert.ok(draw.trackOpacity > 0 && draw.trackOpacity <= 1);
  assert.deepEqual(f.view.config, original);
  f.view.config.plot.minimap.showLinks = true;
  f.minimap.schedule(f.scene); f.frames[1]();
  assert.ok(f.draws[1].layers.includes("genes"));
});

test("cancelled minimap frames cannot replace a newer overview or revive a cleared one", () => {
  const f = scheduledOverview();
  f.minimap.schedule(f.scene);
  f.view.config = { ...f.view.config, plot: { minimap: { ...f.view.config.plot.minimap, width: 300 } } };
  f.minimap.schedule(f.scene);
  assert.equal(f.cancelled.length, 1);
  f.frames[0](); assert.equal(f.draws.length, 0);
  f.frames[1](); assert.equal(f.draws.length, 1);
  assert.equal(f.draws[0].dimensions.width, 300);
  f.minimap.schedule(f.scene); f.minimap.clear(); f.frames[2]();
  assert.equal(f.draws.length, 1);
  assert.equal(f.minimap.paint(), null);
  f.minimap.schedule(f.scene); f.view.minimap.isConnected = false; f.frames[3]();
  assert.equal(f.draws.length, 1);
});

test("raster minimap retains an overview and maps pointer movement to the shared camera", async () => {
  let frame = null;
  const calls = [];
  const context = new Proxy({}, {
    get(target, property) {
      if (property in target) return target[property];
      return (...args) => calls.push([property, ...args]);
    },
    set(target, property, value) {
      target[property] = value;
      return true;
    },
  });
  const overview = {
    width: 0,
    height: 0,
    isConnected: true,
    getContext: () => context,
    getBoundingClientRect: () => ({ left: 10, top: 20, width: 100, height: 80 }),
  };
  const surface = {
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 300 }),
  };
  const scene = {
    clusters: new Map(),
    bounds: { minX: 0, maxX: 200, minY: 0, maxY: 100 },
    figureBounds: { minX: -20, maxX: 220, minY: 0, maxY: 120 },
  };
  let rendered = null;
  const moved = [], cursors = [];
  let started = 0, ended = 0;
  const view = { minimap: overview, surface, camera: { x: 0, y: 0, k: 1 },
    config: { plot: { minimap: { show: true, width: 100, height: 80 } }, cluster: { spacing: 40 } },
    zoom: { transform(selection, camera) { assert.equal(selection.node(), surface); moved.push(camera); } } };
  const minimap = createRasterMinimap({
    getView: () => view,
    beginMotion: () => { started++; }, endMotion: () => { ended++; },
    render: (value) => { rendered = value; },
    requestFrame: (callback) => {
      frame = callback;
      return 1;
    },
    cancelFrame: () => {
      frame = null;
    },
    createCanvas: () => ({ width: 0, height: 0 }),
  });
  minimap.schedule(scene);
  assert.ok(frame, "overview drawing is deferred to an animation frame");
  frame();
  assert.equal(rendered.scene, scene);
  assert.equal(rendered.dimensions.width, 100);
  assert.ok(calls.some(([name]) => name === "drawImage"));
  assert.equal(minimap.paint().width, 100);

  const camera = minimap.cameraForPointer({
    event: { clientX: 60, clientY: 60 },
    minimap: overview,
    surface,
    camera: { x: 0, y: 0, k: 1 },
  });
  assert.ok(Math.abs(camera.x - 100) < 1e-9);
  assert.equal(camera.y, 90);
  assert.equal(camera.k, 1);

  const handlers = new Map();
  const selection = {
    node: () => pointer,
    on(name, handler) {
      handlers.set(name, handler);
      return this;
    },
  };
  const pointer = {
    getBoundingClientRect: overview.getBoundingClientRect,
    captured: false,
    style: { setProperty(_name, value) { cursors.push(value); } },
    setPointerCapture() { this.captured = true; },
    hasPointerCapture() { return this.captured; },
    releasePointerCapture() { this.captured = false; },
  };
  minimap.bind(selection);
  const pointerEvent = {
    button: 0,
    pointerId: 1,
    clientX: 60,
    clientY: 60,
    preventDefault() {},
  };
  handlers.get("pointerdown.minimap").call(pointer, pointerEvent);
  const down = handlers.get("pointerdown.minimap");
  minimap.bind(selection);
  assert.equal(handlers.get("pointerdown.minimap"), down);
  view.config = { ...view.config, plot: { minimap: { show: true, width: 200, height: 80 } } };
  minimap.schedule(scene);
  frame();
  handlers.get("pointermove.minimap").call(pointer, pointerEvent);
  handlers.get("pointerup.minimap pointercancel.minimap").call(pointer, pointerEvent);
  assert.equal(started, 1);
  assert.equal(ended, 1);
  assert.equal(moved.length, 2, "rebinding preserves an active gesture");
  assert.notDeepEqual(moved[0], moved[1], "pointer handling uses the current overview projection");
  assert.deepEqual(cursors, ["grabbing", "grab"]);
  minimap.clear();
  assert.equal(handlers.get(".minimap"), null);
});

test("minimap uses a track overview only for subpixel rows without links", () => {
  const scene = {};
  assert.equal(minimapUsesTracksOnly(scene, { showLinks: false }, { scaleY: 0.01 }, 40), true);
  assert.equal(minimapUsesTracksOnly(scene, { showLinks: false }, { scaleY: 0.0125 }, 40), false);
  assert.equal(minimapUsesTracksOnly(scene, { showLinks: true }, { scaleY: 0.01 }, 40), false);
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
