import { startTestServer } from "../helpers/server.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";

test("tree editor keyboard preview cancels and restores saved cut visibility", async (t) => {
  const server = await startTestServer('<!doctype html><style>.host{width:1000px;height:600px}</style><div id="plot" class="host"></div><script src="/node_modules/d3/dist/d3.min.js"></script>');
  t.after(server.close);
  const browser = await chromium.launch({ headless: true }); t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1300, height: 1000 } });
  await page.goto(server.url);
  await page.evaluate(async () => {
    const { ClusterMap } = await import("/dist/clustermap.mjs");
    await import("/dist/editor-appearance-panel.mjs");
    const data = await (await fetch("/fixtures/tree-styling.json")).json();
    window.chart = ClusterMap().config({ plot: { renderer: "canvas", transitionDuration: 0 } });
    d3.select("#plot").datum(data).call(chart);
    chart.patch([{ type: "tree.presentation.update", scope: "tree", changes: { collapseCut: { showLine: false } } }]);
    chart.clearHistory(); window.before = JSON.stringify(chart.exportProject());
    const panel = document.createElement("clinker-appearance-panel"); document.body.append(panel); panel.chart = chart;
    window.slider = panel.shadowRoot.querySelector("clinker-tree-appearance").shadowRoot.querySelector("[data-collapse-slider]");
    slider.focus();
  });
  await page.keyboard.down("ArrowRight");
  assert.equal(await page.evaluate(() => chart.data().tree.presentation.collapseCut.showLine), true);
  await page.waitForTimeout(160);
  await page.keyboard.press("Escape");
  await page.keyboard.up("ArrowRight");
  assert.equal(await page.evaluate(() => JSON.stringify(chart.exportProject())), await page.evaluate(() => before));
  assert.equal(await page.evaluate(() => chart.tree().presentation.collapseCut.showLine), false);
  assert.equal(await page.evaluate(() => chart.canUndo()), false);
  await page.keyboard.down("ArrowRight");
  await page.evaluate(() => document.querySelector("clinker-appearance-panel").remove());
  await page.keyboard.up("ArrowRight");
  await page.waitForTimeout(160);
  assert.equal(await page.evaluate(() => JSON.stringify(chart.exportProject())), await page.evaluate(() => before));
});

test("tree editor switches slider scales without changing the cut", async (t) => {
  const server = await startTestServer('<!doctype html><style>.host{width:1000px;height:600px}</style><div id="plot" class="host"></div><script src="/node_modules/d3/dist/d3.min.js"></script>');
  t.after(server.close);
  const browser = await chromium.launch({ headless: true }); t.after(() => browser.close());
  const page = await browser.newPage(); await page.goto(server.url);
  const result = await page.evaluate(async () => {
    const { ClusterMap } = await import("/dist/clustermap.mjs");
    await import("/dist/editor-appearance-panel.mjs");
    const data = await (await fetch("/fixtures/tree-styling.json")).json();
    const chart = ClusterMap().config({ plot: { renderer: "canvas", transitionDuration: 0 } });
    d3.select("#plot").datum(data).call(chart); chart.collapseTree(3); chart.clearHistory();
    const panel = document.createElement("clinker-appearance-panel"); document.body.append(panel); panel.chart = chart;
    const root = panel.shadowRoot.querySelector("clinker-tree-appearance").shadowRoot;
    const select = root.querySelector("[data-collapse-scale]"), slider = root.querySelector("[data-collapse-slider]");
    const defaultMode = select.value;
    const before = JSON.stringify(chart.exportProject());
    const positions = [];
    for (const mode of ["linear", "merges", "logarithmic"]) {
      select.value = mode; select.dispatchEvent(new Event("change", { bubbles: true })); positions.push(Number(slider.value));
    }
    const unchanged = before === JSON.stringify(chart.exportProject()) && !chart.canUndo();
    panel.remove(); chart.destroy(); return { positions, unchanged, defaultMode };
  });
  assert.equal(result.unchanged, true);
  assert.equal(result.defaultMode, "linear");
  assert.equal(new Set(result.positions).size, 3);
});

