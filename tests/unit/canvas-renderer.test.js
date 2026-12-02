import { cameraForMinimapPoint, minimapViewport, createMinimapProjection } from "../../src/renderers/minimap.mjs";
import { measureFigureBounds } from "../../src/scene/measure.mjs";
import { interpolateScene } from "../../src/scene/preview.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { renderCanvas } from "../../src/renderers/canvas.js";
import { createLargeTestingData } from "../../fixtures/synthetic.mjs";
import { normalizeChartData } from "../../src/data/normalize.mjs";
import { createChartIndex } from "../../src/data/index.mjs";
import { createChartRuntime } from "../../src/chart/runtime.js";
import { createChartState, setLocusOffset } from "../../src/chart/state.mjs";
import { createLocusOffsetsPreview } from "../../src/scene/preview.mjs";

test("figure bounds measure link labels without scanning retained nonadjacent links", () => {
  const context = { font: "", textAlign: "left", textBaseline: "alphabetic", save() {}, restore() {},
    measureText: (text) => ({ width: String(text).length * 8 }) };
  const data = normalizeChartData(createLargeTestingData({ clusterCount: 3, genesPerCluster: 3 }));
  const runtime = createChartRuntime();
  runtime.setChartIndex(createChartIndex(data)); runtime.setChartState(createChartState(data));
  runtime.configure({ link: { label: { show: true } } });
  const scene = runtime.updateScene(data);
  const expected = measureFigureBounds(context, { ...scene, index: { ...scene.index, links: null } }, runtime.renderConfig);
  const links = scene.links;
  const bounded = { ...scene, links: { get: (uid) => links.get(uid),
    values: () => { throw new Error("scanned retained links"); } } };
  assert.deepEqual(measureFigureBounds(context, bounded, runtime.renderConfig), expected);
});

test("Canvas full-scene painting visits indexed links without scanning retained links", () => {
  const calls = [];
  const context = new Proxy({ measureText: () => ({ width: 10 }) }, {
    get: (target, key) => key in target ? target[key] : (...args) => calls.push([key, ...args]),
  });
  const canvas = { width: 0, height: 0, getContext: () => context,
    getBoundingClientRect: () => ({ width: 1000, height: 1000 }) };
  const data = normalizeChartData(createLargeTestingData({ clusterCount: 3, genesPerCluster: 3 }));
  const runtime = createChartRuntime();
  runtime.setChartIndex(createChartIndex(data)); runtime.setChartState(createChartState(data));
  const scene = runtime.updateScene(data), original = scene.links;
  scene.links = { get: (uid) => original.get(uid), keys: () => { throw new Error("scanned retained links"); } };
  renderCanvas({ canvas, scene, layers: ["links"], fullScene: true,
    config: runtime.renderConfig, scales: runtime.scales, camera: { x: 0, y: 0, k: 1 } });
  assert.ok(calls.some(([method]) => method === "bezierCurveTo"));
});

test("Canvas locus previews preserve links that a trim can reveal", () => {
  const calls = [];
  const context = new Proxy({ measureText: () => ({ width: 10 }) }, {
    get: (target, key) => key in target ? target[key] : (...args) => calls.push([key, ...args]),
  });
  const canvas = { width: 0, height: 0, getContext: () => context,
    getBoundingClientRect: () => ({ width: 1000, height: 1000 }) };
  const data = normalizeChartData({ clusters: ["a", "b", "c"].map((uid) => ({ uid,
    loci: [{ uid: `l-${uid}`, start: 0, end: 100,
      genes: [{ uid: `g-${uid}`, start: 10, end: 20, strand: 1 }] }] })),
    links: [{ uid: "nonadjacent", query: { uid: "g-a" }, target: { uid: "g-c" }, identity: 0.9 },
      { uid: "adjacent", query: { uid: "g-b" }, target: { uid: "g-c" }, identity: 0.9 }],
    groups: [{ uid: "group", genes: ["g-a", "g-b", "g-c"] }], config: { updateGroups: false } });
  const runtime = createChartRuntime();
  runtime.setChartIndex(createChartIndex(data)); runtime.setChartState(createChartState(data));
  const scene = runtime.updateScene(data);
  const previews = [{ type: "locus-offsets", locusOffsets: new Map([["l-a", 5]]) },
    { type: "locus-flip", locusUid: "l-a", progress: 0.5, axes: new Map([["l-a", 5]]) },
    { type: "locus-trim", locusUid: "l-a", locusOffsets: new Map(), geneVisibility: new Map() }];
  const paint = (target, preview) => {
    calls.length = 0;
    renderCanvas({ canvas, scene: target, preview, layers: ["links"], fullScene: true,
      config: runtime.renderConfig, scales: runtime.scales, camera: { x: 0, y: 0, k: 1 } });
    return [...calls];
  };
  const unindexed = { ...scene, index: { ...scene.index, links: null } };
  for (const preview of previews) {
    const expected = paint(unindexed, preview);
    assert.deepEqual(paint(scene, preview), expected, `${preview.type} matches the full link scan`);
    assert.ok(expected.some(([method]) => method === "bezierCurveTo"));
  }
});

