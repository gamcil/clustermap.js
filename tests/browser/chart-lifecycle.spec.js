import { test, expect } from "@playwright/test";

test("cached cluster labels match Canvas across pans and fall back when invalidated", async ({ page }) => {
  await page.goto("http://127.0.0.1:8080/demo/?test=1");
  const result = await page.evaluate(async () => {
    const { createClusterLabelCache } = await import("/src/renderers/clusterLabelCache.mjs");
    const cache = createClusterLabelCache(), scene = {}, config = {};
    const canvas = () => { const element = document.createElement("canvas"); element.width = 640; element.height = 320; return element; };
    const cached = canvas(), direct = canvas(), a = cached.getContext("2d"), b = direct.getContext("2d");
    const labels = Array.from({ length: 100 }, (_, i) => ({ y: i * 7, name: `Genome ${i}`, details: `Contig ${i}:1-500` }));
    let calls = 0;
    const draw = (ctx, dirty) => {
      ctx.fillStyle = "black"; ctx.textAlign = "end";
      for (const label of labels) {
        const top = (label.y - 4) * 2 + camera.y * 2, bottom = (label.y + 22) * 2 + camera.y * 2;
        if (dirty && (top > dirty[1] || bottom < dirty[0])) continue;
        ctx.font = "bold 12px sans-serif"; ctx.textBaseline = "alphabetic"; ctx.fillText(label.name, 250, label.y + 8);
        ctx.font = "10px sans-serif"; ctx.textBaseline = "top"; ctx.fillText(label.details, 250, label.y + 12); calls += 2;
      }
    };
    let camera = { x: 0, y: 0, k: 1 }, mismatches = 0, hits = 0, incrementalCalls = 0;
    for (let step = 0; step < 8; step++) {
      camera = { ...camera, x: step > 4 ? 0.5 : 0, y: -step * 2 };
      for (const ctx of [a, b]) { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, 640, 320); ctx.setTransform(2, 0, 0, 2, camera.x * 2, camera.y * 2); }
      calls = 0;
      const hit = cache.paint({ canvas: cached, context: a, scene, config, camera, pixelRatio: 2, width: 320, height: 160, draw });
      if (!hit) draw(a); else { hits++; if (step > 1) incrementalCalls += calls; }
      draw(b);
      const left = a.getImageData(0, 0, 640, 320).data, right = b.getImageData(0, 0, 640, 320).data;
      for (let i = 0; i < left.length; i++) if (left[i] !== right[i]) mismatches++;
    }
    camera = { ...camera, x: camera.x + 0.1 };
    const fractional = cache.paint({ canvas: cached, context: a, scene, config, camera, pixelRatio: 2, width: 320, height: 160, draw });
    const oversized = cache.paint({ canvas: cached, context: a, scene, config, camera, pixelRatio: 2, width: 5000, height: 5000, draw });
    cache.destroy();
    return { mismatches, hits, incrementalCalls, fractional, oversized };
  });
  expect(result.mismatches).toBe(0);
  expect(result.hits).toBe(7);
  expect(result.incrementalCalls).toBeLessThan(6 * 200);
  expect(result.fractional).toBe(false);
  expect(result.oversized).toBe(false);
});

for (const renderer of ["svg", "canvas"]) {
  test(`label alignment and tree guides reuse link data with ${renderer}`, async ({ page }) => {
    await page.goto(`http://127.0.0.1:8080/demo/?fixture=burnettii&test=1&renderer=${renderer}`);
    await page.waitForFunction(() => Boolean(window.__demoChart));
    const result = await page.evaluate(async (renderer) => {
      const chart = window.__demoChart;
      const { CompactLinkStore } = await import("/dist/clustermap.mjs");
      const store = CompactLinkStore.prototype, identityAt = store.identityAt; let iterations = 0;
      store.identityAt = function (position) { iterations++; return identityAt.call(this, position); };
      chart.clearHistory();
      chart.config({ cluster: { alignLabels: true, labelAlignment: "left" } });
      const anchor = renderer === "svg" ? document.querySelector("g.clusterInfo text.clusterText").getAttribute("text-anchor") : null;
      chart.config({ tree: { leafGuide: { show: true } } });
      const shown = chart.config().tree.leafGuide.show;
      const guides = renderer === "svg" ? document.querySelectorAll("line.tree-leaf-guide").length : null;
      chart.undo(); const undone = chart.config().tree.leafGuide.show;
      chart.redo(); const redone = chart.config().tree.leafGuide.show;
      const canUndo = chart.canUndo();
      chart.config({ tree: { width: chart.config().tree.width + 10 } });
      chart.config({ cluster: { spacing: chart.config().cluster.spacing + 10 } });
      const beforeFilterChange = iterations;
      chart.config({ link: { threshold: 0.95 } });
      const afterFilterChange = iterations;
      store.identityAt = identityAt;
      return { beforeFilterChange, afterFilterChange, anchor, shown, guides, undone, redone, canUndo };
    }, renderer);
    expect(result.beforeFilterChange).toBe(0);
    expect(result.afterFilterChange).toBeGreaterThan(0);
    if (renderer === "svg") { expect(result.anchor).toBe("start"); expect(result.guides).toBeGreaterThan(0); }
    expect(result.shown).toBe(true);
    expect(result.undone).toBe(false);
    expect(result.redone).toBe(true);
    expect(result.canUndo).toBe(true);
  });
}

for (const renderer of ["canvas", "webgpu"]) {
  test(`minimap configuration retains biological geometry with ${renderer}`, async ({ page }) => {
    await page.goto(`http://127.0.0.1:8080/demo/?test=1&renderer=${renderer}`);
    await page.waitForFunction(() => Boolean(window.__demoChart));
    const result = await page.evaluate(async () => {
      const chart = window.__demoChart;
      chart.config({ plot: { transitionDuration: 0, minimap: { show: false } } });
      chart.clearHistory();
      const { CompactLinkStore } = await import("/dist/clustermap.mjs");
      const getAt = CompactLinkStore.prototype.getAt; let reads = 0;
      CompactLinkStore.prototype.getAt = function (...args) { reads++; return getAt.apply(this, args); };
      try {
        chart.config({ plot: { minimap: { show: true, width: 250, height: 120, margin: 8, showLinks: true } } });
        const shown = chart.config().plot.minimap.show;
        const visible = getComputedStyle(document.querySelector("canvas.clusterMapMinimap")).display !== "none";
        chart.undo(); const undone = chart.config().plot.minimap.show;
        chart.redo(); const redone = chart.config().plot.minimap.show;
        return { reads, shown, visible, undone, redone };
      } finally { CompactLinkStore.prototype.getAt = getAt; }
    });
    expect(result).toEqual({ reads: 0, shown: true, visible: true, undone: false, redone: true });
  });
}

test("link edits invalidate filtering before later geometry-only configuration changes", async ({ page }) => {
  await page.goto("http://127.0.0.1:8080/demo/?test=1");
  await page.waitForFunction(() => Boolean(window.__demoChart));
  const result = await page.evaluate(() => {
    const chart = window.__demoChart;
    chart.config({ link: { threshold: 0, bestOnly: false }, plot: { transitionDuration: 0 } });
    const uid = [...chart.data().links.values()].find((link) => !link.hidden).uid;
    const rendered = () => [...document.querySelectorAll("g.geneLinkG")].some((node) => d3.select(node).datum().uid === uid);
    const before = rendered();
    chart.clearHistory();
    chart.patch([{ type: "links.update", ids: [uid], changes: { hidden: true } }]);
    const hidden = rendered();
    chart.config({ cluster: { spacing: chart.config().cluster.spacing + 10 } });
    const afterGeometry = rendered();
    chart.undo(); chart.undo();
    return { before, hidden, afterGeometry, restored: rendered() };
  });
  expect(result).toEqual({ before: true, hidden: false, afterGeometry: false, restored: true });
});

