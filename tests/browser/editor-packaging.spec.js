import { test, expect } from "@playwright/test";
import { startTestServer } from "../helpers/server.mjs";

let server;
test.beforeAll(async () => {
  server = await startTestServer('<!doctype html><style>#plot{position:relative;width:900px;height:400px}</style><div id="plot"></div>');
});
test.afterAll(() => server.close());

test("controls use a versioned host core for editing and factorised project reload", async ({ page }) => {
  const coreRequests = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/dist/clustermap.mjs") coreRequests.push(request.url());
  });
  await page.goto(server.url);
  const controls = await page.evaluate(async () => {
    window.controls = await import("/dist/editor-controls.mjs?v=host-build");
    return { exports: Object.keys(controls), registered: ["clinker-editor", "clinker-data-panel", "clinker-appearance-panel"]
      .every((name) => Boolean(customElements.get(name))) };
  });
  expect(controls).toEqual({ exports: ["mountPlotSelectionToolbar"], registered: true });
  expect(coreRequests).toEqual([]);
  await page.evaluate(async () => {
    const { ClusterMap, FactorisedMatches } = await import("/dist/clustermap.mjs?v=host-build");
    window.base = new FactorisedMatches({ genes: ["a", "b"], geneClusterRanks: new Uint32Array([0, 1]),
      setOffsets: new Uint32Array([0, 2]), setGenes: new Uint32Array([0, 1]),
      querySet: new Uint32Array([0]), targetSet: new Uint32Array([0]),
      identity: new Float32Array([1]), similarity: new Float32Array([1]) });
    const clusters = ["a", "b"].map((uid) => ({ uid, name: uid, loci: [{ uid: `l-${uid}`, start: 0, end: 100,
      genes: [{ uid, start: 10, end: 30, strand: 1 }] }] }));
    window.chart = ClusterMap().config({ plot: { transitionDuration: 0 }, legend: { show: false } });
    chart.mount(document.querySelector("#plot"), { clusters, links: base, groups: [] });
    window.editor = document.createElement("clinker-editor");
    editor.hidden = true; editor.chart = chart; document.body.append(editor);
    window.cleanupToolbar = controls.mountPlotSelectionToolbar(chart, document.querySelector("#plot"), { editor });
    chart.selection({ kind: "loci", ids: ["l-a"] });
  });
  const before = await page.evaluate(() => chart.state());
  await page.locator(".cm-plot-selection-toolbar").getByRole("button", { name: "Flip", exact: true }).click();
  const flipped = await page.evaluate(() => chart.state());
  expect(flipped).not.toEqual(before);
  expect(await page.evaluate(async () => {
    const saved = JSON.parse(await chart.exportProjectBlob({ base }).text());
    chart.loadProject(saved, { base });
    const restored = chart.state();
    const retained = chart.data().links.has([...base.values()][0].uid);
    return { state: restored, retained, baseMatches: saved.linkEdits.base === base.fingerprint,
      sameChart: editor.chart === chart, sameData: editor.value === chart.data() };
  })).toEqual({ state: flipped, retained: true, baseMatches: true, sameChart: true, sameData: true });
  await page.evaluate(() => {
    chart.flipLoci(["l-a"]);
    editor.open();
  });
  await page.locator("clinker-editor").getByRole("button", { name: "Undo", exact: true }).click();
  expect(await page.evaluate(() => chart.state())).toEqual(flipped);
  expect(coreRequests.map((url) => new URL(url).search)).toEqual(["?v=host-build"]);
  await page.evaluate(() => { cleanupToolbar(); chart.destroy(); editor.remove(); });
  await expect(page.locator(".cm-plot-selection-toolbar")).toHaveCount(0);
});

test("legacy editor shares core exports and controls registration", async ({ page }) => {
  await page.goto(server.url);
  expect(await page.evaluate(async () => {
    const controls = await import("/dist/editor-controls.mjs");
    const registered = customElements.get("clinker-editor");
    const core = await import("/dist/clustermap.mjs");
    const editor = await import("/dist/editor.mjs");
    return { coreIdentity: Object.keys(core).every((key) => core[key] === editor[key]),
      toolbarIdentity: editor.mountPlotSelectionToolbar === controls.mountPlotSelectionToolbar,
      elementIdentity: customElements.get("clinker-editor") === registered };
  })).toEqual({ coreIdentity: true, toolbarIdentity: true, elementIdentity: true });
});
