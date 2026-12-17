import { startTestServer } from "../helpers/server.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";

test("gene domains render, flip, pack and survive project restoration", async (t) => {
  const server = await startTestServer('<!doctype html><style>#plot{width:1200px;height:800px}</style><div id="plot"></div><script src="/node_modules/d3/dist/d3.min.js"></script>');
  t.after(server.close);
  const browser = await chromium.launch({ headless: true }); t.after(() => browser.close());
  const page = await browser.newPage(); await page.goto(server.url);
  for (const renderer of ["svg", "canvas", "webgpu"]) {
    const result = await page.evaluate(async (renderer) => {
      if (renderer === "webgpu") Object.defineProperty(navigator, "gpu", { configurable: true, value: undefined });
      const { ClusterMap } = await import("/dist/clustermap.mjs");
      const data = await (await fetch("/fixtures/domains-example.json")).json();
      const locus = data.clusters[0].loci[0];
      const chart = ClusterMap().config({ plot: { renderer, transitionDuration: 0 }, gene: { domains: { show: true } } });
      d3.select("#plot").datum(data).call(chart); await chart.whenReady();
      const bitmap = () => [...document.querySelectorAll("#plot canvas.clusterMapCanvas, #plot canvas.clusterMapWebGpuOverlay")].map((canvas) => canvas.toDataURL());
      const paths = () => [...new DOMParser().parseFromString(chart.exportSvg(), "image/svg+xml").querySelectorAll("polygon.geneDomain")]
        .map((path) => ({ points: path.getAttribute("points"), fill: path.getAttribute("fill"), title: path.querySelector("title")?.textContent }));
      const before = paths(), withDomains = bitmap(), saved = chart.exportProject();
      const legend = () => [...new DOMParser().parseFromString(chart.exportSvg(), "image/svg+xml").querySelectorAll(".legend-heading, .legend-label")].map((node) => node.textContent);
      const domainLegend = legend();
      chart.flipLoci([locus.uid]); const flipped = paths();
      chart.config({ plot: { scaleGenes: false } }); const packed = paths();
      chart.loadProject(saved); const restored = paths();
      chart.config({ gene: { domains: { show: false } } }); const hidden = paths(), withoutDomains = bitmap(), hiddenLegend = legend();
      chart.destroy(); return { before, flipped, packed, restored, hidden, withDomains, withoutDomains, domainLegend, hiddenLegend };
    }, renderer);
    assert.ok(result.domainLegend.includes("Domains"));
    for (const name of ["Example domain A", "Example domain B", "Example domain C", "Example domain D"]) assert.equal(result.domainLegend.filter((text) => text.startsWith(name)).length, 1);
    assert.ok(!result.hiddenLegend.includes("Domains"));
    assert.equal(result.before.length, 6); assert.equal(result.before[0].title, "Example domain A");
    assert.notDeepEqual(result.flipped, result.before); assert.equal(result.packed.length, 6);
    assert.deepEqual(result.restored, result.before); assert.equal(result.hidden.length, 0);
    if (renderer !== "svg") assert.notDeepEqual(result.withDomains, result.withoutDomains, `${renderer} paints domains`);
  }
});
