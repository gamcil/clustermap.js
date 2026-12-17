import test from "node:test";
import assert from "node:assert/strict";
import { sbolFeatureGlyphs, sbolFeatureBounds } from "../../src/features/sbol.mjs";
import { normalizeChartData } from "../../src/data/normalize.mjs";
import { createLargeTestingData } from "../../fixtures/synthetic.mjs";

test("SBOL features map biological coordinates and reverse with the locus", () => {
  const locus = { source: { uid: "l", clusterUid: "c", bio: { start: 1000, end: 1100 }, features: [
    { uid: "p", role: "SO:0000167", start: 1020, end: 1020, strand: 1 },
    { uid: "t", role: "SO:0000141", start: 1080, end: 1080, strand: -1 },
  ] }, cluster: { uid: "c" }, state: { start: 0, end: 100, flipped: false },
    worldStart: 0, worldEnd: 200, x: 0, y: 0, track: { y: 11 } };
  const marks = sbolFeatureGlyphs(locus);
  assert.equal(marks[0].role, "promoter"); assert.deepEqual(marks[0].lines[0][0], [40, 11]);
  assert.equal(marks[1].role, "terminator"); assert.ok(sbolFeatureBounds(marks).maxX >= 165);
  const flipped = sbolFeatureGlyphs({ ...locus, state: { ...locus.state, flipped: true } });
  assert.equal(flipped[0].lines[0][0][0], 160);
  assert.ok(flipped[0].lines[0][2][0] < 160);
  const preview = { type: "locus-flip", axes: new Map([["l", 100]]), progress: 1 };
  assert.deepEqual(sbolFeatureGlyphs(locus, { preview })[0].lines, flipped[0].lines);
  const trimmed = sbolFeatureGlyphs({ ...locus, state: { ...locus.state, start: 30 } });
  assert.deepEqual(trimmed.map((mark) => mark.uid), ["t"]);
});

test("feature records validate roles, directions and IDs independently of genes", () => {
  const data = createLargeTestingData({ clusterCount: 2, genesPerCluster: 2 });
  const locus = data.clusters[0].loci[0];
  locus.features = [{ uid: "p", role: "SO:0000167", start: locus.start, end: locus.start, strand: 1 }];
  const normalized = normalizeChartData(data);
  assert.deepEqual(normalized.clusters[0].loci[0].features, locus.features);
  assert.equal(normalized.clusters[0].loci[0].genes.length, locus.genes.length);
  locus.features[0].role = "SO:1234567";
  assert.throws(() => normalizeChartData(data), /supported SBOL role/);
  locus.features[0].role = "SO:0000167"; locus.features[0].strand = 0;
  assert.throws(() => normalizeChartData(data), /requires a direction/);
});

test("position markers draw a vertical line and reserve space for their label", () => {
  const locus = { source: { uid: "l", start: 0, end: 100, features: [
    { uid: "m", role: "position_marker", start: 25, end: 25, strand: 0, name: "Example site" },
  ] }, state: { start: 0, end: 100, flipped: false }, worldStart: 0, worldEnd: 100, y: 0, track: { y: 11 } };
  const [mark] = sbolFeatureGlyphs(locus);
  assert.deepEqual(mark.lines, [[[25, 11], [25, 1]]]);
  assert.equal(mark.text.value, "Example site");
  assert.ok(sbolFeatureBounds([mark]).minY < mark.lines[0][1][1]);
});

test("feature size scales all glyphs and splits the backbone for operators", async () => {
  const { sbolTrackSegments } = await import("../../src/features/sbol.mjs");
  const locus = { source: { uid: "l", bio: { start: 0, end: 100 }, features: [
    { uid: "o", role: "SO:0000409", start: 50, end: 50, strand: 0 },
  ] }, state: { start: 0, end: 100, flipped: false }, worldStart: 0, worldEnd: 100,
  x: 0, y: 0, track: { y: 11 } };
  const config = { plot: { scaleGenes: true }, gene: { shape: { bodyHeight: 12, tipHeight: 5 } }, feature: { size: 1 } };
  assert.equal(sbolFeatureGlyphs(locus)[0].role, "binding_site");
  assert.deepEqual(sbolTrackSegments(locus, config, 0, 100), [[0, 45], [55, 100]]);
  config.feature.size = 2;
  assert.deepEqual(sbolTrackSegments(locus, config, 0, 100), [[0, 40], [60, 100]]);
  config.plot.scaleGenes = false;
  assert.deepEqual(sbolTrackSegments(locus, config, 0, 100), [[0, 100], [100, 100]]);
});