for (const renderer of ["svg", "canvas"]) {
  test(`tree replacement updates figure bounds before fitting with ${renderer}`, async ({ page }) => {
    await page.goto(`http://127.0.0.1:8080/demo/?fixture=burnettii&test=1&renderer=${renderer}`);
    await page.waitForFunction(() => Boolean(window.__demoChart));
    const result = await page.evaluate(() => {
      const chart = window.__demoChart, tree = chart.tree();
      chart.tree(null);
      chart.config({ plot: { minZoom: 0.01, transitionDuration: 0 } });
      const without = chart.figureBounds();
      chart.tree(tree).fitFigure({ minimumReadableScale: 0 });
      const fitted = chart.figureBounds();
      const surface = document.querySelector(".clusterMapFigureSurface");
      const surfaceWidth = parseFloat(surface.style.width);
      chart.config({ plot: { minZoom: 0.02 } });
      return { without, fitted, afterRedraw: chart.figureBounds(), surfaceWidth,
        refreshedSurfaceWidth: parseFloat(surface.style.width) };
    });
    expect(result.fitted.minX).toBeLessThan(result.without.minX);
    expect(result.fitted.minX).toBeCloseTo(result.afterRedraw.minX, 8);
    expect(result.surfaceWidth).toBeCloseTo(result.refreshedSurfaceWidth, 8);
  });
}

test("renderer status exposes WebGPU fallback to the host", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "gpu", { configurable: true, value: undefined }));
  await page.goto("http://127.0.0.1:8080/demo/?test=1");
  await page.waitForFunction(() => Boolean(window.__demoChart));
  await page.evaluate(() => {
    const chart = window.__demoChart;
    window.__rendererEvents = [];
    chart.on("change", (event) => { if (event.type === "renderer.change") window.__rendererEvents.push(event.renderer); });
    chart.config({ plot: { renderer: "webgpu", transitionDuration: 0 } });
  });
  await expect.poll(() => page.evaluate(() => window.__demoChart.rendererStatus().state)).toBe("fallback");
  const result = await page.evaluate(() => ({ status: window.__demoChart.rendererStatus(), events: window.__rendererEvents }));
  expect(result.status).toEqual({ requested: "webgpu", active: "canvas", state: "fallback", reason: "WebGPU is unavailable." });
  expect(result.events.map((event) => event.state)).toEqual(["initializing", "fallback"]);
});

test("tree replacement preserves biological data, validates atomically and clears history", async ({ page }) => {
  await page.goto("http://127.0.0.1:8080/demo/?fixture=burnettii&test=1");
  await page.waitForFunction(() => Boolean(window.__demoChart));
  const result = await page.evaluate(() => {
    const chart = window.__demoChart;
    const data = chart.data();
    const links = data.links, clusters = data.clusters, groups = data.groups;
    const original = chart.tree();
    const order = chart.state().clusterOrder;
    chart.config({ plot: { transitionDuration: 0 } });
    chart.tree(null);
    const removed = !chart.data().tree && !chart.canUndo();
    const retainedOrder = chart.state().clusterOrder;
    const returned = chart.tree(original) === chart;
    original.nodes[0].uid = "changed-by-caller";
    const copy = chart.tree();
    copy.nodes[0].uid = "changed-by-getter";
    const preserved = chart.data() === data && data.links === links && data.clusters === clusters && data.groups === groups;
    const restoredOrder = chart.state().clusterOrder;
    let rejected = false;
    try { chart.tree({ root: "missing", nodes: [] }); } catch (error) { rejected = error instanceof TypeError; }
    return { removed, returned, retainedOrder, restoredOrder, order, preserved, rejected,
      node: chart.tree().nodes[0].uid, history: chart.canUndo(), hasTree: Boolean(chart.exportProject().data.tree) };
  });
  expect(result.removed).toBe(true);
  expect(result.returned).toBe(true);
  expect(result.retainedOrder).toEqual(result.order);
  expect(result.restoredOrder).toEqual(result.order);
  expect(result.preserved).toBe(true);
  expect(result.rejected).toBe(true);
  expect(result.node).not.toMatch(/changed-by/);
  expect(result.history).toBe(false);
  expect(result.hasTree).toBe(true);
});

test("tree replacement retains excluded rows and projects the visible tree", async ({ page }) => {
  await page.goto("http://127.0.0.1:8080/demo/?fixture=burnettii&test=1&renderer=canvas");
  await page.waitForFunction(() => Boolean(window.__demoChart));
  const result = await page.evaluate(() => {
    const chart = window.__demoChart;
    const tree = chart.tree();
    const excluded = chart.data().clusters[0].uid;
    chart.remove({ clusters: [excluded] });
    chart.tree(null).tree(tree);
    return { excluded, state: chart.state(), visible: chart.visibleData().clusters.map((cluster) => cluster.uid),
      treeLeaves: chart.visibleData().tree.nodes.filter((node) => !node.children).map((node) => node.cluster),
      fullTree: chart.tree().nodes.filter((node) => !node.children).map((node) => node.cluster) };
  });
  expect(result.state.excludedClusters).toContain(result.excluded);
  expect(result.visible).not.toContain(result.excluded);
  expect(result.treeLeaves).not.toContain(result.excluded);
  expect(result.fullTree).toContain(result.excluded);
});

for (const renderer of ["svg", "canvas", "webgpu"]) {
  test(`${renderer}: span links survive edits, flips, exclusion and project reload`, async ({ page }) => {
    await page.goto("http://127.0.0.1:8080/demo/?test=1");
    await page.addScriptTag({ url: "/node_modules/d3/dist/d3.min.js" });
    const result = await page.evaluate(async (renderer) => {
      const { ClusterMap } = await import("/dist/clustermap.mjs");
      const host = document.createElement("div"); host.style.cssText = "width:800px;height:400px"; document.body.append(host);
      const clusters = ["a", "b"].map((uid) => ({ uid, name: uid, loci: [{ uid: `l-${uid}`, start: 100, end: 200,
        genes: [{ uid: `g-${uid}`, start: 110, end: 130, strand: 1 }] }] }));
      const links = [{ uid: "dna", query: { kind: "span", locusId: "l-a", start: 110, end: 140, source: { name: "query" } },
        target: { kind: "span", locusId: "l-b", start: 120, end: 150 }, orientation: -1, identity: 0.9, metadata: { method: "alignment" } }];
      const chart = ClusterMap().config({ plot: { renderer, transitionDuration: 0 }, link: { groupColour: true } });
      d3.select(host).datum({ clusters, links, groups: [], config: { updateGroups: false } }).call(chart);
      const paths = () => [...new DOMParser().parseFromString(chart.exportSvg(), "image/svg+xml").querySelectorAll("path.geneLink")]
        .map((path) => path.getAttribute("d")).filter(Boolean);
      const initial = paths();
      const canvas = renderer === "canvas" ? host.querySelector("canvas.clusterMapCanvas") : null;
      const beforePixels = canvas?.toDataURL();
      chart.flipLoci(["l-a"]); const flipped = paths();
      chart.flipLoci(["l-a"]); const restored = paths();
      chart.patch([{ type: "links.update", ids: ["dna"], changes: { hidden: true } }]); const hidden = paths();
      const pixelsChanged = canvas ? canvas.toDataURL() !== beforePixels : null;
      chart.undo(); const undo = paths();
      chart.remove({ clusters: ["b"] }); const excluded = paths();
      chart.undo(); const returned = paths();
      const snapshot = JSON.parse(await chart.exportProjectBlob().text()); chart.loadProject(snapshot); const loaded = paths();
      const loadedLink = chart.data().links.getAt(0);
      chart.trimLoci(["l-a"]); const trimmed = paths(); chart.undo(); const untrimmed = paths();
      chart.config({ plot: { scaleGenes: false } }); const packed = paths();
      chart.destroy(); host.remove();
      return { initial, flipped, restored, hidden, undo, excluded, returned, loaded, loadedLink, trimmed, untrimmed, packed, pixelsChanged };
    }, renderer);
    expect(result.initial).toHaveLength(1);
    expect(result.flipped).not.toEqual(result.initial);
    expect(result.restored).toHaveLength(1);
    expect(result.hidden).toHaveLength(0);
    if (renderer === "canvas") expect(result.pixelsChanged).toBe(true);
    expect(result.undo).toHaveLength(1);
    expect(result.excluded).toHaveLength(0);
    expect(result.returned).toHaveLength(1);
    expect(result.loaded).toHaveLength(1);
    expect(result.loadedLink).toMatchObject({ metadata: { method: "alignment" }, query: { source: { name: "query" } } });
    expect(result.trimmed).toHaveLength(0);
    expect(result.untrimmed).toHaveLength(1);
    expect(result.packed).toHaveLength(0);
  });
}

