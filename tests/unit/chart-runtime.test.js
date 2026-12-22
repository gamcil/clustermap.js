import test from "node:test";
import assert from "node:assert/strict";

test("runtime keeps default interaction callbacks declarative", async () => {
  const { createChartRuntime } = await import("../../src/chart/runtime.js");
  const runtime = createChartRuntime();

  assert.equal(runtime.config.gene.shape.onClick, null);
  assert.equal(runtime.config.legend.onClickText, null);
  assert.equal(typeof runtime.anchorGene, "function");
  assert.equal(typeof runtime.updateScene, "function");
  assert.equal(typeof runtime.updateScales, "function");
  assert.equal("plot" in runtime, false);
  assert.equal("scale" in runtime, false);

  runtime.configure({ plot: { renderer: "canvas" } });
  assert.equal(runtime.config.plot.renderer, "canvas");
  assert.throws(
    () => runtime.configure({ plot: { renderer: "webgl" } }),
    /plot.renderer must be svg, canvas or webgpu/
  );
  assert.equal(runtime.config.plot.renderer, "canvas");
});

test("anchoring batches locus scale updates and reports only net flips", async () => {
  const [{ createChartRuntime }, { normalizeChartData }, { createChartIndex },
    { createChartState, getGeneState, getLocusOffset, getClusterOffset }] = await Promise.all([
    import("../../src/chart/runtime.js"), import("../../src/data/normalize.mjs"),
    import("../../src/data/index.mjs"), import("../../src/chart/state.mjs"),
  ]);
  const locus = (uid, genes) => ({ uid, start: 0, end: 200, genes });
  const gene = (uid, start, strand) => ({ uid, start, end: start + 20, strand });
  const data = normalizeChartData({ clusters: [
    { uid: "a", loci: [locus("la", [gene("a0", 10, 1)])] },
    { uid: "b", loci: [locus("lb", [gene("b0", 20, -1), gene("b1", 60, 1)])] },
    { uid: "c", loci: [locus("lc", [gene("c0", 40, -1)])] },
  ], links: [], groups: [{ uid: "g", genes: ["a0", "b0", "b1", "c0"] }], config: { updateGroups: false } });
  const runtime = createChartRuntime(), state = createChartState(data);
  runtime.setChartIndex(createChartIndex(data)); runtime.setChartState(state); runtime.updateScene(data);
  const scale = runtime.scales.locus, range = scale.range; let refreshes = 0;
  scale.range = function (...args) { if (args.length) refreshes++; return range.apply(this, args); };
  const anchor = data.clusters[0].loci[0].genes[0];
  const result = runtime.anchorGene(anchor, { flipMismatchedLoci: true });
  assert.deepEqual([...result.flippedLoci], ["lb", "lc"], "a locus is flipped at most once");
  assert.equal(refreshes, 1, "the locus scale is refreshed once for the batch");
  const midpoint = (record) => {
    const display = getGeneState(state, record);
    return runtime.scales.x((display.start + display.end) / 2) + getLocusOffset(state, record.locusUid) + getClusterOffset(state, record.clusterUid);
  };
  for (const { gene: record } of result.changes) assert.ok(Math.abs(midpoint(record) - midpoint(anchor)) < 1e-9);
});

