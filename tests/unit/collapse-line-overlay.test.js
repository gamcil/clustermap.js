import test from "node:test";
import assert from "node:assert/strict";
import { createCollapseLineOverlay } from "../../src/tree/collapseLineOverlay.mjs";

function fixture() {
  const calls = [];
  const context = { save() {}, restore() {}, measureText: (text) => ({ width: text.length * 8 }) };
  for (const name of ["setTransform", "clearRect", "translate", "scale", "setLineDash", "beginPath", "moveTo", "lineTo", "stroke", "fillText"]) {
    context[name] = (...args) => calls.push([name, ...args]);
  }
  const host = () => ({ children: [], ownerDocument: { createElement: () => ({ style: {}, width: 0, height: 0,
    getContext: () => context, remove() { this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1); this.parentNode = null; } }) },
    appendChild(node) { this.children.push(node); node.parentNode = this; },
    getBoundingClientRect: () => ({ left: 10, top: 20 }) });
  const scene = { clusters: new Map(["a", "b"].map((uid, i) => [uid, {
    source: { uid, name: uid }, x: 260, y: i * 100, info: { x: 0, locusText: uid },
  }])) };
  const frame = { host: host(), surface: { getBoundingClientRect: () => ({ left: 30, top: 50, width: 400, height: 200 }) },
    scene, tree: { root: "root", distance: { kind: "mergeHeight" }, nodes: [
      { uid: "root", children: ["a", "b"] }, { uid: "a", cluster: "a", branchLength: 1 }, { uid: "b", cluster: "b", branchLength: 1 },
    ] }, config: { tree: { show: true, width: 160 }, plot: { fontFamily: "sans-serif" },
      gene: { shape: { tipHeight: 5, bodyHeight: 10 } }, cluster: { nameFontSize: 12, lociFontSize: 10 } },
    cut: { height: 0.5 }, camera: { x: 12, y: 24, k: 2 }, refresh: true, pixelRatio: 2 };
  return { overlay: createCollapseLineOverlay(), frame, host, calls };
}

test("collapse guide follows the raster surface, pixel ratio and camera", () => {
  const { overlay, frame, calls } = fixture();
  overlay.paint(frame);
  assert.equal(frame.host.children.length, 1);
  assert.deepEqual(overlay.canvas.style, { left: "20px", top: "30px", width: "400px", height: "200px" });
  assert.equal(overlay.canvas.width, 800); assert.equal(overlay.canvas.height, 400);
  assert.ok(calls.some(([name, x, y]) => name === "translate" && x === 12 && y === 24));
  assert.ok(calls.some(([name]) => name === "stroke"));
  assert.ok(calls.some(([name]) => name === "fillText"));
  calls.length = 0;
  overlay.paint({ ...frame, cut: { height: 0.5, showLine: false }, refresh: false });
  assert.ok(calls.some(([name]) => name === "clearRect"));
  assert.ok(!calls.some(([name]) => name === "stroke"));
  calls.length = 0;
  overlay.paint({ ...frame, cut: { height: 2 }, refresh: false });
  assert.ok(!calls.some(([name]) => name === "stroke"));
  overlay.paint({ ...frame, cut: { height: 2 }, preview: true, refresh: false });
  assert.ok(calls.some(([name]) => name === "stroke"));
});

test("collapse guide cache survives camera paints and is discarded with its surface", () => {
  const { overlay, frame, host, calls } = fixture();
  overlay.paint(frame);
  const first = overlay.canvas;
  calls.length = 0;
  overlay.paint({ ...frame, tree: null, refresh: false });
  assert.ok(calls.some(([name]) => name === "stroke"));
  overlay.paint({ ...frame, surface: null });
  assert.equal(overlay.canvas, null); assert.equal(frame.host.children.length, 0);
  calls.length = 0;
  const nextHost = host();
  overlay.paint({ ...frame, host: nextHost, refresh: false });
  assert.notEqual(overlay.canvas, first);
  assert.ok(!calls.some(([name]) => name === "stroke"));
  overlay.paint({ ...frame, host: nextHost });
  assert.ok(calls.some(([name]) => name === "stroke"));
  const replacement = host();
  calls.length = 0;
  overlay.paint({ ...frame, host: replacement, refresh: false });
  assert.equal(nextHost.children.length, 0);
  assert.equal(replacement.children.length, 1);
  assert.ok(!calls.some(([name]) => name === "stroke"));
  overlay.clear(); overlay.clear();
  assert.equal(replacement.children.length, 0);
});