test("Canvas hides links and retains geometry and labels moved into view by a preview", () => {
  const calls = [];
  const context = new Proxy({ measureText: (text) => ({ width: String(text).length * 8 }) }, {
    get: (target, key) => key in target ? target[key] : (...args) => calls.push([key, ...args]),
  });
  const canvas = { width: 0, height: 0, getContext: () => context,
    getBoundingClientRect: () => ({ width: 200, height: 100 }) };
  const data = normalizeChartData(createLargeTestingData({ clusterCount: 3, genesPerCluster: 3 }));
  const state = createChartState(data), runtime = createChartRuntime();
  runtime.setChartIndex(createChartIndex(data)); runtime.setChartState(state);
  runtime.configure({ gene: { label: { show: true } }, link: { label: { show: true } } });
  let scene = runtime.updateScene(data);
  const paint = (layers, preview = null, fullScene = false) => {
    calls.length = 0;
    renderCanvas({ canvas, scene, layers, preview, fullScene,
      config: runtime.renderConfig, scales: runtime.scales, camera: { x: 0, y: 0, k: 1 } });
    return [...calls];
  };
  assert.ok(paint(["links"], null, true).some(([method]) => method === "bezierCurveTo"));
  runtime.configure({ link: { show: false } });
  assert.equal(paint(["links", "linkLabels"], null, true).some(([method]) =>
    method === "bezierCurveTo" || method === "fillText"), false);

  const locus = data.clusters[0].loci[0];
  setLocusOffset(state, locus.uid, 10000);
  scene = runtime.updateScene(data);
  const preview = createLocusOffsetsPreview(scene, new Map([[locus.uid, 0]]), { alignLabels: false });
  for (const layers of [["genes"], ["geneLabels"]]) {
    const actual = paint(layers, preview);
    const expected = paint(layers, preview, true);
    assert.deepEqual(actual, expected, `${layers[0]} must not use stale indexed positions`);
    assert.ok(actual.some(([method]) => method === (layers[0] === "genes" ? "fill" : "fillText")));
  }
});

