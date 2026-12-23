import { test, expect } from "@playwright/test";
import { startTestServer } from "../helpers/server.mjs";
import { waitForPaint } from "../helpers/report.js";

let server;
test.beforeAll(async () => {
  server = await startTestServer('<!doctype html><style>body{margin:0}#plot{width:1500px;height:850px}</style><div id="plot"></div><script src="/node_modules/d3/dist/d3.min.js"></script>');
});
test.afterAll(() => server.close());
test.use({ viewport: { width: 1600, height: 950 } });
test.beforeEach(async ({ page }) => {
  await page.goto(server.url);
  await page.evaluate(async () => {
    const { ClusterMap } = await import("/dist/clustermap.mjs");
    const clusters = ["a", "b", "c"].map((uid) => ({ uid, name: `Cluster ${uid}`,
      loci: [{ uid: `locus-${uid}`, name: `Sequence ${uid}`, start: 0, end: 10000,
        genes: [0, 1, 2].map((index) => ({ uid: `${uid}${index}`, start: 100 + index * 2500,
          end: 1600 + index * 2500, strand: 1 })) }] }));
    window.input = { clusters, links: [], groups: [], tree: { root: "root", nodes: [
      { uid: "root", children: ["pair", "leaf-c"] },
      { uid: "pair", branchLength: 0.2, children: ["leaf-a", "leaf-b"] },
      { uid: "leaf-a", branchLength: 0.1, cluster: "a" },
      { uid: "leaf-b", branchLength: 0.2, cluster: "b" },
      { uid: "leaf-c", branchLength: 0.8, cluster: "c" },
    ] } };
    input.config = { updateGroups: false };
    input.groups = [0, 1, 2].map((index) => ({ uid: index, label: `Group ${index}`,
      genes: clusters.map(({ uid }) => `${uid}${index}`) }));
    window.chart = ClusterMap().config({ gene: { domains: { show: true } }, plot: { transitionDuration: 0, adaptiveResolution: false, fontFamily: "Arial" },
      tree: { width: 160, leafGuide: { show: true } }, legend: { show: false },
      cluster: { hideLocusLabels: true, labelAlignment: "left" } });
    d3.select("#plot").datum(input).call(chart);
  });
});

test("SBOL size control follows feature availability", async ({ page }) => {
  await page.getByRole("button", { name: "Edit plot", exact: true }).focus();
  await page.getByRole("button", { name: "Edit plot", exact: true }).click();
  const menu = page.getByRole("dialog", { name: "Plot settings" });
  await menu.getByRole("button", { name: "Genes", exact: true }).click();
  const size = menu.getByRole("spinbutton", { name: "SBOL symbol size" });
  await expect(size).toBeDisabled();
  await page.evaluate(() => {
    const next = structuredClone(input);
    next.clusters[0].loci[0].features = [{ uid: "promoter", role: "promoter", start: 2000, end: 2000, strand: 1 }];
    chart.data(next);
  });
  await expect(size).toBeEnabled();
  await size.fill("1.5"); await size.press("Tab");
  expect(await page.evaluate(() => chart.config().feature.size)).toBe(1.5);
});

test("sequence features can be placed, edited in the data panel, and undone", async ({ page }) => {
  await page.evaluate(async () => {
    await import("/dist/editor-data-panel.mjs");
    const panel = document.createElement("clinker-data-panel"); panel.chart = chart; document.body.append(panel);
  });
  const panel = page.locator("clinker-data-panel");
  await panel.locator('[data-kind-picker] button[value="features"]').click();
  await panel.getByRole("button", { name: "Place on plot" }).click();
  await expect(page.getByRole("dialog", { name: "Place sequence feature" })).toBeVisible();
  const gene = await page.evaluate(() => chart.screenBounds({ genes: ["a0"] }));
  await page.mouse.click((gene.left + gene.right) / 2, (gene.top + gene.bottom) / 2);
  const dialog = page.getByRole("dialog", { name: "Sequence feature settings" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("spinbutton", { name: "Position" })).toBeVisible();
  await expect(dialog.getByRole("spinbutton", { name: "End" })).toBeHidden();
  await dialog.getByRole("textbox", { name: "Name (optional)" }).fill("Test promoter");
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect.poll(() => page.evaluate(() => chart.data().clusters[0].loci[0].features?.length)).toBe(1);
  const glyph = await page.locator("path.sbolFeature").first().boundingBox();
  await page.mouse.click(glyph.x + glyph.width * 0.5, glyph.y + glyph.height * (3 / 13));
  await expect(page.getByRole("dialog", { name: "Sequence feature settings" })).toBeVisible();
  await page.getByRole("dialog", { name: "Sequence feature settings" }).getByRole("button", { name: "Close", exact: true }).click();
  const saved = await page.evaluate(() => chart.exportProject());
  expect(saved.data.clusters[0].loci[0].features[0].name).toBe("Test promoter");
  await expect(panel.getByText(/Test promoter/)).toBeVisible();
  await panel.getByRole("button", { name: "Edit Test promoter" }).click();
  await panel.getByRole("textbox", { name: "Name (optional)" }).fill("Edited promoter");
  await panel.getByRole("button", { name: "Close", exact: true }).click();
  await expect(panel.getByText(/Edited promoter/)).toBeVisible();
  await page.evaluate(() => chart.undo());
  await expect(panel.getByText(/Test promoter/)).toBeVisible();
  await page.evaluate(() => { chart.undo(); chart.undo(); });
  await expect(panel.getByText(/Test promoter/)).toHaveCount(0);
  await page.evaluate((project) => chart.loadProject(project), saved);
  await expect(panel.getByText(/Test promoter/)).toBeVisible();
  await panel.getByRole("button", { name: "Delete Test promoter" }).click();
  await expect(panel.getByText(/Test promoter/)).toHaveCount(0);
  await page.evaluate(() => chart.undo());
  await expect(panel.getByText(/Test promoter/)).toBeVisible();
});

test("sequence features can be placed on Canvas", async ({ page }) => {
  await page.evaluate(() => chart.config({ plot: { renderer: "canvas" } }));
  await page.evaluate(async () => { await import("/dist/editor-data-panel.mjs"); const panel = document.createElement("clinker-data-panel"); panel.chart = chart; document.body.append(panel); });
  const panel = page.locator("clinker-data-panel");
  await panel.locator('[data-kind-picker] button[value="features"]').click();
  await panel.getByRole("button", { name: "Place on plot" }).click();
  await expect(page.getByRole("dialog", { name: "Place sequence feature" })).toBeVisible();
  const gene = await page.evaluate(() => chart.screenBounds({ genes: ["a0"] }));
  await page.mouse.click((gene.left + gene.right) / 2, (gene.top + gene.bottom) / 2);
  const dialog = page.getByRole("dialog", { name: "Sequence feature settings" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect.poll(() => page.evaluate(() => chart.data().clusters[0].loci[0].features?.length)).toBe(1);
});

test("the feature table preserves imported intervals and supports search", async ({ page }) => {
  await page.evaluate(async () => {
    const next = structuredClone(input);
    next.clusters[0].loci[0].features = [{ uid: "interval", role: "SO:0000167", start: 2000, end: 2100, strand: 1, name: "Imported promoter" }];
    chart.data(next); await import("/dist/editor-data-panel.mjs");
    const panel = document.createElement("clinker-data-panel"); panel.chart = chart; document.body.append(panel);
  });
  const panel = page.locator("clinker-data-panel");
  await panel.locator('[data-kind-picker] button[value="features"]').click();
  await expect(panel.getByRole("region", { name: "Sequence features" }).getByText("Imported promoter")).toBeVisible();
  const collapse = panel.getByRole("button", { name: "Collapse Cluster a / Sequence a" });
  await expect(collapse).toHaveAttribute("aria-expanded", "true");
  await collapse.click();
  await expect(panel.getByText("Imported promoter")).toHaveCount(0);
  await panel.getByRole("button", { name: "Expand Cluster a / Sequence a" }).click();
  await expect(panel.getByText("Imported promoter")).toBeVisible();
  await panel.getByRole("button", { name: "Collapse visible" }).click();
  await expect(panel.getByText("Imported promoter")).toHaveCount(0);
  await panel.getByRole("button", { name: "Expand visible" }).click();
  await panel.getByRole("searchbox", { name: "Search sequence features" }).fill("missing");
  await expect(panel.getByText("Imported promoter")).toHaveCount(0);
  await panel.getByRole("searchbox", { name: "Search sequence features" }).fill("");
  await panel.getByRole("button", { name: "Edit Imported promoter" }).click();
  await expect(panel.getByRole("combobox", { name: "Coordinates" })).toHaveValue("interval");
  await expect(panel.getByRole("spinbutton", { name: "Start" })).toHaveValue("2000");
  await expect(panel.getByRole("spinbutton", { name: "End" })).toHaveValue("2100");
  await panel.getByRole("button", { name: "Close", exact: true }).click();
  expect(await page.evaluate(() => chart.data().clusters[0].loci[0].features[0].end)).toBe(2100);
});

test("editing a feature updates data immediately and supports undo", async ({ page }) => {
  await page.evaluate(async () => {
    const next = structuredClone(input);
    next.clusters[0].loci[0].features = [{ uid: "point", role: "promoter", start: 2000, end: 2000, strand: 1, name: "Promoter" }];
    chart.data(next); await import("/dist/editor-data-panel.mjs");
    const panel = document.createElement("clinker-data-panel"); panel.chart = chart; document.body.append(panel);
  });
  const glyph = page.locator("path.sbolFeature").first();
  const before = await glyph.getAttribute("d"), panel = page.locator("clinker-data-panel");
  await panel.locator('[data-kind-picker] button[value="features"]').click();
  await panel.getByRole("button", { name: "Edit Promoter" }).click();
  await panel.getByRole("spinbutton", { name: "Position" }).fill("4000");
  await expect.poll(() => glyph.getAttribute("d")).not.toBe(before);
  await panel.getByRole("combobox", { name: "Type" }).selectOption("operator");
  await expect(glyph).toHaveAttribute("data-role", "operator");
  await panel.getByRole("textbox", { name: "Colour (optional)" }).fill("#ff0000");
  await expect(glyph).toHaveAttribute("stroke", "#ff0000");
  expect(await page.evaluate(() => chart.data().clusters[0].loci[0].features[0].start)).toBe(4000);
  expect(await page.evaluate(() => chart.data().clusters[0].loci[0].features[0].role)).toBe("operator");
  await panel.getByRole("button", { name: "Close", exact: true }).click();
  await page.evaluate(() => { chart.undo(); chart.undo(); chart.undo(); });
  await expect.poll(() => glyph.getAttribute("d")).toBe(before);
  await expect(glyph).toHaveAttribute("data-role", "promoter");
});

test("feature positions update on Canvas and can be undone", async ({ page }) => {
  await page.evaluate(async () => {
    const next = structuredClone(input);
    next.clusters[0].loci[0].features = [{ uid: "point", role: "operator", start: 2000, end: 2000, strand: 0, name: "Operator" }];
    chart.config({ plot: { renderer: "canvas" } }); chart.data(next);
    await import("/dist/editor-data-panel.mjs"); const panel = document.createElement("clinker-data-panel"); panel.chart = chart; document.body.append(panel);
  });
  const panel = page.locator("clinker-data-panel");
  await panel.locator('[data-kind-picker] button[value="features"]').click();
  await panel.getByRole("button", { name: "Edit Operator" }).click();
  const bitmap = () => page.locator("canvas.clusterMapCanvas").evaluate((canvas) => canvas.toDataURL());
  const before = await bitmap();
  await panel.getByRole("spinbutton", { name: "Position" }).fill("4000");
  await expect.poll(bitmap).not.toBe(before);
  expect(await page.evaluate(() => chart.data().clusters[0].loci[0].features[0].start)).toBe(4000);
  await panel.getByRole("button", { name: "Close", exact: true }).click();
  await page.evaluate(() => chart.undo());
  await expect.poll(bitmap).toBe(before);
});

test("typing a feature position forms one undo step", async ({ page }) => {
  await page.evaluate(async () => {
    const next = structuredClone(input);
    next.clusters[0].loci[0].features = [{ uid: "point", role: "promoter", start: 2000, end: 2000, strand: 1, name: "Promoter" }];
    chart.data(next); await import("/dist/editor-data-panel.mjs");
    const panel = document.createElement("clinker-data-panel"); panel.chart = chart; document.body.append(panel);
  });
  const panel = page.locator("clinker-data-panel");
  await panel.locator('[data-kind-picker] button[value="features"]').click();
  await panel.getByRole("button", { name: "Edit Promoter" }).click();
  const position = panel.getByRole("spinbutton", { name: "Position" });
  await position.fill(""); await position.pressSequentially("3500");
  expect(await page.evaluate(() => chart.data().clusters[0].loci[0].features[0].start)).toBe(3500);
  await page.evaluate(() => chart.undo());
  expect(await page.evaluate(() => chart.data().clusters[0].loci[0].features[0].start)).toBe(2000);
});

test("the selected feature handle moves an interval without moving its locus", async ({ page }) => {
  await page.evaluate(() => {
    const next = structuredClone(input);
    next.clusters[0].loci[0].features = [{ uid: "point", role: "promoter", start: 2000, end: 2100, strand: 1, name: "Promoter" }];
    chart.data(next); chart.clearHistory();
  });
  await expect(page.locator(".cm-feature-move-handle")).toHaveCount(1);
  const glyph = await page.locator("path.sbolFeature").first().boundingBox();
  await page.mouse.click(glyph.x + glyph.width * 0.5, glyph.y + glyph.height * (3 / 13));
  const handle = page.getByRole("button", { name: "Move sequence feature" });
  await expect(handle).toBeVisible();
  const dialog = page.getByRole("dialog", { name: "Sequence feature settings" });
  await expect(dialog.locator("label.cm-feature-type-row svg[aria-label='Symbol preview']")).toBeVisible();
  const menuBounds = await dialog.boundingBox(), handleBounds = await handle.boundingBox();
  expect(menuBounds.y).toBeGreaterThanOrEqual(glyph.y + glyph.height);
  expect(menuBounds.x >= glyph.x + glyph.width || menuBounds.x + menuBounds.width <= glyph.x ||
    menuBounds.y >= glyph.y + glyph.height || menuBounds.y + menuBounds.height <= glyph.y).toBe(true);
  expect(menuBounds.x >= handleBounds.x + handleBounds.width || menuBounds.x + menuBounds.width <= handleBounds.x ||
    menuBounds.y >= handleBounds.y + handleBounds.height || menuBounds.y + menuBounds.height <= handleBounds.y).toBe(true);
  const box = await handle.boundingBox(), x = box.x + box.width / 2, y = box.y + box.height / 2;
  const beforeLocus = await page.evaluate(() => chart.screenBounds({ loci: ["locus-a"] }));
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 40, y, { steps: 4 });
  expect(await page.evaluate(() => chart.data().clusters[0].loci[0].features[0].start)).toBe(2000);
  await page.keyboard.press("Escape"); await page.mouse.up();
  expect(await page.evaluate(() => chart.data().clusters[0].loci[0].features[0].start)).toBe(2000);
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 40, y, { steps: 4 }); await page.mouse.up();
  const moved = await page.evaluate(() => ({ feature: chart.data().clusters[0].loci[0].features[0], locus: chart.screenBounds({ loci: ["locus-a"] }) }));
  expect(moved.feature.start).toBeGreaterThan(2000); expect(moved.feature.end - moved.feature.start).toBe(100);
  expect(moved.locus.left).toBeCloseTo(beforeLocus.left, 2);
  await page.evaluate(() => chart.undo());
  expect(await page.evaluate(() => chart.data().clusters[0].loci[0].features[0].start)).toBe(2000);
});

test("merge-height row cuts apply, undo and restore through the tree controls", async ({ page }) => {
  await page.evaluate(() => {
    const tree = chart.tree(); tree.distance = { kind: "mergeHeight" };
    for (const node of tree.nodes) {
      if (node.uid === "pair") node.branchLength = 0.6;
      if (node.uid === "leaf-a" || node.uid === "leaf-b") node.branchLength = 0.2;
    }
    chart.tree(tree); chart.clearHistory();
  });
  await page.evaluate(() => chart.collapseTree(0.3));
  expect(await page.evaluate(() => chart.visibleData().clusters.length)).toBe(2);
  await page.evaluate(() => chart.undo());
  expect(await page.evaluate(() => chart.visibleData().clusters.length)).toBe(3);
  await page.evaluate(() => { chart.redo(); chart.loadProject(chart.exportProject()); });
  expect(await page.evaluate(() => chart.visibleData().clusters.length)).toBe(2);
  await page.evaluate(() => chart.collapseTree(null));
  expect(await page.evaluate(() => chart.visibleData().clusters.length)).toBe(3);
  await page.evaluate(() => chart.collapseTree(0.81));
  expect(await page.evaluate(() => chart.visibleData().clusters.length)).toBe(1);
  await page.evaluate(() => chart.collapseTree(null));
  const bounds = await page.evaluate(() => chart.screenBounds({ tree: true }));
  await page.mouse.move((bounds.left + bounds.right) / 2, (bounds.top + bounds.bottom) / 2);
  const edit = page.getByRole("button", { name: "Edit tree", exact: true });
  await edit.click();
  const dialog = page.getByRole("dialog", { name: "Tree settings" });
  const height = dialog.getByRole("spinbutton", { name: "Collapse cut height" });
  const slider = dialog.getByRole("slider", { name: "Collapse cut height slider" });
  await page.evaluate(() => chart.clearHistory());
  await slider.evaluate((input) => { input.value = "125"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await slider.evaluate((input) => { input.value = "375"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await expect(height).toHaveValue("0.3");
  await expect(dialog.getByText(/3 visible rows/)).toBeVisible();
  expect(await page.evaluate(() => chart.visibleData().clusters.length)).toBe(3);
  await slider.evaluate((input) => { input.value = "0"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(await page.evaluate(() => new DOMParser().parseFromString(chart.exportSvg(), "image/svg+xml").querySelectorAll("g.cluster").length)).toBe(3);
  await expect(dialog.getByText(/3 visible rows/)).toBeVisible();
  await slider.evaluate((input) => { input.value = "375"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await slider.evaluate((input) => input.dispatchEvent(new Event("change", { bubbles: true })));
  expect(await page.evaluate(() => chart.tree().presentation.collapseCut.height)).toBeCloseTo(0.3003, 4);
  expect(await page.evaluate(() => new DOMParser().parseFromString(chart.exportSvg(), "image/svg+xml").querySelectorAll(".tree-cut").length)).toBe(1);
  await page.evaluate(() => chart.undo());
  expect(await page.evaluate(() => chart.visibleData().clusters.length)).toBe(3);
  await page.evaluate(() => chart.redo());
  expect(await page.evaluate(() => chart.visibleData().clusters.length)).toBe(2);
  await expect(dialog.getByText(/2 visible rows/)).toBeVisible();
  await expect(height).toHaveValue("0.3");
  await dialog.getByRole("checkbox", { name: "Show collapse cut line" }).uncheck();
  expect(await page.evaluate(() => new DOMParser().parseFromString(chart.exportSvg(), "image/svg+xml").querySelectorAll(".tree-cut").length)).toBe(0);
  await dialog.getByRole("button", { name: "Expand all", exact: true }).click();
  await expect(dialog.getByText(/3 visible rows/)).toBeVisible();
});

for (const renderer of ["svg", "canvas", "webgpu"]) test(`${renderer}: supplied organization groups preserve tree, exclusions and edit history`, async ({ page }) => {
  await page.evaluate((renderer) => {
    if (renderer === "webgpu") Object.defineProperty(navigator, "gpu", { configurable: true, value: undefined });
    chart.config({ plot: { renderer } }); chart.clearHistory();
    chart.patch([{ type: "clusters.update", ids: ["c"], changes: { name: "Edited c" } }]);
    chart.organizationView({ id: "content", label: "Content", order: ["b", "a", "c"], groups: [
      { id: "ab", representative: "a", members: ["a", "b"] },
    ] });
  }, renderer);
  const inspect = () => page.evaluate(() => {
    const svg = new DOMParser().parseFromString(chart.exportSvg(), "image/svg+xml");
    return { names: [...svg.querySelectorAll("text.clusterText")].map((node) => node.textContent),
      tree: svg.querySelectorAll("g.phylogenetic-tree").length, history: chart.canUndo() };
  });
  expect(await inspect()).toEqual({ names: ["Cluster a (2 regions)", "Edited c"], tree: 0, history: true });
  const expand = page.getByRole("button", { name: "Expand group (2 regions)" });
  await expect(expand).toBeVisible();
  await expect(expand).toHaveAttribute("aria-expanded", "false");
  const position = await expand.boundingBox();
  await page.evaluate(() => { const camera = chart.camera(); chart.camera({ ...camera, y: camera.y + 20 }); });
  await expect.poll(async () => (await expand.boundingBox())?.y).toBeCloseTo(position.y + 20, 0);
  await expand.focus(); await expand.press("Enter");
  await expect(page.getByRole("button", { name: "Collapse group (2 regions)" })).toHaveAttribute("aria-expanded", "true");
  expect((await inspect()).names).toEqual(["Cluster b", "Cluster a", "Edited c"]);
  await page.getByRole("button", { name: "Collapse group (2 regions)" }).click();
  await page.evaluate(() => { const state = chart.state(); state.excludedClusters = ["a"]; chart.state(state); });
  expect((await inspect()).names).toEqual(["Cluster b", "Edited c"]);
  await page.evaluate(() => { const state = chart.state(); state.excludedClusters = []; chart.state(state); chart.organizationView(null); });
  expect(await inspect()).toEqual({ names: ["Cluster a", "Cluster b", "Edited c"], tree: 1, history: true });
  await page.evaluate(() => { chart.undo(); chart.undo(); chart.undo(); });
  expect((await inspect()).names).toEqual(["Cluster a", "Cluster b", "Cluster c"]);
});

test("the large legend edit button remains reachable while moving across the legend", async ({ page }) => {
  await page.evaluate(async () => {
    const project = await (await fetch("/fixtures/clinker-project-heatmap.json")).json();
    chart.data(project.data);
    chart.config({ ...project.config, plot: { ...project.config.plot, renderer: "canvas", transitionDuration: 0 }, legend: { ...project.config.legend, show: true } });
    if (project.state) chart.state(project.state);
    const legend = chart.screenBounds({ legend: true }), state = chart.state();
    state.camera.x += 200 - legend.left; state.camera.y += 200 - legend.top;
    chart.state(state);
  });
  const box = await page.evaluate(() => chart.screenBounds({ legend: true }));
  const surface = await page.locator("canvas.clusterMapCanvas").boundingBox();
  const left = Math.max(box.left, surface.x), right = Math.min(box.right, surface.x + surface.width);
  const top = Math.max(box.top, surface.y), bottom = Math.min(box.bottom, surface.y + surface.height);
  expect(right).toBeGreaterThan(left); expect(bottom).toBeGreaterThan(top);
  await page.mouse.move(left + (right - left) * 0.4, top + (bottom - top) * 0.6);
  const edit = page.getByRole("button", { name: "Edit legend", exact: true });
  await expect(edit).toBeVisible();
  const start = await edit.boundingBox();
  const frameLocator = page.locator(".cm-plot-edit-frame");
  await expect(frameLocator).toHaveCSS("border-top-width", "0px");
  const frame = await frameLocator.boundingBox();
  expect(Math.abs(start.x + start.width - frame.x - frame.width)).toBeLessThanOrEqual(2);
  expect(start.y + start.height).toBeLessThanOrEqual(frame.y + 2);
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2, { steps: 20 });
  const end = await edit.boundingBox();
  expect(end.x).toBeCloseTo(start.x, 1); expect(end.y).toBeCloseTo(start.y, 1);
  await page.mouse.click(start.x + start.width / 2, start.y + start.height / 2);
  await expect(page.getByRole("dialog", { name: "Legend settings" })).toBeVisible();
});

test("large-tree label edit button is clickable across its entire surface", async ({ page }) => {
  const bounds = await page.evaluate(async () => {
    const project = await (await fetch("/fixtures/clinker-project-heatmap.json")).json();
    chart.data(project.data);
    chart.config({ ...project.config, plot: { ...project.config.plot, renderer: "canvas", transitionDuration: 0 } });
    if (project.state) chart.state(project.state);
    const id = chart.visibleData().clusters[0].uid;
    const initial = chart.screenBounds({ clusterLabels: [id] }), state = chart.state();
    state.camera.x += 250 - initial.left; state.camera.y += 200 - initial.top; chart.state(state);
    return chart.screenBounds({ clusterLabels: [id] });
  });
  const button = page.getByRole("button", { name: "Edit cluster labels" });
  for (const [fx, fy] of [[0.15, 0.15], [0.85, 0.15], [0.15, 0.85], [0.85, 0.85]]) {
    await page.mouse.move((bounds.left + bounds.right) / 2, (bounds.top + bounds.bottom) / 2);
    await expect(button).toHaveCSS("opacity", "1");
    const box = await button.boundingBox(), point = { x: box.x + box.width * fx, y: box.y + box.height * fy };
    await page.mouse.move(point.x, point.y, { steps: 12 });
    expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.getAttribute("aria-label"), point)).toBe("Edit cluster labels");
    await page.mouse.click(point.x, point.y);
    const dialog = page.getByRole("dialog", { name: "Cluster labels settings" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Close plot settings" }).click();
  }
});

test("touch reveals region settings without consuming the plot gesture", async ({ browser }) => {
  const context = await browser.newContext({ hasTouch: true, viewport: { width: 1600, height: 950 } });
  try {
    const page = await context.newPage();
    await page.goto(server.url);
    const point = await page.evaluate(async () => {
      const { ClusterMap } = await import("/dist/clustermap.mjs");
      const data = await (await fetch("/fixtures/heatmap.json")).json();
      window.chart = ClusterMap().config({ plot: { renderer: "canvas", transitionDuration: 0 }, legend: { show: false } });
      d3.select("#plot").datum(data).call(chart);
      const a = chart.screenBounds({ clusters: ["a"] }), b = chart.screenBounds({ clusters: ["b"] });
      return { x: (a.left + a.right) / 2, y: (a.bottom + b.top) / 2 };
    });
    const button = page.getByRole("button", { name: "Edit plot", exact: true });
    await expect(button).toHaveCSS("opacity", "0");
    await page.touchscreen.tap(point.x, point.y);
    await expect(button).toHaveCSS("opacity", "1");
    const box = await button.boundingBox();
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page.getByRole("dialog", { name: "Plot settings" })).toBeVisible();
    expect(await page.evaluate(() => chart.selection().ids)).toEqual([]);
  } finally { await context.close(); }
});

test("figure settings load on keyboard activation and return focus on close", async ({ page }) => {
  const button = page.getByRole("button", { name: "Edit cluster labels" });
  await expect(button).toBeVisible();
  await expect(page.locator(".cm-plot-edit-menu")).toHaveCount(0);
  await button.focus(); await button.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Cluster labels settings" });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(button).toBeFocused();
});

test("figure controls track their regions as the camera pans", async ({ page }) => {
  const label = page.getByRole("button", { name: "Edit cluster labels" });
  const plot = page.getByRole("button", { name: "Edit plot" });
  await expect(label).toBeVisible(); await expect(plot).toBeVisible();
  const before = await label.boundingBox();
  const labelBefore = await page.evaluate(() => chart.screenBounds({ clusterLabels: ["a"] }));
  await page.evaluate(() => { const state = chart.state(); state.camera.x += 50; state.camera.y += 30; chart.state(state); });
  const after = await label.boundingBox();
  const labelAfter = await page.evaluate(() => chart.screenBounds({ clusterLabels: ["a"] }));
  expect(labelAfter.left - labelBefore.left).toBeCloseTo(50, 0);
  expect(after.x - before.x).toBeCloseTo(50, 0);
});

test("configuration snapshots and listener payloads cannot mutate live settings", async ({ page }) => {
  const result = await page.evaluate(() => {
    const palette = ["red", "blue"];
    chart.config({ tree: { colouring: { palette } } }); palette[0] = "green";
    const snapshot = chart.config(); snapshot.tree.colouring.palette[0] = "yellow";
    chart.on("change", (event) => { if (event.config) event.config.cluster.nameFontSize = 99; });
    let received;
    chart.on("change", (event) => { if (event.config) received = event.config.cluster.nameFontSize; });
    chart.config({ cluster: { nameFontSize: 15 } });
    const before = chart.exportProject();
    try { chart.config({ cluster: { nameFontSize: 0 } }); } catch {}
    return { palette: chart.config().tree.colouring.palette, size: chart.config().cluster.nameFontSize, received,
      unchanged: JSON.stringify(before) === JSON.stringify(chart.exportProject()) };
  });
  expect(result).toEqual({ palette: ["red", "blue"], size: 15, received: 15, unchanged: true });
});

test("screenBounds exposes committed cluster labels and tree across renderers", async ({ page }) => {
  const read = () => page.evaluate(() => {
    const label = chart.screenBounds({ clusterLabels: ["a"] });
    const tree = chart.screenBounds({ tree: true });
    const node = document.querySelector("g.cluster");
    const text = node?.querySelector("text.clusterText")?.getBoundingClientRect();
    const marks = [...document.querySelectorAll(".tree-node, .tree-branch, .tree-stem")].map((el) => {
      const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    });
    return { label, tree, text: text && { left: text.left, right: text.right, top: text.top, bottom: text.bottom }, marks };
  });
  const svg = await read();
  expect(svg.label).not.toBeNull(); expect(svg.tree).not.toBeNull();
  expect(await page.evaluate(() => chart.screenBounds({ treeNodes: ["pair"] }))).not.toBeNull();
  expect(await page.evaluate(() => chart.screenBounds({ treeNodes: ["missing"] }))).toBeNull();
  expect(await page.evaluate(() => chart.screenBounds({ treeBranches: ["root:pair"] }))).not.toBeNull();
  expect(await page.evaluate(() => chart.screenBounds({ treeStems: ["root"] }))).not.toBeNull();
  expect(await page.evaluate(() => chart.screenBounds({ treeScaleBar: true }))).not.toBeNull();
  expect(svg.label.left).toBeCloseTo(svg.text.left, -1);
  expect(svg.label.right).toBeCloseTo(svg.text.right, -1);
  expect(svg.label.top).toBeGreaterThanOrEqual(svg.text.top - 5);
  expect(svg.label.bottom).toBeLessThanOrEqual(svg.text.bottom + 5);
  expect(svg.marks.length).toBeGreaterThan(0);
  for (const mark of svg.marks) {
    expect(mark.left).toBeGreaterThanOrEqual(svg.tree.left - 1);
    expect(mark.right).toBeLessThanOrEqual(svg.tree.right + 1);
    expect(mark.top).toBeGreaterThanOrEqual(svg.tree.top - 1);
    expect(mark.bottom).toBeLessThanOrEqual(svg.tree.bottom + 1);
  }
  const result = await page.evaluate(() => {
    const before = chart.exportProject(), selection = chart.selection(), undo = chart.canUndo();
    const missing = chart.screenBounds({ clusterLabels: ["missing"] });
    const union = chart.screenBounds({ clusterLabels: ["a"], tree: true });
    return { unchanged: JSON.stringify(before) === JSON.stringify(chart.exportProject()), selection, afterSelection: chart.selection(), undo, afterUndo: chart.canUndo(), missing, union };
  });
  expect(result.unchanged).toBe(true); expect(result.selection).toEqual(result.afterSelection);
  expect(result.undo).toBe(result.afterUndo); expect(result.missing).toBeNull();
  expect(result.union.left).toBeLessThanOrEqual(Math.min(svg.tree.left, svg.label.left));
  await page.evaluate(() => {
    const snapshot = chart.state(); snapshot.camera = { x: 120, y: 100, k: 0.8 }; chart.state(snapshot);
    chart.patch([{ type: "clusters.update", ids: ["a"], changes: { name: "A much longer cluster name" } }]);
  });
  const moved = await read();
  expect(moved.label.width).toBeGreaterThan(svg.label.width);
  expect(moved.tree).not.toEqual(svg.tree);
  expect(moved.label.left).toBeCloseTo(moved.text.left, -1);
  expect(moved.label.right).toBeCloseTo(moved.text.right, -1);
  for (const mark of moved.marks) {
    expect(mark.left).toBeGreaterThanOrEqual(moved.tree.left - 1);
    expect(mark.right).toBeLessThanOrEqual(moved.tree.right + 1);
    expect(mark.top).toBeGreaterThanOrEqual(moved.tree.top - 1);
    expect(mark.bottom).toBeLessThanOrEqual(moved.tree.bottom + 1);
  }
  for (const renderer of ["canvas", "webgpu"]) {
    const bounds = await page.evaluate((renderer) => {
      chart.config({ plot: { renderer } });
      return { label: chart.screenBounds({ clusterLabels: ["a"] }), tree: chart.screenBounds({ tree: true }) };
    }, renderer);
    for (const kind of ["label", "tree"]) {
      for (const key of ["left", "top", "right", "bottom"]) expect(bounds[kind][key]).toBeCloseTo(moved[kind][key], 1);
    }
  }
  const reordered = await page.evaluate(() => {
    const state = chart.state(); state.clusterOrder = [...state.clusterOrder].reverse(); chart.state(state);
    return chart.screenBounds({ clusterLabels: ["a"] });
  });
  expect(reordered.top).not.toBeCloseTo(moved.label.top, 1);
  await page.evaluate(() => chart.config({ tree: { show: false } }));
  expect(await page.evaluate(() => chart.screenBounds({ tree: true }))).toBeNull();
  const offscreen = await page.evaluate(() => {
    const state = chart.state(); state.camera.x = -10000; chart.state(state);
    return chart.screenBounds({ clusterLabels: ["a"] });
  });
  expect(offscreen.right).toBeLessThan(0);
  await page.evaluate(() => chart.remove({ clusters: ["a"] }));
  expect(await page.evaluate(() => chart.screenBounds({ clusterLabels: ["a"] }))).toBeNull();
});

test("screenBounds includes visible decorations and annotation panels", async ({ page }) => {
  await page.evaluate(() => {
    const data = chart.exportProject().data;
    data.annotationPanels = [
      { uid: "heat", type: "heatmap", title: "Heat", columns: ["Value"], values: { a: [1], b: [2], c: [3] } },
      { uid: "hidden", type: "heatmap", title: "Hidden", show: false, columns: ["Value"], values: { a: [1] } },
      { uid: "markers", type: "groups", title: "Groups", groups: [{ uid: "g", label: "Group", clusterIds: ["a", "b"] }] },
    ];
    chart.config({ annotations: { enabled: true }, legend: { show: true }, cluster: { hideLocusLabels: false },
      scaleBar: { show: true }, colourBar: { show: true }, link: { show: true, groupColour: false } });
    chart.data(data);
  });
  const inspect = () => page.evaluate(() => {
    const query = (target) => chart.screenBounds(target);
    const rect = (selector) => {
      const el = document.querySelector(selector); if (!el) return null;
      const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    };
    return { legend: query({ legend: true }), entry: query({ legendItems: [0] }),
      symbol: query({ legendSymbols: [0] }), scale: query({ scaleBar: true }), colour: query({ colourBar: true }),
      panel: query({ annotationPanels: ["heat"] }), annotations: query({ annotations: true }),
      cell: query({ annotationCells: [{ panelUid: "heat", clusterUid: "a", columnIndex: 0 }] }),
      marker: query({ annotationMarkers: [{ panelUid: "markers", groupUid: "g" }] }),
      locusLabel: query({ clusterLocusLabels: ["a"] }), figure: query({ figure: true }),
      hidden: query({ annotationPanels: ["hidden"] }), missing: query({ legendItems: ["missing"] }),
      legendRect: rect("g.legend"), scaleRect: rect("g.scaleBar"), colourRect: rect("g.colourBar") };
  });
  const svg = await inspect();
  for (const key of ["legend", "entry", "symbol", "scale", "colour", "panel", "annotations", "cell", "marker", "locusLabel", "figure"]) expect(svg[key], key).not.toBeNull();
  expect(svg.hidden).toBeNull(); expect(svg.missing).toBeNull();
  expect(svg.annotations.left).toBeLessThanOrEqual(svg.panel.left);
  expect(svg.annotations.right).toBeGreaterThanOrEqual(svg.marker.right);
  for (const [kind, rendered] of [["legend", "legendRect"], ["scale", "scaleRect"], ["colour", "colourRect"]]) {
    for (const edge of ["left", "top", "right", "bottom"]) expect(Math.abs(svg[kind][edge] - svg[rendered][edge])).toBeLessThan(10);
  }
  for (const renderer of ["canvas", "webgpu"]) {
    await page.evaluate((renderer) => chart.config({ plot: { renderer } }), renderer);
    const next = await inspect();
    for (const kind of ["legend", "entry", "symbol", "scale", "colour", "panel", "cell", "marker", "locusLabel", "figure"]) {
      for (const edge of ["left", "top", "right", "bottom"]) expect(next[kind][edge]).toBeCloseTo(svg[kind][edge], 1);
    }
  }
  await page.evaluate(() => chart.config({ legend: { show: false }, scaleBar: { show: false },
    colourBar: { show: false }, annotations: { enabled: false } }));
  const hidden = await inspect();
  for (const kind of ["legend", "entry", "symbol", "scale", "colour", "panel", "annotations", "cell", "marker"]) expect(hidden[kind], kind).toBeNull();
});

test("screenBounds follows visible gene and link labels", async ({ page }) => {
  await page.evaluate(() => {
    const data = chart.exportProject().data;
    data.links = [{ uid: "link-ab", query: { uid: "a0" }, target: { uid: "b0" }, identity: .9, label: "match" }];
    chart.config({ gene: { label: { show: true, rotation: 25 } }, link: { show: true, label: { show: true } } });
    chart.data(data);
  });
  const svg = await page.evaluate(() => {
    const rect = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
    const geneText = [...document.querySelectorAll("text.geneLabel")].find((el) => el.textContent === "a0");
    const linkText = document.querySelector("text.geneLinkLabel");
    return { gene: chart.screenBounds({ geneLabels: ["a0"] }), link: chart.screenBounds({ linkLabels: ["link-ab"] }),
      figure: chart.screenBounds({ figure: true }), geneRect: rect(geneText), linkRect: rect(linkText) };
  });
  for (const [kind, rendered] of [["gene", "geneRect"], ["link", "linkRect"]]) {
    expect(svg[kind], kind).not.toBeNull();
    for (const edge of ["left", "top", "right", "bottom"]) expect(Math.abs(svg[kind][edge] - svg[rendered][edge])).toBeLessThan(8);
    expect(svg.figure.left).toBeLessThanOrEqual(svg[kind].left);
    expect(svg.figure.top).toBeLessThanOrEqual(svg[kind].top);
    expect(svg.figure.right).toBeGreaterThanOrEqual(svg[kind].right);
    expect(svg.figure.bottom).toBeGreaterThanOrEqual(svg[kind].bottom);
  }
  for (const renderer of ["canvas", "webgpu"]) {
    await page.evaluate((renderer) => chart.config({ plot: { renderer } }), renderer);
    expect(await page.evaluate(() => chart.screenBounds({ geneLabels: ["a0"] }))).not.toBeNull();
    expect(await page.evaluate(() => chart.screenBounds({ linkLabels: ["link-ab"] }))).not.toBeNull();
  }
  await page.evaluate(() => chart.config({ gene: { label: { show: false } }, link: { show: false } }));
  expect(await page.evaluate(() => chart.screenBounds({ geneLabels: ["a0"] }))).toBeNull();
  expect(await page.evaluate(() => chart.screenBounds({ links: ["link-ab"] }))).toBeNull();
  expect(await page.evaluate(() => chart.screenBounds({ linkLabels: ["link-ab"] }))).toBeNull();
});

for (const theme of ["light", "dark"]) {
  test(`${theme}: chart popovers share controls and surface styling`, async ({ page }) => {
    await page.evaluate((theme) => {
      chart.uiAppearance(theme);
      const node = document.querySelector("polygon.genePolygon");
      node.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 200, clientY: 200 }));
    }, theme);
    const tooltip = page.locator("#plot .tooltip");
    await expect(tooltip.locator(".tooltip-contents .cm-field").first()).toBeVisible();
    const gene = await tooltip.evaluate((node) => {
      const css = getComputedStyle(node);
      return { background: css.backgroundColor, border: css.borderColor, radius: css.borderRadius, padding: css.padding };
    });
    await page.evaluate(() => {
      chart.config({ legend: { show: true } });
      const node = document.querySelector("g.legend .legend-label");
      node.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 200, clientY: 200 }));
    });
    await expect(tooltip.getByRole("button", { name: "Hide group" })).toBeVisible();
    await expect(tooltip.locator(".tooltip-contents .cm-field").first()).toBeVisible();
    const group = await tooltip.evaluate((node) => {
      const css = getComputedStyle(node);
      return { background: css.backgroundColor, border: css.borderColor, radius: css.borderRadius, padding: css.padding };
    });
    expect(group).toEqual(gene);
    await page.evaluate(() => {
      const node = document.querySelector("circle.tree-node");
      node.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 200, clientY: 200 }));
    });
    await expect(tooltip.locator(".cm-tree-controls .cm-disclosure").first()).toBeVisible();
    await expect(tooltip).toHaveClass(/cm-popover/);
    const tree = await tooltip.evaluate((node) => {
      const css = getComputedStyle(node);
      return { background: css.backgroundColor, border: css.borderColor, radius: css.borderRadius, padding: css.padding };
    });
    expect(tree).toEqual(gene);
    await page.keyboard.press("Escape");
    await page.evaluate(() => {
      const data = chart.exportProject().data;
      data.annotationPanels = [{ uid: "heat", type: "heatmap", title: "Heat", columns: ["Value"], values: { a: [1], b: [2], c: [3] } }];
      chart.config({ annotations: { enabled: true } }); chart.data(data);
    });
    await waitForPaint(page);
    const cell = await page.locator("g.annotationRow rect").first().boundingBox();
    await page.mouse.move(cell.x + cell.width / 2, cell.y + cell.height / 2);
    await page.getByRole("button", { name: "Edit annotation panel Heat", exact: true }).click();
    const menu = page.getByRole("dialog", { name: "Annotation panel settings" });
    await expect(menu).toHaveClass(/cm-popover/);
    const annotation = await menu.evaluate((node) => {
      const css = getComputedStyle(node);
      return { background: css.backgroundColor, border: css.borderColor, radius: css.borderRadius, padding: css.padding };
    });
    expect(annotation).toEqual(gene);
    await expect(menu.locator("summary.cm-disclosure")).toHaveCount(1);
  });
}