test("compact span links preserve edits and the shared base through figure save and load", async ({ page }) => {
  await page.goto("http://127.0.0.1:8080/demo/?test=1");
  await page.addScriptTag({ url: "/node_modules/d3/dist/d3.min.js" });
  const result = await page.evaluate(async () => {
    const { ClusterMap, CompactLinkStore } = await import("/dist/clustermap.mjs");
    const host = document.createElement("div"); host.style.cssText = "width:800px;height:400px"; document.body.append(host);
    const clusters = ["a", "b"].map((uid) => ({ uid, name: uid, loci: [{ uid: `l-${uid}`, start: 100, end: 200,
      genes: [{ uid: `g-${uid}`, start: 110, end: 130, strand: 1 }] }] }));
    const base = new CompactLinkStore({ genes: ["g-a", "g-b"], query: new Uint32Array([0, 0]), target: new Uint32Array([1, 1]),
      identity: new Float32Array([0.9, 0.8]), similarity: new Float32Array([1, 1]), spans: {
        loci: ["l-a", "l-b"], kinds: new Uint8Array([0, 3]), orientation: new Int8Array([0, -1]),
        queryStart: new Float64Array([0, 110]), queryEnd: new Float64Array([0, 140]),
        targetStart: new Float64Array([0, 120]), targetEnd: new Float64Array([0, 150]),
      } });
    const chart = ClusterMap().config({ plot: { renderer: "canvas", transitionDuration: 0 } });
    d3.select(host).datum({ clusters, links: base, groups: [{ uid: "group", genes: ["g-a", "g-b"] }], config: { updateGroups: false } }).call(chart);
    const count = () => [...new DOMParser().parseFromString(chart.exportSvg(), "image/svg+xml").querySelectorAll("path.geneLink")]
      .filter((path) => path.getAttribute("d")).length;
    const initial = count();
    chart.patch([{ type: "links.update", ids: ["link-1"], changes: { label: "alignment" } }]);
    chart.patch([{ type: "links.delete", ids: ["link-0"] }]);
    const snapshot = JSON.parse(await chart.exportProjectBlob({ base }).text());
    chart.loadProject(snapshot, { base });
    const loaded = { count: count(), link: chart.data().links.getAt(0), baseSize: base.size };
    chart.remove({ clusters: ["b"] }); const excluded = count();
    chart.undo(); const restored = count();
    chart.destroy(); host.remove();
    return { initial, loaded, excluded, restored };
  });
  expect(result.initial).toBe(2);
  expect(result.loaded.count).toBe(1);
  expect(result.loaded.link).toMatchObject({ uid: "link-1", query: { kind: "span", locusId: "l-a" },
    target: { kind: "span", locusId: "l-b" }, orientation: -1, label: "alignment" });
  expect(result.loaded.baseSize).toBe(2);
  expect(result.excluded).toBe(0);
  expect(result.restored).toBe(1);
});

for (const renderer of ["svg", "canvas", "webgpu"]) test(`factorised links render, edit, and reopen against their base with ${renderer}`, async ({ page }) => {
  await page.goto("http://127.0.0.1:8080/demo/?test=1");
  await page.addScriptTag({ url: "/node_modules/d3/dist/d3.min.js" });
  const result = await page.evaluate(async (renderer) => {
    const { ClusterMap, FactorisedMatches } = await import("/dist/clustermap.mjs");
    const host = document.createElement("div"); host.style.cssText = "width:800px;height:400px"; document.body.append(host);
    const clusters = ["a", "b", "c"].map((uid) => ({ uid, name: uid, loci: [{ uid: `l-${uid}`, start: 0, end: 100,
      genes: [{ uid, start: 10, end: 30, strand: 1 }] }] }));
    const base = new FactorisedMatches({ genes: ["a", "b", "c"], geneClusterRanks: new Uint32Array([0, 1, 2]),
      setOffsets: new Uint32Array([0, 3]), setGenes: new Uint32Array([0, 1, 2]),
      querySet: new Uint32Array([0]), targetSet: new Uint32Array([0]), identity: new Float32Array([1]), similarity: new Float32Array([1]) });
    const chart = ClusterMap().config({ plot: { renderer, transitionDuration: 0 } });
    d3.select(host).datum({ clusters, links: base, groups: [] }).call(chart);
    const readBase = chart.data().links.has([...base.values()][0].uid);
    let unsupportedProject = false;
    try { chart.exportProject(); } catch (error) { unsupportedProject = /original link base/.test(error.message); }
    const count = () => [...new DOMParser().parseFromString(chart.exportSvg(), "image/svg+xml").querySelectorAll("path.geneLink")]
      .filter((path) => path.getAttribute("d")).length;
    const initial = count();
    const uid = [...base.linksForClusters(0, 1)][0].uid;
    const view = chart.data().links;
    const queryInterface = view.has(uid) && view.get(uid).uid === uid &&
      [...view.values()].some((link) => link.uid === uid) &&
      [...view.forClusters("a", "b")].some((link) => link.uid === uid) &&
      [...view.forGene("a")].some((link) => link.uid === uid);
    chart.remove({ clusters: ["b"] });
    const visibleScope = [...chart.visibleData().links.forClusters("a", "b")].length === 0 &&
      [...chart.data().links.forClusters("a", "b")].some((link) => link.uid === uid);
    chart.undo();
    chart.patch([{ type: "links.update", ids: [uid], changes: { label: "edited" } }]);
    chart.patch([{ type: "links.delete", ids: [uid] }]);
    const retainedScope = [...view.forClusters("a", "b")].some((link) => link.uid === uid) &&
      ![...chart.data().links.forClusters("a", "b")].some((link) => link.uid === uid);
    const deleted = count(); chart.undo(); const restored = count();
    const snapshot = JSON.parse(await chart.exportProjectBlob({ base }).text());
    const objectSnapshot = chart.exportProject({ base });
    chart.loadProject(snapshot, { base });
    const reopened = count();
    chart.destroy(); host.remove();
    return { initial, deleted, restored, reopened, edits: snapshot.linkEdits, readBase, queryInterface, visibleScope, retainedScope, unsupportedProject,
      sameFormat: snapshot.format === "clinker-project" && objectSnapshot.format === snapshot.format &&
        JSON.stringify(objectSnapshot.linkEdits) === JSON.stringify(snapshot.linkEdits) && !("links" in snapshot.data) };
  }, renderer);
  expect(result.initial).toBe(2);
  expect(result.deleted).toBe(1);
  expect(result.restored).toBe(2);
  expect(result.reopened).toBe(2);
  expect(result.edits.updates).toHaveLength(1);
  expect(result.readBase).toBe(true);
  expect(result.queryInterface).toBe(true);
  expect(result.visibleScope).toBe(true);
  expect(result.retainedScope).toBe(true);
  expect(result.unsupportedProject).toBe(true);
  expect(result.sameFormat).toBe(true);
});

