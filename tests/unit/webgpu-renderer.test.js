import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createWebGpuRenderer } from "../../src/renderers/webgpu.js";
import { normalizeChartData } from "../../src/data/normalize.mjs";
import { createChartIndex } from "../../src/data/index.mjs";
import { createChartRuntime } from "../../src/chart/runtime.js";
import { createClusterDragPreview, createLocusOffsetsPreview, createLocusFlipPreview, createLocusFlipTransition, createLocusTrimPreview,
  locusFlipTransitionFrame, linkGeometryForPreview, interpolateScene } from "../../src/scene/preview.mjs";
import { createLargeTestingData } from "../../fixtures/synthetic.mjs";
import { annotationOffsetForPreview, annotationPanelsForFrame } from "../../src/annotations/model.mjs";
import { applyChartOperations } from "../../src/data/operations.mjs";
import { createChartState, setClusterOffset, setLocusOffset, setPreviewClusterOrder,
  commitPreviewClusterOrder, flipLocus, trimLocusToGeneBounds } from "../../src/chart/state.mjs";
import { projectSceneEndpoint } from "../../src/links/layout.mjs";

// Exercise retained geometry without requiring a platform GPU adapter. This
// checks buffer contents/lifetimes; browser tests cover native initialization.
async function gpuHarness(t, options, limits) {
  const buffers = [], writes = [], draws = [], textures = [], pipelines = [], passes = [];
  let bindings, pipeline, vertexBuffer;
  const pass = {
    setPipeline(value) { pipeline = value; }, setBindGroup() {},
    setVertexBuffer(_slot, value) { vertexBuffer = value; },
    draw(...args) { draws.push({ entryPoint: pipeline.vertex.entryPoint, buffer: vertexBuffer, args }); },
    end() {},
  };
  const device = {
    limits,
    createShaderModule: () => ({ getCompilationInfo: async () => ({ messages: [] }) }),
    createBindGroupLayout: () => ({}), createPipelineLayout: () => ({}),
    createRenderPipeline: (descriptor) => { pipelines.push(descriptor); return descriptor; },
    createBindGroup: (descriptor) => { bindings = descriptor.entries; return {}; },
    createTexture: (descriptor) => { const texture = { descriptor, destroyed: false, createView: () => ({}), destroy() { this.destroyed = true; } }; textures.push(texture); return texture; },
    createCommandEncoder: () => ({ beginRenderPass: (descriptor) => { passes.push(descriptor); return pass; }, finish: () => ({}) }),
    createBuffer: ({ size, usage }) => {
      const buffer = { size, usage, data: new Uint8Array(size), destroyed: false, destroy() { this.destroyed = true; } };
      buffers.push(buffer); return buffer;
    },
    queue: {
      submit() {},
      writeBuffer(buffer, offset, source, start = 0, length = source.byteLength) {
        const bytes = source instanceof ArrayBuffer ? new Uint8Array(source, start, length)
          : new Uint8Array(source.buffer, source.byteOffset + start, length);
        buffer.data.set(bytes, offset); writes.push(buffer);
      },
    },
    destroy() {},
  };
  const globals = {
    navigator: { gpu: { requestAdapter: async () => ({ requestDevice: async () => device }), getPreferredCanvasFormat: () => "bgra8unorm" } },
    GPUShaderStage: { VERTEX: 1 }, GPUTextureUsage: { RENDER_ATTACHMENT: 16 },
    GPUBufferUsage: { COPY_DST: 8, VERTEX: 32, UNIFORM: 64, STORAGE: 128 },
  };
  for (const [key, value] of Object.entries(globals)) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; });
  }
  const events = new EventTarget();
  device.addEventListener = events.addEventListener.bind(events);
  device.removeEventListener = events.removeEventListener.bind(events);
  let loseDevice;
  device.lost = new Promise((resolve) => { loseDevice = resolve; });
  const context = { configure() {}, unconfigure() { this.unconfigured = true; }, getCurrentTexture: () => ({ createView: () => ({}) }) };
  const renderer = await createWebGpuRenderer({ width: 0, height: 0, getContext: () => context }, options);
  t.after(() => renderer.destroy());
  return { renderer, buffers, writes, draws, textures, pipelines, passes, context, events, loseDevice, getBindings: () => bindings };
}

test("WebGPU receives the same edge inset used by retained link geometry", async (t) => {
  const gpu = await gpuHarness(t);
  const data = normalizeChartData(createLargeTestingData({ clusterCount: 2, genesPerCluster: 2 }));
  const runtime = createChartRuntime();
  runtime.configure({ link: { anchor: "edge", padding: 4 } });
  runtime.setChartIndex(createChartIndex(data)); runtime.setChartState(createChartState(data));
  const scene = runtime.updateScene(data);
  gpu.renderer.render({ nextScene: scene, scales: runtime.scales, config: runtime.renderConfig,
    camera: { x: 0, y: 0, k: 1 }, width: 800, height: 400, pixelRatio: 1 });
  const uniform = gpu.buffers.find((buffer) => buffer.usage & GPUBufferUsage.UNIFORM);
  assert.ok(uniform);
  const values = new Float32Array(uniform.data.buffer);
  assert.equal(values[11], 15);
});

test("WebGPU antialiases all geometry and replaces the multisample target on resize", async (t) => {
  const gpu = await gpuHarness(t);
  const data = normalizeChartData(createLargeTestingData({ clusterCount: 2, genesPerCluster: 2 }));
  const runtime = createChartRuntime();
  runtime.setChartIndex(createChartIndex(data)); runtime.setChartState(createChartState(data));
  const scene = runtime.updateScene(data);
  const frame = { nextScene: scene, scales: runtime.scales, config: runtime.renderConfig,
    camera: { x: 0, y: 0, k: 1 }, width: 800, height: 400, pixelRatio: 1 };
  gpu.renderer.render(frame);
  assert.ok(gpu.pipelines.every((pipeline) => pipeline.multisample.count === 4));
  assert.deepEqual(gpu.textures[0].descriptor.size, [800, 400]);
  assert.equal(gpu.textures[0].descriptor.sampleCount, 4);
  assert.ok(gpu.passes[0].colorAttachments[0].resolveTarget);
  gpu.renderer.render(frame);
  assert.equal(gpu.textures.length, 1);
  gpu.renderer.render({ ...frame, width: 500, pixelRatio: 2 });
  assert.equal(gpu.textures.length, 2);
  assert.equal(gpu.textures[0].destroyed, true);
  assert.deepEqual(gpu.textures[1].descriptor.size, [1000, 800]);
  gpu.renderer.destroy();
  assert.equal(gpu.textures[1].destroyed, true);
});

test("WebGPU stores span endpoints and respects alignment orientation", async (t) => {
  const { renderer, getBindings } = await gpuHarness(t);
  const raw = createLargeTestingData({ clusterCount: 2, genesPerCluster: 3 });
  raw.links = [];
  const data = normalizeChartData(raw), [a, b] = data.clusters.map((cluster) => cluster.loci[0]);
  const link = { uid: "span", query: { kind: "span", locusId: a.uid, start: a.bio.start + 10, end: a.bio.start + 50 },
    target: { kind: "span", locusId: b.uid, start: b.bio.start + 20, end: b.bio.start + 70 }, orientation: -1, identity: 0.9 };
  data.links = [link];
  const runtime = createChartRuntime();
  runtime.configure({ link: { groupColour: true } });
  runtime.setChartIndex(createChartIndex(data)); runtime.setChartState(createChartState(data));
  const scene = runtime.updateScene(data);
  assert.equal(scene.links.get("span").visible, true);
  renderer.render({ nextScene: scene, scales: runtime.scales, config: runtime.renderConfig,
    camera: { x: 0, y: 0, k: 1 }, width: 800, height: 400, pixelRatio: 1 });
  const values = new Float32Array(getBindings().find((entry) => entry.binding === 2).resource.buffer.data.buffer);
  const query = projectSceneEndpoint(link.query, scene).anchors, target = projectSceneEndpoint(link.target, scene).anchors;
  assert.ok(Math.abs(values[0] - query[0]) < 1e-4);
  assert.ok(Math.abs(values[1] - query[1]) < 1e-4);
  assert.ok(Math.abs(values[4] - target[1]) < 1e-4);
  assert.ok(Math.abs(values[5] - target[0]) < 1e-4);
});