test("incompatible trees hide rooting controls in menus and the editor", async ({ page }) => {
  await page.evaluate(async () => {
    chart.data(await (await fetch("/fixtures/heatmap.json")).json());
    const node = document.querySelector("circle.tree-node");
    node.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 100, clientY: 100 }));
  });
  await expect(page.getByRole("button", { name: "Root here", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Reset rooting", exact: true })).toHaveCount(0);
  await expect(page.getByText("Rerooting is unavailable for dendrograms.", { exact: true })).toHaveCount(0);
  const result = await page.evaluate(() => {
    const before = JSON.stringify(chart.exportProject());
    try { chart.patch([{ type: "tree.reroot", nodeId: chart.data().tree.nodes.find((node) => node.uid !== chart.data().tree.root).uid }]); }
    catch {}
    return JSON.stringify(chart.exportProject()) === before;
  });
  expect(result).toBe(true);
  await page.keyboard.press("Escape");
  await page.evaluate(async () => {
    await import("/dist/editor.mjs");
    const editor = document.createElement("clinker-editor"); editor.chart = chart; document.body.append(editor);
    await editor.openAppearance({ section: "tree" });
  });
  await expect(page.getByRole("button", { name: "Reset rooting", exact: true })).toHaveCount(0);
  await page.evaluate(() => chart.data(structuredClone(input)));
  await expect(page.getByRole("button", { name: "Reset rooting", exact: true })).toBeVisible();
  await page.evaluate(() => {
    const data = structuredClone(input);
    data.tree.nodes.push({ uid: "unary", children: [data.tree.root] }); data.tree.root = "unary";
    chart.data(data);
    const node = document.querySelector("circle.tree-node");
    node.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 100, clientY: 100 }));
  });
  await expect(page.getByRole("button", { name: "Root here", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Reset rooting", exact: true })).toHaveCount(0);
});

test("invalid replacements preserve the mounted plot, configuration and history", async ({ page }) => {
  const result = await page.evaluate(() => {
    chart.trimLoci(["locus-a"]);
    chart.locusSelection(["locus-b"]);
    const host = document.querySelector("#plot"), datum = d3.select(host).datum();
    const before = JSON.stringify(chart.exportProject()), figure = chart.exportSvg(), events = [];
    const stop = chart.on("change", (event) => events.push(event.type));
    let rejected = 0;
    const failures = [];
    const invalid = [
      (data) => { data.links.push({ uid: "bad", query: null, target: { uid: "a0" } }); },
      (data) => { data.clusters[0].loci[0].genes[0].start = NaN; },
      (data) => { data.groups[0].genes.push(data.groups[1].genes[0]); },
    ];
    for (const mutate of invalid) for (const project of [false, true]) {
      const candidate = chart.exportProject(); mutate(candidate.data);
      candidate.config.cluster.nameFontSize = 30;
      try { project ? chart.loadProject(candidate) : chart.data(candidate.data); }
      catch { rejected++; }
      if (JSON.stringify(chart.exportProject()) !== before || chart.exportSvg() !== figure ||
          d3.select(host).datum() !== datum || !chart.canUndo() || chart.canRedo() ||
          JSON.stringify(chart.locusSelection()) !== '["locus-b"]') failures.push({ project });
    }
    stop();
    chart.undo(); const undone = chart.state().loci.length === 0;
    chart.redo(); const replayed = JSON.stringify(chart.exportProject()) === before;
    chart.patch([{ type: "genes.update", ids: ["a0"], changes: { label: "Still editable" } }]);
    return { rejected, failures, events, undone, replayed, editable: chart.data().clusters[0].loci[0].genes[0].label };
  });
  expect(result).toEqual({ rejected: 6, failures: [], events: [], undone: true, replayed: true, editable: "Still editable" });
});

test("projects retain dangling links and memberships after deleting a gene", async ({ page }) => {
  const result = await page.evaluate(() => {
    const data = chart.exportProject().data;
    data.links = [{ uid: "ab", query: { uid: "a0" }, target: { uid: "b0" }, identity: 0.9 }];
    chart.data(data);
    chart.patch([{ type: "genes.delete", ids: ["a0"] }]);
    const before = chart.exportSvg(), project = JSON.parse(JSON.stringify(chart.exportProject()));
    chart.loadProject(project);
    return { unchanged: before === chart.exportSvg(), links: [...chart.data().links.values()],
      members: chart.data().groups[0].genes, deleted: !chart.data().clusters[0].loci[0].genes.some(({ uid }) => uid === "a0") };
  });
  expect(result.unchanged).toBe(true);
  expect(result.deleted).toBe(true);
  expect(result.links).toHaveLength(1);
  expect(result.members).toContain("a0");
});

test("rejected field edits preserve history and valid nullable fields round trip", async ({ page }) => {
  const result = await page.evaluate(() => {
    chart.trimLoci(["locus-a"]);
    const before = JSON.stringify(chart.exportProject()), events = [];
    const stop = chart.on("change", (event) => events.push(event.type));
    let rejected = 0;
    for (const op of [
      { type: "groups.create", group: { uid: {} } },
      { type: "groups.create", group: { uid: "new", hidden: "false" } },
      { type: "genes.update", ids: ["a0"], changes: { colour: "bad" } },
      { type: "clusters.update", ids: ["a"], changes: { name: {} } },
    ]) {
      try { chart.patch([{ type: "genes.update", ids: ["a0"], changes: { label: "Must not change" } }, op]); }
      catch { rejected++; }
    }
    const unchanged = JSON.stringify(chart.exportProject()) === before; stop();
    chart.patch([{ type: "groups.create", group: { uid: "new", label: null, colour: null, hidden: false } }]);
    const created = JSON.stringify(chart.exportProject()); chart.undo();
    const undone = JSON.stringify(chart.exportProject()) === before; chart.redo();
    const redone = JSON.stringify(chart.exportProject()) === created;
    chart.loadProject(JSON.parse(created));
    return { rejected, events, unchanged, undone, redone, reloaded: JSON.stringify(chart.exportProject()) === created };
  });
  expect(result).toEqual({ rejected: 4, events: [], unchanged: true, undone: true, redone: true, reloaded: true });
});

test("group undo restores automatic grouping with retained deleted members", async ({ page }) => {
  const result = await page.evaluate(() => {
    const data = chart.exportProject().data; data.config.updateGroups = true;
    data.links = [{ uid: "ab", query: { uid: "a0" }, target: { uid: "b0" }, identity: 0.9 }];
    chart.data(data); chart.patch([{ type: "genes.delete", ids: ["a0"] }]);
    const before = JSON.stringify(chart.exportProject());
    chart.patch([{ type: "groups.merge", targetId: 1, sourceIds: [0] }]);
    const after = JSON.stringify(chart.exportProject()), manual = chart.data().config.updateGroups === false;
    chart.undo(); const restored = JSON.stringify(chart.exportProject()) === before;
    const automatic = chart.data().config.updateGroups;
    chart.redo();
    return { manual, restored, automatic, redone: JSON.stringify(chart.exportProject()) === after };
  });
  expect(result).toEqual({ manual: true, restored: true, automatic: true, redone: true });
});

test("plot selection and batch actions resolve numeric IDs consistently", async ({ page }) => {
  const result = await page.evaluate(() => {
    const data = chart.exportProject().data;
    data.clusters.forEach((cluster, index) => { cluster.loci[0].uid = index; });
    chart.data(data);
    chart.locusSelection(["0", "1", "missing"]);
    const selected = chart.locusSelection();
    chart.trimLoci(["0"]);
    const trimmed = new Map(chart.state().loci).get(0);
    chart.restoreLoci([0]);
    const restored = new Map(chart.state().loci).get(0);
    chart.remove({ loci: [1] });
    chart.locusSelection(["0", "1", 1, "2"]);
    return { selected, trimmed, restored, visible: chart.locusSelection() };
  });
  expect(result.selected).toEqual([0, 1]);
  expect(result.trimmed).toMatchObject({ start: 100, end: 6600 });
  expect(result.restored).toBeUndefined();
  expect(result.visible).toEqual([0, 2]);
});

test("gene identities survive delimiter collisions and project round trips", async ({ page }) => {
  const result = await page.evaluate(() => {
    chart.data({ clusters: [{ uid: "identity", loci: [
      { uid: "a:b", start: 0, end: 100, genes: [{ uid: "c", start: 10, end: 20, strand: 1 }] },
      { uid: "a", start: 0, end: 100, genes: [{ uid: "b:c", start: 30, end: 40, strand: -1 }] },
      { uid: "numeric", start: 0, end: 100, genes: [{ uid: 0, start: 50, end: 60, strand: 1 }] },
    ] }], links: [], groups: [] });
    chart.flipLoci(["a:b", "numeric"]);
    const snapshot = chart.state();
    const project = chart.exportProject(); chart.loadProject(JSON.parse(JSON.stringify(project)));
    return { version: snapshot.version, genes: snapshot.genes, restored: chart.state() };
  });
  expect(result.version).toBe(2);
  expect(new Map(result.genes).get("c")).toEqual({ start: 80, end: 90, strand: -1 });
  expect(new Map(result.genes).has("b:c")).toBe(false);
  expect(new Map(result.genes).get(0)).toEqual({ start: 40, end: 50, strand: -1 });
  expect(result.restored.genes).toEqual(result.genes);
});

test("project replacement cancels a deferred cluster commit", async ({ page }) => {
  const first = await page.locator("g.clusterInfo").nth(0).boundingBox();
  const second = await page.locator("g.clusterInfo").nth(1).boundingBox();
  const saved = await page.evaluate(() => {
    chart.config({ plot: { renderer: "canvas", transitionDuration: 0 } }); chart.clearHistory();
    const saved = chart.exportProject();
    document.querySelector("canvas.clusterMapCanvas").addEventListener("pointerup", () => {
      window.dragWasCommitted = chart.canUndo();
      chart.loadProject(saved);
    }, { once: true });
    return saved;
  });
  const x = first.x + first.width / 2;
  await page.mouse.move(x, first.y + first.height / 2); await page.mouse.down();
  await page.mouse.move(x, second.y + second.height / 2, { steps: 5 }); await page.mouse.up();
  await waitForPaint(page);
  expect(await page.evaluate(() => window.dragWasCommitted)).toBe(true);
  expect(await page.evaluate(() => chart.state())).toEqual(saved.state);
  expect(await page.evaluate(() => chart.canUndo())).toBe(false);
});

test("batch trim respects a pretrimmed member and remains one undoable edit", async ({ page }) => {
  const result = await page.evaluate(() => {
    const state = chart.state();
    const loci = new Map(state.loci);
    loci.set("locus-a", { start: 2600, end: 4100, flipped: false, trimLeft: "a1", trimRight: "a1" });
    state.loci = [...loci];
    chart.state(state); chart.clearHistory();
    const before = chart.state();
    chart.trimLoci(["locus-a", "locus-b"]);
    const after = chart.state();
    chart.undo(); const undone = chart.state(), moreUndo = chart.canUndo();
    chart.redo();
    return { before, after, undone, moreUndo, redone: chart.state() };
  });
  const loci = new Map(result.after.loci);
  expect(loci.get("locus-a")).toMatchObject({ start: 2600, end: 4100, trimLeft: "a1", trimRight: "a1" });
  expect(loci.get("locus-b")).toMatchObject({ start: 100, end: 6600 });
  expect(result.undone).toEqual(result.before);
  expect(result.moreUndo).toBe(false);
  expect(result.redone).toEqual(result.after);
});

test("SVG tree edits, previews and history leave biological DOM untouched", async ({ page }) => {
  const result = await page.evaluate(() => {
    const observer = new MutationObserver(() => {});
    for (const node of document.querySelectorAll("g.clusters,g.links")) observer.observe(node,
      { attributes: true, childList: true, characterData: true, subtree: true });
    chart.patch([{ type: "tree.presentation.update", scope: "subtree", ids: ["pair"], changes: { collapsed: true } }]);
    chart.undo(); chart.redo();
    const before = chart.figureBounds();
    chart.previewTreePresentation([{ type: "tree.presentation.update", scope: "node", ids: ["pair"],
      changes: { label: { text: "A wide clade annotation ".repeat(8), fontSize: 32 } } }]);
    const during = chart.figureBounds();
    const hasPreview = Boolean(document.querySelector("text.tree-annotation"));
    chart.previewTreePresentation(null);
    const mutations = observer.takeRecords().length; observer.disconnect();
    return { mutations, before, during, after: chart.figureBounds(), hasPreview,
      triangles: document.querySelectorAll("polygon.tree-subtree").length,
      annotations: document.querySelectorAll("text.tree-annotation").length };
  });
  expect(result.mutations).toBe(0);
  expect(result.hasPreview).toBe(true);
  expect(result.during.maxX - result.during.minX).toBeGreaterThan(result.before.maxX - result.before.minX);
  expect(result.after).toEqual(result.before);
  expect(result.triangles).toBe(1);
  expect(result.annotations).toBe(0);
});

test("mixed annotation selections preserve panel scales and reject invalid batch edits atomically", async ({ page }) => {
  await page.evaluate(() => {
    const data = chart.exportProject().data;
    const matrix = { title: "", columns: ["Value"], values: { a: [1], b: [2], c: [3] }, showKey: false };
    data.annotationPanels = [
      { ...matrix, uid: "heat-one", type: "heatmap", scale: { domain: [-2, 2], colours: ["#ffffff", "#ff0000"] } },
      { ...matrix, uid: "heat-two", type: "heatmap", scale: { domain: [0, 10], colours: ["#ffffff", "#0000ff", "#000000"] } },
      { ...matrix, uid: "bar", type: "bar", colour: "#123456" },
      { uid: "markers", type: "groups", groups: [{ uid: "group", clusterIds: ["a", "b"] }] },
    ];
    chart.config({ annotations: { enabled: true } }); chart.data(data); chart.clearHistory();
  });
  const first = await page.locator("g.annotationRow rect").first().boundingBox();
  await page.mouse.move(first.x + first.width / 2, first.y + first.height / 2);
  await page.getByRole("button", { name: "Edit annotation panel heat-one", exact: true }).click();
  const menu = page.getByRole("dialog", { name: "Annotation panel settings", exact: true });
  const advanced = menu.locator("summary").filter({ hasText: "Advanced" });
  await page.mouse.move(0, 0);
  const normal = await advanced.evaluate((node) => getComputedStyle(node).color);
  await advanced.hover();
  await expect.poll(() => advanced.evaluate((node) => getComputedStyle(node).color)).not.toBe(normal);
  await expect(advanced).toHaveClass(/cm-disclosure/);
  await advanced.focus();
  await expect(advanced).toBeFocused();
  await menu.locator(".cm-annotation-selection summary").click();
  await menu.getByRole("checkbox", { name: "Select annotation panel heat-two", exact: true }).check();
  await menu.locator("summary").filter({ hasText: "Advanced" }).click();
  await expect(menu.getByLabel("Show y-axis line", { exact: true })).toHaveCount(0);
  await expect(menu.getByLabel("Show x-axis grid lines", { exact: true })).toHaveCount(0);
  await expect(menu.getByLabel("Border width", { exact: true })).toBeVisible();
  await menu.getByLabel("Colour stop 1", { exact: true }).fill("#112233");
  expect(await page.evaluate(() => chart.data().annotationPanels.slice(0, 2).map((panel) => panel.scale))).toEqual([
    { domain: [-2, 2], colours: ["#112233", "#ff0000"] }, { domain: [0, 10], colours: ["#112233", "#0000ff", "#000000"] },
  ]);
  await page.evaluate(() => chart.undo());
  await menu.getByLabel("Palette", { exact: true }).first().selectOption("Viridis");
  expect(await page.evaluate(() => chart.data().annotationPanels.slice(0, 2).map((panel) => panel.scale.domain))).toEqual([[-2, 2], [0, 10]]);
  await page.evaluate(() => chart.undo());
  const before = await page.evaluate(() => chart.exportProject());
  await menu.getByLabel("Minimum", { exact: true }).fill("3");
  await expect(menu.getByRole("alert")).toContainText("min < max");
  expect(await page.evaluate(() => chart.exportProject())).toEqual(before);
  await page.evaluate(() => chart.patch([{ type: "annotationPanels.delete", ids: ["bar"] }]));
  await expect(menu.getByRole("checkbox", { name: "Select annotation panel bar", exact: true })).toHaveCount(0);
  await page.evaluate(() => chart.undo());
  await expect(menu.getByRole("checkbox", { name: "Select annotation panel bar", exact: true })).toBeVisible();
  await menu.getByRole("button", { name: "Select all panels", exact: true }).click();
  await expect(menu.getByLabel("Title", { exact: true })).toHaveCount(0);
  await expect(menu.getByLabel("Palette", { exact: true })).toHaveCount(0);
  await expect(menu.getByLabel("Colour", { exact: true })).toHaveCount(0);
  await expect(menu.getByLabel("Show y-axis line", { exact: true })).toHaveCount(0);
  await expect(menu.getByLabel("Show x-axis grid lines", { exact: true })).toHaveCount(0);
  await menu.locator("summary").filter({ hasText: "Advanced" }).click();
  await menu.getByLabel("Title font size", { exact: true }).fill("12");
  expect(await page.evaluate(() => chart.data().annotationPanels.every((panel) => panel.titleFontSize === 12))).toBe(true);
  await page.evaluate(() => chart.patch([{ type: "annotationPanels.delete", ids: ["heat-one"] }]));
  await expect(menu.locator("header strong")).toHaveText("3 annotation panels");
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(page.locator(".cm-annotation-selected")).toHaveCount(0);
});

// This checks project data and SVG export, not the active renderer.
test("group history retains deleted gene memberships through edits and reload", async ({ page }) => {
  const result = await page.evaluate(() => {
    const data = chart.exportProject().data; data.groups[0].metadata = { note: "Original group" };
    chart.data(data);
    const original = JSON.stringify(chart.exportProject());
    chart.patch([{ type: "genes.delete", ids: ["a0"] }]);
    const deleted = JSON.stringify(chart.exportProject()), figure = chart.exportSvg(), checks = [];
    for (const operation of [
      { type: "groups.delete", ids: [0] },
      { type: "groups.merge", targetId: 1, sourceIds: [0] },
      { type: "groups.assignGenes", groupId: 1, geneIds: ["b0"] },
      { type: "groups.unassignGenes", geneIds: ["b0"] },
      { type: "groups.create", group: { uid: "new", label: "New" }, geneIds: ["b0"] },
      [
        { type: "groups.update", ids: [0], changes: { label: "Temporary label" } },
        { type: "groups.assignGenes", groupId: 1, geneIds: ["b0"] },
        { type: "groups.delete", ids: [0] },
      ],
    ]) {
      const operations = Array.isArray(operation) ? operation : [operation];
      chart.patch(operations); const edited = JSON.stringify(chart.exportProject());
      chart.undo(); const undo = JSON.stringify(chart.exportProject()) === deleted && chart.exportSvg() === figure;
      chart.redo(); const redo = JSON.stringify(chart.exportProject()) === edited;
      chart.undo(); checks.push({ type: operations.map(({ type }) => type).join(", "), undo, redo });
    }
    chart.undo(); const geneUndo = JSON.stringify(chart.exportProject()) === original && !chart.canUndo();
    chart.redo(); const geneRedo = JSON.stringify(chart.exportProject()) === deleted;
    chart.loadProject(JSON.parse(deleted));
    chart.patch([{ type: "groups.delete", ids: [0] }]); chart.undo();
    return { checks, geneUndo, geneRedo, reloaded: JSON.stringify(chart.exportProject()) === deleted,
      group: chart.data().groups[0] };
  });
  for (const check of result.checks) { expect(check.undo, check.type).toBe(true); expect(check.redo, check.type).toBe(true); }
  expect(result.geneUndo).toBe(true); expect(result.geneRedo).toBe(true); expect(result.reloaded).toBe(true);
  expect(result.group).toMatchObject({ uid: 0, genes: ["a0", "b0", "c0"], metadata: { note: "Original group" } });
});

for (const renderer of ["svg", "canvas", "webgpu"]) {
  test(`${renderer}: editing group and gene labels keeps the context menu open`, async ({ page }) => {
    const points = await page.evaluate((renderer) => {
      chart.config({ legend: { show: true } });
      const bounds = (selector) => {
        const rect = document.querySelector(selector).getBoundingClientRect();
        return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
      };
      const result = { group: bounds("g.legend .legend-label"), gene: bounds("polygon.genePolygon") };
      if (renderer === "webgpu") Object.defineProperty(navigator, "gpu", { configurable: true, value: undefined });
      chart.config({ plot: { renderer } }); chart.clearHistory();
      return result;
    }, renderer);
    const tooltip = page.locator("#plot .tooltip");
    await page.mouse.click(points.group.x, points.group.y, { button: "right" });
    const groupInput = tooltip.locator('.tooltip-contents input[type="text"]');
    await expect(groupInput).toBeVisible();
    await groupInput.focus(); await groupInput.press("ControlOrMeta+A");
    await groupInput.pressSequentially("Renamed");
    await expect(groupInput).toHaveValue("Renamed"); await expect(groupInput).toBeFocused();
    await expect(tooltip).not.toHaveAttribute("aria-hidden", "true");
    expect(await page.evaluate(() => chart.data().groups[0].label)).toBe("Renamed");
    const tree = await page.evaluate(() => chart.screenBounds({ treeNodes: ["pair"] }));
    await page.mouse.move((tree.left + tree.right) / 2, (tree.top + tree.bottom) / 2);
    await expect(page.locator(".cm-tree-node-actions:not([hidden])")).toHaveCount(0);
    await expect(page.locator(".cm-plot-edit-frame:not([hidden])")).toHaveCount(0);
    await expect(groupInput).toBeFocused();
    await page.evaluate(() => chart.undo());
    expect(await page.evaluate(() => chart.data().groups[0].label)).toBe("Rename");
    await expect(tooltip).toHaveAttribute("aria-hidden", "true");
    await page.evaluate(() => chart.redo());
    expect(await page.evaluate(() => chart.data().groups[0].label)).toBe("Renamed");
    await page.evaluate(() => chart.config({ cluster: { nameFontSize: 17 } }));
    await page.mouse.click(points.gene.x, points.gene.y, { button: "right" });
    const geneInput = tooltip.locator('.tooltip-contents input[type="text"]');
    await expect(geneInput).toBeVisible();
    await geneInput.focus(); await geneInput.press("ControlOrMeta+A");
    await geneInput.pressSequentially("New gene");
    await expect(geneInput).toHaveValue("New gene"); await expect(geneInput).toBeFocused();
    await expect(tooltip).not.toHaveAttribute("aria-hidden", "true");
    expect(await page.evaluate(() => chart.data().clusters[0].loci[0].genes[0].label)).toBe("New gene");
    await page.evaluate(() => chart.undo());
    expect(await page.evaluate(() => chart.data().clusters[0].loci[0].genes[0].label)).toBe("New gen");
  });

  test(`${renderer}: legend symbols change in Appearance and preserve clicks, history and vector export`, async ({ page }) => {
    await page.evaluate(async (renderer) => {
      await import("/dist/editor-appearance-panel.mjs");
      window.legendClicks = [];
      chart.config({ legend: { show: true, symbol: "circle", onClickSymbol: (_, group) => legendClicks.push(group.uid) } });
      const symbol = document.querySelector("g.legend .legend-symbol").getBoundingClientRect();
      const surface = document.querySelector("#plot svg").getBoundingClientRect(), camera = chart.state().camera;
      window.legendPoint = { x: (symbol.x + symbol.width / 2 - surface.left - camera.x) / camera.k,
        y: (symbol.y + symbol.height / 2 - surface.top - camera.y) / camera.k };
      if (renderer === "webgpu") Object.defineProperty(navigator, "gpu", { configurable: true, value: undefined });
      chart.config({ plot: { renderer } }); chart.clearHistory();
      const panel = document.createElement("clinker-appearance-panel"); panel.chart = chart;
      panel.style.cssText = "position:fixed;left:0;top:0;width:320px;max-height:300px;overflow:auto;z-index:10;background:white";
      document.body.append(panel);
    }, renderer);
    const control = page.getByLabel("Legend symbol", { exact: true });
    await expect(control).toHaveValue("circle");
    const symbols = () => page.evaluate(() => {
      const svg = new DOMParser().parseFromString(chart.exportSvg(), "image/svg+xml");
      return [...svg.querySelectorAll("g.legend .legend-symbol")].map((node) => ({ tag: node.tagName,
        points: node.hasAttribute("points") ? node.getAttribute("points").split(",").length : 0 }));
    });
    let previous = "circle";
    for (const shape of ["square", "arrow", "circle"]) {
      await control.selectOption(shape);
      expect(await symbols()).toEqual(Array(3).fill({ tag: shape === "circle" ? "circle" : "polygon",
        points: shape === "arrow" ? 14 : shape === "square" ? 8 : 0 }));
      const click = await page.evaluate(() => {
        const surface = [...document.querySelectorAll("#plot canvas, #plot svg")].find((node) => node.getClientRects().length).getBoundingClientRect();
        const camera = chart.state().camera;
        return { x: surface.left + camera.x + legendPoint.x * camera.k, y: surface.top + camera.y + legendPoint.y * camera.k };
      });
      await page.mouse.click(click.x, click.y);
      expect(await page.evaluate(() => legendClicks.at(-1))).toBe(0);
      await page.evaluate(() => chart.undo()); await expect(control).toHaveValue(previous);
      await page.evaluate(() => chart.redo()); await expect(control).toHaveValue(shape);
      previous = shape;
    }
    expect(await page.evaluate(() => legendClicks)).toEqual([0, 0, 0]);
    await control.selectOption("arrow");
    await page.evaluate(() => chart.loadProject(JSON.parse(JSON.stringify(chart.exportProject()))));
    await expect(control).toHaveValue("arrow");
    expect(await symbols()).toEqual(Array(3).fill({ tag: "polygon", points: 14 }));
    const legend = page.locator('clinker-appearance-panel').locator('fieldset[data-appearance-section="legend"]');
    const scale = legend.getByLabel("Legend symbol scale", { exact: true });
    await expect(scale).toBeVisible();
    await legend.getByLabel("Legend symbol border width", { exact: true }).fill("2");
    await legend.getByLabel("Legend symbol border colour", { exact: true }).fill("#112233");
    await scale.fill("1.5");
    await scale.evaluate((node) => node.blur());
    expect(await page.evaluate(() => {
      const svg = new DOMParser().parseFromString(chart.exportSvg(), "image/svg+xml");
      return { styles: [...svg.querySelectorAll(".legend-symbol")].map((node) => [node.getAttribute("stroke"), node.getAttribute("stroke-width"), node.getAttribute("stroke-linejoin")]),
        scale: chart.config().legend.symbolScale, fontSize: chart.config().legend.fontSize };
    })).toEqual({ styles: Array(3).fill(["#112233", "2", "round"]), scale: 1.5, fontSize: 14 });
    await page.evaluate(() => chart.undo()); await expect(scale).toHaveValue("1");
    await page.evaluate(() => { chart.redo(); chart.loadProject(JSON.parse(JSON.stringify(chart.exportProject()))); });
    await expect(scale).toHaveValue("1.5");
    await expect(legend.getByLabel("Legend symbol border width", { exact: true })).toHaveValue("2");
    await expect(legend.getByLabel("Legend symbol border colour", { exact: true })).toHaveValue("#112233");
  });

  test(`${renderer}: annotation panels support shared batch edits, mixed values and atomic history`, async ({ page }) => {
    await page.evaluate(() => {
      const data = chart.exportProject().data;
      data.annotationPanels = ["one", "two", "three"].map((uid, i) => ({ uid, type: "bar", title: `Panel ${uid}`,
        columns: ["Value"], values: { a: [1], b: [2], c: [3] }, scale: { domain: [0, i + 4] },
        showKey: false, colour: ["#ff0000", "#0000ff", "#00ff00"][i], showYAxisLine: i === 0 }));
      chart.config({ annotations: { enabled: true } }); chart.data(data); chart.clearHistory();
    });
    const boxes = await page.locator("g.annotationPanel").evaluateAll((nodes) => nodes.map((node) => {
      const { x, y, width, height } = node.getBoundingClientRect(); return { x: x + width / 2, y: y + height / 2 };
    }));
    await page.evaluate((renderer) => {
      if (renderer === "webgpu") Object.defineProperty(navigator, "gpu", { configurable: true, value: undefined });
      chart.config({ plot: { renderer } }); chart.clearHistory();
    }, renderer);
    await page.locator(".cm-annotation-frame:not(.cm-annotation-add)").waitFor({ state: "attached" });
    const labelBounds = await page.evaluate(() => chart.screenBounds({ clusterLabels: ["a"] }));
    await page.mouse.move((labelBounds.left + labelBounds.right) / 2, (labelBounds.top + labelBounds.bottom) / 2);
    const labelEdit = page.getByRole("button", { name: "Edit cluster labels" });
    await expect(labelEdit).toHaveCSS("opacity", "1");
    await page.mouse.move(boxes[0].x, boxes[0].y);
    await expect(page.getByRole("button", { name: "Edit annotation panel Panel one" })).toHaveText("Edit annotation");
    await expect(page.locator(".cm-annotation-frame:not(.cm-annotation-add)")).toHaveCSS("border-top-width", "0px");
    expect(await labelEdit.getAttribute("data-revealed")).toBeNull();
    const beforeCamera = await page.evaluate(() => chart.state().camera);
    await page.mouse.move(boxes[0].x, boxes[0].y);
    await page.keyboard.down("Meta"); await page.mouse.click(boxes[0].x, boxes[0].y); await page.keyboard.up("Meta");
    await page.keyboard.down("Shift"); await page.mouse.click(boxes[2].x, boxes[2].y); await page.keyboard.up("Shift");
    await expect(page.locator(".cm-annotation-selected:not([hidden])")).toHaveCount(2);
    await page.keyboard.down("Shift"); await page.mouse.click(boxes[2].x, boxes[2].y); await page.keyboard.up("Shift");
    await expect(page.locator(".cm-annotation-selected:not([hidden])")).toHaveCount(1);
    await page.keyboard.down("Shift"); await page.mouse.click(boxes[1].x, boxes[1].y); await page.keyboard.up("Shift");
    await expect(page.locator(".cm-annotation-selected:not([hidden])")).toHaveCount(2);
    expect(await page.evaluate(() => chart.state().camera)).toEqual(beforeCamera);
    await page.mouse.move(boxes[1].x + 1, boxes[1].y);
    await page.getByRole("button", { name: "Edit 2 annotation panels", exact: true }).click();
    const menu = page.getByRole("dialog", { name: "Annotation panel settings", exact: true });
    await expect(page.locator(".cm-annotation-frame:not(.cm-annotation-add)")).toBeHidden();
    const tree = await page.evaluate(() => chart.screenBounds({ treeNodes: ["pair"] }));
    await page.mouse.move((tree.left + tree.right) / 2, (tree.top + tree.bottom) / 2);
    await expect(page.locator(".cm-tree-node-actions:not([hidden])")).toHaveCount(0);
    await expect(page.locator(".cm-plot-edit-frame:not([hidden])")).toHaveCount(0);
    await expect(menu).toBeVisible();
    expect(await page.evaluate(() => {
      const menu = document.querySelector(".cm-annotation-menu"), outline = document.querySelector(".cm-annotation-selected");
      const rect = outline.getBoundingClientRect(), left = menu.style.left, top = menu.style.top;
      menu.style.left = `${rect.left}px`; menu.style.top = `${rect.top}px`; outline.style.pointerEvents = "auto";
      const above = menu.contains(document.elementFromPoint(rect.left + 10, rect.top + 10));
      menu.style.left = left; menu.style.top = top; outline.style.pointerEvents = "";
      return above;
    })).toBe(true);
    await expect(menu.getByLabel("Title", { exact: true })).toHaveCount(0);
    await expect(menu.getByRole("button", { name: "Edit data…", exact: true })).toHaveCount(0);
    await expect(menu.getByLabel("Colour", { exact: true })).toHaveAttribute("data-mixed", "true");
    await menu.locator("summary").filter({ hasText: "Advanced" }).click();
    const axis = menu.getByRole("checkbox", { name: "Show y-axis line", exact: true });
    await expect(axis).toHaveAttribute("aria-checked", "mixed");
    await axis.check();
    expect(await page.evaluate(() => chart.data().annotationPanels.map((panel) => panel.showYAxisLine))).toEqual([true, true, false]);
    await page.evaluate(() => chart.undo());
    await expect(axis).toHaveAttribute("aria-checked", "mixed");
    expect(await page.evaluate(() => chart.canUndo())).toBe(false);
    await menu.getByLabel("Colour", { exact: true }).fill("#123456");
    expect(await page.evaluate(() => chart.data().annotationPanels.map((panel) => panel.colour))).toEqual(["#123456", "#123456", "#00ff00"]);
    await page.evaluate(() => chart.undo());
    expect(await page.evaluate(() => chart.data().annotationPanels.map((panel) => panel.colour))).toEqual(["#ff0000", "#0000ff", "#00ff00"]);
    await menu.getByLabel("X-axis tick spacing", { exact: true }).fill("2");
    expect(await page.evaluate(() => chart.data().annotationPanels.map((panel) => panel.tickStep ?? null))).toEqual([2, 2, null]);
    await page.evaluate(() => chart.undo());
    await menu.locator(".cm-annotation-selection summary").click();
    await menu.getByRole("button", { name: "Select all panels", exact: true }).click();
    await expect(menu.locator("header strong")).toHaveText("3 annotation panels");
    await menu.locator("summary").filter({ hasText: "Advanced" }).click();
    await menu.getByRole("checkbox", { name: "Show y-axis line", exact: true }).check();
    expect(await page.evaluate(() => chart.data().annotationPanels.every((panel) => panel.showYAxisLine))).toBe(true);
    await menu.getByRole("button", { name: "Hide", exact: true }).click();
    expect(await page.evaluate(() => chart.data().annotationPanels.every((panel) => panel.show === false))).toBe(true);
    await expect(menu.getByRole("button", { name: "Show", exact: true })).toBeVisible();
    await page.evaluate(() => chart.undo());
    await menu.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(menu).toBeHidden();
    expect(await page.evaluate(() => chart.data().annotationPanels)).toEqual([]);
    await page.evaluate(() => chart.undo());
    expect(await page.evaluate(() => chart.data().annotationPanels.length)).toBe(3);
  });

  test(`${renderer}: annotation y-axis controls persist through history and export`, async ({ page }) => {
    await page.evaluate(() => {
      const data = chart.exportProject().data;
      data.annotationPanels = [{ uid: "axis-demo", type: "bar", title: "Axis demo", columns: ["Value"],
        values: { a: [1], b: [2], c: [3] }, scale: { domain: [0, 4] }, showKey: false }];
      chart.config({ annotations: { enabled: true } }); chart.data(data);
    });
    const cell = await page.locator("g.annotationRow rect").nth(1).boundingBox();
    await page.evaluate((renderer) => {
      if (renderer === "webgpu") Object.defineProperty(navigator, "gpu", { configurable: true, value: undefined });
      chart.config({ plot: { renderer } }); chart.clearHistory();
    }, renderer);
    await page.locator(".cm-annotation-frame:not(.cm-annotation-add)").waitFor({ state: "attached" });
    await page.mouse.move(cell.x + cell.width / 2, cell.y + cell.height / 2);
    await page.getByRole("button", { name: "Edit annotation panel Axis demo", exact: true }).click();
    await page.locator(".cm-annotation-menu summary").filter({ hasText: "Advanced" }).click();
    const axis = page.getByRole("checkbox", { name: "Show y-axis line", exact: true });
    const grid = page.getByRole("checkbox", { name: "Show x-axis grid lines", exact: true });
    await expect(axis).not.toBeChecked(); await expect(grid).not.toBeChecked();
    await axis.check(); await grid.check();
    const marks = () => page.evaluate(() => {
      const svg = new DOMParser().parseFromString(chart.exportSvg(), "image/svg+xml");
      return { axes: svg.querySelectorAll(".annotation-y-axis").length, grids: svg.querySelectorAll(".annotation-x-grid").length,
        behind: svg.querySelector("g.annotationPanel").firstElementChild.classList.contains("annotationGrid") };
    });
    expect(await marks()).toEqual({ axes: 1, grids: 5, behind: true });
    await page.evaluate(() => chart.undo());
    await expect(axis).toBeChecked(); await expect(grid).not.toBeChecked();
    expect(await marks()).toEqual({ axes: 1, grids: 0, behind: true });
    await page.evaluate(() => chart.undo());
    expect(await marks()).toEqual({ axes: 0, grids: 0, behind: true });
    await page.evaluate(() => { chart.redo(); chart.redo(); chart.loadProject(JSON.parse(JSON.stringify(chart.exportProject()))); });
    expect(await marks()).toEqual({ axes: 1, grids: 5, behind: true });
    expect(await page.evaluate(() => chart.data().annotationPanels[0])).toMatchObject({ showYAxisLine: true, showXGridLines: true, showKey: false });
    expect(await page.evaluate(() => {
      const data = chart.exportProject().data; data.annotationPanels[0].showKey = true; chart.data(data);
      const svg = new DOMParser().parseFromString(chart.exportSvg(), "image/svg+xml");
      const axis = svg.querySelector(".annotation-y-axis");
      const keys = [...svg.querySelectorAll(".annotationKey rect")];
      const xAxis = keys.find((rect) => +rect.getAttribute("width") > 1 && +rect.getAttribute("height") === 1);
      return { sameX: axis.getAttribute("x") === xAxis.getAttribute("x"),
        sameBottom: +axis.getAttribute("y") + +axis.getAttribute("height") === +xAxis.getAttribute("y") + +xAxis.getAttribute("height"),
        gridX: [...svg.querySelectorAll(".annotation-x-grid")].map((rect) => rect.getAttribute("x")),
        tickX: keys.filter((rect) => +rect.getAttribute("height") === 5).map((rect) => rect.getAttribute("x")) };
    })).toMatchObject({ sameX: true, sameBottom: true,
      gridX: ["0", "29.5", "59.5", "89.5", "119"], tickX: ["0", "29.5", "59.5", "89.5", "119"] });
    const spacing = page.getByLabel("X-axis tick spacing", { exact: true });
    await expect(spacing).toHaveAttribute("placeholder", "Auto");
    await spacing.fill("2");
    expect(await page.evaluate(() => {
      const svg = new DOMParser().parseFromString(chart.exportSvg(), "image/svg+xml");
      return { ticks: [...svg.querySelectorAll("g.annotationPanel text")].map((node) => node.textContent).filter((value) => Number.isFinite(Number(value))),
        grids: svg.querySelectorAll(".annotation-x-grid").length, step: chart.data().annotationPanels[0].tickStep };
    })).toEqual({ ticks: ["0", "2", "4"], grids: 3, step: 2 });
    await page.evaluate(() => chart.undo());
    await expect(spacing).toHaveValue("");
    await page.evaluate(() => { chart.redo(); chart.loadProject(JSON.parse(JSON.stringify(chart.exportProject()))); });
    await expect(spacing).toHaveValue("2");
    await spacing.fill("");
    expect(await page.evaluate(() => chart.data().annotationPanels[0].tickStep)).toBeNull();
    expect((await marks()).grids).toBe(5);
  });

  test(`${renderer}: rerooting hides terminal support labels and reset restores them`, async ({ page }) => {
    const result = await page.evaluate(async (renderer) => {
      if (renderer === "webgpu") Object.defineProperty(navigator, "gpu", { configurable: true, value: undefined });
      chart.data(await (await fetch("/fixtures/bua-genbank-tree.json")).json());
      chart.config({ plot: { renderer }, tree: { support: { show: true } } }); chart.clearHistory();
      const labels = () => [...new DOMParser().parseFromString(chart.exportSvg(), "image/svg+xml").querySelectorAll("text.tree-support")]
        .map((node) => node.textContent).sort();
      const original = labels();
      chart.patch([{ type: "tree.reroot", nodeId: "aspergillus-pair-2" }]);
      const rooted = labels(), terminal = chart.data().tree.nodes.find((node) => !node.children && node.support);
      chart.undo(); const undone = labels(); chart.redo(); const redone = labels();
      chart.loadProject(JSON.parse(JSON.stringify(chart.exportProject())));
      const loaded = labels(), retained = chart.data().tree.nodes.find((node) => node.uid === terminal.uid).support.value;
      chart.patch([{ type: "tree.reroot.reset" }]);
      return { original, rooted, undone, redone, loaded, retained, terminal: terminal.support.value, reset: labels() };
    }, renderer);
    expect(result.original).toEqual(["87.5", "96.4", "98.2"]);
    expect(result.rooted).toEqual(["87.5", "98.2"]);
    expect(result.undone).toEqual(result.original); expect(result.reset).toEqual(result.original);
    expect(result.redone).toEqual(result.rooted); expect(result.loaded).toEqual(result.rooted);
    expect(result.terminal).toBe(96.4); expect(result.retained).toBe(96.4);
  });

  test(`${renderer}: root stem control supports history, export, projects and rerooting`, async ({ page }) => {
    await page.evaluate(async (renderer) => {
      if (renderer === "webgpu") Object.defineProperty(navigator, "gpu", { configurable: true, value: undefined });
      chart.config({ plot: { renderer } }); chart.clearHistory();
      await import("/dist/editor.mjs");
      const editor = document.createElement("clinker-editor"); editor.chart = chart; document.body.append(editor);
      await editor.openAppearance({ section: "tree" });
      window.branchCount = () => new DOMParser().parseFromString(chart.exportSvg(), "image/svg+xml").querySelectorAll("path.tree-branch").length;
      window.originalTree = JSON.stringify(chart.data().tree);
    }, renderer);
    const toggle = page.getByRole("checkbox", { name: "Show root stem", exact: true });
    await expect(toggle).not.toBeChecked();
    const before = await page.evaluate(() => branchCount());
    await toggle.check();
    expect(await page.evaluate(() => branchCount())).toBe(before + 1);
    expect(await page.evaluate(() => JSON.stringify(chart.data().tree) === originalTree)).toBe(true);
    await page.evaluate(() => chart.undo()); await expect(toggle).not.toBeChecked();
    expect(await page.evaluate(() => branchCount())).toBe(before);
    await page.evaluate(() => { chart.redo(); chart.loadProject(JSON.parse(JSON.stringify(chart.exportProject()))); });
    await expect(toggle).toBeChecked();
    expect(await page.evaluate(() => branchCount())).toBe(before + 1);
    await page.evaluate(() => { chart.patch([{ type: "tree.reroot", nodeId: "pair" }]); });
    expect(await page.evaluate(() => branchCount())).toBe(before + 1);
    await toggle.uncheck();
    expect(await page.evaluate(() => branchCount())).toBe(before);
  });

  for (const nodeId of ["pair", "leaf-a"]) {
    test(`${renderer}: rooting at ${nodeId} rebuilds ordering, persists reset and supports history`, async ({ page }) => {
      const result = await page.evaluate(({ renderer, nodeId }) => {
        if (renderer === "webgpu") Object.defineProperty(navigator, "gpu", { configurable: true, value: undefined });
        chart.config({ plot: { renderer } }); chart.clearHistory();
        const original = chart.exportProject(), originalSvg = chart.exportSvg();
        chart.patch([{ type: "tree.reroot", nodeId }]);
        const rooted = chart.exportProject(), svg = chart.exportSvg();
        const nodes = new Map(rooted.data.tree.nodes.map((node) => [node.uid, node]));
        const order = (uid) => nodes.get(uid).children?.flatMap(order) || [nodes.get(uid).cluster];
        const matchesOrder = JSON.stringify(order(rooted.data.tree.root)) === JSON.stringify(chart.state().clusterOrder);
        chart.undo(); const undone = JSON.stringify(chart.exportProject()) === JSON.stringify(original) && chart.exportSvg() === originalSvg;
        chart.redo(); const redone = JSON.stringify(chart.exportProject()) === JSON.stringify(rooted) && chart.exportSvg() === svg;
        chart.loadProject(JSON.parse(JSON.stringify(rooted)));
        const loaded = chart.exportSvg() === svg;
        chart.patch([{ type: "tree.reroot", nodeId: "leaf-c" }]);
        const count = chart.data().tree.nodes.length;
        chart.patch([{ type: "tree.reroot.reset" }]);
        const reset = chart.exportProject(); chart.undo(); const resetUndo = Boolean(chart.data().tree.rooting);
        chart.redo();
        return { rooted: rooted.data.tree.root !== original.data.tree.root, matchesOrder, undone, redone, loaded,
          count, originalCount: original.data.tree.nodes.length, resetTree: reset.data.tree, originalTree: original.data.tree,
          unaryNodes: rooted.data.tree.nodes.filter((node) => node.children?.length === 1).length,
          hasStub: svg.includes("tree-root-stub"),
          resetOrder: reset.state.clusterOrder, originalOrder: original.state.clusterOrder, resetUndo,
          resetRedo: !chart.data().tree.rooting, resetSvg: chart.exportSvg() === originalSvg };
      }, { renderer, nodeId });
      expect(result.rooted).toBe(true); expect(result.matchesOrder).toBe(true); expect(result.undone).toBe(true);
      expect(result.redone).toBe(true); expect(result.loaded).toBe(true);
      expect(result.count).toBe(result.originalCount);
      expect(result.unaryNodes).toBe(0); expect(result.hasStub).toBe(false);
      expect(result.resetTree).toEqual(result.originalTree); expect(result.resetOrder).toEqual(result.originalOrder);
      expect(result.resetUndo).toBe(true); expect(result.resetRedo).toBe(true); expect(result.resetSvg).toBe(true);
    });
  }

  test(`${renderer}: leaf context menu roots the tree and editor resets rooting`, async ({ page }) => {
    const label = await page.locator("text.clusterText").filter({ hasText: "Cluster a" }).boundingBox();
    await page.evaluate(({ renderer, point }) => {
      if (renderer === "webgpu") Object.defineProperty(navigator, "gpu", { configurable: true, value: undefined });
      chart.config({ plot: { renderer } });
      const surface = renderer === "svg" ? [...document.querySelectorAll("text.clusterText")].find((node) => node.textContent === "Cluster a") : document.querySelector("canvas.clusterMapCanvas");
      surface.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: point.x, clientY: point.y }));
    }, { renderer, point: { x: label.x + label.width / 2, y: label.y + label.height / 2 } });
    await page.getByRole("button", { name: "Root here", exact: true }).click();
    expect(await page.evaluate(() => chart.data().tree.nodes.find((node) => node.uid === chart.data().tree.root).children[0])).toBe("leaf-a");
    await page.evaluate(async () => {
      await import("/dist/editor.mjs");
      const editor = document.createElement("clinker-editor"); editor.chart = chart; document.body.append(editor);
      editor.open({ tab: "appearance" }); await editor.openAppearance({ section: "tree" });
    });
    await page.getByRole("button", { name: "Reset rooting", exact: true }).click();
    expect(await page.evaluate(() => ({ root: chart.data().tree.root, canReset: Boolean(chart.data().tree.rooting) }))).toEqual({ root: "root", canReset: false });
  });


  test(`${renderer}: unknown strands survive flips, scaling, history and projects`, async ({ page }) => {
    const result = await page.evaluate((renderer) => {
      if (renderer === "webgpu") Object.defineProperty(navigator, "gpu", { configurable: true, value: undefined });
      const data = chart.exportProject().data; data.clusters[0].loci[0].genes[1].strand = 0;
      data.clusters[0].loci[0].genes[1].bio.strand = 0;
      chart.loadProject({ ...chart.exportProject(), data, state: null }); chart.config({ plot: { renderer } }); chart.clearHistory();
      const strands = () => {
        const genes = new Map(chart.state().genes);
        return chart.data().clusters[0].loci[0].genes.map((gene) => (genes.get(gene.uid) || gene.bio).strand);
      };
      const original = chart.exportSvg();
      chart.flipLoci(["locus-a"]); const flipped = strands();
      chart.config({ plot: { scaleGenes: false } }); chart.config({ plot: { scaleGenes: true } });
      const scaled = strands();
      chart.flipLoci(["locus-a"]); const twice = strands(), restoredFigure = original === chart.exportSvg();
      chart.undo(); const undone = strands(); chart.redo(); const redone = strands();
      chart.loadProject(JSON.parse(JSON.stringify(chart.exportProject())));
      return { flipped, scaled, twice, restoredFigure, undone, redone, loaded: strands() };
    }, renderer);
    expect(result).toEqual({ flipped: [-1, 0, -1], scaled: [-1, 0, -1], twice: [1, 0, 1],
      restoredFigure: true, undone: [-1, 0, -1], redone: [1, 0, 1], loaded: [1, 0, 1] });
  });

  for (const scaleGenes of [false, true]) {
    test(`${renderer}: deleted trim anchors survive history and project reload, scaleGenes=${scaleGenes}`, async ({ page }) => {
      const result = await page.evaluate(({ renderer, scaleGenes }) => {
        if (renderer === "webgpu") Object.defineProperty(navigator, "gpu", { configurable: true, value: undefined });
        chart.config({ plot: { renderer, scaleGenes } });
        chart.flipLoci(["locus-a"]); chart.trimLoci(["locus-a"]);
        const before = JSON.stringify(chart.exportProject());
        chart.patch([{ type: "genes.delete", ids: ["a2"] }]);
        const deleted = JSON.stringify(chart.exportProject());
        const trim = new Map(chart.state().loci).get("locus-a");
        chart.undo(); const undone = JSON.stringify(chart.exportProject()) === before;
        chart.redo(); const redone = JSON.stringify(chart.exportProject()) === deleted;
        const figure = chart.exportSvg(); chart.loadProject(JSON.parse(deleted));
        const reloaded = chart.exportSvg() === figure;
        chart.patch([{ type: "genes.delete", ids: ["a0", "a1"] }]);
        const empty = new Map(chart.state().loci).get("locus-a");
        return { trim, undone, redone, reloaded, empty };
      }, { renderer, scaleGenes });
      expect(result.trim).toMatchObject({ trimLeft: "a1", trimRight: "a0" });
      expect(result.undone).toBe(true); expect(result.redone).toBe(true); expect(result.reloaded).toBe(true);
      expect(result.empty?.trimLeft ?? null).toBeNull(); expect(result.empty?.trimRight ?? null).toBeNull();
    });
  }

  test(`${renderer}: scaling restores trimmed and excluded loci through history`, async ({ page }) => {
    const result = await page.evaluate((renderer) => {
      if (renderer === "webgpu") Object.defineProperty(navigator, "gpu", { configurable: true, value: undefined });
      chart.config({ plot: { renderer } });
      chart.flipLoci(["locus-a"]); chart.trimLoci(["locus-a", "locus-b"]); chart.remove({ clusters: ["b"] });
      chart.clearHistory();
      const widths = () => {
        const genes = new Map(chart.state().genes);
        return chart.data().clusters.flatMap((cluster) => cluster.loci.flatMap((locus) => locus.genes.map((gene) => {
          const state = genes.get(gene.uid) || gene.bio; return state.end - state.start;
        })));
      };
      const original = widths(), trims = chart.state().loci, source = JSON.stringify(chart.data());
      chart.config({ plot: { scaleGenes: false } }); const packed = widths();
      chart.config({ plot: { scaleGenes: true } }); const scaled = widths();
      chart.undo(); const undone = widths(); chart.redo(); const redone = widths();
      chart.loadProject(JSON.parse(JSON.stringify(chart.exportProject())));
      return { original, packed, scaled, undone, redone, loaded: widths(), trims, loadedTrims: chart.state().loci,
        excluded: chart.state().excludedClusters, sourceUnchanged: JSON.stringify(chart.data()) === source };
    }, renderer);
    expect(result.packed).toEqual(result.original.map(() => 1000));
    expect(result.scaled).toEqual(result.original); expect(result.redone).toEqual(result.original);
    expect(result.undone).toEqual(result.packed); expect(result.loaded).toEqual(result.original);
    expect(result.loadedTrims).toEqual(result.trims);
    expect(result.excluded).toEqual(["b"]); expect(result.sourceUnchanged).toBe(true);
  });

  for (const scaleGenes of [false, true]) {
    test(`${renderer}: flips and trim history preserve source order, scaleGenes=${scaleGenes}`, async ({ page }) => {
      const result = await page.evaluate(({ renderer, scaleGenes }) => {
        if (renderer === "webgpu") Object.defineProperty(navigator, "gpu", { configurable: true, value: undefined });
        chart.config({ plot: { renderer, scaleGenes, transitionDuration: 0 } }); chart.clearHistory();
        const source = JSON.stringify(chart.data()), original = chart.exportSvg();
        chart.flipLoci(["locus-a"]);
        const flipped = chart.exportSvg(), sourceAfterFlip = JSON.stringify(chart.data()) === source;
        const exportedOrder = [...new DOMParser().parseFromString(flipped, "image/svg+xml")
          .querySelector("g.locus").querySelectorAll("g.gene")].map((node) => node.id.split("gene_")[1]);
        chart.undo(); const undone = chart.exportSvg() === original;
        chart.redo(); const redone = chart.exportSvg() === flipped;
        chart.patch([{ type: "genes.delete", ids: ["a1"] }]);
        chart.undo(); const restoredGene = chart.exportSvg() === flipped;
        const snapshot = chart.state(), loci = new Map(snapshot.loci), genes = new Map(snapshot.genes);
        const locus = loci.get("locus-a");
        locus.trimLeft = "a1"; locus.start = genes.get("a1").start;
        chart.state(snapshot);
        const beforeTrim = JSON.stringify(chart.exportProject());
        chart.trimLoci(["locus-a", "locus-b"]);
        const trimmed = JSON.stringify(chart.exportProject());
        const keptTrim = new Map(chart.state().loci).get("locus-a").trimLeft === "a1";
        chart.undo(); const trimUndo = JSON.stringify(chart.exportProject()) === beforeTrim;
        chart.redo(); const trimRedo = JSON.stringify(chart.exportProject()) === trimmed;
        const project = chart.exportProject(); chart.loadProject(project);
        return { sourceAfterFlip, undone, redone, restoredGene, keptTrim, trimUndo, trimRedo,
          sourceAfterReload: JSON.stringify(chart.data()) === source, exportedOrder };
      }, { renderer, scaleGenes });
      expect(result).toEqual({ sourceAfterFlip: true, undone: true, redone: true, restoredGene: true, keptTrim: true,
        trimUndo: true, trimRedo: true, sourceAfterReload: true, exportedOrder: ["a0", "a1", "a2"] });
    });
  }

  test(`${renderer}: flip completion and cancellation stay safe across interruptions`, async ({ page }) => {
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const result = await page.evaluate(async (renderer) => {
      const track = document.querySelector("g.locus line.trackBar").getBoundingClientRect();
      const point = { x: track.x + track.width * 0.9, y: track.y + track.height / 2 };
      if (renderer === "webgpu") Object.defineProperty(navigator, "gpu", { configurable: true, value: undefined });
      chart.config({ plot: { renderer, transitionDuration: 10000 } }); chart.clearHistory();
      const figure = () => {
        const svg = new DOMParser().parseFromString(chart.exportSvg(), "image/svg+xml");
        const genes = [...svg.querySelectorAll("g.gene")].map((gene) =>
          [gene.id, gene.querySelector("polygon.genePolygon").getAttribute("points")]).sort(([a], [b]) => a.localeCompare(b));
        return JSON.stringify({ state: chart.state(), genes });
      };
      const saved = chart.exportProject(), original = figure();
      const startFlip = () => {
        const surface = renderer === "svg" ? document.querySelector("g.locus") : document.querySelector("canvas.clusterMapCanvas");
        surface.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, clientX: point.x, clientY: point.y }));
      };
      const settle = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      let detachedPaints = 0;
      const clearRect = CanvasRenderingContext2D.prototype.clearRect;
      CanvasRenderingContext2D.prototype.clearRect = function (...args) {
        if ((this.canvas.matches(".clusterMapCanvas,.clusterMapWebGpuOverlay")) && !this.canvas.isConnected) detachedPaints++;
        return clearRect.apply(this, args);
      };
      try {
        startFlip();
        const exported = figure(), canUndoExport = chart.canUndo();
        chart.undo(); const exportUndo = figure() === original;
        startFlip(); chart.highlight(["a0"]); figure();
        const highlightRecorded = chart.canUndo();
        chart.highlight([]); chart.undo();
        const highlightUndo = { recorded: highlightRecorded, restored: figure() === original };
        startFlip(); chart.rotateTreeNode("pair");
        chart.undo(); chart.undo();
        const rotationUndo = { restored: figure() === original, undo: chart.canUndo() };
        startFlip(); await settle();
        chart.undo();
        const undoDuring = { restored: figure() === original, undo: chart.canUndo(), redo: chart.canRedo() };
        startFlip();
        chart.config({ plot: { renderer: renderer === "svg" ? "canvas" : "svg" } });
        chart.undo(); chart.undo();
        const switchUndo = { restored: figure() === original, undo: chart.canUndo() };
        startFlip();
        const replacement = structuredClone(saved.state); replacement.clusterOrder = ["b", "a", "c"];
        let flipOrder;
        const stop = chart.on("change", (event) => {
          if (event.type === "state.change") flipOrder = [...chart.data().tree.nodes.find((node) => node.uid === "pair").children];
        });
        chart.state(replacement); stop(); await settle();
        const reordered = chart.state().clusterOrder.join() === "b,a,c";
        chart.undo(); chart.undo();
        const stateReplacement = reordered && flipOrder?.join() === "leaf-a,leaf-b" && figure() === original;
        chart.clearHistory();
        startFlip(); await settle();
        chart.loadProject(saved); await settle();
        const reload = { restored: figure() === original, undo: chart.canUndo(), redo: chart.canRedo() };
        startFlip(); await settle();
        chart.data({ clusters: [], links: [], groups: [] }); await settle();
        const dataReplacement = { clusters: chart.data().clusters.length, loci: chart.state().loci.length, undo: chart.canUndo() };
        chart.loadProject(saved);
        startFlip(); await settle();
        chart.destroy(); await settle();
        return { flippedExport: exported !== original, canUndoExport, exportUndo, highlightUndo, rotationUndo, undoDuring, switchUndo, stateReplacement, reload, dataReplacement,
          detachedPaints, destroyed: chart.state() === null };
      } finally { CanvasRenderingContext2D.prototype.clearRect = clearRect; }
    }, renderer);
    expect(result).toEqual({ flippedExport: true, canUndoExport: true, exportUndo: true,
      highlightUndo: { recorded: true, restored: true }, rotationUndo: { restored: true, undo: false },
      undoDuring: { restored: true, undo: false, redo: true }, switchUndo: { restored: true, undo: false },
      stateReplacement: true, reload: { restored: true, undo: false, redo: false },
      dataReplacement: { clusters: 0, loci: 0, undo: false }, detachedPaints: 0, destroyed: true });
    expect(errors).toEqual([]);
  });

  test(`${renderer}: region edit buttons remain clickable with slight pointer movement`, async ({ page }) => {
    await page.evaluate((renderer) => {
      if (renderer === "webgpu") Object.defineProperty(navigator, "gpu", { configurable: true, value: undefined });
      chart.config({ plot: { renderer } });
    }, renderer);
    for (const [name, dialogName] of [["Edit cluster labels", "Cluster labels settings"], ["Edit plot", "Plot settings"]]) {
      const point = await page.evaluate((name) => {
        if (name === "Edit cluster labels") {
          const rect = chart.screenBounds({ clusterLabels: ["a"] });
          return { x: (rect.left + rect.right) / 2, y: (rect.top + rect.bottom) / 2 };
        }
        const a = chart.screenBounds({ clusters: ["a"] }), b = chart.screenBounds({ clusters: ["b"] });
        return { x: (a.left + a.right) / 2, y: (a.bottom + b.top) / 2 };
      }, name);
      await page.mouse.move(point.x, point.y);
      const button = page.getByRole("button", { name, exact: true });
      await expect(button).toHaveCSS("opacity", "1");
      const box = await button.boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 15 });
      await page.mouse.down(); await page.mouse.move(box.x + box.width / 2 + 1, box.y + box.height / 2 + 1); await page.mouse.up();
      const dialog = page.getByRole("dialog", { name: dialogName });
      await expect(dialog).toBeVisible();
      await dialog.getByRole("button", { name: "Close plot settings" }).click();
    }
  });

  test(`${renderer}: label and tree edit controls do not overlap`, async ({ page }) => {
    await page.evaluate((renderer) => {
      if (renderer === "webgpu") Object.defineProperty(navigator, "gpu", { configurable: true, value: undefined });
      chart.config({ plot: { renderer } });
    }, renderer);
    const labels = await page.evaluate(() => chart.screenBounds({ clusterLabels: ["a"] }));
    const labelButton = page.getByRole("button", { name: "Edit cluster labels" });
    for (const [fx, fy] of [[0.15, 0.15], [0.85, 0.15], [0.15, 0.85], [0.85, 0.85]]) {
      await page.mouse.move((labels.left + labels.right) / 2, (labels.top + labels.bottom) / 2);
      await expect(labelButton).toHaveCSS("opacity", "1");
      const box = await labelButton.boundingBox();
      const target = { x: box.x + box.width * fx, y: box.y + box.height * fy };
      await page.mouse.move(target.x, target.y, { steps: 10 });
      expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.getAttribute("aria-label"), target)).toBe("Edit cluster labels");
      await page.mouse.click(target.x, target.y);
      const dialog = page.getByRole("dialog", { name: "Cluster labels settings" });
      await expect(dialog).toBeVisible();
      await dialog.getByRole("button", { name: "Close plot settings" }).click();
    }
    await page.mouse.move((labels.left + labels.right) / 2, (labels.top + labels.bottom) / 2);
    await expect(labelButton).toHaveCSS("opacity", "1");
    const tree = await page.evaluate(() => chart.screenBounds({ treeNodes: ["pair"] }));
    await page.mouse.move((tree.left + tree.right) / 2, (tree.top + tree.bottom) / 2);
    await expect(page.getByRole("button", { name: "Edit tree", exact: true })).toBeVisible();
    expect(await labelButton.getAttribute("data-revealed")).toBeNull();
    await expect(labelButton).toHaveCSS("opacity", "0");
  });

  test(`${renderer}: figure controls expose scoped settings without hover boxes`, async ({ page }) => {
    await page.evaluate((renderer) => {
      if (renderer === "webgpu") Object.defineProperty(navigator, "gpu", { configurable: true, value: undefined });
      chart.config({ plot: { renderer } }); chart.clearHistory();
    }, renderer);
    const labels = await page.evaluate(() => chart.screenBounds({ clusterLabels: ["a"] }));
    const labelButton = page.getByRole("button", { name: "Edit cluster labels" });
    const plotButton = page.getByRole("button", { name: "Edit plot", exact: true });
    await expect(labelButton).toHaveText("Edit labels"); await expect(plotButton).toHaveText("Edit plot");
    await expect(labelButton).toHaveCSS("opacity", "0");
    await expect(plotButton).toHaveCSS("opacity", "0");
    await page.mouse.move((labels.left + labels.right) / 2, (labels.top + labels.bottom) / 2);
    await expect(labelButton).toHaveCSS("opacity", "1");
    await expect(plotButton).toHaveCSS("opacity", "0");
    const labelButtonPosition = await labelButton.boundingBox();
    const nextLabel = await page.evaluate(() => chart.screenBounds({ clusterLabels: ["b"] }));
    await page.mouse.move((nextLabel.left + nextLabel.right) / 2, (nextLabel.top + nextLabel.bottom) / 2);
    await expect(labelButton).toHaveCSS("opacity", "1");
    expect((await labelButton.boundingBox()).x).toBeCloseTo(labelButtonPosition.x, 1);
    await expect(page.locator(".cm-plot-edit-frame:not([hidden])")).toHaveCount(0);
    await page.mouse.move(labelButtonPosition.x + labelButtonPosition.width / 2, labelButtonPosition.y + labelButtonPosition.height / 2, { steps: 20 });
    await expect(labelButton).toHaveCSS("opacity", "1");
    await labelButton.click();
    const labelMenu = page.getByRole("dialog", { name: "Cluster labels settings" });
    expect((await labelMenu.boundingBox()).width).toBeCloseTo(280, 2);
    await expect(labelMenu.locator("header")).toHaveCSS("border-bottom-width", "0px");
    await expect(labelMenu.getByText(/These settings apply to/)).toHaveCount(0);
    const alignmentChoices = labelMenu.getByRole("group", { name: "Label alignment" });
    const labelSection = labelMenu.locator('[data-appearance-section="clusters-loci"] [data-settings-group]').filter({ hasText: "Align cluster labels" });
    await expect(labelSection).toHaveCSS("border-top-width", "0px");
    await expect(alignmentChoices.getByRole("button")).toHaveText(["Left", "Right"]);
    await alignmentChoices.getByRole("button", { name: "Right" }).click();
    expect((await alignmentChoices.boundingBox()).width).toBeLessThanOrEqual(110);
    await expect(labelMenu.locator('label:has([data-config="cluster.labelAlignment"]) > span')).toHaveCSS("white-space", "nowrap");
    for (const path of ["cluster.nameFontSize", "cluster.lociFontSize"]) {
      const text = labelMenu.locator(`label:has([data-config="${path}"]) > span`);
      const metrics = await text.evaluate((node) => ({ height: node.getBoundingClientRect().height, lineHeight: parseFloat(getComputedStyle(node).lineHeight) }));
      expect(metrics.height).toBeLessThanOrEqual(metrics.lineHeight + 1);
    }
    await expect(labelMenu.getByRole("spinbutton", { name: "Cluster spacing" })).toHaveCount(0);
    await labelMenu.getByRole("button", { name: "Close plot settings" }).click();
    const point = await page.evaluate(() => {
      const a = chart.screenBounds({ clusters: ["a"] }), b = chart.screenBounds({ clusters: ["b"] });
      return { x: (a.left + a.right) / 2, y: (a.bottom + b.top) / 2 };
    });
    await page.mouse.move(point.x, point.y);
    await expect(plotButton).toHaveCSS("opacity", "1");
    const plotButtonPosition = await plotButton.boundingBox();
    const gene = await page.evaluate(() => chart.screenBounds({ genes: ["a0"] }));
    await page.mouse.move((gene.left + gene.right) / 2, (gene.top + gene.bottom) / 2);
    await expect(plotButton).toHaveCSS("opacity", "1");
    expect((await plotButton.boundingBox()).x).toBeCloseTo(plotButtonPosition.x, 1);
    await expect(page.locator(".cm-plot-edit-frame:not([hidden])")).toHaveCount(0);
    await page.mouse.move(plotButtonPosition.x + plotButtonPosition.width / 2, plotButtonPosition.y + plotButtonPosition.height / 2, { steps: 20 });
    await expect(plotButton).toHaveCSS("opacity", "1");
    await plotButton.click();
    const plotMenu = page.getByRole("dialog", { name: "Plot settings" });
    await expect(plotMenu.getByText(/These settings apply to/)).toHaveCount(0);
    const tree = await page.evaluate(() => chart.screenBounds({ treeNodes: ["pair"] }));
    await page.mouse.move((tree.left + tree.right) / 2, (tree.top + tree.bottom) / 2);
    await expect(page.locator(".cm-tree-node-actions:not([hidden])")).toHaveCount(0);
    await expect(page.locator(".cm-plot-edit-frame:not([hidden])")).toHaveCount(0);
    await expect(plotMenu).toBeVisible();
    const categories = plotMenu.getByRole("navigation", { name: "Plot settings categories" });
    const categoryBoxes = await categories.getByRole("button").evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect().top));
    expect(new Set(categoryBoxes).size).toBe(1);
    await expect(categories.getByRole("button", { name: "General" })).toHaveAttribute("aria-pressed", "true");
    const figureGroup = plotMenu.locator('[data-appearance-section="plot"] [data-settings-group]');
    const scaleGroup = plotMenu.locator('[data-appearance-section="plot-navigation"] [data-settings-group]').first();
    await expect(figureGroup.locator("strong")).toHaveText("Figure");
    await expect(scaleGroup.locator("strong")).toHaveText("Horizontal scale");
    await expect(figureGroup.locator("strong")).toHaveCSS("display", "flex");
    await expect(scaleGroup.locator("strong")).toHaveCSS("display", "flex");
    await expect(plotMenu.getByRole("group", { name: "Label alignment" })).toHaveCount(0);
    const scale = plotMenu.getByRole("spinbutton", { name: "Horizontal scale width" });
    await expect(scale).toBeVisible();
    const layout = plotMenu.getByRole("group", { name: "Gene layout" });
    await expect(layout.getByRole("button", { name: "To scale" })).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => layout.getByRole("button").evaluateAll((buttons) => buttons.every((button) => button.scrollWidth <= button.clientWidth))).toBe(true);
    await scale.fill("18"); await scale.press("Tab");
    expect(await page.evaluate(() => chart.config().plot.scaleFactor)).toBe(18);
    await layout.getByRole("button", { name: "Equal width" }).click();
    expect(await page.evaluate(() => chart.config().plot.scaleGenes)).toBe(false);
    await expect(plotMenu.getByText("Width per gene")).toBeVisible();
    await expect(plotMenu.getByText(/Equal-width layout hides the scale bar/)).toBeVisible();
    await page.evaluate(() => chart.undo());
    await expect(plotMenu.getByText("Width per 1 kb")).toBeVisible();
    await expect(plotMenu.locator("summary:visible").filter({ hasText: "Advanced" })).toHaveCount(0);
    await expect(plotMenu.getByRole("spinbutton", { name: "Transition (ms)" })).toBeVisible();
    await expect(plotMenu.getByRole("combobox", { name: "Renderer" })).toBeVisible();
    const minimap = plotMenu.getByRole("checkbox", { name: "Show minimap" });
    await expect(minimap).toBeVisible();
    await expect(plotMenu.getByRole("spinbutton", { name: "Minimap width" })).toBeHidden();
    await minimap.check(); await expect(plotMenu.getByRole("spinbutton", { name: "Minimap width" })).toBeVisible();
    await page.evaluate(() => chart.undo());
    await expect.poll(async () => { const rect = await plotMenu.boundingBox(); return rect.y + rect.height <= 942; }).toBe(true);
    await categories.getByRole("button", { name: "Genes" }).click();
    await expect(plotMenu.getByRole("checkbox", { name: "Show gene labels" })).toBeVisible();
    await expect(plotMenu.getByRole("combobox", { name: "Label field" })).toBeHidden();
    await plotMenu.getByRole("checkbox", { name: "Show gene labels" }).check();
    await expect(plotMenu.getByRole("combobox", { name: "Label field" })).toBeVisible();
    await plotMenu.getByRole("checkbox", { name: "Show gene labels" }).uncheck();
    await page.evaluate(() => { chart.undo(); chart.undo(); });
    await expect(plotMenu.getByRole("spinbutton", { name: "Body height" })).toHaveAttribute("min", "0");
    await expect(plotMenu.locator('[data-config="gene.label.rotation"]')).not.toHaveAttribute("min", /.+/);
    await expect(plotMenu.locator('[data-config="gene.label.start"]')).toHaveAttribute("max", "1");
    const sbolSize = plotMenu.getByRole("spinbutton", { name: "SBOL symbol size" });
    await expect(sbolSize).toHaveValue("1");
    await expect(sbolSize).toBeDisabled();
    await expect(plotMenu.getByRole("spinbutton", { name: "Body height" })).toBeVisible();
    const preview = plotMenu.getByRole("img", { name: "Gene arrow shape preview" });
    await expect(plotMenu.getByRole("spinbutton", { name: "Tip height" })).toBeVisible();
    const dimensions = await Promise.all(["Body height", "Tip height", "Tip length"].map((name) => plotMenu.getByRole("spinbutton", { name }).boundingBox()));
    expect(Math.max(...dimensions.map((box) => box.y)) - Math.min(...dimensions.map((box) => box.y))).toBeLessThan(1);
    await expect(preview).toHaveAttribute("viewBox", "0 0 180 60");
    const points = await preview.locator("polygon").getAttribute("points");
    const bodyGuide = await preview.locator('[data-guide="body"]').getAttribute("d");
    await expect(preview.locator("[data-guide]")).toHaveCount(3);
    await plotMenu.getByRole("spinbutton", { name: "Body height" }).fill("24");
    await plotMenu.getByRole("spinbutton", { name: "Body height" }).press("Tab");
    await expect(preview.locator("polygon")).not.toHaveAttribute("points", points);
    await expect(preview).toHaveAttribute("viewBox", "0 0 180 60");
    await expect(preview.locator('[data-guide="body"]')).not.toHaveAttribute("d", bodyGuide);
    await plotMenu.getByRole("spinbutton", { name: "Body height" }).focus();
    await expect(preview.locator('[data-guide="body"]')).toHaveCSS("stroke-width", "2px");
    const strokeWidth = await plotMenu.getByRole("spinbutton", { name: "Stroke width" }).boundingBox();
    const strokeColour = await plotMenu.getByLabel("Stroke colour", { exact: true }).boundingBox();
    expect(Math.abs(strokeWidth.y + strokeWidth.height / 2 - strokeColour.y - strokeColour.height / 2)).toBeLessThan(1);
    await page.evaluate(() => chart.undo());
    await categories.getByRole("button", { name: "Links" }).click();
    await expect(plotMenu.getByRole("checkbox", { name: "Show links" })).toBeVisible();
    const shapeChoices = plotMenu.getByRole("group", { name: "Link shape" });
    const toggleSizes = await Promise.all(["Link shape", "Link path", "Link endpoints"].map((name) => plotMenu.getByRole("group", { name }).boundingBox()));
    expect(Math.max(...toggleSizes.map((box) => box.width)) - Math.min(...toggleSizes.map((box) => box.width))).toBeLessThan(1);
    await shapeChoices.getByRole("button", { name: "Ribbons" }).focus();
    await page.keyboard.press("ArrowRight");
    expect(await page.evaluate(() => chart.config().link.asLine)).toBe(true);
    await expect(shapeChoices.getByRole("button", { name: "Lines" })).toHaveAttribute("aria-pressed", "true");
    await page.evaluate(() => chart.undo());
    await expect(plotMenu.getByRole("group", { name: "Link path" })).toBeVisible();
    await plotMenu.getByRole("group", { name: "Link path" }).getByRole("button", { name: "Straight" }).click();
    expect(await page.evaluate(() => chart.config().link.straight)).toBe(true);
    await page.evaluate(() => chart.undo());
    await expect(plotMenu.getByRole("spinbutton", { name: "Link padding" })).toBeHidden();
    await plotMenu.getByRole("group", { name: "Link endpoints" }).getByRole("button", { name: "Outside" }).click();
    await expect(plotMenu.getByRole("spinbutton", { name: "Link padding" })).toBeVisible();
    await page.evaluate(() => chart.undo());
    await expect(plotMenu.getByRole("checkbox", { name: "Use group colour" })).toBeVisible();
    await expect(plotMenu.getByRole("spinbutton", { name: "Stroke width" })).toBeVisible();
    await categories.getByRole("button", { name: "Clusters & loci" }).click();
    await expect(plotMenu.getByRole("spinbutton", { name: "Minimum genes" })).toBeVisible();
    await expect(plotMenu.getByText(/rows shown.*eligible/)).toBeVisible();
    await expect(plotMenu.getByRole("spinbutton", { name: "Track stroke" })).toBeVisible();
    const weight = plotMenu.getByRole("spinbutton", { name: "Trim indicator weight" });
    await expect(weight).toHaveValue("600");
    expect((await weight.boundingBox()).width).toBeGreaterThanOrEqual(70);
    await plotMenu.getByRole("spinbutton", { name: "Cluster spacing" }).fill("80");
    await plotMenu.getByRole("spinbutton", { name: "Cluster spacing" }).press("Tab");
    expect(await page.evaluate(() => chart.config().cluster.spacing)).toBe(80);
    await plotMenu.getByRole("button", { name: "Close plot settings" }).click();
    await page.evaluate(() => chart.undo());
    expect(await page.evaluate(() => chart.config().cluster.spacing)).not.toBe(80);
    await page.evaluate(() => chart.undo());
    expect(await page.evaluate(() => chart.config().plot.scaleFactor)).toBe(15);
  });

  test(`${renderer}: plot decorations expose direct appearance settings`, async ({ page }) => {
    await page.evaluate((renderer) => {
      if (renderer === "webgpu") Object.defineProperty(navigator, "gpu", { configurable: true, value: undefined });
      chart.config({ plot: { renderer }, legend: { show: true }, scaleBar: { show: true }, tree: { show: true } });
    }, renderer);
    for (const [key, label, field, value] of [
      ["scaleBar", "scale bar", "Base pairs", "1500"],
      ["colourBar", "identity scale", "Minimum identity", "0.2"],
      ["legend", "legend", "Columns", "2"],
      ["tree", "tree", "Tree width", "190"],
    ]) {
      const bounds = await page.evaluate((key) => chart.screenBounds({ [key]: true }), key);
      expect(bounds).not.toBeNull();
      await page.mouse.move((bounds.left + bounds.right) / 2, (bounds.top + bounds.bottom) / 2);
      const edit = page.getByRole("button", { name: `Edit ${label}`, exact: true });
      await expect(edit).toBeVisible();
      await expect(edit).toHaveText(`Edit ${label}`);
      await expect(edit).toHaveCSS("white-space", "nowrap");
      const position = await edit.boundingBox();
      await page.mouse.move(position.x + position.width / 2, position.y + position.height / 2, { steps: 12 });
      const afterMove = await edit.boundingBox();
      expect(afterMove.x).toBeCloseTo(position.x, 1);
      expect(afterMove.y).toBeCloseTo(position.y, 1);
      await page.mouse.down();
      await page.mouse.move(position.x + position.width / 2 + 1, position.y + position.height / 2 + 1);
      await page.mouse.up();
      const dialog = page.getByRole("dialog", { name: `${label === "scale bar" ? "Scale bar" : label === "identity scale" ? "Identity scale" : label === "legend" ? "Legend" : "Tree"} settings` });
      await expect(dialog).toBeVisible();
      expect((await dialog.boundingBox()).width).toBe(key === "tree" ? 280 : 360);
      await expect(dialog.locator("header")).toHaveCSS("border-bottom-width", "0px");
      await expect(dialog.getByText(/These settings apply to/)).toHaveCount(0);
      const layout = await dialog.locator("clinker-appearance-panel").evaluate((panel) => {
        const fieldset = panel.shadowRoot.querySelector("fieldset:not([hidden])");
        const select = [...fieldset.querySelectorAll("select")].find((element) => element.getClientRects().length);
        const tree = panel.shadowRoot.querySelector("clinker-tree-appearance");
        return { border: getComputedStyle(fieldset).borderTopWidth,
          selectWidth: select?.getBoundingClientRect().width ?? null,
          treePopover: tree.hasAttribute("data-plot-popover") };
      });
      expect(layout.border).toBe("0px");
      if (layout.selectWidth !== null) expect(layout.selectWidth).toBeGreaterThanOrEqual(120);
      expect(layout.treePopover).toBe(true);
      const control = dialog.getByRole("spinbutton", { name: field, exact: true });
      if (key === "colourBar") {
        await dialog.getByLabel("Minimum colour", { exact: true }).fill("#ff0000");
        await dialog.getByLabel("Maximum colour", { exact: true }).fill("#0000ff");
        expect(await page.evaluate(() => [chart.config().colourBar.minColour, chart.config().colourBar.maxColour])).toEqual(["#ff0000", "#0000ff"]);
        const before = await control.boundingBox();
        await control.hover();
        await expect(dialog.getByRole("tooltip")).toBeVisible();
        const after = await control.boundingBox();
        expect(after.y).toBeCloseTo(before.y, 1);
        await control.focus();
        await expect(dialog.getByRole("tooltip")).toBeVisible();
      }
      await control.fill(value); await control.press("Tab");
      await expect(dialog).toBeVisible();
      await dialog.getByRole("button", { name: "Close plot settings" }).click();
    }
    expect(await page.evaluate(() => ({ basePair: chart.config().scaleBar.basePair, min: chart.config().colourBar.domain.min, columns: chart.config().legend.columns,
      width: chart.config().tree.width }))).toEqual({ basePair: 1500, min: 0.2, columns: 2, width: 190 });
    await page.evaluate(() => chart.undo());
    expect(await page.evaluate(() => chart.config().tree.width)).toBe(160);
  });

  test(`${renderer}: hover controls rotate and collapse tree rows`, async ({ page }) => {
    const box = await page.locator("circle.tree-node").nth(1).boundingBox();
    await page.evaluate((renderer) => {
      if (renderer === "webgpu") Object.defineProperty(navigator, "gpu", { configurable: true, value: undefined });
      chart.config({ plot: { renderer } });
    }, renderer);
    const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const children = () => page.evaluate(() => chart.tree().nodes.find((node) => node.uid === "pair").children);
    const before = await children();
    await page.mouse.move(point.x, point.y);
    const actions = page.getByRole("group", { name: "Tree node actions" });
    await expect(actions).toBeVisible();
    await actions.getByRole("button", { name: "Rotate branches" }).click();
    expect(await children()).toEqual([...before].reverse());
    const svg = await page.evaluate(() => {
      const svg = new DOMParser().parseFromString(chart.exportSvg(), "image/svg+xml");
      const circle = svg.querySelectorAll("circle.tree-node")[1], camera = chart.state().camera;
      return { x: camera.x + Number(circle.getAttribute("cx")) * camera.k,
        y: camera.y + Number(circle.getAttribute("cy")) * camera.k };
    });
    if (renderer === "svg") {
      const box = await page.locator("circle.tree-node").nth(1).boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    } else await page.mouse.move(svg.x, svg.y);
    await actions.getByRole("button", { name: "Collapse rows" }).click();
    expect(await page.evaluate(() => chart.tree().presentation.subtrees.pair.rowsCollapsed)).toBe(true);
    const triangle = await page.evaluate(() => {
      const svg = new DOMParser().parseFromString(chart.exportSvg(), "image/svg+xml");
      const p = svg.querySelector("polygon.tree-subtree").getAttribute("points").split(/[ ,]+/).map(Number);
      const camera = chart.state().camera;
      return { x: camera.x + (p[0] * 0.4 + p[2] * 0.6) * camera.k,
        y: camera.y + (p[1] * 0.4 + (p[3] + p[5]) * 0.3) * camera.k };
    });
    await page.mouse.move(triangle.x, triangle.y);
    await actions.getByRole("button", { name: "Expand rows" }).click();
    expect(await page.evaluate(() => chart.tree().presentation?.subtrees?.pair?.rowsCollapsed)).toBeUndefined();
  });

  test(`${renderer}: node clicks toggle rows without rotating the tree`, async ({ page }) => {
    const point = await page.locator("circle.tree-node").nth(1).boundingBox();
    await page.evaluate((renderer) => {
      if (renderer === "webgpu") Object.defineProperty(navigator, "gpu", { configurable: true, value: undefined });
      chart.config({ plot: { renderer } }); chart.clearHistory();
    }, renderer);
    const node = { x: point.x + point.width / 2, y: point.y + point.height / 2 };
    const tree = () => page.evaluate(() => chart.tree());
    const before = await tree();
    const pair = (tree) => tree.nodes.find(({ uid }) => uid === "pair").children;
    await page.mouse.click(node.x, node.y);
    expect((await tree()).presentation.subtrees.pair.rowsCollapsed).toBe(true);
    const target = await page.evaluate(() => {
      const svg = new DOMParser().parseFromString(chart.exportSvg(), "image/svg+xml");
      const points = svg.querySelector("polygon.tree-subtree").getAttribute("points").split(/[ ,]+/).map(Number);
      const camera = chart.state().camera;
      return { x: camera.x + (points[0] * 0.4 + points[2] * 0.6) * camera.k,
        y: camera.y + (points[1] * 0.4 + (points[3] + points[5]) * 0.3) * camera.k };
    });
    await page.mouse.click(target.x, target.y);
    expect((await tree()).presentation?.subtrees?.pair?.rowsCollapsed).toBeUndefined();
    expect(pair(await tree())).toEqual(pair(before));
  });

  test(`${renderer}: tree menu collapses and expands rows`, async ({ page }) => {
    const point = await page.locator("circle.tree-node").nth(1).boundingBox();
    await page.evaluate((renderer) => {
      if (renderer === "webgpu") Object.defineProperty(navigator, "gpu", { configurable: true, value: undefined });
      chart.config({ plot: { renderer } });
    }, renderer);
    await page.mouse.click(point.x + point.width / 2, point.y + point.height / 2, { button: "right" });
    await page.getByRole("checkbox", { name: "Collapse rows", exact: true }).check();
    const result = await page.evaluate(() => {
      const svg = new DOMParser().parseFromString(chart.exportSvg(), "image/svg+xml");
      return [...svg.querySelectorAll("text.clusterText")].map((node) => node.textContent);
    });
    expect(result).toEqual(["Cluster a (2 regions)", "Cluster c"]);
    await page.getByRole("checkbox", { name: "Collapse rows", exact: true }).uncheck();
    expect(await page.evaluate(() => new DOMParser().parseFromString(chart.exportSvg(), "image/svg+xml").querySelectorAll("g.cluster").length)).toBe(3);
  });

  test(`${renderer}: collapsed rows retain their representative through history and project restore`, async ({ page }) => {
    await page.evaluate((renderer) => {
      if (renderer === "webgpu") Object.defineProperty(navigator, "gpu", { configurable: true, value: undefined });
      chart.config({ plot: { renderer } }); chart.clearHistory();
      chart.patch([{ type: "tree.presentation.update", scope: "subtree", ids: ["pair"],
        changes: { rowsCollapsed: true, rowRepresentative: "b" } }]);
    }, renderer);
    const inspect = () => page.evaluate(() => {
      const svg = new DOMParser().parseFromString(chart.exportSvg(), "image/svg+xml");
      return { names: [...svg.querySelectorAll("text.clusterText")].map((node) => node.textContent),
        triangles: svg.querySelectorAll("polygon.tree-subtree").length, sourceCount: chart.exportProject().data.clusters.length };
    });
    expect(await inspect()).toEqual({ names: ["Cluster b (2 regions)", "Cluster c"], triangles: 1, sourceCount: 3 });
    await page.evaluate(() => chart.undo());
    expect((await inspect()).names).toHaveLength(3);
    await page.evaluate(() => { chart.redo(); chart.loadProject(chart.exportProject()); });
    expect((await inspect()).names).toEqual(["Cluster b (2 regions)", "Cluster c"]);
    const target = await page.evaluate(() => {
      const svg = new DOMParser().parseFromString(chart.exportSvg(), "image/svg+xml");
      const points = svg.querySelector("polygon.tree-subtree").getAttribute("points").split(/[ ,]+/).map(Number);
      const camera = chart.state().camera;
      return { x: camera.x + (points[0] * 0.4 + points[2] * 0.6) * camera.k,
        y: camera.y + (points[1] * 0.4 + (points[3] + points[5]) * 0.3) * camera.k };
    });
    await page.mouse.click(target.x, target.y);
    expect((await inspect()).names).toHaveLength(3);
    await page.evaluate(() => chart.undo());
    expect((await inspect()).names).toHaveLength(2);
  });

  test(`${renderer}: subtree triangles persist, export and expand through the node menu`, async ({ page }) => {
    const point = await page.locator("circle.tree-node").nth(1).boundingBox();
    await page.evaluate((renderer) => {
      if (renderer === "webgpu") Object.defineProperty(navigator, "gpu", { configurable: true, value: undefined });
      chart.config({ plot: { renderer } }); chart.clearHistory();
    }, renderer);
    await page.mouse.click(point.x + point.width / 2, point.y + point.height / 2, { button: "right" });
    const checkbox = page.getByRole("checkbox", { name: "Collapse subtree", exact: true });
    await checkbox.check();
    const inspect = () => page.evaluate(() => {
      const svg = new DOMParser().parseFromString(chart.exportSvg(), "image/svg+xml");
      return { triangles: svg.querySelectorAll("polygon.tree-subtree").length,
        branches: svg.querySelectorAll("path.tree-branch").length,
        clusters: svg.querySelectorAll("g.cluster").length };
    });
    expect(await inspect()).toEqual({ triangles: 1, branches: 2, clusters: 3 });
    await page.evaluate(() => chart.undo());
    expect((await inspect()).triangles).toBe(0);
    await page.evaluate(() => { chart.redo(); chart.loadProject(chart.exportProject()); });
    expect(await inspect()).toEqual({ triangles: 1, branches: 2, clusters: 3 });
    const target = await page.evaluate(() => {
      const svg = new DOMParser().parseFromString(chart.exportSvg(), "image/svg+xml");
      const points = svg.querySelector("polygon.tree-subtree").getAttribute("points").split(/[ ,]+/).map(Number);
      const camera = chart.state().camera;
      return { x: camera.x + (points[0] * 0.4 + points[2] * 0.6) * camera.k,
        y: camera.y + (points[1] * 0.4 + (points[3] + points[5]) * 0.3) * camera.k };
    });
    if (renderer !== "svg") {
      const alpha = await page.locator(renderer === "canvas" ? "canvas.clusterMapCanvas" : "canvas.clusterMapWebGpuOverlay")
        .evaluate((canvas, target) => {
          const rect = canvas.getBoundingClientRect();
          return canvas.getContext("2d").getImageData(Math.floor((target.x - rect.x) * canvas.width / rect.width),
            Math.floor((target.y - rect.y) * canvas.height / rect.height), 1, 1).data[3];
        }, target);
      expect(alpha).toBeGreaterThan(0);
    }
    await page.mouse.click(target.x, target.y, { button: "right" });
    await checkbox.uncheck();
    expect(await inspect()).toEqual({ triangles: 0, branches: 4, clusters: 3 });
  });
}