test("temporary cut line and row preview share cancellation and committed state", async (t) => {
  const server = await startTestServer('<!doctype html><style>.host{width:1200px;height:800px}</style><div id="plot" class="host"></div><script src="/node_modules/d3/dist/d3.min.js"></script>');
  t.after(server.close);
  const browser = await chromium.launch({ headless: true }); t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1300, height: 900 } });
  await page.goto(server.url);
  for (const renderer of ["canvas", "webgpu", "svg"]) {
    const result = await page.evaluate(async (renderer) => {
      if (renderer === "webgpu") Object.defineProperty(navigator, "gpu", { configurable: true, value: undefined });
      const { ClusterMap, collapseSliderScale, collapseHeightAtPosition } = await import("/dist/clustermap.mjs");
      const data = await (await fetch("/fixtures/tree-styling.json")).json();
      const chart = ClusterMap().config({ plot: { renderer, transitionDuration: 0 } });
      d3.select("#plot").datum(data).call(chart);
      const tree = chart.tree(), scale = collapseSliderScale(tree), h = collapseHeightAtPosition(scale, 700);
      chart.patch([{ type: "tree.presentation.update", scope: "tree", changes: { collapseCut: { showLine: false } } }]);
      chart.clearHistory();
      const before = JSON.stringify(chart.exportProject()), rows = chart.visibleData().clusters.length;
      chart.previewCollapseTree(h, { lineOnly: true, showLine: true });
      const line = renderer === "svg" ? !!document.querySelector('[data-cut-kind="collapse"]') : (() => {
        const canvas = document.querySelector("canvas.clusterMapCollapseLine"), pixels = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
        return pixels.some((value, index) => index % 4 === 3 && value);
      })();
      const unchanged = JSON.stringify(chart.exportProject()) === before && !chart.canUndo();
      chart.previewCollapseTree(h, { showLine: true });
      chart.previewCollapseTree(h * 1.1, { lineOnly: true, showLine: true });
      const during = JSON.stringify(chart.exportProject()) === before && !chart.canUndo();
      chart.previewCollapseTree(null);
      const cancelled = JSON.stringify(chart.exportProject()) === before && chart.visibleData().clusters.length === rows;
      chart.previewCollapseTree(h, { lineOnly: true, showLine: true });
      chart.collapseTree(h);
      const committed = chart.tree().presentation.collapseCut;
      chart.previewCollapseTree(h * 0.5, { showLine: true, debounce: 25 });
      await new Promise((resolve) => setTimeout(resolve, 50));
      chart.previewCollapseTree(null);
      const afterDebounce = chart.tree().presentation.collapseCut;
      chart.previewCollapseTree(h * 0.5, { showLine: true, debounce: 25 });
      chart.previewCollapseTree(null);
      await new Promise((resolve) => setTimeout(resolve, 50));
      const cancelledTimer = chart.tree().presentation.collapseCut;
      chart.patch([{ type: "tree.presentation.update", scope: "tree", changes: { collapseCut: { showLine: true } } }]);
      chart.previewCollapseTree(h * 0.5, { showLine: true, debounce: 25 });
      chart.previewCollapseTree(null);
      const enabled = chart.tree().presentation.collapseCut;
      chart.destroy();
      return { line, unchanged, during, cancelled, committed, afterDebounce, cancelledTimer, enabled, h };
    }, renderer);
    assert.equal(result.line, true, `${renderer}: temporary line visible`);
    assert.equal(result.unchanged, true, `${renderer}: line preview leaves committed project intact`);
    assert.equal(result.during, true, `${renderer}: combined preview leaves committed project intact`);
    assert.equal(result.cancelled, true, `${renderer}: cancellation restores rows and presentation`);
    assert.equal(result.committed.showLine, false);
    assert.equal(result.committed.height, result.h);
    assert.deepEqual(result.afterDebounce, result.committed);
    assert.deepEqual(result.cancelledTimer, result.committed);
    assert.equal(result.enabled.showLine, true);
    assert.equal(result.enabled.height, result.h);
  }
});