test("WebGPU draws compact links for each line and ribbon style", async (t) => {
  const gpu = await gpuHarness(t);
  const data = normalizeChartData(createLargeTestingData({ clusterCount: 2, genesPerCluster: 2 }));
  const runtime = createChartRuntime();
  runtime.setChartIndex(createChartIndex(data)); runtime.setChartState(createChartState(data));
  const scene = runtime.updateScene(data);
  for (const [asLine, straight, fillVertices, edgeVertices] of [
    [false, false, 60, 132], [false, true, 6, 24], [true, false, 0, 60], [true, true, 0, 6],
  ]) {
    gpu.draws.length = 0;
    const config = { ...runtime.renderConfig, link: { ...runtime.renderConfig.link, asLine, straight } };
    gpu.renderer.render({ nextScene: scene, scales: runtime.scales, config,
      camera: { x: 0, y: 0, k: 1 }, width: 1000, height: 500, pixelRatio: 1 });
    assert.equal(gpu.draws.find(({ entryPoint }) => entryPoint === "linkFillVertex")?.args[0] || 0, fillVertices);
    assert.equal(gpu.draws.find(({ entryPoint }) => entryPoint === "linkEdgeVertex")?.args[0], edgeVertices);
  }
});

test("WebGPU rejects oversized link storage before creating an invalid buffer", async (t) => {
  const { renderer, buffers } = await gpuHarness(t, undefined,
    { maxStorageBufferBindingSize: 64, maxBufferSize: 1000000 });
  const data = normalizeChartData(createLargeTestingData({ clusterCount: 3, genesPerCluster: 2 }));
  const runtime = createChartRuntime();
  runtime.setChartIndex(createChartIndex(data));
  runtime.setChartState(createChartState(data));
  const scene = runtime.updateScene(data);
  assert.throws(() => renderer.render({ nextScene: scene, scales: runtime.scales, config: runtime.renderConfig,
    camera: { x: 0, y: 0, k: 1 }, width: 800, height: 400, pixelRatio: 1 }),
  /link records buffer requires 256 bytes, exceeding maxStorageBufferBindingSize 64/);
  assert.equal(buffers.some((buffer) => (buffer.usage & GPUBufferUsage.STORAGE) && buffer.size > 64), false);
});

test("WebGPU splits vertex geometry at device limits while preserving draws and updates", async (t) => {
  const standard = await gpuHarness(t), limited = await gpuHarness(t, undefined,
    { maxBufferSize: 2048, maxStorageBufferBindingSize: 4096 });
  const data = normalizeChartData(createLargeTestingData({ clusterCount: 4, genesPerCluster: 4 }));
  const runtime = createChartRuntime(), state = createChartState(data);
  runtime.setChartIndex(createChartIndex(data)); runtime.setChartState(state);
  const scene = runtime.updateScene(data), options = { nextScene: scene, scales: runtime.scales, config: runtime.renderConfig,
    camera: { x: 0, y: 0, k: 1 }, width: 2000, height: 1000, pixelRatio: 1 };
  const totals = (draws) => draws.reduce((result, draw) => {
    result[draw.entryPoint] = (result[draw.entryPoint] || 0) + draw.args[0] * (draw.args[1] ?? 1);
    return result;
  }, {});
  standard.renderer.render(options); limited.renderer.render(options);
  assert.deepEqual(totals(limited.draws), totals(standard.draws));
  const vertices = limited.buffers.filter((buffer) => buffer.usage & GPUBufferUsage.VERTEX);
  assert.ok(vertices.length > 5, "large geometry spans multiple buffers");
  assert.ok(vertices.every((buffer) => buffer.size <= 2048));
  standard.draws.length = limited.draws.length = 0;
  const cropped = { ...options, width: 100, height: 25 };
  standard.renderer.render(cropped); limited.renderer.render(cropped);
  assert.deepEqual(totals(limited.draws), totals(standard.draws), "culled ranges cross buffers correctly");
  const locus = data.clusters[0].loci[0];
  const preview = createLocusOffsetsPreview(scene, new Map([[locus.uid, scene.loci.get(locus.uid).localX + 10]]),
    { alignLabels: runtime.renderConfig.cluster.alignLabels });
  standard.draws.length = limited.draws.length = 0;
  standard.renderer.render({ ...options, preview }); limited.renderer.render({ ...options, preview });
  assert.deepEqual(totals(limited.draws), totals(standard.draws));
  standard.renderer.render(options); limited.renderer.render(options);
  const display = scene.loci.get(locus.uid);
  const trim = createLocusTrimPreview(scene, locus.uid, { start: display.state.start + 5, end: display.state.end },
    { localXFor: (uid) => scene.loci.get(uid).localX, scaleX: runtime.scales.x, alignLabels: false });
  const linkBuffer = standard.getBindings().find((entry) => entry.binding === 2).resource.buffer;
  const beforeTrim = linkBuffer.data.slice();
  standard.draws.length = limited.draws.length = 0;
  standard.renderer.render({ ...options, preview: trim }); limited.renderer.render({ ...options, preview: trim });
  assert.deepEqual(totals(limited.draws), totals(standard.draws), "trim updates work across buffer boundaries");
  assert.ok(standard.draws.some(({ entryPoint }) => entryPoint === "linkFillVertex"), "trim uses compact link records");
  const indexBuffer = standard.getBindings().find((entry) => entry.binding === 3).resource.buffer;
  standard.writes.length = 0;
  const nextTrim = createLocusTrimPreview(scene, locus.uid, { start: display.state.start + 10, end: display.state.end },
    { localXFor: (uid) => scene.loci.get(uid).localX, scaleX: runtime.scales.x, alignLabels: false });
  standard.renderer.render({ ...options, preview: nextTrim });
  assert.ok(!standard.writes.includes(indexBuffer), "subsequent trim frames reuse the link index");
  standard.renderer.render(options); limited.renderer.render(options);
  assert.deepEqual(linkBuffer.data, beforeTrim, "ending the trim restores retained link records");
});

test("WebGPU trim hides and restores compact link records", async (t) => {
  const gpu = await gpuHarness(t);
  const data = normalizeChartData(createLargeTestingData({ clusterCount: 2, genesPerCluster: 2 }));
  const runtime = createChartRuntime();
  runtime.setChartIndex(createChartIndex(data)); runtime.setChartState(createChartState(data));
  const scene = runtime.updateScene(data), options = { nextScene: scene, scales: runtime.scales, config: runtime.renderConfig,
    camera: { x: 0, y: 0, k: 1 }, width: 1000, height: 500, pixelRatio: 1 };
  gpu.renderer.render(options);
  const buffer = gpu.getBindings().find((entry) => entry.binding === 2).resource.buffer;
  const original = buffer.data.slice();
  const locus = data.clusters[0].loci[0], display = scene.loci.get(locus.uid);
  const preview = createLocusTrimPreview(scene, locus.uid, { start: 701, end: display.state.end },
    { localXFor: (uid) => scene.loci.get(uid).localX, scaleX: runtime.scales.x, alignLabels: false });
  gpu.renderer.render({ ...options, preview });
  const values = new Float32Array(buffer.data.buffer);
  assert.equal([values[11], values[27]].filter((alpha) => alpha > 0).length, 1);
  gpu.renderer.render(options);
  assert.deepEqual(buffer.data, original);
});

