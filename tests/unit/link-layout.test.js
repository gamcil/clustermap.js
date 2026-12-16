import test from "node:test";
import assert from "node:assert/strict";

test("link endpoints project genes and biological spans through locus flips and trims", async () => {
  const { projectLinkEndpoint } = await import("../../src/links/layout.mjs");
  const locus = { source: { uid: "l", start: 0, end: 100, bio: { start: 1000, end: 1100 } },
    cluster: { uid: "c" }, x: 10, y: 30, track: { y: 5 }, state: { start: 0, end: 100, flipped: false } };
  const gene = { locus, visible: true, display: { start: 20, end: 30, strand: -1 } };
  const options = { genes: new Map([["g", gene]]), loci: new Map([["l", locus]]), scaleX: (x) => x };
  assert.deepEqual(projectLinkEndpoint({ uid: "g" }, options).anchors, [40, 30, 35]);
  const span = { kind: "span", locusId: "l", start: 1020, end: 1040 };
  assert.deepEqual(projectLinkEndpoint(span, options).anchors, [30, 50, 35]);
  locus.state.flipped = true;
  assert.deepEqual(projectLinkEndpoint(span, options).anchors, [90, 70, 35]);
  locus.state.start = 70;
  assert.equal(projectLinkEndpoint(span, options).visible, false);
  assert.equal(projectLinkEndpoint(span, { ...options, scaleGenes: false }), null);
});

test("link anchors retain endpoint orientation when ordered by row", async () => {
  const { orderLinkAnchors, getLinkLabelPosition } = await import("../../src/links/layout.mjs");
  const anchors = orderLinkAnchors([35, 45, 42], [25, 15, 12]);
  assert.deepEqual(anchors, [25, 15, 12, 35, 45, 42]);
  assert.deepEqual(getLinkLabelPosition(anchors, 0.5), { x: 30, y: 27 });
});

test("edge endpoints clear the arrow and padding without crossing in dense rows", async () => {
  const { orderLinkAnchors, offsetLinkRows, linkRowInset } = await import("../../src/links/layout.mjs");
  const config = { link: { anchor: "edge", padding: 3 }, gene: { shape: { bodyHeight: 12, tipHeight: 5 } } };
  const inset = linkRowInset(config);
  assert.equal(inset, 14);
  const anchors = orderLinkAnchors([30, 20, 80], [1, 9, 30]);
  assert.deepEqual(offsetLinkRows(anchors, inset), [1, 9, 44, 30, 20, 66]);
  assert.deepEqual(offsetLinkRows([1, 9, 30, 30, 20, 40], inset), [1, 9, 35, 30, 20, 35]);
  assert.equal(linkRowInset({ ...config, link: { anchor: "centre", padding: 3 } }), 0);
});

test("span endpoint interpolation follows the same end across a row swap", async () => {
  const { interpolateLinkAnchors } = await import("../../src/links/layout.mjs");
  const source = { query: { kind: "span", locusId: "a", start: 0, end: 10 },
    target: { kind: "span", locusId: "b", start: 0, end: 10 } };
  const previous = { loci: new Map([["a", { y: 0 }], ["b", { y: 20 }]]), genes: new Map() };
  const next = { loci: new Map([["a", { y: 20 }], ["b", { y: 0 }]]), genes: new Map() };
  assert.deepEqual(interpolateLinkAnchors(previous, { source, anchors: [1, 2, 0, 7, 8, 20] },
    next, { source, anchors: [7, 8, 0, 1, 2, 20] }, 0.5), [1, 2, 10, 7, 8, 10]);
});

test("locus previews include span links even when the locus has no genes", async () => {
  const { recordsForPreview } = await import("../../src/scene/preview.mjs");
  const locus = { source: { uid: "l" }, genes: [] };
  const scene = { loci: new Map([["l", locus]]), linksByGene: new Map(),
    linksByLocus: new Map([["l", [{ uid: "span" }]]]) };
  const records = recordsForPreview(scene, { type: "locus-offsets", locusOffsets: new Map([["l", 10]]) });
  assert.deepEqual([...records.links], ["span"]);
});