for (const position of ["left", "centre", "right"]) test(`anchoring aligns displayed ${position} after flipping`, async () => {
  const [{ createChartRuntime }, { normalizeChartData }, { createChartIndex }, { createChartState, getGeneState, getLocusOffset, getClusterOffset }] = await Promise.all([
    import("../../src/chart/runtime.js"), import("../../src/data/normalize.mjs"), import("../../src/data/index.mjs"), import("../../src/chart/state.mjs"),
  ]);
  const data = normalizeChartData({ clusters: [
    { uid: "a", loci: [{ uid: "la", start: 0, end: 200, genes: [{ uid: "a0", start: 20, end: 100, strand: 1 }] }] },
    { uid: "b", loci: [{ uid: "lb", start: 0, end: 200, genes: [{ uid: "b0", start: 100, end: 130, strand: -1 }] }] },
  ], links: [], groups: [{ uid: "g", genes: ["a0", "b0"] }], config: { updateGroups: false } });
  const runtime = createChartRuntime(), state = createChartState(data);
  runtime.setChartIndex(createChartIndex(data)); runtime.setChartState(state); runtime.updateScene(data);
  const anchor = data.clusters[0].loci[0].genes[0], other = data.clusters[1].loci[0].genes[0];
  const result = runtime.anchorGene(anchor, { position, flipMismatchedLoci: true });
  assert.deepEqual([...result.flippedLoci], ["lb"]);
  const fraction = { left: 0, centre: 0.5, right: 1 }[position];
  const coordinate = (gene) => {
    const display = getGeneState(state, gene);
    return runtime.scales.x(display.start + (display.end - display.start) * fraction) + getLocusOffset(state, gene.locusUid) + getClusterOffset(state, gene.clusterUid);
  };
  assert.ok(Math.abs(coordinate(anchor) - coordinate(other)) < 1e-9);
});

test("colour scale resolves data domains without scanning links for fixed domains", async () => {
  const [{ createChartRuntime }, { createChartState }] = await Promise.all([
    import("../../src/chart/runtime.js"), import("../../src/chart/state.mjs"),
  ]);
  const runtime = createChartRuntime();
  const data = { clusters: [], links: [], groups: [] };
  runtime.setChartState(createChartState(data));
  data.links = { [Symbol.iterator]: () => { throw new Error("fixed domain scanned links"); } };
  runtime.updateScales(data);
  assert.deepEqual(runtime.scales.score.domain(), [0, 1]);
  const originalMidpoint = runtime.scales.score(0.5);
  runtime.configure({ colourBar: { minColour: "#ff0000", maxColour: "#0000ff" } });
  runtime.updateScales(data);
  assert.equal(runtime.scales.score(0), "rgb(255, 0, 0)");
  assert.equal(runtime.scales.score(1), "rgb(0, 0, 255)");
  assert.equal(runtime.scales.score(0.5), "rgb(128, 0, 128)");
  runtime.configure({ colourBar: { minColour: "#ffffff", maxColour: "#000000" } });
  runtime.updateScales(data);
  assert.equal(runtime.scales.score(0.5), originalMidpoint);
  data.links = [{ identity: 0.8 }, { identity: 0.2 }, { identity: NaN }];
  runtime.configure({ colourBar: { domain: { minMode: "data", maxMode: "data" } } });
  runtime.updateScales(data);
  assert.deepEqual(runtime.scales.score.domain(), [0.2, 0.8]);
  data.links = [{ identity: 0.5 }];
  runtime.updateScales(data);
  assert.deepEqual(runtime.scales.score.domain(), [0.495, 0.505]);
  data.links = [];
  runtime.updateScales(data);
  assert.deepEqual(runtime.scales.score.domain(), [0, 1]);
});

