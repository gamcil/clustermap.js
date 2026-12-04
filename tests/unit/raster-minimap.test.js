import test from "node:test";
import assert from "node:assert/strict";
import { cameraForMinimapPoint, createMinimapProjection, minimapUsesTracksOnly, minimapViewport } from "../../src/renderers/minimap.mjs";

test("raster minimap retains an overview and maps pointer movement to the shared camera", async () => {
  const { createRasterMinimap } = await import("../../src/renderers/minimap.mjs");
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
    bounds: { minX: 0, maxX: 200, minY: 0, maxY: 100 },
    figureBounds: { minX: -20, maxX: 220, minY: 0, maxY: 120 },
  };
  const minimap = createRasterMinimap({
    requestFrame: (callback) => {
      frame = callback;
      return 1;
    },
    cancelFrame: () => {
      frame = null;
    },
    createCanvas: () => ({ width: 0, height: 0 }),
  });
  let rendered = null;
  let painted = 0;
  minimap.scheduleBase({
    scene,
    minimap: overview,
    options: { width: 100, height: 80 },
    renderBase: (value) => {
      rendered = value;
    },
    onPaint: () => {
      painted += 1;
    },
  });
  assert.ok(frame, "overview drawing is deferred to an animation frame");
  frame();
  assert.equal(rendered.scene, scene);
  assert.equal(rendered.projection.width, 100);
  assert.equal(painted, 1);

  const result = minimap.paint({
    minimap: overview,
    surface,
    camera: { x: 0, y: 0, k: 1 },
    pixelRatio: 1,
  });
  assert.equal(result.width, 100);
  assert.ok(calls.some(([name]) => name === "drawImage"));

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
    setPointerCapture() { this.captured = true; },
    hasPointerCapture() { return this.captured; },
    releasePointerCapture() { this.captured = false; },
  };
  const moved = [];
  const cursors = [];
  let started = 0;
  let ended = 0;
  const bindings = {
    getSurface: () => surface,
    getCamera: () => ({ x: 0, y: 0, k: 1 }),
    moveCamera: (value) => moved.push(value),
    beginMotion: () => { started += 1; },
    endMotion: () => { ended += 1; },
    setCursor: (_surface, cursor) => cursors.push(cursor),
  };
  minimap.bind(selection, bindings);
  const pointerEvent = {
    button: 0,
    pointerId: 1,
    clientX: 60,
    clientY: 60,
    preventDefault() {},
  };
  handlers.get("pointerdown.minimap").call(pointer, pointerEvent);
  const down = handlers.get("pointerdown.minimap");
  minimap.bind(selection, bindings);
  assert.equal(handlers.get("pointerdown.minimap"), down);
  minimap.scheduleBase({ scene, minimap: overview, options: { width: 200, height: 80 },
    renderBase: () => {}, onPaint: () => {} });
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