test("WebGPU builds nonadjacent link records only for row previews", async (t) => {
  const { renderer, getBindings, draws } = await gpuHarness(t);
  const data = normalizeChartData({ clusters: ["a", "b", "c"].map((uid) => ({ uid,
    loci: [{ uid: `l-${uid}`, start: 0, end: 100,
      genes: [{ uid: `g-${uid}`, start: 10, end: 20, strand: 1 }] }] })),
    links: [{ uid: "allowed", query: { uid: "g-a" }, target: { uid: "g-c" }, identity: 0.9 },
      { uid: "hidden", query: { uid: "g-a" }, target: { uid: "g-b" }, identity: 0.9, hidden: true },
      { uid: "low", query: { uid: "g-a" }, target: { uid: "g-b" }, identity: 0.1 }],
    groups: [{ uid: "group", genes: ["g-a", "g-b", "g-c"] }], config: { updateGroups: false } });
  const runtime = createChartRuntime(), state = createChartState(data);
  runtime.setChartIndex(createChartIndex(data)); runtime.setChartState(state);
  runtime.configure({ link: { threshold: 0.3, bestOnly: false } });
  let scene = runtime.updateScene(data);
  assert.equal(scene.links.get("allowed").allowed, true);
  assert.equal(scene.links.get("allowed").visible, false);
  assert.equal(scene.links.get("hidden").allowed, false);
  assert.equal(scene.links.get("low").allowed, false);
  renderer.render({ nextScene: scene, scales: runtime.scales, config: runtime.renderConfig,
    camera: { x: 0, y: 0, k: 1 }, width: 800, height: 400, pixelRatio: 1 });
  assert.equal(getBindings().find((entry) => entry.binding === 2).resource.buffer.size, 64,
    "the empty base uses only the minimum storage allocation");
  const drag = () => createClusterDragPreview(scene, { clusterUid: "c", position: scene.clusters.get("b").y,
    order: ["a", "c", "b"], rows: runtime.scales.y.range() });
  renderer.render({ nextScene: scene, preview: drag(), scales: runtime.scales, config: runtime.renderConfig,
    camera: { x: 0, y: 0, k: 1 }, width: 800, height: 400, pixelRatio: 1 });
  const beforeX = new Float32Array(getBindings().find((entry) => entry.binding === 2).resource.buffer.data.buffer)[0];
  const previous = scene;
  setLocusOffset(state, "l-a", 25);
  scene = runtime.updateScene(data, { sourceScene: previous, changes: { loci: ["l-a"] } });
  assert.equal(scene.changes.links.has("allowed"), false, "nonadjacent links do not need scene geometry");
  assert.equal(renderer.adoptScene(scene, previous, { scales: runtime.scales, config: runtime.renderConfig }), true);
  draws.length = 0;
  const preview = drag();
  renderer.render({ nextScene: scene, preview, scales: runtime.scales, config: runtime.renderConfig,
    camera: { x: 0, y: 0, k: 1 }, width: 800, height: 400, pixelRatio: 1 });
  assert.equal(draws.find((draw) => draw.entryPoint === "linkFillVertex")?.args[1], 1);
  assert.notEqual(new Float32Array(getBindings().find((entry) => entry.binding === 2).resource.buffer.data.buffer)[0], beforeX,
    "preview records use the latest edited gene positions");
});

test("WebGPU draws annotation grids behind cells, culls them and updates row positions", async (t) => {
  const { renderer, draws } = await gpuHarness(t);
  const data = normalizeChartData({ clusters: ["a", "b", "c"].map((uid) => ({ uid, name: uid,
    loci: [{ uid: `l-${uid}`, start: 0, end: 100, genes: [{ uid: `g-${uid}`, start: 10, end: 20, strand: 1 }] }] })),
    links: [], groups: [], annotationPanels: [{ uid: "bar", type: "bar", title: "", columns: ["Value"],
      values: { a: [1], b: [2], c: [3] }, scale: { domain: [0, 4] }, showKey: false, showColumnLabels: false,
      showYAxisLine: true, showXGridLines: true }] });
  const runtime = createChartRuntime(), state = createChartState(data);
  runtime.configure({ annotations: { enabled: true } }); runtime.setChartIndex(createChartIndex(data)); runtime.setChartState(state);
  let scene = runtime.updateScene(data);
  const render = (camera = { x: 2000, y: 2000, k: 1 }, width = 10000, height = 10000) => {
    draws.length = 0;
    renderer.render({ nextScene: scene, scales: runtime.scales, config: runtime.renderConfig, camera, width, height, pixelRatio: 1 });
    return draws.filter((draw) => draw.entryPoint === "rectangleVertex");
  };
  const full = render();
  assert.deepEqual(full.map((draw) => draw.args[1]), [5, 6, 1]);
  assert.equal(full[0].buffer, full[2].buffer); assert.notEqual(full[0].buffer, full[1].buffer);
  assert.equal(new Float32Array(full[0].buffer.data.buffer)[7], 0.25);
  const panel = annotationPanelsForFrame(scene)[0];
  const partial = render({ x: -(panel.x + 60), y: -panel.rows[1].y + 0.5, k: 1 }, 1, 1);
  assert.deepEqual(partial.map((draw) => draw.args[1]), [1, 2]);
  assert.equal(partial[0].args[3], 2, "the visible grid uses its original key-buffer offset");
  state.clusterOrder = ["c", "a", "b"]; scene = runtime.updateScene(data);
  const moved = render(), frame = annotationPanelsForFrame(scene)[0];
  const records = new Float32Array(moved[0].buffer.data.buffer);
  frame.rects.filter((rect) => rect.kind === "x-grid").forEach((rect) => assert.equal(records[rect.keyIndex * 9 + 1], rect.y));
  const spaced = { ...data, annotationPanels: [{ ...data.annotationPanels[0], tickStep: 2 }] };
  runtime.setChartIndex(createChartIndex(spaced)); scene = runtime.updateScene(spaced);
  assert.deepEqual(render().map((draw) => draw.args[1]), [3, 6, 1]);
});