test("tree replacement rebuilds filtered and collapsed rows on raster renderers", async (t) => {
  const server = await startTestServer('<!doctype html><style>.host{width:1200px;height:800px}</style><div id="plot" class="host"></div><script src="/node_modules/d3/dist/d3.min.js"></script>');
  t.after(server.close);
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1300, height: 900 } });
  await page.goto(server.url);
  for (const renderer of ["canvas", "webgpu"]) {
    const result = await page.evaluate(async (renderer) => {
      const { ClusterMap } = await import("/dist/clustermap.mjs");
      const data = await (await fetch("/fixtures/bua-genbank-tree.json")).json();
      const tree = data.tree; delete data.tree;
      const chart = ClusterMap().config({ plot: { renderer, transitionDuration: 0 } });
      d3.select("#plot").datum(data).call(chart);
      const editedLocus = data.clusters[1].loci[0].uid;
      chart.flipLoci([editedLocus]);
      chart.minimumGenes(8);
      const edited = JSON.stringify(chart.state().loci);
      const originalIds = data.clusters.map((cluster) => cluster.uid);
      const read = () => ({ visible: chart.visibleData().clusters.map((cluster) => cluster.uid),
        positions: originalIds.map((uid) => ({ uid, bounds: chart.screenBounds({ clusters: [uid] }) })) });
      const before = read();
      const collapsed = structuredClone(tree);
      collapsed.presentation = { subtrees: { [collapsed.root]: { rowsCollapsed: true } } };
      chart.tree(collapsed);
      const after = read();
      const filter = chart.minimumGenes(), attached = chart.tree()?.presentation?.subtrees?.[tree.root]?.rowsCollapsed;
      chart.tree(null);
      const removed = read();
      chart.tree(tree);
      const expanded = read();
      chart.minimumGenes(0);
      const cleared = read();
      const editPreserved = edited === JSON.stringify(chart.state().loci);
      chart.tree(null);
      chart.tree(collapsed);
      const unfilteredCollapse = read();
      const status = chart.rendererStatus();
      chart.destroy();
      return { before, after, removed, expanded, cleared, unfilteredCollapse, originalIds, filter, attached, editPreserved, status };
    }, renderer);
    const check = (stage) => {
      const visible = new Set(stage.visible);
      const positioned = stage.positions.filter((entry) => entry.bounds);
      assert.deepEqual(new Set(positioned.map((entry) => entry.uid)), visible, `${renderer}: scene rows match visible rows`);
      assert.equal(new Set(positioned.map((entry) => entry.bounds.top)).size, positioned.length, `${renderer}: visible rows have distinct positions`);
    };
    for (const stage of [result.before, result.after, result.removed, result.expanded, result.cleared, result.unfilteredCollapse]) check(stage);
    assert.equal(result.before.visible.length, 4);
    assert.equal(result.after.visible.length, 1);
    assert.equal(result.removed.visible.length, 4);
    assert.equal(result.expanded.visible.length, 4);
    assert.equal(result.cleared.visible.length, 5);
    assert.equal(result.unfilteredCollapse.visible.length, 1);
    assert.equal(result.filter, 8);
    assert.equal(result.attached, true);
    assert.equal(result.editPreserved, true);
    if (renderer === "webgpu" && result.status.active !== "webgpu") t.diagnostic(`WebGPU not confirmed active: ${result.status.state}`);
  }
});