test("scene patches retain nonadjacent links and reveal them after row changes", async () => {
  const [{ createChartRuntime }, { normalizeChartData }, { createChartIndex },
    { createChartState, setClusterOffset }] = await Promise.all([
    import("../../src/chart/runtime.js"), import("../../src/data/normalize.mjs"),
    import("../../src/data/index.mjs"), import("../../src/chart/state.mjs"),
  ]);
  const data = normalizeChartData({ clusters: ["a", "b", "c"].map((uid) => ({ uid,
    loci: [{ uid: `l-${uid}`, start: 0, end: 100,
      genes: [{ uid: `g-${uid}`, start: 10, end: 20, strand: 1 }] }] })),
    links: [{ uid: "ac", query: { uid: "g-a" }, target: { uid: "g-c" }, identity: 0.9 }],
    groups: [{ uid: "group", genes: ["g-a", "g-c"] }], config: { updateGroups: false } });
  const runtime = createChartRuntime(), state = createChartState(data);
  runtime.setChartIndex(createChartIndex(data)); runtime.setChartState(state);
  const initial = runtime.updateScene(data);
  assert.equal(initial.links.get("ac").visible, false);
  assert.equal(initial.links.geometry.size, 0, "nonadjacent links have no retained scene layout");
  assert.equal(initial.links.get("ac").anchors, null);
  assert.equal(initial.links.get("ac").bounds, null);
  assert.equal(initial.links.get("ac").labelPosition, null);
  const byGene = initial.linksByGene, get = byGene.get;
  byGene.get = () => { throw new Error("row translations must use adjacent pair indexes"); };
  setClusterOffset(state, "a", 10);
  const moved = runtime.updateScene(data, { sourceScene: initial, changes: { clusters: ["a"] } });
  assert.deepEqual(moved.links.get("ac"), initial.links.get("ac"));
  state.clusterOrder = ["a", "c", "b"];
  const reordered = runtime.updateScene(data, { sourceScene: moved, changes: {} });
  assert.equal(reordered.links.get("ac").visible, true);
  assert.ok(reordered.index.links.boundsById.has("ac"));
  assert.equal(initial.links.get("ac").visible, false);
  byGene.get = get;
});

test("lazy link visibility is retained by the scene that created it", async () => {
  const [{ createChartRuntime }, { normalizeChartData }, { createChartIndex }, { createChartState }] = await Promise.all([
    import("../../src/chart/runtime.js"), import("../../src/data/normalize.mjs"),
    import("../../src/data/index.mjs"), import("../../src/chart/state.mjs"),
  ]);
  const ids = ["a", "b", "c"];
  const data = normalizeChartData({ clusters: ids.map((uid) => ({ uid,
    loci: [{ uid: `l-${uid}`, start: 0, end: 100, genes: [{ uid: `g-${uid}`, start: 10, end: 20, strand: 1 }] }] })),
    links: [{ uid: "ac", query: { uid: "g-a" }, target: { uid: "g-c" }, identity: 0.6 }],
    groups: [{ uid: "group", genes: ids.map((uid) => `g-${uid}`) }], config: { updateGroups: false } });
  const runtime = createChartRuntime();
  runtime.setChartIndex(createChartIndex(data)); runtime.setChartState(createChartState(data));
  const before = runtime.updateScene(data);
  runtime.configure({ link: { threshold: 0.9 } });
  const after = runtime.updateScene(data);
  assert.equal(before.links.get("ac").allowed, true);
  assert.equal(after.links.get("ac").allowed, false);
});

test("row translations and reorder patches match a full scene rebuild", async () => {
  const [{ createChartRuntime }, { normalizeChartData }, { createChartIndex },
    { createChartState, setClusterOffset, setLocusOffset }] = await Promise.all([
    import("../../src/chart/runtime.js"), import("../../src/data/normalize.mjs"),
    import("../../src/data/index.mjs"), import("../../src/chart/state.mjs"),
  ]);
  const ids = ["a", "b", "c", "d", "e"];
  const links = [];
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
    links.push({ uid: `${ids[i]}-${ids[j]}`, query: { uid: `g-${ids[i]}` },
      target: { uid: `g-${ids[j]}` }, identity: 0.9 });
  }
  const data = normalizeChartData({ clusters: ids.map((uid) => ({ uid,
    loci: [{ uid: `l-${uid}`, start: 0, end: 100,
      genes: [{ uid: `g-${uid}`, start: 10, end: 20, strand: 1 }] }] })),
    links, groups: [{ uid: "group", genes: ids.map((uid) => `g-${uid}`) }], config: { updateGroups: false } });
  const runtime = createChartRuntime(), state = createChartState(data);
  const { allIndexedIds } = await import("../../src/scene/spatialIndex.mjs");
  runtime.setChartIndex(createChartIndex(data)); runtime.setChartState(state);
  let scene = runtime.updateScene(data);
  const compare = (patched, rebuilt) => {
    assert.deepEqual([...patched.links].map(([uid, link]) => [uid, link.visible, link.anchors]),
      [...rebuilt.links].map(([uid, link]) => [uid, link.visible, link.anchors]));
    assert.deepEqual([...patched.index.links.boundsById.keys()].sort(), [...rebuilt.index.links.boundsById.keys()].sort());
    assert.deepEqual(allIndexedIds(patched.index.links), allIndexedIds(rebuilt.index.links));
  };
  setClusterOffset(state, "b", 25);
  let patched = runtime.updateScene(data, { sourceScene: scene, changes: { clusters: ["b"] } });
  compare(patched, runtime.updateScene(data));
  scene = patched;
  state.clusterOrder = ["e", "b", "a", "d", "c"];
  patched = runtime.updateScene(data, { sourceScene: scene, changes: {} });
  compare(patched, runtime.updateScene(data));
  scene = patched;
  setLocusOffset(state, "l-b", 15);
  const byGene = scene.linksByGene, get = byGene.get;
  byGene.get = () => { throw new Error("locus scene patches must use adjacent pair indexes"); };
  patched = runtime.updateScene(data, { sourceScene: scene, changes: { loci: ["l-b"] } });
  byGene.get = get;
  compare(patched, runtime.updateScene(data));
});