test("project notifications expose final state and listener errors preserve undo/redo", async ({ page }) => {
  const result = await page.evaluate(() => {
    const saved = chart.exportProject();
    chart.patch([{ type: "clusters.update", ids: ["a"], changes: { name: "Other" } }]);
    chart.config({ cluster: { nameFontSize: 18 } });
    const states = [];
    const unsubscribe = chart.on("change", (event) => {
      if (["data.replace", "config.change", "state.replace"].includes(event.type)) states.push({
        name: chart.data().clusters[0].name, size: chart.config().cluster.nameFontSize,
        state: chart.state(), undo: chart.canUndo(), redo: chart.canRedo(),
      });
    });
    chart.loadProject(saved); unsubscribe();
    const errors = [], previous = window.reportError;
    window.reportError = (error) => errors.push(error.message);
    const notifications = [];
    const stop = chart.on("change", (event) => {
      if (event.type === "data.apply") { notifications.push([chart.canUndo(), chart.canRedo()]); throw new Error("Consumer failed"); }
    });
    try {
      chart.patch([{ type: "clusters.update", ids: ["a"], changes: { name: "Edited" } }]);
      chart.undo(); chart.redo();
    } finally { stop(); window.reportError = previous; }
    return { states, savedState: saved.state, notifications, errors, name: chart.data().clusters[0].name };
  });
  expect(result.states).toHaveLength(3);
  for (const state of result.states) expect(state).toEqual({ name: "Cluster a", size: 12,
    state: result.savedState, undo: false, redo: false });
  expect(result.notifications).toEqual([[true, false], [false, true], [true, false]]);
  expect(result.errors).toEqual(["Consumer failed", "Consumer failed", "Consumer failed"]);
  expect(result.name).toBe("Edited");
});