test("initial supplied groups are preserved and later link edits still regroup", async ({ page }) => {
  await page.goto("http://127.0.0.1:8080/demo/?test=1");
  await page.addScriptTag({ url: "/node_modules/d3/dist/d3.min.js" });
  const result = await page.evaluate(async () => {
    const { ClusterMap, FactorisedMatches } = await import("/dist/clustermap.mjs");
    const clusters = ["a", "b", "c"].map((uid) => ({ uid, loci: [{ uid: `l-${uid}`, start: 0, end: 100,
      genes: [{ uid, start: 10, end: 30, strand: 1 }] }] }));
    const base = new FactorisedMatches({ genes: ["a", "b", "c"], geneClusterRanks: new Uint32Array([0, 1, 2]),
      setOffsets: new Uint32Array([0, 1, 2, 3]), setGenes: new Uint32Array([0, 1, 2]),
      querySet: new Uint32Array([0, 1]), targetSet: new Uint32Array([1, 2]),
      identity: new Float32Array([1, 1]), similarity: new Float32Array([1, 1]) });
    const makeHost = () => { const node = document.createElement("div"); node.style.cssText = "width:800px;height:400px"; document.body.append(node); return node; };
    const host = makeHost(), emptyHost = makeHost(), customHost = makeHost();
    const chart = ClusterMap(), empty = ClusterMap(), custom = ClusterMap();
    const original = FactorisedMatches.prototype.forEachGroupConnection; let runs = 0;
    FactorisedMatches.prototype.forEachGroupConnection = function (...args) { runs++; return original.apply(this, args); };
    try {
      d3.select(host).datum({ clusters, links: base, groups: [{ uid: "supplied", label: "Supplied", genes: ["a", "b", "c"] }] }).call(chart);
      const initial = { runs, groups: chart.data().groups.map(({ uid, label, genes }) => ({ uid, label, genes })) };
      const uid = [...base.linksForClusters(0, 1)][0].uid;
      chart.patch([{ type: "links.delete", ids: [uid] }]);
      const edited = { runs, genes: chart.data().groups.find(({ uid }) => uid === "supplied")?.genes };
      chart.undo(); const undone = chart.data().groups.find(({ uid }) => uid === "supplied")?.genes;
      const beforeEmpty = runs;
      d3.select(emptyHost).datum({ clusters, links: base, groups: [] }).call(empty);
      const emptyRuns = runs - beforeEmpty, emptyGenes = empty.data().groups[0]?.genes;
      const secondId = [...base.linksForClusters(1, 2)][0].uid;
      d3.select(customHost).datum({ clusters, links: base.withDeleted([secondId]),
        groups: [{ uid: "custom", label: "Original", genes: ["a", "b", "c"] }] }).call(custom);
      custom.patch([{ type: "links.delete", ids: [uid] }]);
      custom.patch([{ type: "groups.update", ids: ["custom"], changes: { label: "Changed" } }]);
      custom.undo(); custom.undo();
      const customUndo = { label: custom.data().groups[0].label, genes: custom.data().groups[0].genes };
      custom.redo(); custom.undo(); const customRepeated = custom.data().groups[0].genes;
      return { initial, edited, undone, emptyRuns, emptyGenes, customUndo, customRepeated };
    } finally {
      FactorisedMatches.prototype.forEachGroupConnection = original;
      chart.destroy(); empty.destroy(); custom.destroy(); host.remove(); emptyHost.remove(); customHost.remove();
    }
  });
  expect(result.initial).toEqual({ runs: 0, groups: [{ uid: "supplied", label: "Supplied", genes: ["a", "b", "c"] }] });
  expect(result.edited.runs).toBeGreaterThan(0);
  expect(result.edited.genes).toEqual(["b", "c"]);
  expect(result.undone).toEqual(["a", "b", "c"]);
  expect(result.emptyRuns).toBeGreaterThan(0);
  expect(result.emptyGenes).toEqual(["a", "b", "c"]);
  expect(result.customUndo).toEqual({ label: "Original", genes: ["a", "b", "c"] });
  expect(result.customRepeated).toEqual(["a", "b", "c"]);
});

test("project restore mounts saved groups directly and retains automatic grouping for edits", async ({ page }) => {
  await page.goto("http://127.0.0.1:8080/demo/?test=1");
  await page.addScriptTag({ url: "/node_modules/d3/dist/d3.min.js" });
  const result = await page.evaluate(async () => {
    const { ClusterMap, FactorisedMatches } = await import("/dist/clustermap.mjs");
    const makeHost = () => { const node = document.createElement("div"); node.style.cssText = "width:800px;height:400px"; document.body.append(node); return node; };
    const clusters = ["a", "b", "c"].map((uid) => ({ uid, loci: [{ uid: `l-${uid}`, start: 0, end: 100,
      genes: [{ uid, start: 10, end: 30, strand: 1 }] }] }));
    const base = new FactorisedMatches({ genes: ["a", "b", "c"], geneClusterRanks: new Uint32Array([0, 1, 2]),
      setOffsets: new Uint32Array([0, 3]), setGenes: new Uint32Array([0, 1, 2]),
      querySet: new Uint32Array([0]), targetSet: new Uint32Array([0]), identity: new Float32Array([1]), similarity: new Float32Array([1]) });
    const original = ClusterMap().config({ plot: { renderer: "canvas", transitionDuration: 0 } }), firstHost = makeHost();
    d3.select(firstHost).datum({ clusters, links: base, groups: [] }).call(original);
    const uid = [...base.linksForClusters(0, 1)][0].uid;
    original.patch([{ type: "links.update", ids: [uid], changes: { label: "saved" } }]);
    const project = original.exportProject({ base }); project.data.groups[0].label = "Saved group";
    const next = ClusterMap(), nextHost = makeHost(), fn = FactorisedMatches.prototype.forEachGroupConnection;
    let runs = 0; FactorisedMatches.prototype.forEachGroupConnection = function (...args) { runs++; return fn.apply(this, args); };
    try {
      const bad = structuredClone(project); bad.linkEdits.base = "wrong";
      let rejected = false; try { next.loadProject(bad, { base, container: nextHost }); } catch { rejected = true; }
      const emptyAfterReject = next.data() === null && !nextHost.querySelector("svg,canvas");
      next.loadProject(project, { base, container: nextHost });
      const restored = { groups: next.data().groups.map((group) => group.label), label: next.data().links.get(uid).label, runs };
      next.patch([{ type: "links.delete", ids: [uid] }]); const afterEdit = runs;
      next.undo(); const undo = next.data().links.get(uid).label;
      return { rejected, emptyAfterReject, restored, afterEdit, undo };
    } finally {
      FactorisedMatches.prototype.forEachGroupConnection = fn;
      original.destroy(); next.destroy(); firstHost.remove(); nextHost.remove();
    }
  });
  expect(result.rejected).toBe(true);
  expect(result.emptyAfterReject).toBe(true);
  expect(result.restored).toEqual({ groups: ["Saved group"], label: "saved", runs: 0 });
  expect(result.afterEdit).toBeGreaterThan(0);
  expect(result.undo).toBe("saved");
});