test("runtime applies best-only link visibility to the shared scene", async () => {
  const [
    { createChartRuntime },
    { normalizeChartData },
    { createChartIndex },
    { createChartState },
  ] = await Promise.all([
    import("../../src/chart/runtime.js"),
    import("../../src/data/normalize.mjs"),
    import("../../src/data/index.mjs"),
    import("../../src/chart/state.mjs"),
  ]);
  const data = normalizeChartData({
    clusters: [
      {
        uid: "left",
        name: "Left",
        loci: [{
          uid: "left-locus", start: 0, end: 100,
          genes: [{ uid: "query", start: 10, end: 20, strand: 1 }],
        }],
      },
      {
        uid: "right",
        name: "Right",
        loci: [{
          uid: "right-locus", start: 0, end: 100,
          genes: [
            { uid: "lower-target", start: 10, end: 20, strand: 1 },
            { uid: "higher-target", start: 40, end: 50, strand: 1 },
          ],
        }],
      },
    ],
    links: [
      { uid: "lower", query: { uid: "query" }, target: { uid: "lower-target" }, identity: 0.6 },
      { uid: "higher", query: { uid: "query" }, target: { uid: "higher-target" }, identity: 0.9 },
    ],
    groups: [{ uid: "group", label: "Group", genes: ["query", "lower-target", "higher-target"] }],
  });
  const runtime = createChartRuntime();
  const index = createChartIndex(data);
  runtime.setChartIndex(index);
  runtime.setChartState(createChartState(data));
  runtime.configure({ link: { bestOnly: true } });

  const scene = runtime.updateScene(data);
  assert.equal(scene.linksByGene, index.linksByGeneId);
  assert.equal(scene.linksByClusterPair, index.linksByClusterPair);
  assert.equal(scene.links.get("lower").allowed, false);
  assert.equal(scene.links.get("lower").visible, false);
  assert.equal(scene.links.get("higher").allowed, true);
  assert.equal(scene.links.get("higher").visible, true);
});

test("runtime accepts initial locus offsets in sequence-coordinate units", async () => {
  const [
    { createChartRuntime },
    { normalizeChartData },
    { createChartIndex },
    { createChartState, setLocusOffset },
  ] = await Promise.all([
    import("../../src/chart/runtime.js"),
    import("../../src/data/normalize.mjs"),
    import("../../src/data/index.mjs"),
    import("../../src/chart/state.mjs"),
  ]);
  const data = normalizeChartData({
    clusters: [{
      uid: "cluster",
      loci: [
        { uid: "aligned", offset: -500, start: 0, end: 100, genes: [] },
        { uid: "packed", start: 0, end: 100, genes: [] },
      ],
    }],
    links: [],
    groups: [],
  });
  const runtime = createChartRuntime();
  const state = createChartState(data);
  runtime.setChartIndex(createChartIndex(data));
  runtime.setChartState(state);
  runtime.updateScales(data);

  assert.equal(
    runtime.scales.locus("aligned"),
    runtime.scales.x(-500) - runtime.scales.x(0)
  );
  assert.notEqual(runtime.scales.locus("packed"), runtime.scales.locus("aligned"));

  setLocusOffset(state, "aligned", 42);
  runtime.updateScales(data);
  assert.equal(runtime.scales.locus("aligned"), 42);
});


