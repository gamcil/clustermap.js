import test from "node:test";
import assert from "node:assert/strict";
import { geneDomainPolygons, domainColour, domainColourMap, domainGeneFill } from "../../src/genes/domains.mjs";
import { normalizeChartData } from "../../src/data/normalize.mjs";
import { createLargeTestingData } from "../../fixtures/synthetic.mjs";

function gene(strand = 1) {
  return { source: { bio: { start: 0, end: 100 }, domains: [{ accession: "PF00001", start: 10, end: 30 }] },
    display: { strand }, localPolygon: [0, 5, 80, 5, 80, 0, 100, 10, 80, 20, 80, 15, 0, 15],
    polygon: [0, 5, 80, 5, 80, 0, 100, 10, 80, 20, 80, 15, 0, 15] };
}

test("gene-domain segments use coding direction and clip to the arrow", () => {
  const forward = geneDomainPolygons(gene())[0], reverse = geneDomainPolygons(gene(-1))[0];
  const xs = (mark) => mark.points.filter((_, i) => i % 2 === 0);
  assert.equal(Math.min(...xs(forward)), 10); assert.equal(Math.max(...xs(forward)), 30);
  assert.equal(Math.min(...xs(reverse)), 70); assert.equal(Math.max(...xs(reverse)), 90);
  const ys = forward.points.filter((_, i) => i % 2 === 1);
  assert.equal(Math.min(...ys), 5); assert.equal(Math.max(...ys), 15);
  const tip = gene(); tip.source.domains[0] = { start: 90, end: 100 };
  assert.ok(geneDomainPolygons(tip)[0].points.includes(100));
  const whole = gene(); whole.source.domains[0] = { start: 0, end: 100 };
  const fullYs = geneDomainPolygons(whole)[0].points.filter((_, i) => i % 2 === 1);
  assert.equal(Math.min(...fullYs), 0); assert.equal(Math.max(...fullYs), 20);
  assert.equal(domainColour({ accession: "PF00001" }), domainColour({ accession: "PF00001", name: "other" }));
});

test("domain palette distinguishes identities and honours explicit colours", () => {
  const domains = Array.from({ length: 15 }, (_, i) => ({ accession: `PF${i}`, start: 0, end: 10 }));
  const data = { clusters: [{ loci: [{ genes: [{ domains }] }] }] };
  const colours = domainColourMap(data);
  assert.equal(new Set(domains.map((domain) => domainColour(domain, colours))).size, 15);
  assert.equal(domainColour({ ...domains[0], colour: "#123456" }, colours), "#123456");
  assert.deepEqual(domainColourMap(data), domainColourMap({ clusters: [{ loci: [{ genes: [{ domains: [...domains].reverse() }] }] }] }));
});

test("overlaid domain height and neutral gene fill respect visibility", () => {
  const item = gene();
  const mark = geneDomainPolygons(item, { settings: { style: "overlay", height: 2 } })[0];
  const ys = mark.points.filter((_, i) => i % 2 === 1);
  assert.deepEqual([Math.min(...ys), Math.max(...ys)], [-10, 30]);
  assert.equal(domainGeneFill(item.source, { geneFill: "neutral" }, "purple"), "#eeeeee");
  assert.equal(domainGeneFill(item.source, { show: false, geneFill: "neutral" }, "purple"), "purple");
  item.source.domains[0].hidden = true;
  assert.equal(domainGeneFill(item.source, { geneFill: "neutral" }, "purple"), "#eeeeee");
  assert.equal(domainGeneFill({ domains: [] }, { geneFill: "neutral" }, "purple"), "#eeeeee");
  assert.equal(domainGeneFill(item.source, { geneFill: "mixed" }, "purple"), "purple");
  item.source.domains[0].hidden = false; item.source.domains[0].source = "Pfam";
  assert.equal(domainGeneFill(item.source, { geneFill: "mixed" }, "purple"), "#eeeeee");
  assert.equal(domainGeneFill(item.source, { geneFill: "mixed", hiddenSources: ["Pfam"] }, "purple"), "purple");
  assert.equal(domainGeneFill(item.source, { geneFill: "neutral", hiddenSources: ["Pfam"] }, "purple"), "#eeeeee");
  assert.equal(domainGeneFill(item.source, { geneFill: "group" }, "purple"), "purple");
});

test("domain records reject out-of-range and non-integer gene offsets", () => {
  const data = createLargeTestingData({ clusterCount: 1, genesPerCluster: 1 });
  const source = data.clusters[0].loci[0].genes[0], length = source.end - source.start;
  source.strand = 1;
  source.domains = [{ accession: "PF00001", start: 0, end: length }];
  assert.doesNotThrow(() => normalizeChartData(data));
  source.domains[0].end = length + 1; assert.throws(() => normalizeChartData(data), /invalid domain/);
  source.domains[0].end = 1.5; assert.throws(() => normalizeChartData(data), /invalid domain/);
});

test("domain segments interpolate their coding position with a flipped gene", () => {
  const source = gene(1), target = gene(-1);
  const middle = { ...target, polygon: target.polygon.map((value, index) => index % 2 ? value : value + 50) };
  // A translated target keeps the midpoint polygon wide enough to inspect.
  target.polygon = target.polygon.map((value, index) => index % 2 ? value : value + 100);
  const mark = geneDomainPolygons(middle, { previous: source, target, progress: 0.5 })[0];
  const xs = mark.points.filter((_, index) => index % 2 === 0);
  assert.equal(Math.min(...xs), 90); assert.equal(Math.max(...xs), 110);
});