test("factorised and coordinate-span links coexist through edits and compact restore", async ({ page }) => {
  await page.goto("http://127.0.0.1:8080/demo/?test=1");
  await page.addScriptTag({ url: "/node_modules/d3/dist/d3.min.js" });
  const result = await page.evaluate(async () => {
    const { ClusterMap, FactorisedMatches, CompactLinkStore, MixedLinkStore } = await import("/dist/clustermap.mjs");
    const host = document.createElement("div"); host.style.cssText = "width:800px;height:400px"; document.body.append(host);
    const clusters = ["a", "b", "c"].map((uid) => ({ uid, name: uid, loci: [{ uid: `l-${uid}`, start: 0, end: 100,
      genes: [{ uid, start: 10, end: 30, strand: 1 }] }] }));
    const matches = new FactorisedMatches({ genes: ["a", "b", "c"], geneClusterRanks: new Uint32Array([0, 1, 2]),
      setOffsets: new Uint32Array([0, 3]), setGenes: new Uint32Array([0, 1, 2]),
      querySet: new Uint32Array([0]), targetSet: new Uint32Array([0]), identity: new Float32Array([1]), similarity: new Float32Array([1]) });
    const links = new CompactLinkStore({ genes: ["a", "b"], query: new Uint32Array([0, 0]), target: new Uint32Array([1, 1]),
      identity: new Float32Array([0.8, 0.8]), similarity: new Float32Array([0.9, 0.9]), spans: {
        loci: ["l-a", "l-b"], kinds: new Uint8Array([3, 0]), orientation: new Int8Array([-1, 0]),
        queryStart: new Float64Array([5, 0]), queryEnd: new Float64Array([15, 0]),
        targetStart: new Float64Array([20, 0]), targetEnd: new Float64Array([30, 0]) } });
    const base = new MixedLinkStore({ matches, links });
    const chart = ClusterMap().config({ plot: { renderer: "canvas", transitionDuration: 0 } });
    d3.select(host).datum({ clusters, links: base, groups: [] }).call(chart);
    const query = chart.data().links;
    const queryInterface = query.has("link-0") && query.get("link-0").uid === "link-0" &&
      [...query.values()].some((link) => link.uid === "link-0");
    chart.remove({ clusters: ["b"] });
    const visibleGeneLinks = [...chart.visibleData().links.forGene("a")];
    const fullGeneLinks = [...chart.data().links.forGene("a")];
    const visibleScope = !visibleGeneLinks.some(({ uid }) => uid === "link-1") &&
      fullGeneLinks.some(({ uid }) => uid === "link-1");
    chart.undo();
    const count = () => [...new DOMParser().parseFromString(chart.exportSvg(), "image/svg+xml").querySelectorAll("path.geneLink")]
      .filter((path) => path.getAttribute("d")).length;
    const initial = count();
    chart.patch([{ type: "links.delete", ids: ["link-0"] }]);
    const deleted = count();
    const snapshot = JSON.parse(await chart.exportProjectBlob({ base }).text());
    chart.loadProject(snapshot, { base }); const reopened = count();
    const secondHost = document.createElement("div"); secondHost.style.cssText = "width:800px;height:400px"; document.body.append(secondHost);
    const second = ClusterMap(); second.loadProject(snapshot, { base, container: secondHost });
    const direct = [...new DOMParser().parseFromString(second.exportSvg(), "image/svg+xml").querySelectorAll("path.geneLink")]
      .filter((path) => path.getAttribute("d")).length;
    second.destroy(); secondHost.remove(); chart.destroy(); host.remove();
    return { initial, deleted, reopened, direct, queryInterface, visibleScope };
  });
  expect(result).toEqual({ initial: 4, deleted: 3, reopened: 3, direct: 3, queryInterface: true, visibleScope: true });
});

test("SVG drag previews reveal newly adjacent factorised links", async ({ page }) => {
  await page.goto("http://127.0.0.1:8080/demo/?test=1");
  await page.addScriptTag({ url: "/node_modules/d3/dist/d3.min.js" });
  await page.evaluate(async () => {
    const { ClusterMap, FactorisedMatches } = await import("/dist/clustermap.mjs");
    const host = document.createElement("div"); host.id = "factor-preview"; host.style.cssText = "position:fixed;left:0;top:0;z-index:9999;width:800px;height:400px;background:white"; document.body.append(host);
    const clusters = ["a", "b", "c"].map((uid) => ({ uid, name: uid, loci: [{ uid: `l-${uid}`, start: 0, end: 100,
      genes: [{ uid, start: 10, end: 30, strand: 1 }] }] }));
    const links = new FactorisedMatches({ genes: ["a", "b", "c"], geneClusterRanks: new Uint32Array([0, 1, 2]),
      setOffsets: new Uint32Array([0, 2]), setGenes: new Uint32Array([0, 2]),
      querySet: new Uint32Array([0]), targetSet: new Uint32Array([0]), identity: new Float32Array([1]), similarity: new Float32Array([1]) });
    const chart = ClusterMap().config({ plot: { renderer: "svg", transitionDuration: 0 } });
    d3.select(host).datum({ clusters, links, groups: [] }).call(chart);
  });
  const rows = page.locator("#factor-preview g.clusterInfo text.clusterText");
  const middle = await rows.nth(1).boundingBox(), last = await rows.nth(2).boundingBox();
  await page.mouse.move(last.x + last.width / 2, last.y + last.height / 2);
  await page.mouse.down();
  await page.mouse.move(middle.x + middle.width / 2, middle.y + middle.height / 2 - 35, { steps: 8 });
  await expect(page.locator('#factor-preview g.geneLinkG path.geneLink[d]:visible')).toHaveCount(1);
  await page.mouse.move(last.x + last.width / 2, last.y + last.height / 2, { steps: 8 });
  await expect(page.locator("#factor-preview g.geneLinkG")).toHaveAttribute("opacity", "0");
  await page.mouse.up();
});

test("project restoration preserves saved groups and later link edits refresh automatic groups", async ({ page }) => {
  await page.goto("http://127.0.0.1:8080/demo/?test=1");
  await page.addScriptTag({ url: "/node_modules/d3/dist/d3.min.js" });
  const result = await page.evaluate(async () => {
    const { ClusterMap, CompactLinkStore } = await import("/dist/clustermap.mjs");
    const host = document.createElement("div"); host.style.cssText = "width:800px;height:400px"; document.body.append(host);
    const clusters = ["a", "b", "c"].map((uid) => ({ uid, loci: [{ uid: `l-${uid}`, start: 0, end: 100,
      genes: [{ uid, start: 0, end: 20, strand: 1 }] }] }));
    const base = new CompactLinkStore({ genes: ["a", "b", "c"], query: new Uint32Array([0, 1]), target: new Uint32Array([1, 2]),
      identity: new Float32Array([1, 1]), similarity: new Float32Array([1, 1]) });
    const chart = ClusterMap().config({ plot: { renderer: "canvas", transitionDuration: 0 } });
    d3.select(host).datum({ clusters, links: base, groups: [] }).call(chart);
    const snapshot = JSON.parse(await chart.exportProjectBlob({ base }).text());
    snapshot.data.groups[0].label = "Saved label";
    snapshot.data.groups[0].genes = ["a", "b"];
    chart.loadProject(snapshot, { base });
    const restored = structuredClone(chart.data().groups);
    chart.patch([{ type: "links.delete", ids: ["link-0"] }]);
    const edited = structuredClone(chart.data().groups);
    chart.undo(); const undone = structuredClone(chart.data().groups);
    chart.destroy(); host.remove();
    return { restored, edited, undone };
  });
  expect(result.restored[0]).toMatchObject({ label: "Saved label", genes: ["a", "b"] });
  expect(result.edited[0]).toMatchObject({ label: "Saved label", genes: ["b", "c"] });
  expect(result.undone[0]).toMatchObject({ label: "Saved label", genes: ["a", "b"] });
});