test("patch, config, state and batch commits expose final rendering and history to listeners", async ({ page }) => {
  const results = await page.evaluate(() => {
    const results = [], previous = window.reportError;
    const errors = [];
    window.reportError = (error) => errors.push(error.message);
    try {
      for (const kind of ["patch", "config", "state", "batch"]) {
        chart.clearHistory();
        const before = JSON.stringify(chart.exportProject()), beforeSvg = chart.exportSvg(), events = [], observed = [];
        const stop = chart.on("change", (event) => {
          if (!["data.apply", "config.change", "state.replace", "loci.trim", "history.change"].includes(event.type)) return;
          events.push({ type: event.type, undo: chart.canUndo(), redo: chart.canRedo() });
          observed.push({ project: JSON.stringify(chart.exportProject()), svg: chart.exportSvg() });
          if (event.type !== "history.change") throw new Error("Consumer failed");
        });
        if (kind === "patch") chart.patch([{ type: "clusters.update", ids: ["a"], changes: { name: "Committed name" } }]);
        else if (kind === "config") chart.config({ cluster: { spacing: 73 } });
        else if (kind === "state") {
          const state = chart.state(); state.camera.x += 17; chart.state(state);
        } else chart.trimLoci(["locus-a", "locus-b"]);
        const after = JSON.stringify(chart.exportProject()), afterSvg = chart.exportSvg();
        chart.undo(); const restored = JSON.stringify(chart.exportProject()) === before;
        chart.redo(); const replayed = JSON.stringify(chart.exportProject()) === after;
        stop(); results.push({ kind, events, restored, replayed, finalRendering: JSON.stringify(observed) === JSON.stringify([
          { project: after, svg: afterSvg }, { project: after, svg: afterSvg },
          { project: before, svg: beforeSvg }, { project: before, svg: beforeSvg },
          { project: after, svg: afterSvg }, { project: after, svg: afterSvg },
        ]) });
      }
    } finally { window.reportError = previous; }
    return { results, errors };
  });
  expect(results.errors).toHaveLength(12);
  for (const { kind, events, restored, replayed, finalRendering } of results.results) {
    expect(restored).toBe(true); expect(replayed).toBe(true); expect(finalRendering).toBe(true);
    const type = kind === "patch" ? "data.apply" : kind === "config" ? "config.change" : "state.replace";
    expect(events).toEqual([
      { type: kind === "batch" ? "loci.trim" : type, undo: true, redo: false },
      { type: "history.change", undo: true, redo: false },
      { type, undo: false, redo: true }, { type: "history.change", undo: false, redo: true },
      { type, undo: true, redo: false }, { type: "history.change", undo: true, redo: false },
    ]);
  }
});