test("WebGPU retains biological geometry and positions annotations during row animation", async (t) => {
  const { renderer, draws, writes, getBindings } = await gpuHarness(t);
  const ids = ["a", "b", "c"];
  const data = normalizeChartData({ clusters: ids.map((uid) => ({ uid, name: uid,
    loci: [{ uid: `l-${uid}`, start: 0, end: 100, genes: [{ uid: `g-${uid}`, start: 10, end: 20, strand: 1 }] }] })),
    links: [{ uid: "ab", query: { uid: "g-a" }, target: { uid: "g-b" }, identity: 0.9 }],
    groups: [{ uid: "group", genes: ids.map((uid) => `g-${uid}`) }], config: { updateGroups: false },
    annotationPanels: [{ uid: "bar", type: "bar", title: "", columns: ["Value"],
      values: { a: [1], b: [2], c: [3] }, scale: { domain: [0, 4] }, showKey: false,
      showColumnLabels: false, showYAxisLine: true, showXGridLines: true }] });
  const runtime = createChartRuntime(), state = createChartState(data);
  runtime.configure({ annotations: { enabled: true } });
  runtime.setChartIndex(createChartIndex(data)); runtime.setChartState(state);
  const before = runtime.updateScene(data);
  state.clusterOrder = ["c", "a", "b"];
  setClusterOffset(state, "a", 25.125);
  const after = runtime.updateScene(data, { sourceScene: before });
  const options = { scales: runtime.scales, config: runtime.renderConfig,
    camera: { x: 2000, y: 2000, k: 1 }, width: 10000, height: 10000, pixelRatio: 1 };
  renderer.render({ ...options, nextScene: before });
  const biological = new Set(draws.filter((draw) => ["vertexMain", "strokeVertex"].includes(draw.entryPoint)).map((draw) => draw.buffer));
  for (const progress of [0.25, 0.5, 0.75]) {
    const frame = interpolateScene(before, after, progress);
    draws.length = writes.length = 0;
    renderer.render({ ...options, nextScene: frame });
    assert.ok(!writes.some((buffer) => biological.has(buffer)), "biological geometry remains on the GPU");
    const rectangleDraws = draws.filter((draw) => draw.entryPoint === "rectangleVertex");
    const cells = rectangleDraws.find((draw) => draw.args[1] === 6);
    assert.ok(cells);
    const records = new Float32Array(cells.buffer.data.buffer);
    const offsets = new Float32Array(getBindings().find((entry) => entry.binding === 1).resource.buffer.data.buffer);
    const panel = frame.annotationPanels[0]; let i = 0;
    for (const row of panel.rows) for (const cell of row.cells) for (const rect of cell.rects) {
      const slot = records[i * 9 + 8];
      assert.ok(Math.abs(records[i * 9] - (panel.x + rect.x)) < 1e-4);
      assert.ok(Math.abs(records[i * 9 + 1] + offsets[slot * 2 + 1] -
        (frame.clusters.get(row.uid).y + panel.rowOffset + rect.y)) < 1e-4);
      i++;
    }
    const decorations = annotationPanelsForFrame(frame)[0].rects;
    const keyRecords = new Float32Array(rectangleDraws[0].buffer.data.buffer);
    for (const rect of decorations.filter((item) => item.kind === "x-grid")) {
      assert.ok(Math.abs(keyRecords[rect.keyIndex * 9 + 1] - rect.y) < 1e-4);
      assert.ok(Math.abs(keyRecords[rect.keyIndex * 9 + 3] - rect.height) < 1e-4);
    }
  }
  writes.length = 0;
  assert.equal(renderer.adoptScene(after, before, options), true);
  renderer.render({ ...options, nextScene: after });
  assert.ok(!writes.some((buffer) => biological.has(buffer)), "completion retains biological geometry");
});

test("tree presentation edits do not allocate or upload biological GPU geometry", async (t) => {
  const { renderer, buffers, writes } = await gpuHarness(t);
  const data = normalizeChartData(JSON.parse(await readFile(new URL("../../fixtures/heatmap.json", import.meta.url), "utf8")));
  const runtime = createChartRuntime(), index = createChartIndex(data);
  runtime.configure({ annotations: { enabled: false } });
  runtime.setChartIndex(index); runtime.setChartState(createChartState(data));
  let scene = runtime.updateScene(data);
  const render = () => renderer.render({ nextScene: scene, scales: runtime.scales, config: runtime.renderConfig,
    camera: { x: 0, y: 0, k: 1 }, width: 800, height: 400, pixelRatio: 1 });
  render();
  const count = buffers.length;
  applyChartOperations(data, index, [{ type: "tree.presentation.update", scope: "subtree", ids: ["x"], changes: { collapsed: true } }]);
  scene = runtime.updateScene(data, { sourceScene: scene, changes: { presentationOnly: true } });
  writes.length = 0;
  render();
  assert.equal(buffers.length, count);
  assert.equal(writes.filter((buffer) => buffer.usage & GPUBufferUsage.VERTEX).length, 0);
  runtime.configure({ cluster: { labelAlignment: "left" } });
  scene = runtime.updateScene(data, { sourceScene: scene, changes: { presentationOnly: true, clusterLabels: true } });
  writes.length = 0;
  render();
  assert.equal(buffers.length, count, "label alignment retains GPU geometry buffers");
  assert.equal(writes.filter((buffer) => buffer.usage & GPUBufferUsage.VERTEX).length, 0);
});

test("WebGPU reports device errors and releases its canvas on teardown", async (t) => {
  const errors = [];
  const { renderer, context, events, loseDevice } = await gpuHarness(t, { onError: (error) => errors.push(error) });
  const event = new Event("uncapturederror", { cancelable: true });
  event.error = new Error("validation failure");
  events.dispatchEvent(event);
  assert.deepEqual(errors, [event.error]);
  assert.equal(event.defaultPrevented, true);
  loseDevice({ reason: "unknown", message: "adapter lost" });
  await Promise.resolve();
  assert.match(errors[1].message, /adapter lost/);
  renderer.destroy();
  assert.equal(context.unconfigured, true);
  events.dispatchEvent(event);
  assert.equal(errors.length, 2);
});

test("WebGPU hides links without hiding genes and releases emptied geometry", async (t) => {
  const { renderer, buffers, draws } = await gpuHarness(t);
  const data = normalizeChartData(createLargeTestingData({ clusterCount: 3, genesPerCluster: 3 }));
  const runtime = createChartRuntime();
  runtime.setChartIndex(createChartIndex(data)); runtime.setChartState(createChartState(data));
  let scene = runtime.updateScene(data);
  const options = { scales: runtime.scales, config: runtime.renderConfig };
  const render = () => renderer.render({ nextScene: scene, ...options,
    camera: { x: 0, y: 0, k: 1 }, width: 1500, height: 400, pixelRatio: 1 });
  render();
  const fills = draws.filter((draw) => draw.entryPoint === "vertexMain");
  assert.equal(fills.length, 1, "genes use vertex geometry");
  assert.ok(draws.some(({ entryPoint }) => entryPoint === "linkFillVertex"), "links use compact records");
  const geneBuffer = fills[0].buffer;
  options.config = { ...options.config, link: { ...options.config.link, show: false } };
  draws.length = 0;
  render();
  assert.equal(draws.some((draw) => draw.entryPoint === "linkFillVertex"), false);
  assert.equal(draws.some((draw) => draw.buffer === geneBuffer), true);
  options.config = { ...options.config, link: { ...options.config.link, show: true } };
  draws.length = 0;
  render();
  assert.equal(draws.some((draw) => draw.entryPoint === "linkFillVertex"), true);
  const oldGeometry = buffers.filter((buffer) => buffer.usage & GPUBufferUsage.VERTEX);
  // Replacing the scene with empty collections must release every old vertex buffer.
  scene = { ...scene, genes: new Map(), links: new Map(), loci: new Map(), clusters: new Map() };
  render();
  assert.ok(oldGeometry.every((buffer) => buffer.destroyed));
});