for (const renderer of ["svg", "canvas", "webgpu"]) {
  test(`fitFigure frames bounds without rebuilding with ${renderer}`, async ({ page }) => {
    await page.goto("http://127.0.0.1:8080/demo/?fixture=burnettii&test=1");
    await page.waitForFunction(() => Boolean(window.__demoChart));
    const result = await page.evaluate(async (renderer) => {
      const chart = window.__demoChart;
      const { CompactLinkStore } = await import("/dist/clustermap.mjs");
      chart.config({ plot: { renderer, minZoom: 0.01, maxZoom: 10, transitionDuration: 0 } });
      const bounds = chart.figureBounds();
      const surface = document.querySelector(renderer === "svg" ? "svg.clusterMap" : "canvas.clusterMapCanvas");
      const viewport = surface.getBoundingClientRect();
      let iterations = 0;
      const store = CompactLinkStore.prototype, queryAt = store.queryAt;
      store.queryAt = function (position) { iterations++; return queryAt.call(this, position); };
      const history = [chart.canUndo(), chart.canRedo()];
      const returned = chart.fitFigure({ padding: 20, minimumReadableScale: 0 }) === chart;
      const camera = chart.camera();
      const afterHistory = [chart.canUndo(), chart.canRedo()];
      let rejected = false;
      try { chart.fitFigure({ padding: -1 }); } catch (error) { rejected = error instanceof TypeError; }
      store.queryAt = queryAt;
      return { bounds, viewport: { width: viewport.width, height: viewport.height }, camera,
        history, afterHistory, iterations, returned, rejected };
    }, renderer);
    const width = result.bounds.maxX - result.bounds.minX + 40;
    const height = result.bounds.maxY - result.bounds.minY + 40;
    const k = Math.max(0.01, Math.min(10, result.viewport.width / width, result.viewport.height / height));
    expect(result.camera.k).toBeCloseTo(k, 10);
    expect(result.camera.x).toBeCloseTo(Math.max(0, (result.viewport.width - width * k) / 2) - (result.bounds.minX - 20) * k, 8);
    expect(result.camera.y).toBeCloseTo(Math.max(0, (result.viewport.height - height * k) / 2) - (result.bounds.minY - 20) * k, 8);
    expect(result.afterHistory).toEqual(result.history);
    expect(result.iterations).toBe(0);
    expect(result.returned).toBe(true);
    expect(result.rejected).toBe(true);
  });

  test(`camera updates preserve history and link data with ${renderer}`, async ({ page }) => {
    await page.goto("http://127.0.0.1:8080/demo/?test=1");
    const result = await page.evaluate(async (renderer) => {
      const [{ default: clusterMap }, data] = await Promise.all([
        import("/src/chart/chart.js"),
        fetch("/fixtures/testing.json").then((response) => response.json()),
      ]);
      const { CompactLinkStore } = await import("/src/data/linkStore.mjs");
      const host = document.querySelector(".chart-host");
      host.replaceChildren();
      const chart = clusterMap().config({ plot: { renderer, transitionDuration: 0 } });
      d3.select(host).datum(data).call(chart);
      chart.config({ plot: { minZoom: 0.2 } });
      const links = chart.data().links;
      let iterations = 0;
      const store = CompactLinkStore.prototype, queryAt = store.queryAt;
      store.queryAt = function (position) { iterations++; return queryAt.call(this, position); };
      const history = [chart.canUndo(), chart.canRedo()];
      const next = { x: 37, y: 52, k: 1.25 };
      const returned = chart.camera(next) === chart;
      const camera = chart.camera();
      camera.x = -1;
      const stateCamera = chart.state().camera;
      const afterHistory = [chart.canUndo(), chart.canRedo()];
      const surface = host.querySelector(renderer === "svg" ? "svg.clusterMap" : "canvas.clusterMapCanvas");
      const transform = d3.zoomTransform(surface);
      let rejected = false;
      try { chart.camera({ x: 0, y: 0, k: 0 }); } catch (error) { rejected = error instanceof TypeError; }
      store.queryAt = queryAt;
      return { returned, stateCamera, history, afterHistory, iterations, rejected,
        transform: { x: transform.x, y: transform.y, k: transform.k } };
    }, renderer);
    expect(result).toEqual({ returned: true, stateCamera: { x: 37, y: 52, k: 1.25 },
      history: [true, false], afterHistory: [true, false], iterations: 0, rejected: true,
      transform: { x: 37, y: 52, k: 1.25 } });
  });
}

test("destroy releases a chart's generated surfaces", async ({ page }) => {
  await page.goto("http://127.0.0.1:8080/demo/?test=1");
  await page.evaluate(async () => {
    const [{ default: clusterMap }, data] = await Promise.all([
      import("/src/chart/chart.js"),
      fetch("/fixtures/testing.json").then((response) => response.json()),
    ]);
    const host = document.querySelector(".chart-host");
    host.replaceChildren();
    const chart = clusterMap().config({ plot: { renderer: "canvas" } });
    window.__chartLifecycle = { chart, host };
    d3.select(host).datum(data).call(chart);
  });

  await expect(page.locator("canvas.clusterMapCanvas")).toBeVisible();
  await page.evaluate(() => window.__chartLifecycle.chart.destroy());

  await expect(page.locator("canvas.clusterMapCanvas")).toHaveCount(0);
  await expect(page.locator("svg.clusterMap")).toHaveCount(0);
  await expect(page.locator("div.tooltip")).toHaveCount(0);
  await expect(page.locator("input.colourPicker")).toHaveCount(0);
});

test("tooltip dismissal stays isolated between chart instances", async ({ page }) => {
  await page.goto("http://127.0.0.1:8080/demo/?test=1");
  const opacities = await page.evaluate(async () => {
    const [{ default: clusterMap }, data] = await Promise.all([
      import("/src/chart/chart.js"),
      fetch("/fixtures/testing.json").then((response) => response.json()),
    ]);
    const firstHost = document.querySelector(".chart-host");
    const secondHost = document.createElement("div");
    secondHost.style.width = "400px";
    secondHost.style.height = "300px";
    document.body.append(secondHost);
    firstHost.replaceChildren();
    const firstChart = clusterMap();
    const secondChart = clusterMap();
    d3.select(firstHost).datum(data).call(firstChart);
    d3.select(secondHost).datum(structuredClone(data)).call(secondChart);

    const tooltips = [...document.querySelectorAll("div.tooltip")];
    tooltips.forEach((tooltip) => {
      tooltip.dispatchEvent(new MouseEvent("mouseenter"));
    });
    document.body.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    return tooltips.map((tooltip) => tooltip.style.opacity);
  });

  expect(opacities).toEqual(["0", "0"]);
});

test("project Blob exports the committed snapshot without retaining live data", async ({ page }) => {
  await page.goto("http://127.0.0.1:8080/demo/?fixture=burnettii&test=1");
  await page.waitForFunction(() => Boolean(window.__demoChart));
  const result = await page.evaluate(async () => {
    const chart = window.__demoChart;
    chart.config({ plot: { transitionDuration: 0 } });
    const before = chart.exportProject();
    chart.previewTreePresentation([{ type: "tree.presentation.update", scope: "tree",
      changes: { colouring: { cutHeight: 4 } } }]);
    const activePreview = JSON.stringify(chart.tree());
    const blob = chart.exportProjectBlob({ extensions: { analysis: { example: [1, 2] }, format: "ignored" } });
    const previewStillActive = JSON.stringify(chart.tree()) === activePreview;
    chart.previewTreePresentation(null);
    chart.config({ cluster: { spacing: chart.config().cluster.spacing + 5 } });
    const saved = JSON.parse(await blob.text());
    const { analysis, ...figure } = saved;
    chart.loadProject(figure);
    return { figure, before, analysis, previewStillActive, loaded: chart.exportProject() };
  });
  expect(result.figure).toEqual(result.before);
  expect(result.loaded).toEqual(result.before);
  expect(result.analysis).toEqual({ example: [1, 2] });
  expect(result.previewStillActive).toBe(true);
});