test("canvas renderer draws world-space scene geometry through the camera", async () => {
  const {
    canvasPixelRatioForCamera,
    canvasWorldViewport,
    hitTestCanvas,
    renderCanvas,
  } = await import("../../src/renderers/canvas.js");
  const minimap = createMinimapProjection({
    bounds: { minX: 10, maxX: 110, minY: 20, maxY: 70 },
    width: 120,
    height: 80,
  });
  const assertCoordinates = (actual, expected) => {
    for (const [key, value] of Object.entries(expected)) {
      assert.ok(Math.abs(actual[key] - value) < 1e-9, `${key}: ${actual[key]} ~= ${value}`);
    }
  };
  assertCoordinates(minimap.frame, { x: 4, y: 12, width: 112, height: 56 });
  assertCoordinates(
    minimapViewport(minimap, { x: -10, y: -20, k: 1 }, { width: 40, height: 30 }),
    { x: 4, y: 12, width: 44.8, height: 33.6 }
  );
  assertCoordinates(
    cameraForMinimapPoint(
      minimap,
      { x: 60, y: 40 },
      { width: 40, height: 30 },
      { x: 0, y: 0, k: 1 }
    ),
    { x: -40, y: -30, k: 1 }
  );
  assert.equal(
    canvasPixelRatioForCamera({ camera: { k: 1 }, devicePixelRatio: 2 }),
    2,
    "native resolution is retained at a readable zoom"
  );
  assert.equal(
    canvasPixelRatioForCamera({ camera: { k: 0.7 }, devicePixelRatio: 2 }),
    1.5
  );
  assert.equal(
    canvasPixelRatioForCamera({ camera: { k: 0.5 }, devicePixelRatio: 2 }),
    1
  );
  assert.equal(
    canvasPixelRatioForCamera({ camera: { k: 0.2 }, devicePixelRatio: 2 }),
    0.75
  );
  assert.equal(
    canvasPixelRatioForCamera({ camera: { k: 1 }, moving: true, devicePixelRatio: 2 }),
    1,
    "active interaction takes precedence over the resting zoom policy"
  );
  const { createSpatialIndex } = await import("../../src/scene/spatialIndex.mjs");
  const calls = [];
  const context = new Proxy(
    {
      createLinearGradient: () => ({ addColorStop: () => {} }),
      measureText: (text) => ({ width: text.length * 8 }),
    },
    {
      get(target, property) {
        if (property in target) return target[property];
        return (...args) => calls.push([property, ...args]);
      },
      set(target, property, value) {
        calls.push(["set", property, value]);
        target[property] = value;
        return true;
      },
    }
  );
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => context,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 100 }),
  };
  const cluster = {
    source: { uid: "cluster", name: "cluster" },
    x: 5,
    y: 10,
    info: { x: -10, locusText: "locus:1-10" },
    loci: [
      {
        source: { uid: "locus", clusterUid: "cluster" },
        x: 5,
        worldStart: 5,
        worldEnd: 15,
        y: 10,
        track: { y: 11 },
        hover: { x: 0, y: -10, width: 10, height: 30, leftHandleX: -8, rightHandleX: 10 },
        trimIndicators: [
          { side: "left", x: 3, y: 20, anchor: "start", text: "← 2 kb · 1 feature" },
        ],
      },
    ],
  };
  const renderedLink = {
    visible: true,
    anchors: [5, 10, 17, 5, 10, 37],
    bounds: { minX: 5, maxX: 10, minY: 17, maxY: 37 },
    source: {
      uid: "link",
      query: { uid: "gene" },
      target: { uid: "distant" },
      identity: 0.8,
    },
  };
  const scene = {
    clusters: new Map([["cluster", cluster]]),
    loci: new Map([["locus", cluster.loci[0]]]),
    links: new Map([["link", renderedLink]]),
    genes: new Map([
      [
        "gene",
        {
          visible: true,
          source: { uid: "gene", label: "gene", locusUid: "locus" },
          polygon: [5, 15, 10, 15, 10, 20, 5, 20],
          locus: cluster.loci[0],
          label: { x: 0, y: 0, rotation: 0 },
        },
      ],
    ]),
    chrome: {
      legend: {
        visible: true,
        symbol: { type: "circle", x: 0, y: 2, radius: 2, bounds: { minX: -2, maxX: 2, minY: 0, maxY: 4 } },
        position: { x: 0, y: 0 },
        fontSize: 10,
        fontFamily: "sans-serif",
        items: [
          {
            uid: "group",
            label: "group",
            colour: "purple",
            x: 0,
            y: 20,
            textX: 5,
            textY: 4,
          },
        ],
      },
      scaleBar: { visible: false },
      colourBar: { visible: false },
    },
    hitRegions: {
      genes: new Map(),
      loci: new Map([["locus", { move: {
        type: "rect", action: "move-locus", locusUid: "locus", x: 0, y: 0, width: 10, height: 10,
      } }]]),
    },
  };
  const distantGene = {
    visible: true,
    source: { uid: "distant", label: "distant" },
    polygon: [1000, 15, 1005, 15, 1005, 20, 1000, 20],
    locus: { x: 1000, y: 10 },
    label: { x: 0, y: 0, rotation: 0 },
    bounds: { minX: 1000, maxX: 1005, minY: 15, maxY: 20 },
  };
  scene.genes.set("distant", distantGene);
  scene.index = {
    genes: createSpatialIndex([
      ["gene", { minX: 5, maxX: 10, minY: 15, maxY: 20 }],
      ["distant", distantGene.bounds],
    ]),
    loci: createSpatialIndex([["locus", { minX: 5, maxX: 15, minY: 0, maxY: 30 }]]),
    links: createSpatialIndex([["link", renderedLink.bounds]]),
    hitLoci: createSpatialIndex([["locus", { minX: 0, maxX: 10, minY: 0, maxY: 10 }]]),
  };
  const config = {
    plot: { fontFamily: "sans-serif" },
    cluster: { nameFontSize: 12, lociFontSize: 10 },
    locus: { trackBar: { colour: "black", stroke: 1 } },
    gene: {
      shape: { stroke: "black", strokeWidth: 1 },
      label: { show: true, anchor: "middle", fontSize: 10 },
    },
    link: {
      asLine: false,
      straight: false,
      strokeWidth: 1,
      groupColour: false,
      threshold: 0.3,
      label: { show: false, position: 0.5 },
    },
  };
  // Structural bounds must include the offscreen gene as a real scene would.
  scene.bounds = { minX: 0, maxX: 1005, minY: 10, maxY: 30 };
  assert.deepEqual(measureFigureBounds(context, scene, config), {
    minX: -85,
    maxX: 1028, // Include the distant gene label even outside the viewport.
    minY: 2,
    maxY: 41.5, // Shared alphabetic ink metrics include the trim text border.
  });

  const result = renderCanvas({
    canvas,
    scene,
    camera: { x: 20, y: 30, k: 2 },
    config,
    scales: { group: () => null, colour: () => "#bbb", score: () => "#000" },
    hoverLocusUid: "locus",
  });

  assert.deepEqual(result, { width: 200, height: 100, pixelRatio: 1 });
  assert.equal(canvas.width, 200);
  assert.equal(canvas.height, 100);
  assert.ok(calls.some((call) => call[0] === "translate" && call[1] === 20));
  assert.ok(calls.some((call) => call[0] === "scale" && call[1] === 2));
  assert.ok(calls.some((call) => call[0] === "lineTo" && call[1] === 15));
  assert.ok(calls.some((call) => call[0] === "fill"));
  assert.ok(calls.some((call) => call[0] === "bezierCurveTo"), "retained link anchors draw in an ordinary Canvas frame");
  assert.ok(calls.some((call) => call[0] === "fillRect" && call[1] === 5 && call[2] === 0));
  assert.ok(
    calls.some((call) => call[0] === "fillText" && call[1] === "← 2 kb · 1 feature"),
    "trim indicators render as Canvas text"
  );

  calls.length = 0;
  renderedLink.visible = false;
  renderedLink.allowed = true;
  renderCanvas({
    canvas,
    scene,
    camera: { x: 20, y: 30, k: 2 },
    config,
    scales: { group: () => null, colour: () => "#bbb", score: () => "#000" },
    preview: {
      type: "locus-trim",
      geneVisibility: new Map([["gene", true], ["distant", true]]),
    },
  });
  assert.ok(
    calls.some((call) => call[0] === "bezierCurveTo"),
    "an expanding trim preview restores links hidden by the committed trim"
  );
  renderedLink.visible = true;

  calls.length = 0;
  renderCanvas({
    canvas,
    scene,
    camera: { x: 2000, y: 30, k: 2 },
    config,
    scales: { group: () => null, colour: () => "#bbb", score: () => "#000" },
    layers: ["tracks", "trimIndicators", "clusterLabels"],
  });
  assert.ok(
    calls.some((call) => call[0] === "fillText" && call[1] === "cluster"),
    "cluster labels remain available when all locus geometry is culled"
  );

  const highResolution = renderCanvas({
    canvas,
    scene,
    camera: { x: 20, y: 30, k: 2 },
    config,
    scales: { group: () => null, colour: () => "#bbb", score: () => "#000" },
    pixelRatio: 2,
  });
  assert.deepEqual(highResolution, { width: 200, height: 100, pixelRatio: 2 });
  assert.equal(canvas.width, 400);
  assert.equal(canvas.height, 200);

  calls.length = 0;
  renderCanvas({
    canvas,
    scene,
    camera: { x: 20, y: 30, k: 2 },
    config,
    scales: { group: () => null, colour: () => "#bbb", score: () => "#000" },
    layers: ["geneLabels"],
  });
  assert.ok(
    calls.some((call) => call[0] === "fillText" && call[1] === "gene"),
    "a text-only overlay can draw gene labels above WebGPU geometry"
  );
  assert.ok(
    !calls.some((call) => call[0] === "fill"),
    "the text-only overlay does not repaint gene polygons"
  );

  calls.length = 0;
  renderCanvas({
    canvas,
    scene,
    camera: { x: 20, y: 30, k: 2 },
    config,
    scales: { group: () => null, colour: () => "#bbb", score: () => "#000" },
    layers: [],
    highlightGeneIds: new Set(["gene"]),
  });
  assert.ok(
    calls.some((call) => call[0] === "set" && call[1] === "strokeStyle" && call[2] === "#1677ff"),
    "a highlight-only Canvas overlay outlines editor-selected genes"
  );

  const callsBeforeSuppressedHover = calls.length;
  renderCanvas({
    canvas,
    scene,
    camera: { x: 20, y: 30, k: 2 },
    config,
    scales: { group: () => null, colour: () => "#bbb", score: () => "#000" },
    hoverLocusUid: "locus",
    suppressLocusHover: true,
  });
  assert.ok(
    !calls.slice(callsBeforeSuppressedHover).some((call) => call[0] === "fillRect"),
    "suppressed hover does not draw the selection rectangle or resize handles"
  );

  renderCanvas({
    canvas,
    scene,
    camera: { x: 20, y: 30, k: 2 },
    config,
    scales: { group: () => null, colour: () => "#bbb", score: () => "#000" },
    preview: {
      type: "cluster-drag",
      clusterUid: "cluster",
      clusterOffsets: new Map([["cluster", 20]]),
      clusterOrder: new Map([["cluster", 0]]),
    },
  });
  assert.ok(calls.some((call) => call[0] === "translate" && call[1] === 0 && call[2] === 20));
  assert.ok(calls.some((call) => call[0] === "set" && call[1] === "textAlign" && call[2] === "center"));
  assert.ok(calls.some((call) => call[0] === "fillText" && call[1] === "group" && call[3] === 24));
  assert.ok(!calls.some((call) => call[0] === "moveTo" && call[1] === 1000));
  assert.deepEqual(
    canvasWorldViewport(canvas, { x: 20, y: 30, k: 2 }, 0),
    { minX: -10, maxX: 90, minY: -15, maxY: 35 }
  );
  assert.deepEqual(
    canvasWorldViewport(canvas, { x: 20, y: 30, k: 2 }, 0, { width: 50, height: 40 }),
    { minX: -10, maxX: 15, minY: -15, maxY: 5 }
  );

  const wideLocus = {
    ...cluster.loci[0],
    worldStart: -100,
    worldEnd: 300,
    bounds: { minX: -100, maxX: 300, minY: 0, maxY: 30 },
  };
  const wideScene = {
    ...scene,
    clusters: new Map([[
      "cluster",
      { ...cluster, loci: [wideLocus] },
    ]]),
    loci: new Map([["locus", wideLocus]]),
    index: {
      ...scene.index,
      loci: createSpatialIndex([["locus", wideLocus.bounds]]),
    },
  };
  calls.length = 0;
  renderCanvas({
    canvas,
    scene: wideScene,
    camera: { x: 0, y: 0, k: 1 },
    config,
    scales: { group: () => null, colour: () => "#bbb", score: () => "#000" },
  });
  assert.ok(calls.some((call) => call[0] === "moveTo" && call[1] === -20));
  assert.ok(calls.some((call) => call[0] === "lineTo" && call[1] === 220));
  assert.ok(!calls.some((call) => call[0] === "lineTo" && call[1] === 300));

  calls.length = 0;
  renderCanvas({
    canvas,
    scene,
    camera: { x: 0, y: 0, k: 1 },
    config,
    scales: { group: () => null, colour: () => "#bbb", score: () => "#000" },
    hoverLocusUid: "locus",
    preview: {
      type: "locus-offsets",
      locusOffsets: new Map([["locus", 20]]),
      clusterLabelOffsets: new Map([["cluster", 20]]),
    },
  });
  assert.ok(calls.some((call) => call[0] === "moveTo" && call[1] === 25));
  assert.ok(calls.some((call) => call[0] === "translate" && call[1] === 20 && call[2] === 0));
  assert.ok(calls.some((call) => call[0] === "fillText" && call[1] === "cluster" && call[2] === 15));
  assert.deepEqual(
    hitTestCanvas({
      canvas,
      scene,
      camera: { x: 0, y: 0, k: 1 },
      config,
      event: { clientX: 5, clientY: 5 },
    }),
    scene.hitRegions.loci.get("locus").move
  );
  assert.deepEqual(
    hitTestCanvas({
      canvas,
      scene: { ...scene, hitRegions: { genes: new Map(), loci: new Map() } },
      camera: { x: 0, y: 0, k: 1 },
      config,
      event: { clientX: 0, clientY: 22 },
    }),
    { action: "legend-colour", group: scene.chrome.legend.items[0].source }
  );

  const previousLocus = {
    ...cluster.loci[0],
    x: 0,
    y: 0,
    worldStart: 0,
    worldEnd: 10,
    track: { y: 11 },
  };
  const previous = {
    ...scene,
    clusters: new Map([["cluster", { ...cluster, x: 0, y: 0, loci: [previousLocus] }]]),
    loci: new Map([["locus", previousLocus]]),
    genes: new Map([["gene", { ...scene.genes.get("gene"), polygon: [0, 5, 5, 5, 5, 10, 0, 10] }]]),
  };
  const midway = interpolateScene(previous, scene, 0.5);
  assert.equal(midway.clusters.get("cluster").x, 2.5);
  assert.equal(midway.loci.get("locus").worldStart, 2.5);
  assert.deepEqual(midway.genes.get("gene").polygon, [2.5, 10, 7.5, 10, 7.5, 15, 2.5, 15]);

  const trackBefore = {
    ...scene,
    loci: new Map([["locus", { ...cluster.loci[0], track: { x1: 0, x2: 10, y: 11 } }]]),
  };
  const trackAfter = {
    ...scene,
    loci: new Map([["locus", { ...cluster.loci[0], track: { x1: 10, x2: 0, y: 11 } }]]),
  };
  const collapsedTrack = interpolateScene(trackBefore, trackAfter, 0.5);
  assert.deepEqual(collapsedTrack.loci.get("locus").track, { x1: 5, x2: 5, y: 11 });
});