test("WebGPU animates multiple flipped loci using retained geometry", async (t) => {
  const { renderer, buffers, writes, getBindings } = await gpuHarness(t);
  const raw = createLargeTestingData({ clusterCount: 3, genesPerCluster: 3 });
  for (const cluster of raw.clusters) for (const locus of cluster.loci) for (const gene of locus.genes) {
    if (gene.strand === 0) gene.strand = 1;
  }
  raw.annotationPanels = [{ uid: "bar", type: "bar", columns: ["Value"],
    values: Object.fromEntries(raw.clusters.map((cluster, index) => [cluster.uid, [index + 1]])),
    scale: { domain: [0, 4] }, showKey: false }];
  const data = normalizeChartData(raw);
  const state = createChartState(data), runtime = createChartRuntime();
  runtime.configure({ annotations: { enabled: true } });
  runtime.setChartIndex(createChartIndex(data)); runtime.setChartState(state);
  const scene = runtime.updateScene(data), ids = data.clusters.slice(0, 2).map((cluster) => cluster.loci[0].uid);
  for (const cluster of data.clusters.slice(0, 2)) flipLocus(state, cluster.loci[0]);
  setClusterOffset(state, data.clusters[0].uid, 25.125);
  setClusterOffset(state, data.clusters[2].uid, -15.5);
  const target = runtime.updateScene(data, { sourceScene: scene, changes: { loci: ids } });
  const transition = createLocusFlipTransition(scene, target, ids);
  assert.ok(transition, "a batch flip with row translations uses the retained transform transition");
  const moved = new Map(target.loci), first = moved.get(ids[0]);
  moved.set(ids[0], { ...first, worldEnd: first.worldEnd + Math.max(1, Math.abs(first.worldEnd)) * Number.EPSILON * 2 });
  assert.ok(createLocusFlipTransition(scene, { ...target, loci: moved }, ids),
    "rounding from a prior row translation does not force geometry rebuilding");
  moved.set(ids[0], { ...first, worldEnd: first.worldEnd + 1 });
  assert.equal(createLocusFlipTransition(scene, { ...target, loci: moved }, ids), null);
  const linked = [...target.changes.links].map((uid) => scene.links.get(uid)).find((link) => link?.visible &&
    [link.source.query.uid, link.source.target.uid].some((uid) => ids.includes(scene.genes.get(uid)?.locus.source.uid)));
  assert.ok(linked);
  const endpoint = [linked.source.query.uid, linked.source.target.uid].find((uid) => ids.includes(scene.genes.get(uid)?.locus.source.uid));
  const genes = new Map(scene.genes), oldGene = genes.get(endpoint);
  genes.set(endpoint, { ...oldGene, display: { ...oldGene.display, strand: 0 } });
  assert.equal(createLocusFlipTransition({ ...scene, genes }, target, ids), null,
    "unstranded link endpoints use the general transition");
  const options = { nextScene: scene, scales: runtime.scales, config: runtime.renderConfig,
    camera: { x: 0, y: 0, k: 1 }, width: 1500, height: 400, pixelRatio: 1 };
  renderer.render(options);
  const geometry = buffers.filter((buffer) => buffer.usage & GPUBufferUsage.VERTEX);
  const transform = () => new Float32Array(getBindings().find((entry) => entry.binding === 4).resource.buffer.data.buffer);
  for (const progress of [0.25, 0.5, 0.75]) {
    writes.length = 0;
    const preview = locusFlipTransitionFrame(scene, transition, progress);
    renderer.render({ ...options, preview });
    const scales = [];
    for (let i = 2; i < transform().length; i += 4) scales.push(transform()[i]);
    assert.equal(scales.filter((scale) => scale === 1 - 2 * progress).length, 2);
    assert.ok([...transform()].some((value, index) => index % 4 === 0 && value === Math.fround(25.125 * progress)));
    assert.ok([...transform()].some((value, index) => index % 4 === 0 && value === Math.fround(-15.5 * progress)));
    assert.ok(!writes.some((buffer) => buffer.usage & GPUBufferUsage.VERTEX));
    assert.deepEqual(buffers.filter((buffer) => buffer.usage & GPUBufferUsage.VERTEX), geometry);
  }
  renderer.render(options);
  assert.ok([...transform()].filter((_, index) => index % 4 === 2).every((scale) => scale === 1));
  const finalPreview = locusFlipTransitionFrame(scene, transition, 1);
  assert.ok(Math.abs(scene.annotationPanels[0].x + annotationOffsetForPreview(scene, finalPreview) -
    target.annotationPanels[0].x) < 1e-7, "annotation panels track the changed figure bounds");
  for (const uid of target.changes.links) {
    const expected = target.links.get(uid), original = scene.links.get(uid);
    if (!expected?.visible || !original?.visible) continue;
    const actual = linkGeometryForPreview(scene, original, finalPreview, runtime.renderConfig).anchors;
    actual.forEach((value, i) => assert.ok(Math.abs(value - expected.anchors[i]) < 1e-7,
      `${uid} anchor ${i}: ${actual} versus ${expected.anchors}`));
  }
  assert.equal(renderer.adoptScene(target, scene, options), true);
  renderer.render({ ...options, nextScene: target });
  assert.deepEqual(buffers.filter((buffer) => buffer.usage & GPUBufferUsage.VERTEX), geometry);
});

test("flip transitions accept roundoff from large translated coordinates", () => {
  const makeScene = (before, after, beforeGene = null, afterGene = null) => {
    const cluster = { uid: "c", x: 0, y: 0 }, sourceLocus = { source: { uid: "l" }, cluster, y: 0,
      state: { flipped: false, start: 0, end: 1 }, ...before };
    const targetLocus = { ...sourceLocus, state: { ...sourceLocus.state, flipped: true }, ...after };
    const source = { clusterOrder: ["c"], clusters: new Map([["c", cluster]]), loci: new Map([["l", sourceLocus]]),
      genes: new Map(), links: new Map() };
    const target = { ...source, loci: new Map([["l", targetLocus]]), genes: new Map(),
      changes: { clusters: new Set(["c"]), loci: new Set(["l"]), genes: new Set(), links: new Set() } };
    if (beforeGene) {
      source.genes.set("g", { locus: sourceLocus, visible: true, bounds: beforeGene });
      target.genes.set("g", { locus: targetLocus, visible: true, bounds: afterGene });
      target.changes.genes.add("g");
    }
    return [source, target];
  };
  const [source, target] = makeScene(
    { x: 1124.6250000000002, worldStart: 1124.6100000000001, worldEnd: 1497.0300000000002 },
    { x: -376.9575000000002, worldStart: -376.9725000000002, worldEnd: -4.55250000000018 });
  assert.ok(createLocusFlipTransition(source, target, ["l"]));
  target.loci.get("l").worldEnd += 0.01;
  assert.equal(createLocusFlipTransition(source, target, ["l"]), null);
  const [geneSource, geneTarget] = makeScene(
    { x: -996.8475, worldStart: -996.8625, worldEnd: 1006.9425000000002 },
    { x: -991.635, worldStart: -991.65, worldEnd: 1012.155 },
    { minX: -56.7974999999999, maxX: -37.71749999999997, minY: 0, maxY: 22 },
    { minX: 53.00999999999999, maxX: 72.09000000000015, minY: 0, maxY: 22 });
  assert.ok(createLocusFlipTransition(geneSource, geneTarget, ["l"]));
  geneTarget.genes.get("g").bounds.minX += 0.01;
  assert.equal(createLocusFlipTransition(geneSource, geneTarget, ["l"]), null);
});