for (const renderer of ["svg", "canvas", "webgpu"]) {
  test(`compact link input supports chart edits, undo, row removal and project export with ${renderer}`, async ({ page }) => {
  await page.goto("http://127.0.0.1:8080/demo/?test=1");
  await page.addScriptTag({ url: "/node_modules/d3/dist/d3.min.js" });
  const result = await page.evaluate(async (renderer) => {
    const { ClusterMap, CompactLinkStore } = await import("/dist/clustermap.mjs");
    const host = document.createElement("div"); host.style.width = "800px"; host.style.height = "400px";
    document.body.append(host);
    const ids = ["a", "b", "c"];
    const columns = { genes: ids, query: new Uint32Array([0, 0]), target: new Uint32Array([1, 2]),
      identity: new Float64Array([0.9, 0.8]), similarity: new Float64Array([1, 0.9]) };
    const links = new CompactLinkStore(columns);
    const data = { clusters: ids.map((uid) => ({ uid, name: uid, loci: [{ uid: `l-${uid}`, start: 0, end: 100,
      genes: [{ uid, start: 10, end: 20, strand: 1 }] }] })), links,
      groups: [{ uid: "group", genes: ids }], config: { updateGroups: false } };
    const chart = ClusterMap().config({ plot: { renderer, transitionDuration: 0 } });
    d3.select(host).datum(data).call(chart);
    const original = chart.data(), queryInterface = original.links.has("link-0") && original.links.get("link-0").uid === "link-0", initial = [...original.links.values()].map((link) => link.uid);
    chart.patch([{ type: "links.update", ids: ["link-0"], changes: { hidden: true } }]);
    const edited = chart.data().links.getAt(0).hidden, oldView = original.links.getAt(0).hidden;
    chart.patch([{ type: "links.delete", ids: ["link-1"] }]);
    const deleted = [...chart.data().links.values()].map((link) => link.uid);
    chart.undo(); const restored = [...chart.data().links.values()].map((link) => link.uid);
    chart.undo(); const undone = chart.data().links.getAt(0).hidden;
    chart.remove({ clusters: ["c"] });
    const visible = [...chart.visibleData().links.values()].map((link) => link.uid);
    chart.undo();
    const project = chart.exportProject(), blob = JSON.parse(await chart.exportProjectBlob().text());
    chart.patch([{ type: "links.update", ids: ["link-0"], changes: { label: "saved", identity: 0.7 } }]);
    chart.patch([{ type: "links.delete", ids: ["link-1"] }]);
    const expectedCompact = chart.exportProject();
    const compact = JSON.parse(await chart.exportProjectBlob({ base: links }).text());
    chart.undo(); chart.undo();
    const wrongBase = new CompactLinkStore({ ...columns, identity: new Float64Array([0.1, 0.8]) });
    let wrongRejected = false;
    try { chart.loadProject(compact, { base: wrongBase }); } catch { wrongRejected = true; }
    const unchangedAfterReject = JSON.stringify(chart.exportProject()) === JSON.stringify(project);
    chart.loadProject(compact, { base: links });
    const compactRoundTrip = chart.exportProject();
    chart.patch([{ type: "links.delete", ids: ["link-0"] }, { type: "genes.delete", ids: ["a"] }]);
    chart.undo();
    const mixedUndo = JSON.stringify(chart.exportProject()) === JSON.stringify(compactRoundTrip);
    chart.loadProject(JSON.parse(JSON.stringify(project)));
    const roundTrip = chart.exportProject();
    chart.data(chart.data());
    const queryInput = chart.data().links.has("link-0");
    chart.destroy(); host.remove();
    return { queryInterface, initial, edited, oldView: oldView ?? null, deleted, restored, undone: undone ?? null,
      visible, project, blob, roundTrip, compact, expectedCompact, compactRoundTrip, wrongRejected, unchangedAfterReject, mixedUndo, queryInput };
  }, renderer);
  expect(result.queryInterface).toBe(true);
  expect(result.queryInput).toBe(true);
  expect(result.initial).toEqual(["link-0", "link-1"]);
  expect(result.edited).toBe(true);
  expect(result.oldView).toBe(null);
  expect(result.deleted).toEqual(["link-0"]);
  expect(result.restored).toEqual(result.initial);
  expect(result.undone).toBe(null);
  expect(result.visible).toEqual(["link-0"]);
  expect(result.blob).toEqual(result.project);
  expect(result.roundTrip).toEqual(result.project);
  expect(result.compact.data).not.toHaveProperty("links");
  expect(result.compactRoundTrip).toEqual(result.expectedCompact);
  expect(result.wrongRejected).toBe(true);
  expect(result.unchangedAfterReject).toBe(true);
  expect(result.mixedUndo).toBe(true);
});
}

test("compact figure snapshot saves the committed tree during a preview", async ({ page }) => {
  await page.goto("http://127.0.0.1:8080/demo/?fixture=burnettii&test=1");
  await page.waitForFunction(() => Boolean(window.__demoChart));
  const result = await page.evaluate(async () => {
    const { CompactLinkStore } = await import("/dist/clustermap.mjs");
    const chart = window.__demoChart, data = chart.data();
    const genes = data.clusters.flatMap((cluster) => cluster.loci.flatMap((locus) => locus.genes)).slice(0, 2).map((gene) => gene.uid);
    const base = new CompactLinkStore({ genes, query: new Uint32Array([0]), target: new Uint32Array([1]),
      identity: new Float64Array([0.9]), similarity: new Float64Array([0.95]) });
    chart.data({ ...data, links: base, config: { ...data.config, updateGroups: false } });
    const before = chart.exportProject();
    chart.previewTreePresentation([{ type: "tree.presentation.update", scope: "tree", changes: { colouring: { cutHeight: 4 } } }]);
    const preview = JSON.stringify(chart.tree());
    const snapshot = JSON.parse(await chart.exportProjectBlob({ base }).text());
    const stillPreviewing = JSON.stringify(chart.tree()) === preview;
    chart.previewTreePresentation(null);
    chart.loadProject(snapshot, { base });
    return { before, after: chart.exportProject(), stillPreviewing };
  });
  expect(result.after).toEqual(result.before);
  expect(result.stillPreviewing).toBe(true);
});

test("compact link column ownership can be transferred in the browser", async ({ page }) => {
  await page.goto("http://127.0.0.1:8080/demo/?test=1");
  const result = await page.evaluate(async () => {
    const { CompactLinkStore } = await import("/dist/clustermap.mjs");
    const columns = { genes: ["a", "b"], query: new Uint32Array([0]), target: new Uint32Array([1]),
      identity: new Float32Array([0.9]), similarity: new Float32Array([1]) };
    const store = CompactLinkStore.fromTransferred(columns);
    return { queryBytes: columns.query.byteLength, identityBytes: columns.identity.byteLength, link: store.get("link-0"),
      queryIndex: store.queryIndexAt(0), similarity: store.similarityAt(0) };
  });
  expect(result.queryBytes).toBe(0);
  expect(result.identityBytes).toBe(0);
  expect(result.link.query.uid).toBe("a");
  expect(result.queryIndex).toBe(0);
  expect(result.similarity).toBe(1);
});

for (const renderer of ["svg", "canvas"]) {
  test(`batch locus edits retain compact link filtering with ${renderer}`, async ({ page }) => {
    await page.goto("http://127.0.0.1:8080/demo/?test=1");
    await page.addScriptTag({ url: "/node_modules/d3/dist/d3.min.js" });
    const result = await page.evaluate(async (renderer) => {
      const { ClusterMap, CompactLinkStore } = await import("/dist/clustermap.mjs");
      const host = document.createElement("div"); host.style.width = "800px"; host.style.height = "400px";
      document.body.append(host);
      const ids = ["a", "b", "c"];
      const links = new CompactLinkStore({ genes: ids, query: new Uint32Array([0, 0]), target: new Uint32Array([1, 2]),
        identity: new Float32Array([0.9, 0.8]), similarity: new Float32Array([1, 0.9]) });
      const data = { clusters: ids.map((uid) => ({ uid, name: uid, loci: [{ uid: `l-${uid}`, start: 0, end: 100,
        genes: [{ uid, start: 10, end: 20, strand: 1 }] }] })), links,
        groups: [{ uid: "group", genes: ids }], config: { updateGroups: false } };
      const chart = ClusterMap().config({ plot: { renderer, transitionDuration: 0 }, link: { bestOnly: true } });
      d3.select(host).datum(data).call(chart);
      chart.locusSelection(["l-a", "l-b"]);
      chart.clearHistory();
      const identityAt = CompactLinkStore.prototype.identityAt; let scans = 0;
      CompactLinkStore.prototype.identityAt = function (...args) { scans++; return identityAt.apply(this, args); };
      try {
        chart.flipLoci();
        const flipped = new Map(chart.state().genes);
        chart.trimLoci(["l-a", "l-b"]);
        const patched = chart.exportSvg();
        chart.config({ plot: { transitionDuration: 0 } });
        const rebuilt = chart.exportSvg();
        chart.restoreLoci(["l-a", "l-b"]);
        const restored = chart.exportSvg();
        chart.undo();
        chart.redo();
        const historyRestored = chart.exportSvg() === restored;
        const afterEdits = scans;
        chart.config({ link: { threshold: 0.1 } });
        const afterFilterChange = scans;
        chart.remove({ clusters: ["c"] });
        const afterRemoval = scans;
        chart.undo();
        return { patched, rebuilt, historyRestored, afterEdits, afterFilterChange, afterRemoval, afterRestore: scans,
          strands: ids.map((uid) => flipped.get(uid)?.strand ?? 1) };
      } finally {
        CompactLinkStore.prototype.identityAt = identityAt;
        chart.destroy(); host.remove();
      }
    }, renderer);
    expect(result.patched).toEqual(result.rebuilt);
    expect(result.historyRestored).toBe(true);
    expect(result.strands).toEqual([-1, -1, 1]);
    expect(result.afterEdits).toBe(0);
    expect(result.afterFilterChange).toBeGreaterThan(0);
    expect(result.afterRemoval).toBeGreaterThan(result.afterFilterChange);
    expect(result.afterRestore).toBeGreaterThan(result.afterRemoval);
  });
}