test("empty or disabled trim overlays skip locus queries but active trims still draw", async () => {
  const { renderCanvas } = await import("../../src/renderers/canvas.js");
  const { createDefaultConfig } = await import("../../src/chart/config.js");
  const { createSpatialIndex } = await import("../../src/scene/spatialIndex.mjs");
  const text = [];
  const context = new Proxy({}, { get: (target, key) => key === "fillText" ? (value) => text.push(value) : () => {} });
  const canvas = { width: 100, height: 100, getContext: () => context };
  const locus = { source: { uid: "locus" }, x: 0, y: 0, trimIndicators: [] };
  const scene = { clusters: new Map(), genes: new Map(), links: new Map(), loci: new Map([["locus", locus]]), index: {} };
  Object.defineProperty(scene.index, "loci", { configurable: true, get: () => { throw new Error("empty overlay queried loci"); } });
  const config = createDefaultConfig();
  const options = { canvas, scene, config, camera: { x: 0, y: 0, k: 1 }, scales: {}, dimensions: { width: 100, height: 100 }, layers: ["trimIndicators"] };
  renderCanvas(options);
  renderCanvas(options); // Reuse the cached absence of indicators.
  Object.defineProperty(scene.index, "loci", { value: createSpatialIndex([["locus", { minX: 0, maxX: 20, minY: 0, maxY: 20 }]]), configurable: true });
  const indicator = { text: "3 hidden genes", x: 0, y: 0, anchor: "start" };
  renderCanvas({ ...options, preview: { type: "locus-trim", loci: new Map([["locus", { trimIndicators: [indicator] }]]) } });
  assert.deepEqual(text, [indicator.text]);
  const trimmed = { ...scene, loci: new Map([["locus", { ...locus, trimIndicators: [indicator] }]]) };
  renderCanvas({ ...options, scene: trimmed });
  assert.equal(text.length, 2, "new committed locus maps invalidate the cached presence");
  config.locus.trimIndicators.show = false;
  Object.defineProperty(scene.index, "loci", { get: () => { throw new Error("disabled overlay queried loci"); } });
  renderCanvas({ ...options, scene: trimmed });
  assert.equal(text.length, 2);
});