test("export excludes hidden decorations and figure bounds exclude trailing legend spacing", async ({ page }) => {
  const result = await page.evaluate(() => {
    chart.config({ legend: { show: true, position: "right", columns: 2, columnWidth: 500 } });
    const svg = new DOMParser().parseFromString(chart.exportSvg(), "image/svg+xml").documentElement;
    const measured = document.importNode(svg, true); measured.style.visibility = "hidden"; document.body.append(measured);
    const box = measured.querySelector("g.clusterMapG").getBBox();
    const extra = chart.figureBounds().maxX - (box.x + box.width); measured.remove();
    chart.config({ legend: { show: false }, scaleBar: { show: false }, colourBar: { show: false }, tree: { scaleBar: { show: false } } });
    const hidden = new DOMParser().parseFromString(chart.exportSvg(), "image/svg+xml");
    return { extra, hidden: hidden.querySelectorAll("g.legend,g.scaleBar,g.colourBar,g.tree-scale-bar").length };
  });
  expect(Math.abs(result.extra)).toBeLessThan(3);
  expect(result.hidden).toBe(0);
});

for (const renderer of ["svg", "canvas", "webgpu"]) {
  test(`${renderer}: live trimming preserves figure height and committed state is undoable`, async ({ page }) => {
    const targets = await page.evaluate(() => {
      const locus = document.querySelector("g.cluster g.locus");
      const handle = locus.querySelector("rect.leftHandle").getBoundingClientRect();
      const gene = locus.querySelectorAll("polygon.genePolygon")[1].getBoundingClientRect();
      return { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2,
        endX: gene.x + gene.width / 2 };
    });
    await page.evaluate((renderer) => { chart.config({ plot: { renderer } }); chart.clearHistory(); }, renderer);
    if (renderer === "webgpu") {
      const canvas = page.locator("canvas.clusterMapCanvas");
      await expect.poll(() => canvas.getAttribute("data-webgpu")).not.toBe("initializing");
      test.skip(await canvas.getAttribute("data-webgpu") === "unavailable", "No WebGPU adapter is available");
      await expect(canvas).toHaveAttribute("data-webgpu", "active");
    }
    const frame = page.locator(".clusterMapFigureSurface");
    const before = await frame.evaluate((node) => parseFloat(node.style.height));
    const state = await page.evaluate(() => chart.state());
    await page.mouse.move(targets.x, targets.y); await page.mouse.down();
    await page.mouse.move(targets.endX, targets.y, { steps: 8 }); await waitForPaint(page);
    expect(await frame.evaluate((node) => parseFloat(node.style.height))).toBeCloseTo(before, 5);
    await page.mouse.up(); await waitForPaint(page);
    expect(await frame.evaluate((node) => parseFloat(node.style.height))).toBeCloseTo(before, 5);
    expect(await page.evaluate(() => chart.state().loci.length)).toBeGreaterThan(0);
    expect(await page.evaluate(() => chart.canUndo())).toBe(true);
    await page.evaluate(() => chart.undo());
    expect(await page.evaluate(() => chart.state())).toEqual(state);
    await page.evaluate(() => chart.redo());
    const exported = await page.evaluate(() => {
      const svg = new DOMParser().parseFromString(chart.exportSvg(), "image/svg+xml");
      return { labels: [...svg.querySelectorAll("text.clusterText")].map((node) => ({
        y: node.getAttribute("y"), baseline: node.getAttribute("dominant-baseline"), anchor: node.getAttribute("text-anchor"),
      })), guides: svg.querySelectorAll("line.tree-leaf-guide").length };
    });
    expect(exported.guides).toBe(2);
    expect(exported.labels).toHaveLength(3);
    for (const label of exported.labels) expect(label).toEqual({ y: "11", baseline: "central", anchor: "start" });
  });
}