// Separate from the default Node suite: this check needs an installed browser.
// Serve the built chart and local D3, without CDN or network dependencies.
test("tree edits, history, projects, and static export through the public chart API", async (t) => {
  const server = await startTestServer('<!doctype html><style>body{margin:0}.host{width:1600px;height:850px}</style><div class="host" id="plot"></div><script src="/node_modules/d3/dist/d3.min.js"></script>');
  t.after(server.close);
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1700, height: 950 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(server.url);
  const original = await page.evaluate(async () => {
    const { ClusterMap } = await import("/dist/clustermap.mjs");
    const data = await (await fetch("/fixtures/bua-genbank-tree.json")).json();
    const chart = ClusterMap().config({
      plot: { renderer: "svg", transitionDuration: 0 },
      tree: { width: 180, leafGuide: { show: true } },
      gene: { label: { show: false } },
    });
    window.testChart = chart;
    window.testInput = data;
    window.testChanges = [];
    d3.select("#plot").datum(data).call(chart);
    chart.on("change", (change) => testChanges.push(change.type));
    return chart.exportProject();
  });
  await page.locator("#plot circle.tree-node").first().click({ button: "right" });
  assert.equal(await page.getByRole("note").filter({ hasText: "Changes apply to this clade." }).count(), 1);
  await page.getByRole("button", { name: "Rotate branches" }).click();
  await page.keyboard.press("Escape");
  const rotated = await page.evaluate(() => testChart.exportProject());
  const node = (project, uid) => project.data.tree.nodes.find((entry) => entry.uid === uid);
  assert.deepEqual(node(rotated, "root").children, [...node(original, "root").children].reverse());
  assert.ok(await page.evaluate(() => testChart.canUndo()));
  assert.ok(await page.evaluate(() => testChanges.includes("state.change")), "node flips notify frontend subscribers");
  assert.deepEqual(await page.evaluate(() => { testChart.undo(); return testChart.exportProject(); }), original);
  assert.deepEqual(await page.evaluate(() => { testChart.redo(); return testChart.exportProject(); }), rotated);

  // Drag one leaf over its sibling. The serialized tree must agree with the
  // visual order, and undo/redo must restore both representations together.
  await page.evaluate(() => testChart.clearHistory());
  const drag = await page.evaluate(() => {
    const tree = testChart.data().tree;
    const pair = tree.nodes.find((entry) => entry.uid === "aspergillus-pair-1");
    const clusters = pair.children.map((uid) => tree.nodes.find((entry) => entry.uid === uid).cluster);
    const label = (uid) => [...document.querySelectorAll("#plot g.cluster")]
      .find((group) => group.__data__.uid === uid).querySelector("text.clusterText").getBoundingClientRect();
    return clusters.map((uid) => { const box = label(uid); return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; });
  });
  await page.mouse.move(drag[0].x, drag[0].y);
  await page.mouse.down();
  await page.mouse.move(drag[1].x, drag[1].y + 10, { steps: 8 });
  await page.mouse.up();
  const dragged = await page.evaluate(() => testChart.exportProject());
  assert.deepEqual(node(dragged, "aspergillus-pair-1").children, [...node(rotated, "aspergillus-pair-1").children].reverse());
  assert.deepEqual(await page.evaluate(() => { testChart.undo(); return testChart.exportProject(); }), rotated);
  assert.deepEqual(await page.evaluate(() => { testChart.redo(); return testChart.exportProject(); }), dragged);

  const saved = await page.evaluate(() => {
    testChart.config({ tree: { support: { precision: 2 }, branch: { width: 2 } }, cluster: { hideLocusCoordinates: true } });
    return JSON.parse(JSON.stringify(testChart.exportProject()));
  });
  const restored = await page.evaluate((saved) => {
    const noTree = testChart.exportProject().data;
    delete noTree.tree;
    testChart.data(noTree);
    testChart.config({ tree: { show: false, width: 60 } });
    testChart.loadProject(saved);
    return testChart.exportProject();
  }, saved);
  assert.deepEqual(restored, saved, "public project API restores data, settings, order, and camera");
  assert.equal(await page.evaluate(() => testChart.canUndo()), false, "project loads start with fresh history");
  const fresh = await page.evaluate(async (saved) => {
    const { ClusterMap } = await import("/dist/clustermap.mjs");
    const host = d3.select("body").append("div").attr("class", "host");
    const chart = ClusterMap().config({ plot: { renderer: "canvas", transitionDuration: 0 } });
    host.datum(testInput).call(chart);
    chart.loadProject(saved);
    const result = chart.exportProject();
    chart.destroy();
    if (chart.figureBounds() !== null) throw new Error("Destroyed charts must have no figure bounds.");
    host.remove();
    return result;
  }, saved);
  assert.deepEqual(fresh, saved, "a newly mounted chart loads the same project");

  const duringFlip = await page.evaluate(() => {
    const original = testChart.exportProject();
    const gene = [...document.querySelectorAll("#plot polygon.genePolygon")].find((node) => getComputedStyle(node.parentElement).display !== "none");
    const box = gene.getBBox();
    const point = new DOMPoint(box.x + box.width / 2, box.y + box.height / 2).matrixTransform(gene.getScreenCTM());
    testChart.config({ plot: { renderer: "canvas", transitionDuration: 2000 } });
    testChart.clearHistory();
    const beforeFlip = JSON.stringify(testChart.state());
    const request = window.requestAnimationFrame, cancel = window.cancelAnimationFrame;
    let cancelled = 0;
    window.requestAnimationFrame = () => 987654321;
    window.cancelAnimationFrame = () => { cancelled++; };
    let result;
    try {
      document.querySelector("#plot canvas.clusterMapCanvas").dispatchEvent(new MouseEvent("dblclick", { bubbles: true, clientX: point.x, clientY: point.y }));
      const before = JSON.stringify(testChart.exportProject());
      const hadHistory = testChart.canUndo();
      cancelled = 0;
      const changes = [];
      const unsubscribe = testChart.on("change", (change) => changes.push(change.type));
      const bounds = testChart.figureBounds();
      unsubscribe();
      result = { bounds, started: beforeFlip !== JSON.stringify(testChart.state()), cancelled, changes,
        unchanged: before === JSON.stringify(testChart.exportProject()), historyUnchanged: hadHistory === testChart.canUndo() };
    } finally {
      window.requestAnimationFrame = request; window.cancelAnimationFrame = cancel;
      testChart.loadProject(original);
    }
    return result;
  });
  assert.equal(duringFlip.started, true, "exercise a deferred locus flip before its target layout exists");
  assert.equal(duringFlip.cancelled, 0, "measurement does not finish or cancel flip work");
  assert.deepEqual(duringFlip.changes, []);
  assert.equal(duringFlip.unchanged && duringFlip.historyUnchanged, true);

  const envelopes = await page.evaluate(() => {
    const before = testChart.exportProject();
    const observer = new MutationObserver(() => {});
    observer.observe(document.body, { childList: true, subtree: true });
    const svg = testChart.figureBounds();
    const mutations = observer.takeRecords().length;
    observer.disconnect();
    const unchanged = JSON.stringify(before) === JSON.stringify(testChart.exportProject());
    testChart.config({ plot: { renderer: "canvas" } });
    const canvas = testChart.figureBounds();
    const getContext = HTMLCanvasElement.prototype.getContext;
    let visible2d = 0;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      if (type === "2d" && this.matches("canvas.clusterMapCanvas[data-renderer=webgpu]")) visible2d++;
      return getContext.call(this, type, ...args);
    };
    let webgpu;
    try {
      testChart.config({ plot: { renderer: "webgpu" } });
      webgpu = testChart.figureBounds();
      testChart.config({ plot: { renderer: "canvas" } });
    } finally { HTMLCanvasElement.prototype.getContext = getContext; }
    testChart.config({ tree: { show: false } });
    const hidden = testChart.figureBounds();
    testChart.config({ tree: { show: true } });
    return { svg, canvas, webgpu, visible2d, hidden, unchanged, mutations };
  });
  assert.equal(envelopes.mutations, 0, "bounds measurement creates no figure DOM");
  assert.equal(envelopes.unchanged, true, "bounds measurement preserves data, state and config");
  assert.deepEqual(envelopes.svg, envelopes.canvas);
  assert.deepEqual(envelopes.webgpu, envelopes.canvas);
  assert.equal(envelopes.visible2d, 0, "measurement never acquires a 2D context on the WebGPU surface");
  assert.ok(Object.values(envelopes.canvas).every(Number.isFinite));
  assert.ok(envelopes.canvas.minX < envelopes.hidden.minX, "bounds include the visible tree");

  const annotationEnvelope = await page.evaluate(() => {
    const original = testChart.exportProject();
    const baseline = testChart.figureBounds();
    baseline.minX = Infinity;
    const fresh = testChart.figureBounds();
    testChart.patch([{ type: "tree.presentation.update", scope: "node", ids: [original.data.tree.root],
      changes: { label: { text: "Long annotation ".repeat(40), fontSize: 80, fontStyle: "italic" } } }]);
    const annotated = testChart.figureBounds();
    testChart.config({ tree: { show: false } });
    const hidden = testChart.figureBounds();
    testChart.loadProject(original);
    return { fresh, annotated, hidden };
  });
  assert.ok(Number.isFinite(annotationEnvelope.fresh.minX), "callers receive fresh, independent bounds");
  assert.ok(annotationEnvelope.annotated.maxX - annotationEnvelope.annotated.minX > envelopes.canvas.maxX - envelopes.canvas.minX);
  assert.deepEqual(annotationEnvelope.hidden, envelopes.hidden, "hidden annotations do not extend the envelope");

  const exportResult = await page.evaluate(() => {
    const inspect = (svg) => {
      const document = new DOMParser().parseFromString(svg, "image/svg+xml");
      return {
        nodes: [...document.querySelectorAll("circle.tree-node")].map((node) => [+node.getAttribute("cx"), +node.getAttribute("cy")]),
        labels: [...document.querySelectorAll("text.tree-support")].map((label) => ({ text: label.textContent, family: label.style.fontFamily })),
        interactive: document.querySelectorAll("[cursor], [tabindex], [pointer-events], g.hover, script").length,
      };
    };
    const svg = inspect(testChart.exportSvg());
    testChart.config({ plot: { renderer: "canvas" } });
    const canvas = inspect(testChart.exportSvg());
    return { svg, canvas, unchangedInput: testInput.tree };
  });
  assert.equal(exportResult.svg.interactive, 0);
  assert.equal(exportResult.canvas.interactive, 0);
  assert.equal(exportResult.svg.nodes.length, 4);
  assert.ok(exportResult.svg.labels.every((label) => label.family && /\.\d{2}$/.test(label.text)));
  exportResult.svg.nodes.forEach((position, index) => {
    assert.ok(Math.abs(position[0] - exportResult.canvas.nodes[index][0]) < 1);
    assert.equal(position[1], exportResult.canvas.nodes[index][1]);
  });
  assert.deepEqual(exportResult.unchangedInput, original.data.tree, "chart edits never mutate caller-owned tree data");

  const styled = await page.evaluate(async () => {
    const data = await (await fetch("/fixtures/tree-styling.json")).json();
    testChart.config({ plot: { renderer: "svg" } });
    testChart.data(data);
    testChart.clearHistory();
    return testChart.exportProject();
  });
  const shapeStyles = () => page.evaluate(() => [...document.querySelectorAll("#plot .tree-branch, #plot .tree-stem")]
    .map((node) => ({ uid: node.__data__.uid, colour: node.getAttribute("stroke"), width: node.getAttribute("stroke-width") })));
  const automatic = await shapeStyles();
  assert.equal(automatic.find((mark) => mark.uid === "x:a").colour, "#267c9e");
  assert.equal(automatic.find((mark) => mark.uid === "y:c").colour, "#d7752d");
  assert.equal(await page.locator("#plot g.tree-cut").count(), 1);
  const annotated = await page.evaluate(() => {
    testChart.patch([
      { type: "tree.presentation.update", scope: "subtree", ids: ["x"], changes: { branch: { width: 4, colour: "#ff00aa" } } },
      { type: "tree.presentation.update", scope: "node", ids: ["x"], changes: { label: { text: "<script>plain text</script>", fontStyle: "italic" } } },
    ]);
    return testChart.exportProject();
  });
  assert.deepEqual(await page.evaluate(() => { testChart.undo(); return testChart.exportProject(); }), styled);
  assert.deepEqual(await page.evaluate(() => { testChart.redo(); return testChart.exportProject(); }), annotated);
  assert.equal(await page.locator("#plot text.tree-annotation").textContent(), "<script>plain text</script>");
  assert.equal(await page.locator("#plot text.tree-annotation script").count(), 0);
  const atomic = await page.evaluate(() => {
    const before = JSON.stringify(testChart.exportProject());
    let errors = 0;
    try { testChart.patch([{ type: "tree.presentation.update", scope: "node", ids: ["root"], changes: { branch: { width: 2 } } }]); } catch { errors++; }
    const bad = testChart.exportProject(); bad.data.tree.distance.kind = "invalid";
    try { testChart.loadProject(bad); } catch { errors++; }
    try { testChart.config({ tree: { colouring: { palette: [] } } }); } catch { errors++; }
    return { errors, unchanged: JSON.stringify(testChart.exportProject()) === before };
  });
  assert.deepEqual(atomic, { errors: 3, unchanged: true });
  const preview = await page.evaluate(() => {
    const before = testChart.exportProject();
    const operations = (cutHeight) => [{ type: "tree.presentation.update", scope: "tree", changes: { colouring: { cutHeight } } }];
    testChart.previewTreePresentation(operations(1));
    testChart.previewTreePresentation(operations(4));
    const savedDuringPreview = testChart.exportProject();
    testChart.patch(operations(4));
    const after = testChart.exportProject();
    testChart.undo();
    return { before, savedDuringPreview, after, undone: testChart.exportProject() };
  });
  assert.deepEqual(preview.savedDuringPreview, preview.before);
  assert.deepEqual(preview.undone, preview.before, "a sequence of previews commits as one undo step");
  assert.equal(preview.after.data.tree.presentation.colouring.cutHeight, 4);

  const nodeCircle = page.locator("#plot circle.tree-node");
  await nodeCircle.first().dispatchEvent("contextmenu", { clientX: 200, clientY: 200 });
  await page.getByRole("button", { name: "Reset node and clade settings", exact: true }).waitFor({ state: "visible" });
  assert.deepEqual(await page.evaluate(() => testChart.exportProject()), annotated, "right-click does not rotate or pan");
  await page.keyboard.press("Escape");
  assert.equal(await page.getByRole("button", { name: "Reset node and clade settings", exact: true }).isVisible(), false);
  assert.equal(await page.evaluate(() => document.activeElement.matches("circle.tree-node")), true);
  await page.keyboard.press("Shift+F10");
  assert.equal(await page.getByRole("button", { name: "Reset node and clade settings", exact: true }).isVisible(), true);
  await page.keyboard.press("Escape");

  const rootPoint = await nodeCircle.first().evaluate((node) => {
    const point = new DOMPoint(+node.getAttribute("cx"), +node.getAttribute("cy")).matrixTransform(node.getScreenCTM());
    return { x: point.x, y: point.y };
  });
  const parity = await page.evaluate(() => {
    const inspect = () => {
      const doc = new DOMParser().parseFromString(testChart.exportSvg(), "image/svg+xml");
      return { labels: [...doc.querySelectorAll("text.tree-annotation")].map((label) => ({ text: label.textContent, size: label.getAttribute("font-size"), style: label.getAttribute("font-style") })),
        styles: [...doc.querySelectorAll(".tree-branch, .tree-stem")].map((mark) => [mark.getAttribute("stroke"), mark.getAttribute("stroke-width")]),
        interactive: doc.querySelectorAll("[tabindex], [role], [cursor], [aria-label], script").length };
    };
    const svg = inspect();
    const strokes = [];
    const stroke = CanvasRenderingContext2D.prototype.stroke;
    CanvasRenderingContext2D.prototype.stroke = function (...args) { strokes.push([this.strokeStyle, this.lineWidth]); return stroke.apply(this, args); };
    try { testChart.config({ plot: { renderer: "canvas", minimap: { show: true } } }); }
    finally { CanvasRenderingContext2D.prototype.stroke = stroke; }
    return { svg, canvas: inspect(), strokes };
  });
  assert.deepEqual(parity.svg, parity.canvas);
  assert.equal(parity.svg.interactive, 0);
  assert.ok(parity.strokes.some(([colour, width]) => colour === "#ff00aa" && width === 4), "Canvas draws resolved subtree style");
  assert.deepEqual(parity.svg.labels, [{ text: "<script>plain text</script>", size: "10", style: "italic" }]);
  const beforeRasterMenu = await page.evaluate(() => testChart.exportProject());
  await page.mouse.click(rootPoint.x, rootPoint.y, { button: "right" });
  await page.getByRole("button", { name: "Reset node and clade settings", exact: true }).waitFor({ state: "visible" });
  assert.deepEqual(await page.evaluate(() => testChart.exportProject()), beforeRasterMenu);
  await page.getByText("Label clade…", { exact: true }).click();
  await page.getByLabel("Annotation text", { exact: true }).fill("Raster clade");
  assert.equal(await page.getByLabel("Annotation text", { exact: true }).inputValue(), "Raster clade", "Text editing keeps the node menu open");
  assert.equal(await page.evaluate(() => testChart.data().tree.presentation.nodes.root.label.text), "Raster clade");
  assert.deepEqual(await page.evaluate(() => { testChart.undo(); return testChart.exportProject(); }), beforeRasterMenu);
  const persisted = await page.evaluate(() => {
    const project = JSON.parse(JSON.stringify(testChart.exportProject()));
    testChart.loadProject(project);
    return { project, reloaded: testChart.exportProject() };
  });
  assert.deepEqual(persisted.project, persisted.reloaded);

  await page.evaluate(async () => {
    await import("/dist/editor.mjs");
    const editor = document.createElement("clinker-editor"); document.body.append(editor); editor.chart = testChart;
  });
  await page.getByRole("tab", { name: "Appearance", exact: true }).click();
  const editor = page.locator("clinker-editor");
  const slider = editor.getByLabel("Preview cut height", { exact: true });
  const historyBeforePreview = await page.evaluate(() => [testChart.canUndo(), testChart.canRedo()]);
  await slider.evaluate((node) => { node.dataset.retained = "true"; node.value = 2; node.dispatchEvent(new Event("input", { bubbles: true })); });
  await slider.press("Escape");
  assert.equal(await page.evaluate(() => testChart.data().tree.presentation.colouring.cutHeight), 5);
  assert.equal(await slider.inputValue(), "5");
  assert.deepEqual(await page.evaluate(() => [testChart.canUndo(), testChart.canRedo()]), historyBeforePreview);
  await slider.evaluate((node) => { node.value = 2; node.dispatchEvent(new Event("input", { bubbles: true })); });
  await slider.dispatchEvent("pointercancel");
  assert.equal(await page.evaluate(() => testChart.data().tree.presentation.colouring.cutHeight), 5);
  await slider.evaluate((node) => { node.value = 2; node.dispatchEvent(new Event("input", { bubbles: true })); });
  await slider.evaluate((node) => { node.value = 3; node.dispatchEvent(new Event("input", { bubbles: true })); node.dispatchEvent(new Event("change", { bubbles: true })); });
  assert.equal(await page.evaluate(() => testChart.data().tree.presentation.colouring.cutHeight), 3);
  assert.equal(await slider.getAttribute("data-retained"), "true");
  await page.evaluate(() => testChart.undo());
  assert.equal(await page.evaluate(() => testChart.data().tree.presentation.colouring.cutHeight), 5);
  assert.deepEqual(errors, []);
});