test("span link previews follow flips and hide spans clipped by trims", async () => {
  const { linkGeometryForPreview } = await import("../../src/scene/preview.mjs");
  const locus = (uid, y) => ({ source: { uid, start: 0, end: 100, bio: { start: 1000, end: 1100 } },
    cluster: { uid }, x: 10, y, worldStart: 10, worldEnd: 110, track: { y: 5 },
    state: { start: 0, end: 100, flipped: false } });
  const scene = { genes: new Map(), loci: new Map([["a", locus("a", 30)], ["b", locus("b", 80)]]) };
  const link = { source: { query: { kind: "span", locusId: "a", start: 1020, end: 1040 },
    target: { kind: "span", locusId: "b", start: 1030, end: 1050 }, orientation: -1, identity: 0.9 },
    allowed: true, visible: true, anchors: [30, 50, 35, 60, 40, 85] };
  const config = { plot: { scaleGenes: true }, link: { show: true, threshold: 0.5 } };
  const flip = { type: "locus-flip", axes: new Map([["a", 60]]), progress: 1 };
  assert.deepEqual(linkGeometryForPreview(scene, link, flip, config).anchors, [90, 70, 35, 60, 40, 85]);
  const edge = { ...config, link: { ...config.link, anchor: "edge", padding: 3 }, gene: { shape: { bodyHeight: 12, tipHeight: 5 } } };
  assert.deepEqual(linkGeometryForPreview(scene, link, flip, edge).anchors, [90, 70, 49, 60, 40, 71]);
  const target = scene.loci.get("b");
  scene.genes.set("g", { source: { uid: "g" }, locus: target, visible: true,
    display: { strand: 1 }, bounds: { minX: 40, maxX: 60 } });
  const mixed = { ...link, source: { ...link.source, target: { kind: "gene", geneId: "g" } } };
  assert.deepEqual(linkGeometryForPreview(scene, mixed, flip, config).anchors, [90, 70, 35, 60, 40, 85]);
  const trim = { type: "locus-trim", locusOffsets: new Map(), loci: new Map([["a", { worldStart: 40, worldEnd: 110 }]]) };
  assert.equal(linkGeometryForPreview(scene, link, trim, config).visible, false);
  assert.equal(linkGeometryForPreview(scene, link, flip, { ...config, plot: { scaleGenes: false } }).visible, false);
});

test("link layout produces paths for ribbons and lines", async () => {
  const { getLinkPath, sampleLinkGeometry, traceLinkPath } = await import("../../src/links/layout.mjs");
  const anchors = [10, 20, 5, 30, 40, 25];

  assert.equal(
    getLinkPath(anchors, { asLine: false, straight: true }),
    "M10,5L20,5L40,25L30,25L10,5Z"
  );
  assert.equal(
    getLinkPath(anchors, { asLine: false, straight: false }),
    "M20,5C20,15,40,15,40,25L30,25C30,15,10,15,10,5Z"
  );
  assert.equal(
    getLinkPath(anchors, { asLine: true, straight: true }),
    "M15,5L35,25"
  );
  assert.equal(
    getLinkPath(anchors, { asLine: true, straight: false }),
    "M15,5C15,15,35,15,35,25"
  );

  assert.deepEqual(
    sampleLinkGeometry(anchors, { asLine: false, straight: true }),
    { asLine: false, upper: [[20, 5], [40, 25]], lower: [[10, 5], [30, 25]], line: [] }
  );
  assert.deepEqual(
    sampleLinkGeometry(anchors, { asLine: true, straight: false, segments: 2 }).line,
    [[15, 5], [25, 15], [35, 25]]
  );

  const commands = [];
  traceLinkPath({
    moveTo: (...values) => commands.push(["M", ...values]),
    lineTo: (...values) => commands.push(["L", ...values]),
    bezierCurveTo: (...values) => commands.push(["C", ...values]),
    closePath: () => commands.push(["Z"]),
  }, anchors, { asLine: false, straight: true });
  assert.deepEqual(commands, [["M", 10, 5], ["L", 20, 5], ["L", 40, 25], ["L", 30, 25], ["L", 10, 5], ["Z"]]);
});