test("WebGPU retains geometry when flipping trimmed loci with changed coordinate origins", async (t) => {
  const { renderer, writes } = await gpuHarness(t);
  const raw = createLargeTestingData({ clusterCount: 3, genesPerCluster: 3 });
  for (const cluster of raw.clusters) for (const locus of cluster.loci) {
    locus.end += 500;
    for (const gene of locus.genes) gene.strand = 1;
  }
  const data = normalizeChartData(raw), state = createChartState(data), runtime = createChartRuntime();
  runtime.setChartIndex(createChartIndex(data)); runtime.setChartState(state);
  let source = runtime.updateScene(data);
  const loci = data.clusters.slice(0, 2).map((cluster) => cluster.loci[0]);
  for (const locus of loci) trimLocusToGeneBounds(state, locus);
  source = runtime.updateScene(data, { sourceScene: source, changes: { loci: loci.map((locus) => locus.uid) } });
  for (const locus of loci) flipLocus(state, locus);
  const ids = loci.map((locus) => locus.uid);
  const target = runtime.updateScene(data, { sourceScene: source, changes: { loci: ids } });
  assert.ok(ids.some((uid) => source.loci.get(uid).state.start !== target.loci.get(uid).state.start));
  const transition = createLocusFlipTransition(source, target, ids);
  assert.ok(transition);
  const options = { scales: runtime.scales, config: runtime.renderConfig,
    camera: { x: 0, y: 0, k: 1 }, width: 1500, height: 400, pixelRatio: 1 };
  renderer.render({ ...options, nextScene: source });
  writes.length = 0;
  renderer.render({ ...options, nextScene: source, preview: locusFlipTransitionFrame(source, transition, 0.5) });
  assert.ok(!writes.some((buffer) => buffer.usage & GPUBufferUsage.VERTEX));
  const preview = locusFlipTransitionFrame(source, transition, 1);
  for (const uid of target.changes.links) {
    const before = source.links.get(uid), after = target.links.get(uid);
    if (!before?.visible || !after?.visible) continue;
    const actual = linkGeometryForPreview(source, before, preview, runtime.renderConfig).anchors;
    actual.forEach((value, i) => assert.ok(Math.abs(value - after.anchors[i]) < 1e-7));
  }
});

test("WebGPU adopts shared scene changes without reallocating geometry", async (t) => {
  const { renderer, buffers, writes, getBindings } = await gpuHarness(t);
  const data = normalizeChartData(JSON.parse(await readFile(new URL("../../fixtures/testing.json", import.meta.url), "utf8")));
  const state = createChartState(data), runtime = createChartRuntime();
  runtime.setChartIndex(createChartIndex(data)); runtime.setChartState(state);
  let scene = runtime.updateScene(data);
  const options = { scales: runtime.scales, config: runtime.renderConfig };
  const render = (preview = null) => renderer.render({ nextScene: scene, preview, ...options, camera: { x: 0, y: 0, k: 1 }, width: 800, height: 400, pixelRatio: 1 });
  render();
  const geometryBuffers = () => buffers.filter((buffer) => buffer.usage & GPUBufferUsage.VERTEX);
  const initialGeometry = geometryBuffers(), first = data.clusters[0], locus = first.loci[0];
  const initialY = scene.clusters.get(first.uid).y;
  const vertexWrites = () => writes.filter((buffer) => buffer.usage & GPUBufferUsage.VERTEX).length;
  const commit = (change, geometryChanged, loci = []) => {
    const previous = scene;
    change();
    scene = runtime.updateScene(data, { sourceScene: previous, changes: { loci } });
    writes.length = 0;
    assert.equal(renderer.adoptScene(scene, previous, options), true);
    assert.equal(vertexWrites() > 0, geometryChanged);
    render();
    assert.deepEqual(geometryBuffers(), initialGeometry, "commits retain the geometry buffers");
  };
  commit(() => {
    setPreviewClusterOrder(state, [...state.clusterOrder].reverse()); commitPreviewClusterOrder(state);
  }, false);
  commit(() => setClusterOffset(state, first.uid, 25), false);
  const offsets = new Float32Array(getBindings().find((entry) => entry.binding === 1).resource.buffer.data.buffer);
  assert.equal(offsets[2], 25, "committed horizontal translation reaches the GPU");
  assert.equal(offsets[3], scene.clusters.get(first.uid).y - initialY, "committed row translation reaches the GPU");
  commit(() => setLocusOffset(state, locus.uid, 35), true);
  commit(() => trimLocusToGeneBounds(state, locus), true, [locus.uid]);
  commit(() => flipLocus(state, locus), true, [locus.uid]);
  render(createClusterDragPreview(scene, {
    clusterUid: first.uid, position: initialY, order: state.clusterOrder, rows: runtime.scales.y.range(),
  }));
  assert.deepEqual(geometryBuffers(), initialGeometry, "cluster previews retain the geometry buffers");
  render();
});

test("WebGPU batches changed geometry across buffers and matches a full rebuild", async (t) => {
  const limits = { maxBufferSize: 2048, maxStorageBufferBindingSize: 4096 };
  const retained = await gpuHarness(t, undefined, limits), rebuilt = await gpuHarness(t, undefined, limits);
  const raw = createLargeTestingData({ clusterCount: 4, genesPerCluster: 4 });
  for (const cluster of raw.clusters) for (const locus of cluster.loci) for (const gene of locus.genes) gene.strand = 1;
  const data = normalizeChartData(raw), state = createChartState(data), runtime = createChartRuntime();
  runtime.setChartIndex(createChartIndex(data)); runtime.setChartState(state);
  const before = runtime.updateScene(data);
  const options = { scales: runtime.scales, config: runtime.renderConfig,
    camera: { x: 0, y: 0, k: 1 }, width: 1500, height: 1000, pixelRatio: 1 };
  retained.renderer.render({ ...options, nextScene: before });
  const loci = data.clusters.filter((_, index) => index % 2 === 0).flatMap((cluster) => cluster.loci);
  for (const locus of loci) flipLocus(state, locus);
  const after = runtime.updateScene(data, { sourceScene: before, changes: { loci: loci.map(({ uid }) => uid) } });
  retained.writes.length = 0;
  assert.equal(retained.renderer.adoptScene(after, before, options), true);
  const vertexWrites = retained.writes.filter((buffer) => buffer.usage & GPUBufferUsage.VERTEX);
  assert.ok(vertexWrites.length < after.changes.genes.size * 2, "adjacent updates are uploaded in batches");
  retained.renderer.render({ ...options, nextScene: after });
  rebuilt.renderer.render({ ...options, nextScene: after });
  const vertices = (harness) => harness.buffers.filter((buffer) => (buffer.usage & GPUBufferUsage.VERTEX) && !buffer.destroyed);
  assert.ok(vertices(retained).length > 5, "the test crosses device buffer boundaries");
  assert.deepEqual(vertices(retained).map(({ data }) => data), vertices(rebuilt).map(({ data }) => data));
  const records = (harness) => harness.getBindings().find((entry) => entry.binding === 2).resource.buffer.data;
  assert.deepEqual(records(retained), records(rebuilt), "batched link records match a full rebuild");
  for (const locus of loci) flipLocus(state, locus);
  const undone = runtime.updateScene(data, { sourceScene: after, changes: { loci: loci.map(({ uid }) => uid) } });
  assert.equal(retained.renderer.adoptScene(undone, after, options), true);
  retained.renderer.render({ ...options, nextScene: undone });
  rebuilt.renderer.render({ ...options, nextScene: undone });
  assert.deepEqual(vertices(retained).map(({ data }) => data), vertices(rebuilt).map(({ data }) => data));
  assert.deepEqual(records(retained), records(rebuilt), "a later reversal uses the updated link records");
});