test("presentation configuration scene matches a full rebuild", async () => {
  const [{ createChartRuntime }, { normalizeChartData }, { createChartIndex }, { createChartState }] = await Promise.all([
    import("../../src/chart/runtime.js"), import("../../src/data/normalize.mjs"),
    import("../../src/data/index.mjs"), import("../../src/chart/state.mjs"),
  ]);
  const data = normalizeChartData({ clusters: ["a", "b"].map((uid) => ({ uid, name: uid,
    loci: [{ uid: `l-${uid}`, start: 0, end: 100, genes: [{ uid: `g-${uid}`, start: 10, end: 20, strand: 1 }] }] })),
    links: [{ uid: "ab", query: { uid: "g-a" }, target: { uid: "g-b" }, identity: 0.9 }],
    groups: [{ uid: "group", genes: ["g-a", "g-b"] }], config: { updateGroups: false } });
  const runtime = createChartRuntime();
  runtime.setChartIndex(createChartIndex(data)); runtime.setChartState(createChartState(data));
  const initial = runtime.updateScene(data);
  runtime.configure({ cluster: { labelAlignment: "left" }, tree: { leafGuide: { show: true } } });
  const patched = runtime.updateScene(data, { sourceScene: initial, changes: { presentationOnly: true, clusterLabels: true } });
  const rebuilt = runtime.updateScene(data);
  assert.deepEqual([...patched.clusters], [...rebuilt.clusters]);
  assert.deepEqual([...patched.links], [...rebuilt.links]);
  assert.deepEqual(patched.annotations, rebuilt.annotations);
});

for (const [name, effects, options] of [
  ["link edit", { refilterLinks: true }],
  ["unknown edit", {}],
  ["row visibility change", { refilterLinks: false, presentationOnly: true }, { reuseScene: false }],
]) test(`runtime invalidates cached filtering for a ${name} before later geometry reuse`, async () => {
  const [{ createChartRuntime }, { normalizeChartData }, { createChartIndex }, { createChartState }, { applyChartOperations }] = await Promise.all([
    import("../../src/chart/runtime.js"), import("../../src/data/normalize.mjs"),
    import("../../src/data/index.mjs"), import("../../src/chart/state.mjs"), import("../../src/data/operations.mjs"),
  ]);
  const data = normalizeChartData({ clusters: ["a", "b"].map((uid) => ({ uid,
    loci: [{ uid: `l-${uid}`, start: 0, end: 100, genes: [{ uid: `g-${uid}`, start: 10, end: 30, strand: 1 }] }] })),
    links: [{ uid: "ab", query: { uid: "g-a" }, target: { uid: "g-b" }, identity: 0.9 }],
    groups: [{ uid: "group", genes: ["g-a", "g-b"] }], config: { updateGroups: false } });
  const runtime = createChartRuntime(), index = createChartIndex(data);
  runtime.configure({ link: { threshold: 0.5 } });
  runtime.setChartIndex(index); runtime.setChartState(createChartState(data));
  const before = runtime.updateScene(data);
  assert.equal(before.links.get("ab").allowed, true);
  applyChartOperations(data, index, [{ type: "links.update", ids: ["ab"], changes: { identity: 0.1 } }]);
  runtime.applyEffects(effects, options);
  const reused = runtime.updateScene(data, { changes: { reuseLinkFilter: true } });
  const rebuilt = runtime.updateScene(data);
  assert.equal(reused.links.get("ab").allowed, false);
  assert.equal(reused.links.get("ab").visible, rebuilt.links.get("ab").visible);
  assert.equal(before.links.get("ab").allowed, true, "retained source visibility stays unchanged");
});