test("batch flips display intermediate WebGPU fallback frames and commit the final state", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "gpu", { configurable: true, value: undefined }));
  await page.goto("http://127.0.0.1:8080/demo/?test=1");
  await page.addScriptTag({ url: "/node_modules/d3/dist/d3.min.js" });
  await page.evaluate(async () => {
    const { ClusterMap } = await import("/dist/clustermap.mjs");
    const host = document.createElement("div"); host.style.width = "800px"; host.style.height = "400px";
    document.body.append(host);
    const ids = ["a", "b"];
    const data = { clusters: ids.map((uid) => ({ uid, name: uid, loci: [{ uid: `l-${uid}`, start: 0, end: 100,
      genes: [{ uid, start: 10, end: 35, strand: 1 }] }] })),
      links: [{ uid: "link", query: { uid: "a" }, target: { uid: "b" }, identity: 0.9 }],
      groups: [{ uid: "group", genes: ids }], config: { updateGroups: false } };
    const chart = ClusterMap().config({ plot: { renderer: "webgpu", transitionDuration: 2400 } });
    window.__batchFlipChart = chart;
    d3.select(host).datum(data).call(chart);
  });
  await expect.poll(() => page.evaluate(() => window.__batchFlipChart.rendererStatus().state)).toBe("fallback");
  const frames = await page.evaluate(async () => {
    const chart = window.__batchFlipChart;
    const canvas = document.querySelector(".clusterMapWebGpuOverlay");
    const frame = () => canvas.toDataURL();
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    chart.trimLoci(["l-a", "l-b"]);
    const before = frame();
    chart.flipLoci(["l-a", "l-b"]);
    await wait(700); const early = frame();
    await wait(600); const middle = frame();
    await wait(1500); const after = frame();
    const strands = [...new Map(chart.state().genes).values()].map((gene) => gene.strand);
    chart.flipLoci(["l-a", "l-b"]);
    await wait(300);
    chart.undo();
    await wait(100); const cancelled = frame();
    await wait(400); const settled = frame();
    const restoredStrands = [...new Map(chart.state().genes).values()].map((gene) => gene.strand);
    chart.destroy();
    return { before, early, middle, after, strands, cancelled, settled, restoredStrands };
  });
  expect(frames.early).not.toEqual(frames.before);
  expect(frames.middle).not.toEqual(frames.early);
  expect(frames.after).not.toEqual(frames.middle);
  expect(frames.strands).toEqual([-1, -1]);
  expect(frames.restoredStrands).toEqual([-1, -1]);
  expect(frames.cancelled).toEqual(frames.settled);
});

test("completed row alignment keeps retained WebGPU geometry", async ({ page }) => {
  await page.addInitScript(() => {
    window.__vertexWrites = 0;
    const pass = { setPipeline() {}, setBindGroup() {}, setVertexBuffer() {}, draw() {}, end() {} };
    const device = {
      limits: { maxBufferSize: 100000000, maxStorageBufferBindingSize: 100000000 },
      createShaderModule: () => ({ getCompilationInfo: async () => ({ messages: [] }) }),
      createBindGroupLayout: () => ({}), createPipelineLayout: () => ({}), createRenderPipeline: (value) => value,
      createBindGroup: () => ({}), createTexture: () => ({ createView: () => ({}), destroy() {} }),
      createCommandEncoder: () => ({ beginRenderPass: () => pass, finish: () => ({}) }),
      createBuffer: ({ size, usage }) => ({ size, usage, destroy() {} }),
      queue: { submit() {}, writeBuffer(buffer) { if (buffer.usage & 32) window.__vertexWrites++; } },
      addEventListener() {}, removeEventListener() {}, lost: new Promise(() => {}), destroy() {},
    };
    Object.defineProperty(navigator, "gpu", { configurable: true, value: {
      requestAdapter: async () => ({ requestDevice: async () => device }), getPreferredCanvasFormat: () => "bgra8unorm",
    } });
    Object.defineProperty(window, "GPUShaderStage", { configurable: true, value: { VERTEX: 1 } });
    Object.defineProperty(window, "GPUTextureUsage", { configurable: true, value: { RENDER_ATTACHMENT: 16 } });
    Object.defineProperty(window, "GPUBufferUsage", { configurable: true, value: { COPY_DST: 8, VERTEX: 32, UNIFORM: 64, STORAGE: 128 } });
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
      return kind === "webgpu" ? { configure() {}, unconfigure() {}, getCurrentTexture: () => ({ createView: () => ({}) }) }
        : getContext.call(this, kind, ...args);
    };
  });
  await page.goto("http://127.0.0.1:8080/demo/?test=1");
  await page.addScriptTag({ url: "/node_modules/d3/dist/d3.min.js" });
  await page.evaluate(async () => {
    const { ClusterMap } = await import("/dist/clustermap.mjs");
    const host = document.createElement("div");
    host.style.cssText = "position:fixed;left:0;top:0;z-index:9999;width:800px;height:400px";
    document.body.append(host);
    const data = { clusters: ["a", "b"].map((uid, i) => ({ uid, name: uid, loci: [{ uid: `l-${uid}`, start: 0, end: 100,
      genes: [{ uid, start: i ? 50 : 10, end: i ? 70 : 30, strand: 1 }] }] })),
      links: [{ uid: "link", query: { uid: "a" }, target: { uid: "b" }, identity: 0.9 }],
      groups: [{ uid: "group", genes: ["a", "b"] }], config: { updateGroups: false } };
    const chart = ClusterMap().config({ plot: { renderer: "webgpu", transitionDuration: 200, scaleFactor: 1000 } });
    window.__alignmentChart = chart;
    d3.select(host).datum(data).call(chart);
    await document.fonts.ready;
  });
  await expect.poll(() => page.evaluate(() => window.__alignmentChart.rendererStatus().state)).toBe("active");
  await page.waitForTimeout(300);
  const point = await page.evaluate(() => {
    window.__vertexWrites = 0;
    const bounds = window.__alignmentChart.screenBounds({ genes: ["a"] });
    return { x: (bounds.left + bounds.right) / 2, y: (bounds.top + bounds.bottom) / 2, bounds };
  });
  await page.mouse.click(point.x, point.y);
  await page.waitForTimeout(600);
  const result = await page.evaluate(() => ({ writes: window.__vertexWrites,
    offsets: window.__alignmentChart.state().clusterOffsets }));
  expect(result.offsets.length, JSON.stringify({ point, result })).toBeGreaterThan(0);
  expect(result.writes).toBe(0);
});
