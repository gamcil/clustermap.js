import { startTestServer } from "../helpers/server.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";

test("SBOL features render and survive flips and project restoration", async (t) => {
  const server = await startTestServer('<!doctype html><style>#plot{width:1200px;height:800px}</style><div id="plot"></div><script src="/node_modules/d3/dist/d3.min.js"></script>');
  t.after(server.close);
  const browser = await chromium.launch({ headless: true }); t.after(() => browser.close());
  const page = await browser.newPage(); await page.goto(server.url);
  for (const renderer of ["canvas", "webgpu", "svg"]) {
    const result = await page.evaluate(async (renderer) => {
      if (renderer === "webgpu") Object.defineProperty(navigator, "gpu", { configurable: true, value: undefined });
      const { ClusterMap } = await import("/dist/clustermap.mjs");
      const data = await (await fetch("/fixtures/testing.json")).json();
      const locus = data.clusters[0].loci[0], start = locus.start;
      locus.features = [
        { uid: "promoter", role: "SO:0000167", start: start + 100, end: start + 100, strand: 1 },
        { uid: "terminator", role: "SO:0000141", start: start + 200, end: start + 210, strand: -1 },
        { uid: "operator", role: "SO:0000057", start: start + 350, end: start + 350, strand: 0 },
        { uid: "marker", role: "position_marker", start: start + 500, end: start + 500, strand: 0, name: "Example site", markerHeight: 28, markerSide: "below", markerLabelAnchor: "end", markerLabelAngle: -35 },
      ];
      const chart = ClusterMap().config({ plot: { renderer, transitionDuration: 0 } });
      d3.select("#plot").datum(data).call(chart);
      await chart.whenReady();
      const bitmap = () => [...document.querySelectorAll("#plot canvas.clusterMapCanvas, #plot canvas.clusterMapWebGpuOverlay")].map((canvas) => canvas.toDataURL());
      const withFeatures = bitmap();
      const paths = () => [...new DOMParser().parseFromString(chart.exportSvg(), "image/svg+xml").querySelectorAll("path.sbolFeature")]
        .map((path) => ({ role: path.getAttribute("data-role"), d: path.getAttribute("d") }));
      const before = paths(), saved = chart.exportProject();
      const markerLabel = new DOMParser().parseFromString(chart.exportSvg(), "image/svg+xml").querySelector("text.sbolFeatureLabel");
      const markerAttributes = [markerLabel?.getAttribute("text-anchor"), markerLabel?.getAttribute("dominant-baseline"), markerLabel?.getAttribute("transform")];
      const operatorTrack = new DOMParser().parseFromString(chart.exportSvg(), "image/svg+xml").querySelector("line.trackBar").getAttribute("stroke-dasharray");
      chart.config({ feature: { size: 2 } }); const larger = paths();
      chart.config({ feature: { size: 1 } });
      chart.flipLoci([locus.uid]); const flipped = paths();
      chart.loadProject(saved); const restored = paths(), source = chart.data().clusters[0].loci[0].features;
      const withoutFeatures = structuredClone(data); delete withoutFeatures.clusters[0].loci[0].features;
      chart.data(withoutFeatures); await chart.whenReady(); const blankBitmap = bitmap();
      chart.destroy(); return { before, flipped, restored, source, withFeatures, blankBitmap, operatorTrack, larger, markerLabel: markerLabel?.textContent, markerAttributes };
    }, renderer);
    assert.deepEqual(result.before.map((entry) => entry.role), ["promoter", "terminator", "operator", "position_marker"]);
    assert.equal(result.markerLabel, "Example site");
    assert.equal(result.markerAttributes[0], "end"); assert.equal(result.markerAttributes[1], "hanging"); assert.match(result.markerAttributes[2], /rotate\(-35 /);
    assert.notDeepEqual(result.flipped, result.before);
    assert.notDeepEqual(result.larger, result.before);
    assert.ok(result.operatorTrack.split(" ").map(Number).filter((n) => n > 0).length >= 3);
    assert.deepEqual(result.restored, result.before);
    assert.equal(result.source[0].role, "SO:0000167");
    if (renderer !== "svg") assert.notDeepEqual(result.withFeatures, result.blankBitmap, `${renderer} paints the features`);
  }
});