test("editor cleanup preserves host highlights and destruction releases state before remounting", async ({ page }) => {
  const result = await page.evaluate(async () => {
    await import("/dist/editor-data-panel.mjs");
    const editor = document.createElement("clinker-data-panel"); editor.chart = chart; document.body.append(editor);
    chart.highlight(["a0"], { owner: editor }); chart.highlight(["b0"]); editor.remove();
    const hostHighlight = chart.highlight();
    document.body.append(editor); chart.highlight(["a0"], { owner: editor }); editor.remove();
    const released = chart.highlight();
    chart.config({ cluster: { spacing: 50 } }); chart.destroy();
    const destroyed = { state: chart.state(), data: chart.data(), undo: chart.canUndo(), redo: chart.canRedo(), bounds: chart.figureBounds() };
    d3.select("#plot").datum(input).call(chart);
    return { hostHighlight, released, destroyed, remounted: Boolean(chart.state()) };
  });
  expect(result.hostHighlight).toEqual(["b0"]);
  expect(result.released).toEqual([]);
  expect(result.destroyed).toEqual({ state: null, data: null, undo: false, redo: false, bounds: null });
  expect(result.remounted).toBe(true);
});

test("domains appear in a searchable, collapsible data table", async ({ page }) => {
  await page.evaluate(async () => {
    const next = structuredClone(input);
    next.clusters[0].loci[0].genes[0].domains = [{ name: "Shared domain", accession: "PF00001", start: 100, end: 500 }];
    next.clusters[1].loci[0].genes[0].domains = [{ name: "Shared domain", accession: "PF00001", start: 200, end: 600 }];
    chart.data(next); await import("/dist/editor-data-panel.mjs");
    const panel = document.createElement("clinker-data-panel"); panel.chart = chart; document.body.append(panel);
  });
  const panel = page.locator("clinker-data-panel");
  await panel.locator('[data-kind-picker] button[value="domains"]').click();
  const table = panel.getByRole("region", { name: "Domains" });
  await expect(table.locator(".cm-domain-branch").filter({ hasText: "Shared domain" })).toHaveCount(1);
  await expect(table.getByText("Start (0-based nt)")).toBeVisible();
  await expect(table.getByText("End (exclusive nt)")).toBeVisible();
  await expect(table.getByRole("button", { name: "Edit Start offset for Shared domain in a0" })).toBeAttached();
  await expect(table.getByRole("button", { name: "Edit End offset for Shared domain in a0" })).toBeAttached();
  await expect(table.getByRole("button", { name: "Edit Start offset for Shared domain in b0" })).toBeAttached();
  const occurrenceEye = table.getByRole("button", { name: "Hide Shared domain in a0" });
  await expect(occurrenceEye.locator("svg")).toBeVisible(); await occurrenceEye.click();
  await expect.poll(() => page.evaluate(() => chart.data().clusters.slice(0, 2).map((cluster) => Boolean(cluster.loci[0].genes[0].domains[0].hidden)))).toEqual([true, false]);
  await expect(table.getByRole("button", { name: "Hide Shared domain", exact: true })).toHaveAttribute("data-mixed", "");
  await table.getByRole("button", { name: "Show Shared domain in a0" }).click();
  await expect.poll(() => page.evaluate(() => chart.data().clusters[0].loci[0].genes[0].domains[0].hidden)).toBe(false);
  await page.evaluate(() => chart.clearHistory());
  const colour = table.getByLabel("Colour for Shared domain"); await colour.fill("#123456");
  await expect.poll(() => page.evaluate(() => [chart.data().clusters[0].loci[0].genes[0].domains[0].colour, chart.data().clusters[1].loci[0].genes[0].domains[0].colour])).toEqual(["#123456", "#123456"]);
  expect(await page.evaluate(() => [...new DOMParser().parseFromString(chart.exportSvg(), "image/svg+xml").querySelectorAll("polygon.geneDomain")].map((node) => node.getAttribute("fill")))).toEqual(["#123456", "#123456"]);
  await page.evaluate(() => chart.undo());
  await expect.poll(() => page.evaluate(() => chart.data().clusters[0].loci[0].genes[0].domains[0].colour ?? null)).toBeNull();
  await page.evaluate(() => chart.redo());
  await expect.poll(() => page.evaluate(() => chart.data().clusters[1].loci[0].genes[0].domains[0].colour)).toBe("#123456");
  await panel.getByRole("button", { name: "Collapse visible" }).click();
  await expect(table.locator(".cm-domain-branch").filter({ hasText: "Shared domain" })).toBeVisible(); await expect(table.getByRole("button", { name: "Edit Start offset for Shared domain in a0" })).toHaveCount(0);
  await panel.getByRole("searchbox", { name: "Filter records" }).fill("PF00001");
  await expect(table.locator(".cm-domain-branch").filter({ hasText: "Shared domain" })).toBeVisible(); await expect(table.getByRole("button", { name: "Edit Start offset for Shared domain in b0" })).toBeAttached();
});

test("position marker settings update live", async ({ page }) => {
  await page.evaluate(async () => {
    const next = structuredClone(input); next.clusters[0].loci[0].features = [{ uid: "marker", role: "position_marker", name: "Site", start: 2000, end: 2000, strand: 0 }];
    chart.data(next); await import("/dist/editor-data-panel.mjs");
    const panel = document.createElement("clinker-data-panel"); panel.chart = chart; document.body.append(panel);
  });
  const panel = page.locator("clinker-data-panel"); await panel.locator('[data-kind-picker] button[value="features"]').click();
  await panel.getByRole("button", { name: "Edit Site" }).click();
  await panel.getByRole("spinbutton", { name: "Marker height" }).fill("30");
  await panel.getByRole("combobox", { name: "Marker side" }).selectOption("below");
  await panel.getByRole("combobox", { name: "Label anchor" }).selectOption("end");
  await panel.getByRole("spinbutton", { name: "Label angle (degrees)" }).fill("45");
  await expect.poll(() => page.evaluate(() => { const f = chart.data().clusters[0].loci[0].features[0]; return [f.markerHeight, f.markerSide, f.markerLabelAnchor, f.markerLabelAngle]; })).toEqual([30, "below", "end", 45]);
});

test("domain legend columns fit their labels independently of groups", async ({ page }) => {
  await page.evaluate(async () => {
    const data = await (await fetch("/fixtures/domains-example.json")).json();
    chart.config({ plot: { renderer: "svg" }, legend: { show: true, position: "bottom", columns: 4, columnWidth: 100, domains: { columns: 4, columnWidth: 100 } } });
    chart.data(data); await chart.whenReady();
  });
  const result = await page.evaluate(() => {
    const labels = [...document.querySelectorAll("g.legend g.element")].map((node) => {
      const rect = node.querySelector(".legend-label").getBoundingClientRect();
      const symbol = node.querySelector(".legend-symbol").getBoundingClientRect();
      return { text: node.querySelector(".legend-label").textContent, left: Math.min(rect.left, symbol.left), right: rect.right, top: rect.top, bottom: rect.bottom };
    });
    return labels.filter((label) => label.text.startsWith("Example domain"));
  });
  expect(result).toHaveLength(4);
  for (let i = 0; i < result.length; i++) for (let j = i + 1; j < result.length; j++) {
    const a = result[i], b = result[j];
    expect(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top).toBeTruthy();
  }
});

