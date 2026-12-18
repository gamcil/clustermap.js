import test from "node:test";
import assert from "node:assert/strict";
import { geneLabelText } from "../../src/genes/labels.mjs";
import { createDefaultConfig, mergeConfig } from "../../src/chart/config.js";
import { normalizeChartData } from "../../src/data/normalize.mjs";

test("label sources do not silently fall back, and group names remain live", () => {
  const gene = { uid: "g", name: "Name", clusterUid: "c", locusUid: "l" };
  const group = { uid: "family", label: "Family", genes: ["g"] };
  const scene = { chrome: { geneLabelGroups: [group] } };
  const label = { ...createDefaultConfig().gene.label, show: true };
  assert.equal(geneLabelText(gene, label, scene), "g");
  assert.equal(geneLabelText(gene, { ...label, name: "name" }, scene), "Name");
  assert.equal(geneLabelText(gene, { ...label, name: "label" }, scene), "");
  assert.equal(geneLabelText(gene, { ...label, name: "group" }, scene), "Family");
  group.label = "Renamed";
  assert.equal(geneLabelText(gene, { ...label, name: "group" }, scene), "Renamed");
  assert.equal(geneLabelText({ uid: "ungrouped" }, { ...label, name: "group" }, scene), "");
});

test("label scope is a union of typed cluster, locus and gene IDs", () => {
  const settings = { show: true, name: "uid", scope: { mode: "selected", clusters: [1], loci: ["l"], genes: ["g"] } };
  assert.equal(geneLabelText({ uid: "a", clusterUid: 1 }, settings), "a");
  assert.equal(geneLabelText({ uid: "a", clusterUid: "1" }, settings), "");
  assert.equal(geneLabelText({ uid: "b", locusUid: "l" }, settings), "b");
  assert.equal(geneLabelText({ uid: "g" }, settings), "g");
  assert.equal(geneLabelText({ uid: "other" }, settings), "");
  const config = createDefaultConfig();
  assert.throws(() => mergeConfig(config, { gene: { label: { scope: { genes: ["g", "g"] } } } }), /unique record IDs/);
  assert.throws(() => mergeConfig(config, { gene: { label: { scope: { mode: "invalid" } } } }), /must be one of/);
  assert.throws(() => normalizeChartData({ clusters: [], links: [], groups: [{ uid: "a", genes: ["g"] }, { uid: "b", genes: ["g"] }] }), /duplicate group membership/);
});
