import { startTestServer } from "../helpers/server.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";

test("edge links preserve gene endpoints, padding and figure export", async (t) => {
  const server = await startTestServer('<!doctype html><style>#plot{width:1200px;height:800px}</style><div id="plot"></div><script src="/node_modules/d3/dist/d3.min.js"></script>');
  t.after(server.close);
  const browser = await chromium.launch({ headless: true }); t.after(() => browser.close());
  const page = await browser.newPage(); await page.goto(server.url);
  const result = await page.evaluate(async () => {
    const { ClusterMap } = await import("/dist/clustermap.mjs");
    const data = await (await fetch("/fixtures/testing.json")).json();
    const chart = ClusterMap().config({ plot: { renderer: "canvas", transitionDuration: 0 }, link: { straight: true } });
    d3.select("#plot").datum(data).call(chart);
    const paths = () => [...new DOMParser().parseFromString(chart.exportSvg(), "image/svg+xml").querySelectorAll("path.geneLink")]
      .map((path) => path.getAttribute("d"));
    const before = paths();
    chart.config({ link: { anchor: "edge", padding: 4 } });
    const after = paths(), saved = chart.exportProject();
    chart.undo(); const undone = paths(); chart.redo(); const redone = paths();
    chart.loadProject(saved); const restored = paths();
    chart.destroy(); return { before, after, undone, redone, restored };
  });
  assert.ok(result.before.length > 0);
  assert.notDeepEqual(result.after, result.before);
  assert.deepEqual(result.undone, result.before);
  assert.deepEqual(result.redone, result.after);
  assert.deepEqual(result.restored, result.after);
});