test("domain legend settings are independent and appear only when domains exist", async ({ page }) => {
  await page.evaluate(async () => { await import("/dist/editor-appearance-panel.mjs"); const panel = document.createElement("clinker-appearance-panel"); panel.chart = chart; document.body.append(panel); });
  const panel = page.locator("clinker-appearance-panel");
  await expect(panel.locator('[data-config="gene.domains.borderWidth"]')).toHaveValue("1");
  const columns = panel.getByRole("spinbutton", { name: "Domain legend columns" });
  await expect(columns).toBeHidden();
  await page.evaluate(async () => {
    const data = await (await fetch("/fixtures/domains-example.json")).json();
    chart.config({ plot: { renderer: "svg" }, legend: { show: true, symbol: "circle", columns: 1 } }); chart.data(data); await chart.whenReady();
  });
  const tabs = panel.locator('[data-legend-tabs]'); await expect(tabs).toBeVisible();
  await tabs.getByRole("button", { name: "Domains" }).click();
  await expect(columns).toBeVisible(); await columns.fill("3"); await columns.press("Tab");
  await panel.getByRole("combobox", { name: "Domain legend symbol" }).selectOption("square");
  expect(await page.evaluate(() => [chart.config().legend.columns, chart.config().legend.domains.columns, chart.config().legend.symbol, chart.config().legend.domains.symbol])).toEqual([1, 3, "circle", "square"]);
  const marks = await page.evaluate(() => [...document.querySelectorAll("g.legend g.element")].map((entry) => ({ label: entry.querySelector(".legend-label").textContent, polygon: !!entry.querySelector("polygon.legend-symbol"), circle: !!entry.querySelector("circle.legend-symbol"), position: entry.getAttribute("transform") })));
  const domains = marks.filter((entry) => entry.label.startsWith("Example domain"));
  expect(domains).toHaveLength(4); expect(domains.every((entry) => entry.polygon)).toBeTruthy();
  expect(new Set(domains.map((entry) => entry.position.match(/translate\(([^,]+)/)?.[1])).size).toBe(3);
  expect(marks.filter((entry) => entry.label.startsWith("group")).every((entry) => entry.circle)).toBeTruthy();
  await tabs.getByRole("button", { name: "Groups" }).click();
  await panel.getByRole("checkbox", { name: "Show group legend" }).uncheck();
  expect(await page.evaluate(() => [...document.querySelectorAll(".legend-label")].map((node) => node.textContent).some((label) => label.startsWith("group")))).toBe(false);
  await tabs.getByRole("button", { name: "Domains" }).click();
  await panel.getByRole("checkbox", { name: "Show domain legend" }).uncheck();
  expect(await page.evaluate(() => [...document.querySelectorAll(".legend-heading")].map((node) => node.textContent))).not.toContain("Domains");
});

for (const renderer of ["svg", "canvas", "webgpu"]) test(`${renderer}: domain legend menu edits and restores shared domains`, async ({ page }) => {
  const point = await page.evaluate(async (renderer) => {
    const data = await (await fetch("/fixtures/domains-example.json")).json();
    chart.config({ plot: { renderer: "svg", transitionDuration: 0 }, legend: { show: true, position: "bottom" } });
    chart.data(data); await chart.whenReady();
    const label = [...document.querySelectorAll(".legend-label")].find((node) => node.textContent.includes("PF00001"));
    const rect = label.getBoundingClientRect(), surface = document.querySelector("#plot svg").getBoundingClientRect(), camera = chart.state().camera;
    const world = { x: (rect.left + 3 - surface.left - camera.x) / camera.k, y: (rect.top + rect.height / 2 - surface.top - camera.y) / camera.k };
    if (renderer === "webgpu") Object.defineProperty(navigator, "gpu", { configurable: true, value: undefined });
    chart.config({ plot: { renderer } }); await chart.whenReady();
    const node = [...document.querySelectorAll("#plot canvas, #plot svg")].find((element) => element.getClientRects().length), box = node.getBoundingClientRect(), next = chart.state().camera;
    return { x: box.left + next.x + world.x * next.k, y: box.top + next.y + world.y * next.k };
  }, renderer);
  await page.mouse.click(point.x, point.y, { button: "right" });
  const menu = page.locator("#plot div.tooltip");
  await expect(menu.getByText("Accession: PF00001")).toBeVisible();
  await menu.getByLabel("Domain name").fill("Renamed domain"); await menu.getByLabel("Domain name").press("Tab");
  await menu.getByLabel("Domain colour").fill("#123456");
  const domains = () => page.evaluate(() => chart.data().clusters.flatMap((cluster) => cluster.loci.flatMap((locus) => locus.genes.flatMap((gene) => (gene.domains || []).filter((domain) => domain.accession === "PF00001")))));
  await expect.poll(async () => (await domains()).every((domain) => domain.name === "Renamed domain" && domain.colour === "#123456")).toBe(true);
  await menu.getByRole("button", { name: "Hide domain" }).click();
  expect((await domains()).every((domain) => domain.hidden)).toBe(true);
  await page.evaluate(async () => { await import("/dist/editor-data-panel.mjs"); const panel = document.createElement("clinker-data-panel"); panel.chart = chart; document.body.append(panel); });
  const panel = page.locator("clinker-data-panel"); await panel.locator('[data-kind-picker] button[value="domains"]').click();
  await panel.getByRole("button", { name: "Show Renamed domain", exact: true }).click();
  expect((await domains()).every((domain) => !domain.hidden)).toBe(true);
  await page.evaluate(() => chart.undo()); expect((await domains()).every((domain) => domain.hidden)).toBe(true);
});

test("inline legend settings use section tabs when domains are present", async ({ page }) => {
  await page.evaluate(async () => {
    const data = await (await fetch("/fixtures/domains-example.json")).json();
    chart.config({ plot: { renderer: "canvas" }, legend: { show: true, position: "right" } }); chart.data(data); await chart.whenReady();
    const legend = chart.screenBounds({ legend: true }), state = chart.state(); state.camera.x += 200 - legend.left; state.camera.y += 200 - legend.top; chart.state(state);
  });
  const box = await page.evaluate(() => chart.screenBounds({ legend: true }));
  await page.mouse.move(box.left + 10, box.top + 10);
  const edit = page.getByRole("button", { name: "Edit legend", exact: true }); await expect(edit).toBeVisible(); await edit.click();
  const dialog = page.getByRole("dialog", { name: "Legend settings" });
  const tabs = dialog.locator('[data-legend-tabs]'); await expect(tabs).toBeVisible();
  await expect(dialog.getByRole("spinbutton", { name: "Columns", exact: true })).toBeVisible();
  await expect(dialog.getByRole("spinbutton", { name: "Domain legend columns" })).toBeHidden();
  await tabs.getByRole("button", { name: "Domains" }).click();
  await expect(dialog.getByRole("spinbutton", { name: "Columns", exact: true })).toBeHidden();
  await expect(dialog.getByRole("spinbutton", { name: "Domain legend columns" })).toBeVisible();
  await expect(dialog.getByRole("group", { name: "Position", exact: true })).toBeVisible();
});

test("domain legend uses the requested number of columns when entries permit", async ({ page }) => {
  const counts = await page.evaluate(async () => {
    const data = await (await fetch("/fixtures/domains-example.json")).json();
    chart.config({ plot: { renderer: "svg" }, legend: { show: true } }); chart.data(data); await chart.whenReady();
    return [1, 2, 3, 4, 5].map((columns) => {
      chart.config({ legend: { domains: { columns } } });
      const x = [...document.querySelectorAll("g.legend g.element")].filter((node) => node.querySelector(".legend-label").textContent.startsWith("Example domain"))
        .map((node) => node.getAttribute("transform").match(/translate\(([^,]+)/)?.[1]);
      return new Set(x).size;
    });
  });
  expect(counts).toEqual([1, 2, 3, 4, 4]);
});

for (const fixture of ["sbol", "domains"]) test(`${fixture} links stay attached to their genes throughout a Canvas flip`, async ({ page }) => {
  const frames = await page.evaluate(async (fixture) => {
    const data = await (await fetch(`/fixtures/${fixture}-example.json`)).json();
    chart.config({ plot: { renderer: "canvas", transitionDuration: 600 }, gene: { domains: { show: true, geneFill: "group" } } });
    chart.data(data); await chart.whenReady();
    const proto = CanvasRenderingContext2D.prototype, methods = ["clearRect", "beginPath", "moveTo", "lineTo", "bezierCurveTo", "fill"];
    const original = Object.fromEntries(methods.map((name) => [name, proto[name]])), paths = new WeakMap(), captured = [];
    let current = null;
    try {
      for (const name of methods) proto[name] = function (...args) {
        if (this.canvas.classList.contains("clusterMapCanvas")) {
          if (name === "clearRect") { current = { links: [], genes: [] }; captured.push(current); }
          else if (name === "beginPath") paths.set(this, []);
          else if (name === "fill") {
            const path = paths.get(this) || [];
            if (current && path.some(([kind]) => kind === "bezierCurveTo")) current.links.push(path);
            else if (current && this.fillStyle === "#6e40aa" && path.length === 7) current.genes.push(path);
          } else paths.get(this)?.push([name, ...args]);
        }
        return original[name].apply(this, args);
      };
      chart.flipLoci([data.clusters[0].loci[0].uid]);
      await new Promise((resolve) => setTimeout(resolve, 750));
    } finally { for (const name of methods) proto[name] = original[name]; }
    return captured.filter((frame) => frame.links.length && frame.genes.length).map((frame) => {
      const gene = frame.genes[0], points = gene.map(([, x, y]) => [x, y]);
      const xs = points.map(([x]) => x), ys = points.map(([, y]) => y), midY = (Math.min(...ys) + Math.max(...ys)) / 2;
      const endpoints = frame.links[0].flatMap(([kind, ...args]) => {
        const x = kind === "bezierCurveTo" ? args[4] : args[0], y = kind === "bezierCurveTo" ? args[5] : args[1];
        return Math.abs(y - midY) < 0.001 ? [x] : [];
      });
      return { gene: [Math.min(...xs), Math.max(...xs)], endpoints: endpoints.sort((a, b) => a - b) };
    });
  }, fixture);
  expect(frames.length).toBeGreaterThan(5);
  expect(Math.abs(frames[0].gene[0] - frames.at(-1).gene[0])).toBeGreaterThan(1);
  for (const { gene, endpoints } of frames) {
    expect(endpoints).toHaveLength(2);
    expect(endpoints[0]).toBeCloseTo(gene[0], 4); expect(endpoints[1]).toBeCloseTo(gene[1], 4);
  }
});

for (const fixture of ["sbol", "domains"]) test(`${fixture} flips animate link records through the WebGPU renderer`, async ({ page }) => {
  const result = await page.evaluate(async (fixture) => {
    chart.destroy();
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    let pipeline, bindings, recording = false; const frames = [];
    const pass = {
      setPipeline(value) { pipeline = value; }, setBindGroup(_index, value) { bindings = value.entries; }, setVertexBuffer() {},
      draw(_vertices, count) {
        if (!recording || pipeline?.vertex?.entryPoint !== "linkFillVertex" || !count) return;
        const records = new Float32Array(bindings.find((item) => item.binding === 2).resource.buffer.data.buffer);
        const indices = new Uint32Array(bindings.find((item) => item.binding === 3).resource.buffer.data.buffer);
        const offset = indices[0] * 16;
        frames.push([...records.slice(offset, offset + 3), ...records.slice(offset + 4, offset + 7)]);
      }, end() {},
    };
    const device = {
      limits: { maxBufferSize: 100000000, maxStorageBufferBindingSize: 100000000 },
      createShaderModule: () => ({ getCompilationInfo: async () => ({ messages: [] }) }),
      createBindGroupLayout: () => ({}), createPipelineLayout: () => ({}), createRenderPipeline: (value) => value,
      createBindGroup: (descriptor) => descriptor, createTexture: () => ({ createView: () => ({}), destroy() {} }),
      createCommandEncoder: () => ({ beginRenderPass: () => pass, finish: () => ({}) }),
      createBuffer: ({ size, usage }) => ({ size, usage, data: new Uint8Array(size), destroy() {} }),
      queue: { submit() {}, onSubmittedWorkDone: async () => {}, writeBuffer(buffer, offset, source, start = 0, length = source.byteLength) {
        const bytes = source instanceof ArrayBuffer ? new Uint8Array(source, start, length) : new Uint8Array(source.buffer, source.byteOffset + start, length);
        buffer.data.set(bytes, offset);
      } },
      addEventListener() {}, removeEventListener() {}, lost: new Promise(() => {}), destroy() {},
    };
    Object.defineProperty(navigator, "gpu", { configurable: true, value: { requestAdapter: async () => ({ requestDevice: async () => device }), getPreferredCanvasFormat: () => "bgra8unorm" } });
    for (const [key, value] of Object.entries({ GPUShaderStage: { VERTEX: 1 }, GPUTextureUsage: { RENDER_ATTACHMENT: 16 }, GPUBufferUsage: { COPY_DST: 8, VERTEX: 32, UNIFORM: 64, STORAGE: 128 } })) Object.defineProperty(window, key, { configurable: true, value });
    HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
      return kind === "webgpu" ? { configure() {}, unconfigure() {}, getCurrentTexture: () => ({ createView: () => ({}) }) } : originalGetContext.call(this, kind, ...args);
    };
    const { ClusterMap } = await import("/dist/clustermap.mjs");
    const data = await (await fetch(`/fixtures/${fixture}-example.json`)).json();
    const plot = ClusterMap().config({ plot: { renderer: "webgpu", transitionDuration: 500 } });
    d3.select("#plot").datum(data).call(plot); await plot.whenReady();
    const status = plot.rendererStatus(); recording = true;
    plot.flipLoci([data.clusters[0].loci[0].uid]); await new Promise((resolve) => setTimeout(resolve, 650));
    recording = false; plot.destroy(); HTMLCanvasElement.prototype.getContext = originalGetContext;
    return { status, frames };
  }, fixture);
  expect(result.status.active).toBe("webgpu");
  expect(result.frames.length).toBeGreaterThan(5);
  const variation = [0, 1, 3, 4].map((index) => new Set(result.frames.map((frame) => frame[index].toFixed(3))).size);
  expect(Math.max(...variation)).toBeGreaterThan(5);
});

for (const renderer of ["canvas", "svg", "webgpu"]) test(`${renderer} gene context menu closes when clicking outside the plot or menu`, async ({ page }) => {
  await page.evaluate(async (renderer) => {
    if (renderer === "webgpu") Object.defineProperty(navigator, "gpu", { configurable: true, value: undefined });
    chart.config({ plot: { renderer, transitionDuration: 0 } }); await chart.whenReady();
  }, renderer);
  const gene = await page.evaluate(() => chart.screenBounds({ genes: ["a0"] }));
  const x = (gene.left + gene.right) / 2, y = (gene.top + gene.bottom) / 2;
  const menu = page.locator("div.tooltip"), input = menu.locator("#gene-label-input");
  await page.mouse.click(x, y, { button: "right" });
  await expect(input).toBeVisible();
  await page.mouse.click(1550, 900);
  await expect(menu).toHaveAttribute("aria-hidden", "true");
  await page.mouse.click(x, y, { button: "right" });
  await expect(input).toBeVisible();
  await input.click(); await expect(input).toBeVisible();
  await page.mouse.click(1450, 800);
  await expect(menu).toHaveAttribute("aria-hidden", "true");
  await page.mouse.click(x, y, { button: "right" });
  await expect(input).toBeVisible(); await page.keyboard.press("Escape");
  await expect(menu).toHaveAttribute("aria-hidden", "true");
});

for (const renderer of ["svg", "canvas", "webgpu"]) test(`${renderer} first gene menu remains open across pointer leave and font redraw`, async ({ page }) => {
  await page.evaluate(async (renderer) => {
    if (renderer === "webgpu") Object.defineProperty(navigator, "gpu", { configurable: true, value: undefined });
    chart.config({ plot: { renderer, transitionDuration: 0 } }); await chart.whenReady();
  }, renderer);
  const gene = await page.evaluate(() => chart.screenBounds({ genes: ["a0"] }));
  await page.mouse.click((gene.left + gene.right) / 2, (gene.top + gene.bottom) / 2, { button: "right" });
  const menu = page.locator("#plot div.tooltip"), field = menu.locator("#gene-label-input");
  await expect(field).toBeVisible();
  await page.mouse.move(1400, 750); await page.waitForTimeout(650);
  await expect(field).toBeVisible();
  await page.evaluate(() => document.fonts.dispatchEvent(new Event("loadingdone")));
  await expect(field).toBeVisible();
  await page.mouse.click(1550, 900); await expect(menu).toHaveAttribute("aria-hidden", "true");
});

test("gene menu anchors displayed edges and supports undo", async ({ page }) => {
  await page.evaluate(async () => {
    const next = structuredClone(input);
    next.clusters[1].loci[0].genes[0].start = 1000;
    next.clusters[1].loci[0].genes[0].end = 1800;
    next.clusters[1].loci[0].genes[0].strand = -1;
    chart.data(next); await chart.whenReady(); chart.clearHistory();
  });
  const bounds = () => page.evaluate(() => ["a0", "b0"].map((uid) => chart.screenBounds({ genes: [uid] })));
  const before = await bounds(), gene = before[0];
  await page.mouse.click((gene.left + gene.right) / 2, (gene.top + gene.bottom) / 2, { button: "right" });
  const menu = page.locator("#plot div.tooltip");
  const anchors = menu.getByRole("group", { name: "Anchor on gene" });
  await expect(anchors.getByRole("button", { name: "Left" })).toBeVisible();
  await expect(anchors.getByRole("button", { name: "Centre" })).toBeVisible();
  const alignment = await anchors.evaluate((group) => {
    const label = group.querySelector("span").getBoundingClientRect();
    const buttons = [...group.querySelectorAll("button")].map((button) => button.getBoundingClientRect());
    return { labelY: label.top + label.height / 2, buttonY: buttons[0].top + buttons[0].height / 2,
      gap: buttons[1].left - buttons[0].right,
      clipped: [...group.querySelectorAll("button")].some((button) => button.scrollWidth > button.clientWidth) };
  });
  expect(alignment.labelY).toBeCloseTo(alignment.buttonY, 0);
  expect(alignment.gap).toBeLessThanOrEqual(0);
  expect(alignment.clipped).toBe(false);
  await page.setViewportSize({ width: 280, height: 950 });
  await expect.poll(() => anchors.evaluate((group) => [...group.querySelectorAll("button")].every((button) => button.scrollWidth <= button.clientWidth && button.getBoundingClientRect().right <= group.getBoundingClientRect().right + 1))).toBe(true);
  await page.setViewportSize({ width: 1600, height: 950 });
  await anchors.getByRole("button", { name: "Right" }).click();
  await expect.poll(async () => { const [a, b] = await bounds(); return Math.abs(a.right - b.right); }).toBeLessThan(1);
  await page.evaluate(() => chart.undo());
  await expect.poll(async () => Math.abs((await bounds())[1].left - before[1].left)).toBeLessThan(1);
});

test("gene menu orders domains by coding position and preserves their edit targets", async ({ page }) => {
  await page.evaluate(async () => {
    const next = structuredClone(input), gene = next.clusters[0].loci[0].genes[0];
    gene.strand = -1;
    gene.domains = [{ name: "Later", start: 900, end: 1100 }, { name: "Earlier", start: 100, end: 300 }, { name: "Middle", start: 400, end: 600 }];
    chart.data(next); await chart.whenReady();
  });
  const gene = await page.evaluate(() => chart.screenBounds({ genes: ["a0"] }));
  await page.mouse.click((gene.left + gene.right) / 2, (gene.top + gene.bottom) / 2, { button: "right" });
  const menu = page.locator("#plot div.tooltip"), titles = menu.locator(".cm-domain-title");
  await expect(titles).toHaveText(["Earlier", "Middle", "Later"]);
  await menu.getByRole("button", { name: "Hide Earlier" }).click();
  await expect.poll(() => page.evaluate(() => chart.data().clusters[0].loci[0].genes[0].domains.map((domain) => Boolean(domain.hidden)))).toEqual([false, true, false]);
  await menu.getByText("Earlier", { exact: true }).click();
  const end = menu.getByRole("spinbutton", { name: "End for Earlier" }); await end.fill("1300"); await end.press("Tab");
  const start = menu.getByRole("spinbutton", { name: "Start for Earlier" }); await start.fill("1200"); await start.press("Tab");
  await expect(titles).toHaveText(["Middle", "Later", "Earlier"]);
  await expect.poll(() => page.evaluate(() => chart.data().clusters[0].loci[0].genes[0].domains[1].start)).toBe(1200);
});

test("domain offsets and metadata are editable in the table and gene menu", async ({ page }) => {
  await page.evaluate(async () => {
    const next = structuredClone(input);
    next.clusters[0].loci[0].genes[0].domains = [{ name: "Test domain", accession: "PF00001", start: 100, end: 500 }];
    next.clusters[1].loci[0].genes[0].domains = [{ name: "Test domain", accession: "PF00001", start: 100, end: 500 }];
    chart.data(next); await chart.whenReady(); await import("/dist/editor-data-panel.mjs");
    const panel = document.createElement("clinker-data-panel"); panel.chart = chart; document.body.append(panel);
  });
  const panel = page.locator("clinker-data-panel"); await panel.locator('[data-kind-picker] button[value="domains"]').click();
  const table = panel.getByRole("region", { name: "Domains" });
  const startLabel = "Start offset for Test domain in a0";
  await table.locator("clinker-editable-field").filter({ has: page.getByRole("button", { name: `Edit ${startLabel}` }) }).hover();
  await table.getByRole("button", { name: `Edit ${startLabel}` }).click();
  const start = table.getByRole("spinbutton", { name: startLabel }); await start.fill("150"); await start.press("Enter");
  await expect.poll(() => page.evaluate(() => chart.data().clusters[0].loci[0].genes[0].domains[0].start)).toBe(150);
  const gene = await page.evaluate(() => chart.screenBounds({ genes: ["a0"] }));
  await page.mouse.click((gene.left + gene.right) / 2, (gene.top + gene.bottom) / 2, { button: "right" });
  const menu = page.locator("#plot div.tooltip");
  const swatch = menu.locator(".cm-domain-swatch");
  await expect(swatch).toBeVisible();
  const card = menu.locator(".cm-gene-domain-card");
  await card.getByRole("button", { name: "Hide Test domain" }).click();
  await expect(card.getByRole("button", { name: "Show Test domain" })).toBeVisible();
  await expect(card.locator("details")).not.toHaveAttribute("open", "");
  await expect.poll(() => page.evaluate(() => chart.data().clusters.slice(0, 2).map((cluster) => Boolean(cluster.loci[0].genes[0].domains[0].hidden)))).toEqual([true, false]);
  await card.getByRole("button", { name: "Show Test domain" }).click();
  await expect.poll(() => page.evaluate(() => chart.data().clusters[0].loci[0].genes[0].domains[0].hidden)).toBe(false);
  const alignment = await menu.locator(".cm-gene-property").evaluateAll((rows) => rows.map((row) => ({ right: row.getBoundingClientRect().right, value: row.lastElementChild.getBoundingClientRect().right })));
  for (const row of alignment) expect(Math.abs(row.right - row.value)).toBeLessThan(1);
  await menu.getByText("Test domain · PF00001").click();
  await menu.getByLabel("Colour for Test domain").fill("#123456");
  await expect(swatch).toHaveCSS("background-color", "rgb(18, 52, 86)");
  const end = menu.getByRole("spinbutton", { name: "End for Test domain" }); await end.fill("600"); await end.press("Tab");
  await expect.poll(() => page.evaluate(() => chart.data().clusters[0].loci[0].genes[0].domains[0].end)).toBe(600);
  await expect(end).toBeVisible();
  const name = menu.getByRole("textbox", { name: "Name for Test domain" }); await name.fill("Updated domain"); await name.press("Tab");
  await expect.poll(() => page.evaluate(() => chart.data().clusters[0].loci[0].genes[0].domains[0].name)).toBe("Updated domain");
  await expect(menu.getByText("Updated domain · PF00001")).toBeVisible();
  const popupStart = menu.getByRole("spinbutton", { name: "Start for Test domain" }); await popupStart.fill("700"); await popupStart.press("Tab");
  await expect(menu.getByRole("alert")).not.toBeEmpty();
  expect(await page.evaluate(() => chart.data().clusters[0].loci[0].genes[0].domains[0].start)).toBe(150);
  await page.evaluate(() => chart.undo());
  expect(await page.evaluate(() => chart.data().clusters[0].loci[0].genes[0].domains[0].name)).toBe("Test domain");
});

test("mixed domain colours fit within the grouped data row", async ({ page }) => {
  await page.evaluate(async () => {
    const next = structuredClone(input);
    next.clusters[0].loci[0].genes[0].domains = [{ name: "Shared domain", accession: "PF00001", start: 100, end: 500 }];
    next.clusters[1].loci[0].genes[0].domains = [{ name: "Shared domain", accession: "PF00001", start: 200, end: 600 }];
    chart.data(next); await import("/dist/editor-data-panel.mjs");
    const panel = document.createElement("clinker-data-panel"); panel.chart = chart; document.body.append(panel);
  });
  const panel = page.locator("clinker-data-panel"); await panel.locator('[data-kind-picker] button[value="domains"]').click();
  await page.evaluate(() => chart.patch([{ type: "domains.update", geneId: "a0", index: 0, changes: { colour: "#ff00cc" } }]));
  const row = panel.locator(".cm-domain-branch").filter({ hasText: "Shared domain" });
  const colour = row.getByLabel("Colour for Shared domain"), mixed = row.getByText("Mixed");
  await expect(mixed).toBeVisible(); await expect(colour).toHaveValue("#ff00cc");
  const [rowBox, inputBox, mixedBox] = await Promise.all([row.boundingBox(), colour.boundingBox(), mixed.boundingBox()]);
  expect(inputBox.y).toBeGreaterThanOrEqual(rowBox.y); expect(inputBox.y + inputBox.height).toBeLessThanOrEqual(rowBox.y + rowBox.height);
  expect(mixedBox.y).toBeGreaterThanOrEqual(rowBox.y); expect(mixedBox.y + mixedBox.height).toBeLessThanOrEqual(rowBox.y + rowBox.height);
  expect(inputBox.x + inputBox.width).toBeLessThanOrEqual(mixedBox.x);
  await colour.fill("#123456");
  await expect(row.getByText("Mixed")).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => chart.data().clusters.slice(0, 2).map((cluster) => cluster.loci[0].genes[0].domains[0].colour))).toEqual(["#123456", "#123456"]);
});

test("real-domain demo shows imported Pfam domains and similarity links", async ({ page }) => {
  await page.goto(new URL("/demo/?fixture=real-domains&test=1&renderer=svg", server.url).href);
  await expect.poll(() => page.evaluate(() => window.__demoChart?.data()?.clusters?.length)).toBe(4);
  const data = await page.evaluate(async () => { await window.__demoChart.whenReady(); return window.__demoChart.data(); });
  expect(data.clusters.flatMap((cluster) => cluster.loci.flatMap((locus) => locus.genes.flatMap((gene) => gene.domains || [])))).toHaveLength(177);
  await expect(page.locator("polygon.geneDomain")).toHaveCount(177);
  await expect(page.locator("path.geneLink").first()).toBeVisible();
  await expect(page.locator(".legend-heading").filter({ hasText: "Domains" })).toBeVisible();
  await expect(page.locator(".legend-label").filter({ hasText: "Condensation" })).toHaveCount(2);
  const legendAlignment = await page.evaluate(() => {
    const legend = document.querySelector("g.legend");
    const headings = [...legend.querySelectorAll(".legend-heading")].map((node) => node.getBoundingClientRect());
    const entries = [...legend.querySelectorAll("g.element")];
    const group = entries.find((node) => node.querySelector(".legend-label").textContent.startsWith("Group"));
    const domain = entries.find((node) => node.querySelector(".legend-label").textContent.includes("PF"));
    const item = (node) => ({ symbol: node.querySelector(".legend-symbol").getBoundingClientRect(),
      label: node.querySelector(".legend-label").getBoundingClientRect(),
      stroke: node.querySelector(".legend-symbol").getAttribute("stroke"),
      width: node.querySelector(".legend-symbol").getAttribute("stroke-width"),
      points: node.querySelector(".legend-symbol").getAttribute("points").trim().split(/[ ,]+/).length });
    return { headings, group: item(group), domain: item(domain) };
  });
  expect(legendAlignment.group.points).toBe(14); expect(legendAlignment.domain.points).toBe(8);
  expect(legendAlignment.group.stroke).toBe("#000000"); expect(legendAlignment.domain.stroke).toBe("#000000");
  expect(legendAlignment.group.width).toBe("1"); expect(legendAlignment.domain.width).toBe("1");
  expect(legendAlignment.group.symbol.left).toBeCloseTo(legendAlignment.domain.symbol.left, 0);
  expect(legendAlignment.group.label.left).toBeCloseTo(legendAlignment.domain.label.left, 0);
  expect(legendAlignment.group.symbol.left).toBeCloseTo(legendAlignment.headings[0].left, 0);
  await page.locator("#btn-editor").click();
  const panel = page.locator("clinker-data-panel"); await panel.locator('[data-kind-picker] button[value="domains"]').click();
  const table = panel.getByRole("region", { name: "Domains" });
  await panel.locator("[data-filter] input").fill("PF00668.23");
  await expect(table.locator(".cm-domain-branch").filter({ hasText: "Condensation" })).toBeVisible();
  await expect(table.getByText("PF00668.23").first()).toBeVisible();
});

test("domain appearance controls update the real-domain plot", async ({ page }) => {
  await page.goto(new URL("/demo/?fixture=real-domains&test=1&renderer=svg", server.url).href);
  await expect.poll(() => page.evaluate(() => window.__demoChart?.data()?.clusters?.length)).toBe(4);
  await page.evaluate(() => window.__demoChart.whenReady());
  expect(await page.evaluate(() => window.__demoChart.config().gene.domains.style)).toBe("inset");
  await page.evaluate(() => window.__demoChart.config({ gene: { domains: { style: "overlay", height: 1.4 } } }));
  const mark = page.locator("polygon.geneDomain").first();
  const overlayHeight = await mark.evaluate((node) => node.getBBox().height);
  await page.locator("#btn-editor").click();
  await page.getByRole("tab", { name: "Appearance" }).click();
  const panel = page.locator("clinker-appearance-panel");
  const domainToggleWidths = await Promise.all(["Domain style", "Gene fill with domains"].map((name) => panel.getByRole("group", { name }).boundingBox()));
  expect(Math.abs(domainToggleWidths[0].width - domainToggleWidths[1].width)).toBeLessThan(1);
  for (const name of ["Domain style", "Gene fill with domains"]) {
    await expect.poll(() => panel.getByRole("group", { name }).getByRole("button").evaluateAll((buttons) => buttons.every((button) => button.scrollWidth <= button.clientWidth))).toBe(true);
  }
  await panel.getByRole("group", { name: "Domain style" }).getByRole("button", { name: "Inset" }).click();
  await panel.locator('[data-config="gene.domains.height"]').fill("0.5");
  await panel.locator('[data-config="gene.domains.height"]').press("Tab");
  await expect.poll(() => mark.evaluate((node) => node.getBBox().height)).toBeLessThan(overlayHeight);
  await panel.getByRole("group", { name: "Gene fill with domains" }).getByRole("button", { name: "Neutral" }).click();
  await expect.poll(() => mark.evaluate((node) => node.closest("g.gene").querySelector("polygon.genePolygon").getAttribute("fill"))).toBe("#eeeeee");
  await panel.locator('[data-config="gene.domains.borderWidth"]').fill("2");
  await panel.locator('[data-config="gene.domains.borderWidth"]').press("Tab");
  await expect(mark).toHaveAttribute("stroke-width", "2");
});

test("identity scale endpoints can independently use data or custom values", async ({ page }) => {
  await page.evaluate(async () => {
    await import("/dist/editor-appearance-panel.mjs");
    const panel = document.createElement("clinker-appearance-panel");
    panel.chart = chart; panel.section = "scale-bars"; document.body.append(panel);
  });
  const panel = page.locator("clinker-appearance-panel");
  const minimum = panel.getByRole("spinbutton", { name: "Minimum identity" });
  const maximum = panel.getByRole("spinbutton", { name: "Maximum identity" });
  const minMode = panel.locator('[data-config-path="colourBar.domain.minMode"]');
  const maxMode = panel.locator('[data-config-path="colourBar.domain.maxMode"]');
  await minMode.getByRole("button", { name: "Data" }).click();
  await expect(minimum).toBeHidden(); await expect(maximum).toBeVisible();
  await maxMode.getByRole("button", { name: "Data" }).click();
  await minMode.getByRole("button", { name: "Custom" }).click();
  await expect(minimum).toBeVisible(); await expect(maximum).toBeHidden();
  await minimum.fill("0.2"); await minimum.press("Tab");
  expect(await page.evaluate(() => chart.config().colourBar.domain)).toMatchObject({ minMode: "fixed", maxMode: "data", min: 0.2 });
});

test("public anchoring validates and records edge alignment", async ({ page }) => {
  const result = await page.evaluate(async () => {
    await chart.whenReady();
    const initial = chart.state();
    let invalid = false;
    try { chart.anchorGene("unknown"); } catch { invalid = true; }
    const unchanged = JSON.stringify(initial) === JSON.stringify(chart.state());
    const report = chart.anchorGene("a0", { position: "right", flipMismatchedLoci: true });
    await chart.whenIdle();
    const anchored = chart.state(); chart.undo(); const undone = chart.state(); chart.redo();
    return { invalid, unchanged, report, anchored, undone, redone: chart.state() };
  });
  expect(result.invalid && result.unchanged).toBeTruthy();
  expect(result.report.changes.map((change) => change.clusterId)).toEqual(["b", "c"]);
  expect(result.undone.clusterOffsets).toEqual([]);
  expect(result.redone.clusterOffsets).toEqual(result.anchored.clusterOffsets);
});

test("domain source filters preserve individual visibility and SVG metadata", async ({ page }) => {
  await page.evaluate(async () => {
    const data = await (await fetch("/fixtures/domains-example.json")).json();
    const domains = data.clusters[0].loci[0].genes[0].domains;
    domains[0].source = "Pfam"; domains[1].source = "antiSMASH"; domains[1].hidden = true;
    chart.config({ plot: { renderer: "svg" }, gene: { domains: { geneFill: "neutral" } } }); chart.data(data);
    await import("/dist/editor-data-panel.mjs"); const panel = document.createElement("clinker-data-panel"); panel.chart = chart; document.body.append(panel);
  });
  const panel = page.locator("clinker-data-panel");
  await panel.locator('[data-kind-picker] button[value="domains"]').click();
  const source = panel.getByRole("checkbox", { name: "Show Pfam domains" }); await expect(source).toBeChecked();
  expect(await page.evaluate(() => chart.exportSvg())).toContain("Pfam");
  await source.uncheck();
  expect(await page.evaluate(() => chart.config().gene.domains.hiddenSources)).toEqual(["Pfam"]);
  await page.evaluate(async () => { const project = chart.exportProject(); chart.loadProject(project); await chart.whenReady(); });
  await expect(source).not.toBeChecked();
  expect(await page.evaluate(() => chart.data().clusters[0].loci[0].genes[0].domains[0].source)).toBe("Pfam");
  expect(await page.evaluate(() => chart.exportSvg())).not.toContain("Example domain A · Pfam");
  await source.check();
  expect(await page.evaluate(() => chart.data().clusters[0].loci[0].genes[0].domains[1].hidden)).toBe(true);
  expect(await page.evaluate(() => chart.exportSvg())).toContain("Pfam");
});

test("programmatic positioning validates batches and supports undo", async ({ page }) => {
  const result = await page.evaluate(() => {
    const initial = chart.state(); let rejected = false;
    try { chart.flipLoci(["locus-a", "missing"]); } catch { rejected = true; }
    const unchanged = JSON.stringify(initial) === JSON.stringify(chart.state());
    chart.setOffsets({ clusters: [["a", 50]], loci: [["locus-b", 25]] });
    const edited = chart.state(); chart.undo(); const undone = chart.state();
    return { rejected, unchanged, edited, undone };
  });
  expect(result.rejected && result.unchanged).toBeTruthy();
  expect(result.edited.clusterOffsets).toContainEqual(["a", 50]);
  expect(result.edited.locusOffsets).toContainEqual(["locus-b", 25]);
  expect(result.undone.clusterOffsets).toEqual([]);
});

test("precise trim accepts displayed gene bounds and rejects invalid pairs", async ({ page }) => {
  const result = await page.evaluate(() => {
    const before = chart.state(); let rejected = false;
    try { chart.trimLocusToGenes("locus-a", { left: "a2", right: "a0" }); } catch { rejected = true; }
    const unchanged = JSON.stringify(before) === JSON.stringify(chart.state());
    chart.trimLocusToGenes("locus-a", { left: "a1", right: "a2" });
    const trimmed = chart.state(); chart.undo();
    return { rejected, unchanged, trimmed, restored: chart.state() };
  });
  expect(result.rejected && result.unchanged).toBeTruthy();
  expect(result.trimmed.loci.find(([id]) => id === "locus-a")[1]).toMatchObject({ trimLeft: "a1", trimRight: "a2" });
  expect(result.restored.loci).toEqual([]);
});

for (const renderer of ["svg", "canvas", "webgpu"]) test(`${renderer}: idle follows committed flips and project round trips`, async ({ page }) => {
  const result = await page.evaluate(async (renderer) => {
    if (renderer === "webgpu") Object.defineProperty(navigator, "gpu", { configurable: true, value: undefined });
    chart.config({ plot: { renderer, transitionDuration: 80 } }); await chart.whenReady();
    chart.flipLoci(["locus-a"]); await chart.whenIdle();
    const project = chart.exportProject(), flipped = chart.state();
    chart.loadProject(project); await chart.whenReady(); await chart.whenIdle();
    return { flipped, loaded: chart.state(), status: chart.rendererStatus(), svg: chart.exportSvg() };
  }, renderer);
  expect(result.loaded.loci).toEqual(result.flipped.loci);
  expect(["active", "fallback"]).toContain(result.status.state);
  expect(result.svg).toContain("<svg");
});

test("cluster order respects tree constraints without partially editing", async ({ page }) => {
  const result = await page.evaluate(() => {
    const before = chart.state(); let rejected = false;
    try { chart.reorderClusters(["a", "c", "b"]); } catch { rejected = true; }
    const unchanged = JSON.stringify(before) === JSON.stringify(chart.state());
    chart.reorderClusters(["b", "a", "c"]); const reordered = chart.state(); chart.undo();
    return { rejected, unchanged, reordered, restored: chart.state() };
  });
  expect(result.rejected && result.unchanged).toBeTruthy();
  expect(result.reordered.clusterOrder).toEqual(["b", "a", "c"]);
  expect(result.restored.clusterOrder).toEqual(["a", "b", "c"]);
});

test("idle rejects if the chart is destroyed during a pending edit", async ({ page }) => {
  const outcome = await page.evaluate(async () => {
    await chart.whenReady(); chart.config({ plot: { transitionDuration: 200 } });
    chart.flipLoci(["locus-a"]); const pending = chart.whenIdle(); chart.destroy();
    try { await pending; return "resolved"; } catch (error) { return error.name; }
  });
  expect(outcome).toBe("AbortError");
});