test("WebGPU culls retained geometry after moves and reorders and restores links for previews", async (t) => {
  const { renderer, buffers, writes, draws, getBindings } = await gpuHarness(t);
  const data = normalizeChartData(createLargeTestingData({ clusterCount: 4, genesPerCluster: 4 }));
  const state = createChartState(data), runtime = createChartRuntime();
  runtime.setChartIndex(createChartIndex(data)); runtime.setChartState(state);
  let scene = runtime.updateScene(data);
  const options = { scales: runtime.scales, config: runtime.renderConfig };
  const render = (frame = {}, preview = null) => {
    writes.length = draws.length = 0;
    renderer.render({ nextScene: scene, preview, ...options,
      camera: { x: 0, y: 0, k: 1 }, width: 1500, height: 400, pixelRatio: 1, ...frame });
  };
  render();
  const geometryBuffers = () => buffers.filter((buffer) => buffer.usage & GPUBufferUsage.VERTEX);
  const initialGeometry = geometryBuffers();
  const geneBuffer = draws.filter((draw) => draw.entryPoint === "vertexMain").at(-1).buffer;
  const trackBuffer = draws.find((draw) => draw.entryPoint === "strokeVertex" && draw.args[1] === data.clusters.length).buffer;
  const submittedGenes = () => draws.filter((draw) => draw.entryPoint === "vertexMain" && draw.buffer === geneBuffer)
    .reduce((total, draw) => total + draw.args[0] * (draw.args[1] ?? 1), 0);
  const submittedTracks = () => draws.filter((draw) => draw.entryPoint === "strokeVertex" && draw.buffer === trackBuffer)
    .reduce((total, draw) => total + draw.args[1], 0);
  const linkIndexBuffer = () => getBindings().find((entry) => entry.binding === 3).resource.buffer;
  const submittedLinks = () => {
    const count = draws.find((draw) => draw.entryPoint === "linkFillVertex")?.args[1] || 0;
    return [...new Uint32Array(linkIndexBuffer().data.buffer, 0, count)];
  };
  const allGeneVertices = submittedGenes();
  const first = data.clusters[0], locus = first.loci[0];
  const farAway = { camera: { x: -100000, y: -100000, k: 1 }, width: 100, height: 22 };
  const checkCulling = () => {
    const cluster = scene.clusters.get(first.uid);
    const positions = new Map(scene.clusterOrder.map((uid, i) => [uid, i]));
    const linkOrder = [...scene.links.values()].filter((link) => {
      const a = scene.genes.get(link.source.query.uid)?.locus.cluster.uid;
      const b = scene.genes.get(link.source.target.uid)?.locus.cluster.uid;
      return link.allowed && Math.abs(positions.get(a) - positions.get(b)) === 1;
    }).map((link) => link.source.uid);
    const visibleLinks = [...scene.links.values()].filter((link) => link.visible);
    const expectedLinks = visibleLinks.map((link) => linkOrder.indexOf(link.source.uid));
    const expectedRowLinks = visibleLinks.filter((link) =>
      [link.source.query.uid, link.source.target.uid].some((uid) =>
        scene.genes.get(uid).locus.cluster.uid === first.uid)
    ).map((link) => linkOrder.indexOf(link.source.uid));
    render({ camera: { x: -cluster.x, y: -cluster.y, k: 1 }, width: 100, height: 22 });
    assert.equal(submittedGenes(), allGeneVertices / data.clusters.length, "only the current row's genes are submitted");
    assert.equal(submittedTracks(), 1, "only the current row's track is submitted");
    assert.equal(draws.find((draw) => draw.buffer === geneBuffer && draw.entryPoint === "vertexMain").args[2], 0,
      "the selected ranges belong to the moved row, not its old on-screen neighbour");
    assert.deepEqual(submittedLinks(), expectedRowLinks, "crossing links remain visible even with an offscreen endpoint");
    assert.ok(!writes.some((buffer) => buffer.usage & GPUBufferUsage.VERTEX), "panning does not regenerate geometry");
    render({ camera: { x: -cluster.x, y: -cluster.y, k: 1 }, width: 100, height: 22 });
    assert.deepEqual(submittedLinks(), expectedRowLinks);
    assert.ok(!writes.includes(linkIndexBuffer()), "a repeated culled view reuses its link index");

    render(farAway);
    assert.equal(draws.length, 0, "an empty viewport submits no biological geometry");
    for (const preview of [
      createLocusOffsetsPreview(scene, new Map([[locus.uid, scene.loci.get(locus.uid).localX + 10]]),
        { alignLabels: options.config.cluster.alignLabels }),
      createLocusFlipPreview(scene, locus.uid, { progress: 0.25 }),
    ]) {
      render(farAway, preview);
      assert.equal(submittedGenes(), allGeneVertices, "active locus previews retain the conservative full draw");
      assert.deepEqual(submittedLinks(), expectedLinks, "entering a preview restores previously culled links");
      render(farAway);
      assert.equal(draws.length, 0, "culling resumes after the preview ends");
    }
    render();
    assert.equal(submittedGenes(), allGeneVertices);
    assert.equal(submittedTracks(), data.clusters.length);
    assert.deepEqual(submittedLinks(), expectedLinks, "zooming out restores every visible link");
    render();
    assert.ok(!writes.includes(linkIndexBuffer()), "an unchanged full view does not re-upload the link list");
    assert.deepEqual(geometryBuffers(), initialGeometry, "camera motion and previews retain the original geometry buffers");
  };
  const commit = (change) => {
    const previous = scene;
    change();
    scene = runtime.updateScene(data, { sourceScene: previous });
    assert.equal(renderer.adoptScene(scene, previous, options), true);
    checkCulling();
  };
  commit(() => {
    setPreviewClusterOrder(state, [...state.clusterOrder].reverse()); commitPreviewClusterOrder(state);
  });
  commit(() => setClusterOffset(state, first.uid, 1000));
  commit(() => {
    setPreviewClusterOrder(state, data.clusters.map((cluster) => cluster.uid)); commitPreviewClusterOrder(state);
  });
  commit(() => {
    setPreviewClusterOrder(state, [0, 2, 1, 3].map((index) => data.clusters[index].uid)); commitPreviewClusterOrder(state);
  });
});

test("WebGPU stores adjacent pairs under a low device limit and draws reordered preview pairs", async (t) => {
  const { renderer, getBindings, draws } = await gpuHarness(t, undefined,
    { maxStorageBufferBindingSize: 320, maxBufferSize: 1000000 });
  const ids = ["a", "b", "c", "d", "e", "f"], links = [];
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
    links.push({ uid: `${ids[i]}-${ids[j]}`, query: { uid: `g-${ids[i]}` }, target: { uid: `g-${ids[j]}` }, identity: 0.9 });
  }
  const data = normalizeChartData({ clusters: ids.map((uid) => ({ uid, name: uid,
    loci: [{ uid: `l-${uid}`, start: 0, end: 100, genes: [{ uid: `g-${uid}`, start: 10, end: 20, strand: 1 }] }] })),
    links, groups: [{ uid: "group", genes: ids.map((uid) => `g-${uid}`) }], config: { updateGroups: false } });
  const runtime = createChartRuntime();
  runtime.setChartIndex(createChartIndex(data)); runtime.setChartState(createChartState(data));
  const scene = runtime.updateScene(data), options = { nextScene: scene, scales: runtime.scales,
    config: runtime.renderConfig, camera: { x: 0, y: 0, k: 1 }, width: 1000, height: 1000, pixelRatio: 1 };
  scene.links.values = () => { throw new Error("must not scan all retained links"); };
  const pairLookup = scene.linksByClusterPair.get;
  scene.linksByClusterPair.get = () => { throw new Error("must not expand projected links again"); };
  renderer.render(options);
  scene.linksByClusterPair.get = pairLookup;
  assert.equal(getBindings().find((entry) => entry.binding === 2).resource.buffer.size, 320);
  draws.length = 0;
  const preview = createClusterDragPreview(scene, { clusterUid: "f", position: scene.clusters.get("b").y,
    order: ["a", "f", "b", "c", "d", "e"], rows: runtime.scales.y.range() });
  renderer.render({ ...options, preview });
  assert.equal(draws.find((draw) => draw.entryPoint === "linkFillVertex")?.args[1], 5);
  assert.equal(getBindings().find((entry) => entry.binding === 2).resource.buffer.size, 320);
});


