import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { normalizeChartData } from "../../src/data/normalize.mjs";

test("real domain demo retains valid intervals, shared domains and original links", async () => {
  const data = JSON.parse(await readFile(new URL("../../fixtures/real-domains.json", import.meta.url), "utf8"));
  assert.doesNotThrow(() => normalizeChartData(data));
  assert.equal(data.clusters.length, 4); assert.equal(data.links.length, 24);
  const domains = data.clusters.flatMap((cluster) => cluster.loci.flatMap((locus) => locus.genes.flatMap((gene) =>
    (gene.domains || []).map((domain) => ({ domain, gene, cluster })))));
  assert.equal(domains.length, 177);
  assert.deepEqual(new Set(domains.map(({ domain }) => domain.source)), new Set(["PFAM_domain", "aSDomain"]));
  assert.ok(domains.some(({ gene }) => gene.strand === 1));
  assert.ok(domains.some(({ gene }) => gene.strand === -1));
  const shared = domains.filter(({ domain }) => domain.accession === "PF00668.23");
  assert.ok(new Set(shared.map(({ cluster }) => cluster.uid)).size >= 3);
  assert.ok(domains.some(({ domain }) => domain.accession === "PF13506.9"));
  // GenBank complement(266..451) within ctg187_2 complement(218..5227).
  const reverse = domains.find(({ gene, domain }) => gene.label === "ctg187_2" && domain.accession === "PF00550.28" && domain.start === 4776);
  assert.deepEqual([reverse.domain.start, reverse.domain.end], [4776, 4962]);
  const ids = new Set(data.clusters.flatMap((cluster) => cluster.loci.flatMap((locus) => locus.genes.map((gene) => gene.uid))));
  assert.ok(data.links.every(({ query, target, identity }) => ids.has(query.uid) && ids.has(target.uid) && identity >= 0 && identity <= 1));
  assert.ok(data.groups.every((group) => group.genes.every((id) => ids.has(id))));
});