test("Canvas culls offscreen cluster labels while preserving dragged and full-scene labels", () => {
  const calls = [];
  const context = new Proxy({ measureText: (text) => ({ width: String(text).length * 8 }) }, {
    get: (target, key) => key in target ? target[key] : (...args) => calls.push([key, ...args]),
  });
  const canvas = { width: 0, height: 0, getContext: () => context,
    getBoundingClientRect: () => ({ width: 200, height: 40 }) };
  const data = normalizeChartData(createLargeTestingData({ clusterCount: 20, genesPerCluster: 2 }));
  const runtime = createChartRuntime();
  runtime.setChartIndex(createChartIndex(data)); runtime.setChartState(createChartState(data));
  const scene = runtime.updateScene(data), clusters = [...scene.clusters.values()];
  const first = clusters[0], last = clusters.at(-1);
  const paint = (extra = {}) => {
    calls.length = 0;
    renderCanvas({ canvas, scene, layers: ["clusterLabels"],
      camera: { x: 0, y: -first.y, k: 1 }, config: runtime.renderConfig, scales: runtime.scales, ...extra });
    return calls.filter(([method]) => method === "fillText").map((call) => call[1]);
  };
  const visible = paint();
  assert.ok(visible.includes(first.source.name));
  assert.ok(!visible.includes(last.source.name));
  assert.ok(!paint({ previousScene: scene, progress: 0.5 }).includes(last.source.name),
    "animation does not paint offscreen labels");
  const animatedSource = { ...scene, clusters: new Map(scene.clusters) };
  animatedSource.clusters.set(last.source.uid, { ...last, y: 2 * first.y - last.y });
  assert.ok(paint({ previousScene: animatedSource, progress: 0.5 }).includes(last.source.name),
    "a label moving through the viewport remains visible");
  assert.ok(paint({ fullScene: true }).includes(last.source.name));
  assert.ok(paint({ preview: { type: "cluster-drag", clusterOffsets: new Map([[last.source.uid, first.y - last.y]]) } })
    .includes(last.source.name));
  assert.equal(paint({ fullScene: true, camera: { x: 0, y: 0, k: 0.001 }, pixelRatio: 1 }).length, 0,
    "subpixel labels are not drawn even for a full-scene overview");
  assert.ok(paint({ fullScene: true, camera: { x: 0, y: 0, k: 0.1 }, pixelRatio: 1 }).length > 0,
    "readable labels remain available at larger scales");
});