test("WebGPU row translations reuse gene geometry and preserve interpolated link anchors and fades", async (t) => {
  const { renderer, buffers, writes, draws, getBindings } = await gpuHarness(t);
  const ids = ["a", "b", "c"];
  const data = normalizeChartData({ clusters: ids.map((uid) => ({ uid, name: uid,
    loci: [{ uid: `l-${uid}`, start: 0, end: 100, genes: [{ uid: `g-${uid}`, start: 10, end: 20, strand: 1 }] }] })),
    links: [{ uid: "ab", query: { uid: "g-a" }, target: { uid: "g-b" }, identity: 0.9 },
      { uid: "ac", query: { uid: "g-a" }, target: { uid: "g-c" }, identity: 0.9 }],
    groups: [{ uid: "group", genes: ids.map((uid) => `g-${uid}`) }], config: { updateGroups: false } });
  const runtime = createChartRuntime(), state = createChartState(data);
  runtime.setChartIndex(createChartIndex(data)); runtime.setChartState(state);
  const before = runtime.updateScene(data);
  state.clusterOrder = ["a", "c", "b"];
  setClusterOffset(state, "a", 25.125);
  const after = runtime.updateScene(data, { sourceScene: before });
  const options = { scales: runtime.scales, config: runtime.renderConfig,
    camera: { x: 0, y: 0, k: 1 }, width: 1000, height: 1000, pixelRatio: 1 };
  renderer.render({ ...options, nextScene: before });
  const vertices = buffers.filter((buffer) => buffer.usage & GPUBufferUsage.VERTEX);
  for (const progress of [0.25, 0.75]) {
    const frame = interpolateScene(before, after, progress);
    writes.length = draws.length = 0;
    renderer.render({ ...options, nextScene: frame });
    assert.deepEqual(buffers.filter((buffer) => buffer.usage & GPUBufferUsage.VERTEX), vertices);
    assert.ok(!writes.some((buffer) => buffer.usage & GPUBufferUsage.VERTEX), "animation reuses gene and track vertices");
    const offsets = new Float32Array(getBindings().find((entry) => entry.binding === 1).resource.buffer.data.buffer);
    assert.equal(offsets[2], Math.fround(25.125 * progress), "horizontal row movement reaches the GPU");
    const records = new Float32Array(getBindings().find((entry) => entry.binding === 2).resource.buffer.data.buffer);
    assert.equal(draws.find((draw) => draw.entryPoint === "linkFillVertex")?.args[1], 2);
    // A camera repaint of the same frame must retain the animation records.
    draws.length = 0;
    renderer.render({ ...options, nextScene: frame, camera: { x: -100000, y: -100000, k: 1 } });
    assert.equal(draws.find((draw) => draw.entryPoint === "linkFillVertex")?.args[1], 2);
    for (const [i, uid] of frame.animationLinkIds.entries()) {
      const link = frame.links.get(uid), start = i * 16;
      assert.deepEqual([...records.slice(start, start + 3)], link.anchors.slice(0, 3).map(Math.fround));
      assert.deepEqual([...records.slice(start + 4, start + 7)], link.anchors.slice(3, 6).map(Math.fround));
      assert.ok(Math.abs(records[start + 11] - link.opacity) < 1e-6);
    }
  }
  const roundedFrame = interpolateScene(before, after, 0.5);
  const roundedLocus = roundedFrame.loci.get("l-a");
  roundedLocus.x += Math.max(1, Math.abs(roundedLocus.x)) * Number.EPSILON * 2;
  writes.length = 0;
  renderer.render({ ...options, nextScene: roundedFrame });
  assert.ok(!writes.some((buffer) => buffer.usage & GPUBufferUsage.VERTEX),
    "rounding differences retain translated geometry");
  writes.length = 0;
  assert.equal(renderer.adoptScene(after, before, options), true, "the completed transition adopts its retained source");
  renderer.render({ ...options, nextScene: after });
  assert.ok(!writes.some((buffer) => vertices.includes(buffer)), "completion retains the biological buffers");
  const changedGeometry = interpolateScene(before, after, 0.5);
  changedGeometry.genes.get("g-a").polygon[0] += 3;
  writes.length = 0;
  renderer.render({ ...options, nextScene: changedGeometry });
  assert.ok(writes.some((buffer) => buffer.usage & GPUBufferUsage.VERTEX),
    "transitions with changed local gene geometry use the general path");
  renderer.render({ ...options, nextScene: after });
  assert.ok(draws.some((draw) => draw.entryPoint === "vertexMain"));
});

test("WebGPU uploads interpolated link anchors when a locus flip rebuilds gene geometry", async (t) => {
  const { renderer, getBindings, buffers } = await gpuHarness(t);
  const input = JSON.parse(await readFile(new URL("../../fixtures/domains-example.json", import.meta.url), "utf8"));
  const data = normalizeChartData(input), runtime = createChartRuntime(), state = createChartState(data);
  runtime.configure({ link: { anchor: "edge", padding: 3 } });
  runtime.setChartIndex(createChartIndex(data)); runtime.setChartState(state);
  const before = runtime.updateScene(data), locus = data.clusters[0].loci[0];
  flipLocus(state, locus);
  const after = runtime.updateScene(data, { sourceScene: before, changes: { loci: [locus.uid] } });
  const options = { scales: runtime.scales, config: runtime.renderConfig,
    camera: { x: 0, y: 0, k: 1 }, width: 1000, height: 1000, pixelRatio: 1 };
  renderer.render({ ...options, nextScene: before });
  for (const progress of [0.1, 0.5, 0.9]) {
    const frame = interpolateScene(before, after, progress);
    renderer.render({ ...options, nextScene: frame });
    const records = new Float32Array(getBindings().find((entry) => entry.binding === 2).resource.buffer.data.buffer);
    const indices = new Uint32Array(getBindings().find((entry) => entry.binding === 3).resource.buffer.data.buffer);
    for (const [i, uid] of frame.animationLinkIds.entries()) {
      const offset = indices[i] * 16, anchors = frame.links.get(uid).anchors.map(Math.fround);
      assert.deepEqual([...records.slice(offset, offset + 3)], anchors.slice(0, 3));
      assert.deepEqual([...records.slice(offset + 4, offset + 7)], anchors.slice(3));
      assert.equal(records[offset + 3], 0); assert.equal(records[offset + 7], 0);
    }
    const uniform = new Float32Array(buffers.find((buffer) => buffer.usage & GPUBufferUsage.UNIFORM).data.buffer);
    assert.equal(uniform[11], 0, "interpolated anchors already include the edge inset");
  }
});