test("a type preview reserves a backbone segment without changing the source role", async () => {
  const { sbolTrackSegments } = await import("../../src/features/sbol.mjs");
  const locus = { source: { uid: "l", start: 0, end: 100, features: [{ uid: "f", role: "promoter", start: 50, end: 50, strand: 1 }] },
    state: { start: 0, end: 100, flipped: false }, worldStart: 0, worldEnd: 100, x: 0, y: 0, track: { y: 11 } };
  const config = { plot: { scaleGenes: true }, gene: { shape: { bodyHeight: 12, tipHeight: 5 } }, feature: { size: 1 } };
  const preview = { type: "feature-position", locusUid: "l", feature: { uid: "f", role: "operator" } };
  assert.equal(sbolTrackSegments(locus, config, 0, 100).length, sbolTrackSegments(locus, config, 0, 100, preview).length);
  assert.deepEqual(sbolTrackSegments(locus, config, 0, 100, preview), [[0, 45], [55, 100]]);
  assert.equal(locus.source.features[0].role, "promoter");
});

test("feature rows group by locus, retain collapse state, and expand matching searches", async () => {
  const { featureTreeRows } = await import("../../src/editor/components/data-panel/model.js");
  const loci = [{ cluster: { uid: "c", name: "Cluster" }, locus: { uid: "l", name: "Locus", features: [
    { uid: "a", role: "promoter", name: "Alpha" }, { uid: "b", role: "terminator", name: "Beta" },
  ] } }];
  const collapsed = new Set(["l"]);
  assert.deepEqual(featureTreeRows(loci, { collapsed }).rows.map((row) => row.type), ["feature-locus"]);
  const filtered = featureTreeRows(loci, { collapsed, filter: "beta" });
  assert.deepEqual(filtered.rows.map((row) => row.feature?.uid || row.type), ["feature-locus", "b"]);
  assert.equal(filtered.branches[0].open, true);
  assert.equal(collapsed.has("l"), true);
  assert.equal(featureTreeRows(loci, { filter: "cluster" }).rows.length, 3);
});

test("feature edits validate atomically and undo through chart history", async () => {
  const { createChartModel } = await import("../../src/chart/model.mjs");
  const data = normalizeChartData(createLargeTestingData({ clusterCount: 2, genesPerCluster: 2 }));
  const model = createChartModel(); model.install(model.prepare(data, null));
  const locus = data.clusters[0].loci[0], other = data.clusters[1].loci[0];
  const feature = { uid: "manual-p", role: "promoter", start: locus.start, end: locus.start, strand: 1 };
  const result = model.applyPatch([{ type: "features.set", locusId: locus.uid, features: [feature] }], null, {});
  assert.deepEqual(locus.features, [feature]);
  assert.throws(() => model.applyPatch([{ type: "features.set", locusId: other.uid, features: [feature] }], null, {}), /duplicate feature ID/);
  assert.deepEqual(locus.features, [feature]);
  model.applyPatch(result.history.undo, null, {}); assert.deepEqual(locus.features, []);
  model.applyPatch(result.history.redo, null, {}); assert.deepEqual(locus.features, [feature]);
});

test("sequence features move between source and target during locus transitions", async () => {
  const { interpolateSbolFeatures } = await import("../../src/features/sbol.mjs");
  const locus = { source: { uid: "l", start: 0, end: 100, features: [{ uid: "m", role: "position_marker", start: 20, end: 20, strand: 0, name: "site" }] },
    state: { start: 0, end: 100, flipped: false }, worldStart: 0, worldEnd: 100, y: 0, track: { y: 11 } };
  const target = { ...locus, state: { ...locus.state, flipped: true } };
  const [mid] = interpolateSbolFeatures(locus, target, 0.5);
  assert.equal(mid.lines[0][0][0], 50); assert.equal(mid.text.x, 50);
});