test("Canvas label cache is used only for stable, unselected scenes", () => {
  const calls = [];
  const context = new Proxy({ measureText: (text) => ({ width: String(text).length * 8 }) }, {
    get: (target, key) => key in target ? target[key] : (...args) => calls.push([key, ...args]),
  });
  const canvas = { width: 0, height: 0, getContext: () => context,
    getBoundingClientRect: () => ({ width: 200, height: 100 }) };
  const data = normalizeChartData(createLargeTestingData({ clusterCount: 3, genesPerCluster: 2 }));
  const runtime = createChartRuntime(); runtime.setChartIndex(createChartIndex(data)); runtime.setChartState(createChartState(data));
  const scene = runtime.updateScene(data), cache = { paints: 0, clears: 0,
    paint({ draw }) { this.paints++; draw(context); return true; }, clear() { this.clears++; } };
  const options = { canvas, scene, config: runtime.renderConfig, scales: runtime.scales,
    camera: { x: 0, y: 0, k: 1 }, layers: ["clusterLabels"], clusterLabelCache: cache };
  renderCanvas(options);
  assert.equal(cache.paints, 1);
  assert.ok(calls.some(([name]) => name === "fillText"));
  renderCanvas({ ...options, highlightClusterIds: new Set([data.clusters[0].uid]) });
  renderCanvas({ ...options, preview: { type: "cluster-drag", clusterOffsets: new Map() } });
  renderCanvas({ ...options, previousScene: scene });
  assert.equal(cache.paints, 1);
  assert.equal(cache.clears, 3);
  const second = [...scene.clusters.values()][1];
  calls.length = 0;
  cache.paint = ({ draw }) => { draw(context, [second.y - 7, second.y - 6]); return true; };
  renderCanvas(options);
  assert.ok(calls.some(([method, value]) => method === "fillText" && value === second.source.name),
    "redraw candidates include antialiased ink just outside nominal label bounds");
});