test("domain fill modes respond consistently to domain and source visibility", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { ClusterMap } = await import("/dist/clustermap.mjs");
    const defaults = ClusterMap().config().gene.domains;
    const data = structuredClone(input);
    data.clusters[0].loci[0].genes[0].domains = [{ name: "Domain", source: "Pfam", start: 100, end: 500 }];
    chart.config({ plot: { renderer: "svg" }, gene: { domains: { show: true, geneFill: "neutral", hiddenSources: [] } } });
    chart.data(data);
    const fills = () => {
      const xml = new DOMParser().parseFromString(chart.exportSvg(), "image/svg+xml");
      return [...xml.querySelectorAll("polygon.genePolygon")].map((node) => node.getAttribute("fill"));
    };
    const neutral = fills();
    chart.config({ gene: { domains: { hiddenSources: ["Pfam"] } } }); const hiddenSource = fills();
    const saved = chart.exportProject();
    chart.config({ gene: { domains: { geneFill: "mixed", hiddenSources: [] } } }); const mixed = fills();
    chart.config({ gene: { domains: { hiddenSources: ["Pfam"] } } }); const mixedHidden = fills();
    chart.config({ gene: { domains: { show: false, geneFill: "neutral" } } }); const off = fills();
    chart.loadProject(saved); const restored = fills();
    return { defaults: { show: defaults.show, geneFill: defaults.geneFill }, neutral, hiddenSource, mixed, mixedHidden, off, restored };
  });
  expect(result.defaults).toEqual({ show: false, geneFill: "neutral" });
  expect(result.neutral.every((fill) => fill === "#eeeeee")).toBeTruthy();
  expect(result.hiddenSource).toEqual(result.neutral);
  expect(result.mixed.filter((fill) => fill === "#eeeeee")).toHaveLength(1);
  expect(result.mixedHidden).toEqual(result.off);
  expect(result.restored).toEqual(result.neutral);
  await page.evaluate(async () => { await import("/dist/editor-appearance-panel.mjs"); const panel = document.createElement("clinker-appearance-panel"); panel.chart = chart; panel.section = "genes"; document.body.append(panel); });
  const choices = page.locator('clinker-appearance-panel clinker-view-switcher[data-config-path="gene.domains.geneFill"]');
  for (const label of ["Group", "Neutral", "Mixed"]) await expect(choices.getByRole("button", { name: label, exact: true })).toBeVisible();
  await choices.getByRole("button", { name: "Mixed", exact: true }).click();
  expect(await page.evaluate(() => chart.config().gene.domains.geneFill)).toBe("mixed");
});

test("gene menus stay above host panels and keep domain controls visible", async ({ page }) => {
  await page.evaluate(async () => {
    const data = structuredClone(input);
    data.clusters[0].loci[0].genes[0].domains = [{ name: "Very long domain name that must not push its controls outside the menu", accession: "PF00001.123456789", source: "An exceptionally long source annotation", start: 100, end: 500 }];
    chart.data(data); await chart.whenReady();
    document.querySelector("#plot").style.transform = "translateZ(0)";
  });
  const gene = await page.evaluate(() => chart.screenBounds({ genes: ["a0"] }));
  await page.mouse.click((gene.left + gene.right) / 2, (gene.top + gene.bottom) / 2, { button: "right" });
  const menu = page.locator("#plot div.tooltip"), card = menu.locator(".cm-gene-domain-card");
  await expect(card).toBeVisible();
  const layout = await card.evaluate((node) => {
    const list = node.parentElement, title = node.querySelector(".cm-domain-title"), swatch = node.querySelector(".cm-domain-swatch"), eye = node.querySelector(".cm-domain-visibility");
    const bounds = list.getBoundingClientRect(), swatchBox = swatch.getBoundingClientRect(), eyeBox = eye.getBoundingClientRect();
    return { clipped: title.scrollWidth > title.clientWidth, title: title.title, listScroll: list.scrollWidth - list.clientWidth,
      swatchVisible: swatchBox.right <= bounds.right && swatchBox.left >= bounds.left, eyeVisible: eyeBox.right <= bounds.right && eyeBox.left >= bounds.left };
  });
  expect(layout.clipped && layout.swatchVisible && layout.eyeVisible).toBeTruthy();
  expect(layout.listScroll).toBe(0); expect(layout.title).toContain("exceptionally long source");
  await page.evaluate(() => { const blocker = document.createElement("div"); blocker.style.cssText = "position:fixed;inset:0;z-index:9999;background:#000"; document.body.append(blocker); });
  const onTop = await menu.evaluate((node) => { const box = node.getBoundingClientRect(); return node.contains(document.elementFromPoint(box.left + 10, box.top + 10)); });
  expect(onTop).toBeTruthy();
  await card.getByRole("button", { name: /Hide Very long domain/ }).click();
  await expect(card.getByRole("button", { name: /Show Very long domain/ })).toBeVisible();
});

test("plot settings remain above a higher-stacked host panel", async ({ page }) => {
  await page.evaluate(() => { document.querySelector("#plot").style.transform = "translateZ(0)"; });
  const edit = page.getByRole("button", { name: "Edit plot", exact: true }); await edit.focus(); await edit.click();
  const menu = page.getByRole("dialog", { name: "Plot settings" }); await expect(menu).toBeVisible();
  await page.evaluate(() => { const blocker = document.createElement("div"); blocker.style.cssText = "position:fixed;inset:0;z-index:9999;background:#000"; document.body.append(blocker); });
  const onTop = await menu.evaluate((node) => { const box = node.getBoundingClientRect(); return node.contains(document.elementFromPoint(box.left + 10, box.top + 10)); });
  expect(onTop).toBeTruthy();
  await menu.getByRole("button", { name: "Close plot settings" }).click(); await expect(menu).toBeHidden();
});

test("domain group names update the legend and source labels are optional", async ({ page }) => {
  await page.evaluate(async () => {
    const data = structuredClone(input);
    data.clusters[0].loci[0].genes[0].domains = [{ name: "Old name", source: "Pfam", start: 100, end: 500 }];
    data.clusters[1].loci[0].genes[0].domains = [{ name: "Old name", source: "Pfam", start: 100, end: 500 }];
    data.clusters[2].loci[0].genes[0].domains = [{ name: "Old name", source: "Other", start: 100, end: 500 }];
    chart.config({ plot: { renderer: "svg" }, legend: { show: true, position: "bottom" }, gene: { domains: { show: true } } }); chart.data(data);
    await import("/dist/editor-data-panel.mjs"); await import("/dist/editor-appearance-panel.mjs");
    const panel = document.createElement("clinker-data-panel"); panel.chart = chart; document.body.append(panel);
  });
  const panel = page.locator("clinker-data-panel"); await panel.locator('[data-kind-picker] button[value="domains"]').click();
  const field = panel.locator("clinker-editable-field").filter({ has: page.getByRole("button", { name: "Edit Domain name for Old name (Pfam)" }) });
  const originalColour = await page.evaluate(() => [...document.querySelectorAll(".legend-label")].find((node) => node.textContent.includes("Old name · Pfam")).parentNode.querySelector(".legend-symbol").getAttribute("fill"));
  await field.hover(); await field.getByRole("button", { name: "Edit Domain name for Old name (Pfam)" }).click();
  const input = panel.getByRole("textbox", { name: "Domain name for Old name (Pfam)" }); await input.fill("New name"); await input.press("Enter");
  const state = await page.evaluate(() => ({ domains: chart.data().clusters.map((cluster) => cluster.loci[0].genes[0].domains[0]), labels: [...document.querySelectorAll(".legend-label")].map((node) => node.textContent), colour: [...document.querySelectorAll(".legend-label")].find((node) => node.textContent.includes("New name · Pfam")).parentNode.querySelector(".legend-symbol").getAttribute("fill") }));
  expect(state.domains.map((domain) => domain.name)).toEqual(["New name", "New name", "Old name"]);
  expect(state.colour).toBe(originalColour); expect(state.labels).toContain("New name · Pfam");
  await page.evaluate(() => chart.undo());
  expect(await page.evaluate(() => chart.data().clusters[0].loci[0].genes[0].domains[0].name)).toBe("Old name");
  await page.evaluate(() => chart.redo());
  await page.evaluate(() => { const panel = document.createElement("clinker-appearance-panel"); panel.chart = chart; panel.section = "legend"; document.body.append(panel); });
  const settings = page.locator("clinker-appearance-panel"); await settings.locator("[data-legend-tabs]").getByRole("button", { name: "Domains" }).click();
  await settings.getByRole("checkbox", { name: "Show domain source in legend" }).uncheck();
  const after = await page.evaluate(() => { const project = chart.exportProject(); const svg = chart.exportSvg(); chart.loadProject(project); return { svg, settings: chart.config().legend.domains.showSource, labels: [...document.querySelectorAll(".legend-label")].map((node) => node.textContent) }; });
  expect(after.settings).toBe(false); expect(after.labels).toContain("New name"); expect(after.labels).not.toContain("New name · Pfam");
  expect(after.svg).toContain(">New name</text>");
});


for (const renderer of ["svg", "canvas", "webgpu"]) test(`${renderer}: PNG export produces a bounded committed figure`, async ({ page }) => {
  const result = await page.evaluate(async (renderer) => {
    if (renderer === "webgpu") Object.defineProperty(navigator, "gpu", { configurable: true, value: undefined });
    chart.config({ plot: { renderer, transitionDuration: 100 }, gene: { domains: { show: false } } }); await chart.whenReady();
    chart.exportSvg = () => { throw new Error("unexpected SVG export"); };
    const inspect = async (blob) => {
      const bytes = new Uint8Array(await blob.arrayBuffer()), bitmap = await createImageBitmap(blob);
      const canvas = document.createElement("canvas"); canvas.width = bitmap.width; canvas.height = bitmap.height;
      const context = canvas.getContext("2d"); context.drawImage(bitmap, 0, 0); bitmap.close();
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
      let coloured = 0; for (let i = 0; i < pixels.length; i += 4) if (pixels[i] < 240 || pixels[i + 1] < 240 || pixels[i + 2] < 240) coloured++;
      return { type: blob.type, bytes: [...bytes.slice(0, 8)], size: blob.size, width: canvas.width, height: canvas.height, coloured };
    };
    const before = await inspect(await chart.exportPng({ maxWidth: 500, maxHeight: 350 }));
    chart.patch([{ type: "groups.update", ids: [0], changes: { colour: "#ff0000" } }]);
    const changedBlob = await chart.exportPng({ maxWidth: 500, maxHeight: 350 });
    const changed = await inspect(changedBlob);
    const enlarged = await inspect(await chart.exportPng({ scale: 2, maxWidth: 4000, maxHeight: 4000 }));
    let rejected = false; try { await chart.exportPng({ scale: 0 }); } catch (error) { rejected = error instanceof TypeError; }
    return { before, changed, enlarged, rejected };
  }, renderer);
  expect(result.before.type).toBe("image/png");
  expect(result.before.bytes).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  expect(result.before.width).toBeLessThanOrEqual(500); expect(result.before.height).toBeLessThanOrEqual(350);
  expect(result.before.coloured).toBeGreaterThan(100); expect(result.changed.size).not.toBe(result.before.size);
  expect(result.enlarged.width).toBeGreaterThan(result.before.width); expect(result.rejected).toBeTruthy();
});

for (const renderer of ["svg", "canvas", "webgpu"]) test(`${renderer}: viewport PNG captures the current rendered camera`, async ({ page }) => {
  const result = await page.evaluate(async (renderer) => {
    if (renderer === "webgpu") Object.defineProperty(navigator, "gpu", { configurable: true, value: undefined });
    chart.config({ plot: { renderer, transitionDuration: 0 }, gene: { domains: { show: false } } }); await chart.whenReady();
    // A viewport capture must not build the complete SVG export.
    chart.exportSvg = () => { throw new Error("unexpected full figure export"); };
    const inspect = async (blob) => {
      const bytes = new Uint8Array(await blob.arrayBuffer()), bitmap = await createImageBitmap(blob);
      const canvas = document.createElement("canvas"); canvas.width = bitmap.width; canvas.height = bitmap.height;
      const ctx = canvas.getContext("2d"); ctx.drawImage(bitmap, 0, 0); bitmap.close();
      const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let coloured = 0, hash = 0; for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i] < 240 || pixels[i + 1] < 240 || pixels[i + 2] < 240) coloured++;
        hash = (Math.imul(hash, 31) + pixels[i] + 3 * pixels[i + 1] + 7 * pixels[i + 2]) | 0;
      }
      return { type: blob.type, bytes: [...bytes.slice(0, 8)], width: canvas.width, height: canvas.height, coloured, hash };
    };
    chart.camera({ x: 220, y: 100, k: 1 }); const first = await inspect(await chart.exportViewportPng({ maxWidth: 500, maxHeight: 400 }));
    chart.focus({ genes: ["c1"] }); const moved = await inspect(await chart.exportViewportPng({ maxWidth: 500, maxHeight: 400 }));
    let rejected = false; try { await chart.exportViewportPng({ maxWidth: 0 }); } catch (error) { rejected = error instanceof TypeError; }
    return { first, moved, rejected, status: chart.rendererStatus() };
  }, renderer);
  expect(result.first.type).toBe("image/png"); expect(result.first.bytes).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  expect(result.first.width).toBe(500); expect(result.first.height).toBeLessThanOrEqual(400);
  expect(result.first.coloured).toBeGreaterThan(50); expect(result.moved.hash).not.toBe(result.first.hash);
  expect(result.rejected).toBeTruthy();
});

test("native WebGPU viewport PNG contains the rendered surface", async ({ page }) => {
  const result = await page.evaluate(async () => {
    chart.config({ plot: { renderer: "webgpu", transitionDuration: 0 } }); await chart.whenIdle();
    const status = chart.rendererStatus();
    if (status.state !== "active") return { status };
    chart.camera({ x: 220, y: 100, k: 1 });
    const blob = await chart.exportViewportPng({ maxWidth: 500 });
    const bitmap = await createImageBitmap(blob), canvas = document.createElement("canvas");
    canvas.width = bitmap.width; canvas.height = bitmap.height;
    const context = canvas.getContext("2d"); context.drawImage(bitmap, 0, 0); bitmap.close();
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    let coloured = 0; for (let i = 0; i < pixels.length; i += 4) if (pixels[i] < 220 || pixels[i + 1] < 220 || pixels[i + 2] < 220) coloured++;
    return { status, coloured };
  });
  test.skip(result.status.state !== "active", "Native WebGPU is unavailable in this browser");
  expect(result.coloured).toBeGreaterThan(50);
});

test("full PNG tiles stitch without seams or camera changes", async ({ page }) => {
  const result = await page.evaluate(async () => {
    await chart.whenReady();
    const data = structuredClone(input);
    data.clusters[0].loci[0].genes[0].domains = [{ name: "Example", accession: "PF00001", start: 100, end: 500 }];
    chart.config({ legend: { show: true, position: "bottom" }, gene: { domains: { show: true } } }); chart.data(data);
    chart.exportSvg = () => { throw new Error("unexpected SVG export"); };
    chart.camera({ x: -4000, y: -3000, k: 1 }); const before = JSON.stringify(chart.state());
    const read = async (blob) => {
      const bitmap = await createImageBitmap(blob), canvas = document.createElement("canvas"); canvas.width = bitmap.width; canvas.height = bitmap.height;
      const ctx = canvas.getContext("2d"); ctx.drawImage(bitmap, 0, 0); bitmap.close(); return { width: canvas.width, height: canvas.height, data: ctx.getImageData(0, 0, canvas.width, canvas.height).data };
    };
    const tiled = await read(await chart.exportPng({ tileSize: 64, maxWidth: 800, maxHeight: 800 }));
    const single = await read(await chart.exportPng({ tileSize: 1024, maxWidth: 800, maxHeight: 800 }));
    let different = 0, coloured = 0, outside = 0, maxDiff = 0, significant = 0, significantSeam = 0; const samples = []; for (let i = 0; i < tiled.data.length; i += 4) {
      if (tiled.data[i] !== single.data[i] || tiled.data[i + 1] !== single.data[i + 1] || tiled.data[i + 2] !== single.data[i + 2]) {
        different++; const x = (i / 4) % tiled.width, y = Math.floor(i / 4 / tiled.width); const distance = Math.min(x % 64, 64 - x % 64, y % 64, 64 - y % 64); if (distance > 3) outside++;
        const diff = Math.max(...[0, 1, 2].map((k) => Math.abs(tiled.data[i + k] - single.data[i + k]))); maxDiff = Math.max(maxDiff, diff); if (diff > 2) { significant++; if (distance <= 2) significantSeam++; if (samples.length < 15) samples.push([x, y, diff, distance]); }
      }
      if (tiled.data[i] < 240 || tiled.data[i + 1] < 240 || tiled.data[i + 2] < 240) coloured++;
    }
    let rejected = false; try { await chart.exportPng({ tileSize: 0 }); } catch (error) { rejected = error instanceof TypeError; }
    return { width: tiled.width, height: tiled.height, singleWidth: single.width, singleHeight: single.height, different, coloured, outside, maxDiff, significant, significantSeam, samples, rejected, unchanged: before === JSON.stringify(chart.state()) };
  });
  expect(result.width).toBe(result.singleWidth); expect(result.height).toBe(result.singleHeight);
  expect(result.coloured).toBeGreaterThan(100);
  expect(result.significantSeam, JSON.stringify(result)).toBe(0);
  expect(result.significant, JSON.stringify(result)).toBeLessThan(result.width * result.height * 0.0002);
  expect(result.rejected && result.unchanged).toBeTruthy();
});

for (const savedScale of [15, 30]) test(`project offsets survive repeated reloads at scale ${savedScale}`, async ({ page }) => {
  const result = await page.evaluate(async (savedScale) => {
    chart.config({ plot: { renderer: "svg", transitionDuration: 0, scaleFactor: savedScale } });
    chart.setOffsets({ loci: [["locus-b", 240]], clusters: [["c", 135]] });
    chart.anchorGene("a0", { position: "right" });
    chart.setOffsets({ clusters: [["c", 135]] });
    const positions = (map, node) => {
      const box = node.getBoundingClientRect(), gene = map.screenBounds({ genes: ["b0"] });
      return { left: gene.left - box.left, top: gene.top - box.top, right: gene.right - box.left, bottom: gene.bottom - box.top };
    };
    const reference = chart.state(), referenceBounds = chart.figureBounds(), referencePosition = positions(chart, document.querySelector("#plot"));
    let project = JSON.parse(JSON.stringify(chart.exportProject()));
    chart.config({ plot: { scaleFactor: savedScale === 15 ? 45 : 15 } });
    const cycles = [];
    for (let i = 0; i < 2; i++) {
      chart.loadProject(project); await chart.whenReady();
      cycles.push({ state: chart.state(), bounds: chart.figureBounds(), position: positions(chart, document.querySelector("#plot")) });
      project = JSON.parse(JSON.stringify(chart.exportProject()));
    }
    const host = document.createElement("div"); host.style.cssText = "width:1500px;height:850px"; document.body.append(host);
    const { ClusterMap } = await import("/dist/clustermap.mjs");
    const fresh = ClusterMap(); fresh.loadProject(project, { container: host }); await fresh.whenReady();
    const freshState = fresh.state(), freshBounds = fresh.figureBounds(), freshPosition = positions(fresh, host);
    fresh.config({ plot: { scaleFactor: savedScale * 2 } }); const changedScale = fresh.state(); fresh.destroy(); host.remove();
    return { reference, referenceBounds, referencePosition, cycles, freshState, freshBounds, freshPosition, changedScale };
  }, savedScale);
  const nearEntries = (actual, expected) => {
    expect(actual.map(([id]) => id)).toEqual(expected.map(([id]) => id));
    actual.forEach(([, value], index) => expect(value).toBeCloseTo(expected[index][1], 8));
  };
  const check = ({ state, bounds, position }) => {
    nearEntries(state.clusterOffsets, result.reference.clusterOffsets); nearEntries(state.locusOffsets, result.reference.locusOffsets);
    for (const key of ["minX", "maxX", "minY", "maxY"]) expect(bounds[key]).toBeCloseTo(result.referenceBounds[key], 7);
    for (const key of ["left", "top", "right", "bottom"]) expect(position[key]).toBeCloseTo(result.referencePosition[key], 7);
  };
  result.cycles.forEach(check); check({ state: result.freshState, bounds: result.freshBounds, position: result.freshPosition });
  nearEntries(result.changedScale.clusterOffsets, result.reference.clusterOffsets.map(([id, value]) => [id, value * 2]));
  nearEntries(result.changedScale.locusOffsets, result.reference.locusOffsets.map(([id, value]) => [id, value * 2]));
});

test("tree and node menus ladderize in both directions with undo and project reload", async ({ page }) => {
  const order = () => page.evaluate(() => chart.state().clusterOrder);
  const bounds = await page.evaluate(() => chart.screenBounds({ tree: true }));
  await page.mouse.move((bounds.left + bounds.right) / 2, (bounds.top + bounds.bottom) / 2);
  await page.getByRole("button", { name: "Edit tree", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Tree settings" });
  await dialog.getByRole("button", { name: "Small first" }).click();
  await expect.poll(order).toEqual(["c", "a", "b"]);
  await page.evaluate(() => chart.undo());
  expect(await order()).toEqual(["a", "b", "c"]);
  await page.evaluate(() => chart.redo());
  expect(await order()).toEqual(["c", "a", "b"]);
  await dialog.getByRole("button", { name: "Large first" }).click();
  await expect.poll(order).toEqual(["a", "b", "c"]);
  await page.keyboard.press("Escape");
  const root = await page.locator("circle.tree-node").first().boundingBox();
  await page.mouse.click(root.x + root.width / 2, root.y + root.height / 2, { button: "right" });
  const nodeMenu = page.getByRole("group", { name: "Tree node settings" });
  await nodeMenu.getByRole("button", { name: "Small first" }).click();
  await expect.poll(order).toEqual(["c", "a", "b"]);
  await page.evaluate(() => { const saved = chart.exportProject(); chart.loadProject(saved); });
  expect(await order()).toEqual(["c", "a", "b"]);
  await page.evaluate(() => chart.ladderizeTree({ direction: "descending" }));
  expect(await order()).toEqual(["a", "b", "c"]);
});

test("demo imports chart data without optional groups and preserves the figure on invalid input", async ({ page }) => {
  await page.goto(new URL("/demo/?test=1", server.url).href);
  await page.waitForFunction(() => window.__demoChart?.data());
  const data = await page.evaluate(() => {
    const data = structuredClone(window.__demoChart.exportProject().data);
    delete data.groups;
    return data;
  });
  await page.locator("#data-import-file").setInputFiles({ name: "valid.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(data)) });
  await expect(page.locator("#data-import-status")).toContainText("Loaded data valid.json");
  const before = await page.evaluate(() => window.__demoChart.data().clusters.length);
  await page.locator("#data-import-file").setInputFiles({ name: "invalid.json", mimeType: "application/json", buffer: Buffer.from('{"clusters":false}') });
  await expect(page.locator("#data-import-status")).toContainText("Could not load invalid.json");
  expect(await page.evaluate(() => window.__demoChart.data().clusters.length)).toBe(before);
});

for (const renderer of ["svg", "canvas", "webgpu"]) test(`${renderer}: configuration restores all rows after a collapsed-row preview`, async ({ page }) => {
  const result = await page.evaluate(async (renderer) => {
    if (renderer === "webgpu") Object.defineProperty(navigator, "gpu", { configurable: true, value: undefined });
    chart.config({ plot: { renderer, transitionDuration: 0 } }); await chart.whenReady();
    chart.previewTreePresentation([{ type: "tree.presentation.update", scope: "subtree", ids: ["pair"], changes: { rowsCollapsed: true } }]);
    const collapsed = chart.visibleData().clusters.map(({ uid }) => uid);
    chart.config({ legend: { show: false } }); await chart.whenIdle();
    const restored = chart.visibleData().clusters.map(({ uid }) => uid), actual = chart.figureBounds();
    const project = chart.exportProject(); chart.loadProject(project); await chart.whenIdle();
    return { collapsed, restored, actual, rebuilt: chart.figureBounds() };
  }, renderer);
  expect(result.collapsed.length).toBeLessThan(result.restored.length);
  expect(result.restored).toEqual(["a", "b", "c"]);
  expect(result.actual).toEqual(result.rebuilt);
});

test("late plot-control imports cannot reopen feature placement after chart remount", async ({ page }) => {
  let release, requested;
  const gate = new Promise((resolve) => { release = resolve; });
  const request = new Promise((resolve) => { requested = resolve; });
  await page.route("**/annotationOverlay.mjs*", async (route) => {
    requested(route.request().url());
    await gate;
    await route.continue();
  });
  try {
    await page.evaluate(() => chart.placeSequenceFeature(document.querySelector('.cm-plot-settings-toolbar [data-kind="plot"]')));
    const moduleUrl = await request;
    await page.evaluate(async () => {
      chart.destroy();
      chart.mount(document.querySelector("#plot"), input);
      await chart.whenReady();
    });
    release();
    await page.evaluate(async (url) => { await import(url); }, moduleUrl);
    await waitForPaint(page);
    await expect(page.locator(".cm-plot-settings-toolbar")).toHaveCount(1);
    await expect(page.locator(".cm-plot-edit-menu")).toHaveCount(0);
    const button = page.getByRole("button", { name: "Edit plot", exact: true });
    await button.focus(); await button.click();
    await expect(page.getByRole("dialog", { name: "Plot settings" })).toBeVisible();
    await page.evaluate(() => chart.destroy());
    await expect(page.locator(".cm-plot-settings-toolbar, .cm-annotation-ui, .cm-feature-move-handle")).toHaveCount(0);
  } finally { release(); }
});

test("annotation controls replay the first hover after a delayed import", async ({ page }) => {
  let release, requested;
  const gate = new Promise((resolve) => { release = resolve; });
  const request = new Promise((resolve) => { requested = resolve; });
  await page.route("**/annotationOverlay.mjs*", async (route) => {
    requested(route.request().url()); await gate; await route.continue();
  });
  try {
    await page.evaluate(() => {
      const data = chart.exportProject().data;
      data.annotationPanels = [{ uid: "heat", type: "heatmap", title: "Heat", columns: ["Value"], values: { a: [1], b: [2], c: [3] } }];
      chart.config({ annotations: { enabled: true } }); chart.data(data);
    });
    const moduleUrl = await request;
    await waitForPaint(page);
    const cell = await page.locator("g.annotationRow rect").first().boundingBox();
    await page.mouse.move(cell.x + cell.width / 2, cell.y + cell.height / 2);
    release();
    await page.evaluate(async (url) => { await import(url); }, moduleUrl);
    await waitForPaint(page);
    await expect(page.getByRole("button", { name: "Edit annotation panel Heat", exact: true })).toBeVisible();
  } finally { release(); }
});
