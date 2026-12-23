import test from "node:test";
import assert from "node:assert/strict";
import { prepareProjectExport, prepareProjectImport, projectObject, projectBlob } from "../../src/chart/project.mjs";
import { normalizeChartData } from "../../src/data/normalize.mjs";
import { createChartState } from "../../src/chart/state.mjs";
import { serializeChartState } from "../../src/chart/snapshot.mjs";
import { createDefaultConfig } from "../../src/chart/config.js";
import { createChartModel } from "../../src/chart/model.mjs";
import { FactorisedMatches, factorisedLinkId } from "../../src/data/factorisedMatches.mjs";
import { MixedLinkStore } from "../../src/data/mixedLinkStore.mjs";
import { linkStoreFromRecords } from "../../src/data/linkStore.mjs";

function fixture() {
  const data = normalizeChartData({ clusters: ["a", "b"].map((uid) => ({ uid,
    loci: [{ uid: `l-${uid}`, start: 0, end: 100, genes: [{ uid: `g-${uid}`, start: 10, end: 40, strand: 1 }] }] })),
    links: [{ uid: "ab", query: { uid: "g-a" }, target: { uid: "g-b" }, identity: 0.9 }],
    groups: [{ uid: "group", label: "Saved group", colour: "#123456", genes: ["g-a", "g-b"] }], config: { updateGroups: true },
    tree: { root: "root", nodes: [{ uid: "root", children: ["leaf-a", "leaf-b"] },
      { uid: "leaf-a", cluster: "a", branchLength: 1 }, { uid: "leaf-b", cluster: "b", branchLength: 2 }] } });
  const live = createChartState(data); live.clusterOffsets.set("a", 17); live.locusOffsets.set("l-a", 11);
  return { data, config: createDefaultConfig(), state: serializeChartState(live, data) };
}
const saved = (context) => projectObject(prepareProjectExport(context));

function matches() {
  return new FactorisedMatches({ genes: ["g-a", "g-b"], geneClusterRanks: new Uint32Array([0, 1]),
    setOffsets: new Uint32Array([0, 1, 2]), setGenes: new Uint32Array([0, 1]), querySet: new Uint32Array([0]),
    targetSet: new Uint32Array([1]), identity: new Float32Array([0.9]), similarity: new Float32Array([1]) });
}

test("project object/Blob exports share callback normalization and own their data", async () => {
  const context = fixture(), scale = context.config.plot.scaleFactor; let calls = 0;
  context.config.gene.shape.onClick = () => { calls++; };
  const envelope = prepareProjectExport(context, { extensions: { host: { text: "saved" }, format: "override", version: 99, linkEdits: { forged: true } } });
  const snapshot = projectObject(envelope), blob = projectBlob(envelope);
  assert.deepEqual(JSON.parse(await blob.text()), snapshot);
  assert.equal(snapshot.format, "clinker-project"); assert.equal(snapshot.version, 1);
  assert.equal(Object.hasOwn(snapshot, "linkEdits"), false);
  assert.equal(Object.hasOwn(snapshot.config.gene.shape, "onClick"), false); assert.equal(calls, 0);
  assert.deepEqual(snapshot.host, { text: "saved" });
  context.data.groups[0].label = "later"; context.config.plot.scaleFactor = 99; context.state.clusterOffsets[0][1] = 42;
  assert.equal(snapshot.data.groups[0].label, "Saved group");
  assert.equal(snapshot.config.plot.scaleFactor, scale); assert.deepEqual(snapshot.state.clusterOffsets, [["a", 17]]);
  assert.deepEqual(JSON.parse(await blob.text()), snapshot);
});

test("committed tree export does not change a live preview", () => {
  const context = fixture(), committed = structuredClone(context.data.tree);
  context.data.tree.presentation = { nodes: { "leaf-a": { label: { text: "preview" } } } };
  const snapshot = saved({ ...context, tree: committed });
  assert.deepEqual(snapshot.data.tree, committed);
  assert.equal(context.data.tree.presentation.nodes["leaf-a"].label.text, "preview");
});

test("project exports reject accessors without executing them", () => {
  const context = fixture(); let called = false;
  const extensions = { get linkEdits() { called = true; return {}; } };
  assert.throws(() => prepareProjectExport(context, { extensions }), /accessors/);
  Object.defineProperty(context.config, "callback", { enumerable: true, get() { called = true; return () => {}; } });
  assert.throws(() => projectObject(prepareProjectExport(context)), /accessors/);
  assert.equal(called, false);
});

test("compact project edits round trip against their base and reject an unrelated base", async () => {
  const context = fixture(), base = context.data.links;
  const links = base.withUpdates([{ uid: "ab", changes: { hidden: true, label: "edited" } }]);
  const envelope = prepareProjectExport({ ...context, data: { ...context.data, links } }, { base });
  assert.equal(Object.hasOwn(envelope.data, "links"), false);
  const snapshot = projectObject(envelope);
  assert.deepEqual(JSON.parse(await projectBlob(envelope).text()), snapshot);
  const prepared = prepareProjectImport(snapshot, context.config, { base });
  assert.equal(prepared.data.links.sharesBase(base), true);
  assert.equal(prepared.data.links.get("ab").label, "edited"); assert.equal(prepared.data.links.get("ab").hidden, true);
  assert.equal(base.isUnedited, true); assert.equal(base.get("ab").hidden, undefined);
  assert.throws(() => prepareProjectExport(context, { base: links }), /original unedited/);
  const unrelated = linkStoreFromRecords([{ ...base.get("ab"), identity: 0.1 }]);
  assert.throws(() => prepareProjectImport(snapshot, context.config, { base: unrelated }), /base|unedited/);
});

for (const mixed of [false, true]) test(`${mixed ? "mixed" : "factorised"} project preparation never expands its link table`, (t) => {
  const context = fixture(), factorised = matches(), uid = factorisedLinkId("g-a", "g-b");
  const base = mixed ? new MixedLinkStore({ matches: factorised, links: context.data.links }) : factorised;
  const links = base.withUpdates([{ uid, changes: { label: "factorised edit", hidden: true } }]);
  const before = base.snapshotEdits();
  t.mock.method(FactorisedMatches.prototype, "values", () => { throw new Error("expanded factorised links"); });
  const data = { ...context.data, links };
  assert.throws(() => prepareProjectExport({ ...context, data }), /original link base/);
  const snapshot = projectObject(prepareProjectExport({ ...context, data }, { base }));
  const prepared = prepareProjectImport(snapshot, context.config, { base });
  assert.equal(prepared.data.links.sharesBase(base), true);
  assert.equal(prepared.data.links.get(uid).label, "factorised edit");
  assert.deepEqual(base.snapshotEdits(), before);
});

test("project preparation preserves explicit groups, including an empty list", () => {
  const context = fixture(), snapshot = saved(context);
  snapshot.data.groups = []; delete snapshot.state;
  const explicit = prepareProjectImport(snapshot, context.config), model = createChartModel();
  const prepared = model.prepare(explicit.data, null, explicit.state, { preserveGroups: explicit.preserveGroups });
  assert.equal(explicit.hasState, false); assert.deepEqual(prepared.data.groups, []);
  delete snapshot.data.groups;
  const omitted = prepareProjectImport(snapshot, context.config);
  const derived = model.prepare(omitted.data, null, omitted.state, { preserveGroups: omitted.preserveGroups });
  assert.equal(omitted.preserveGroups, false); assert.equal(derived.data.groups.length, 1);
});

test("preparation retains saved offsets and merges partial configuration without mutating its inputs", () => {
  const context = fixture(), snapshot = saved(context);
  context.config.plot.scaleFactor = 100; context.config.plot.fontFamily = "custom";
  snapshot.config = { plot: { scaleFactor: 15 } };
  const before = structuredClone(snapshot), current = structuredClone(context.config);
  const prepared = prepareProjectImport(snapshot, context.config);
  assert.equal(prepared.config.plot.scaleFactor, 15); assert.equal(prepared.config.plot.fontFamily, "custom");
  assert.equal(prepared.hasState, true);
  assert.equal(prepared.state.clusterOffsets.get("a"), 17); assert.equal(prepared.state.locusOffsets.get("l-a"), 11);
  assert.deepEqual(snapshot, before); assert.deepEqual(context.config, current);
});

test("invalid project/config/data/state inputs are rejected before any live state is installed", () => {
  const context = fixture(), snapshot = saved(context), beforeConfig = structuredClone(context.config), beforeBase = context.data.links.snapshotEdits();
  const invalid = [null, [], { ...snapshot, version: 99 }, { ...snapshot, data: null }];
  for (const edit of [
    (value) => { value.config.plot.scaleFactor = -1; },
    (value) => { value.data.tree.nodes[1].cluster = "missing"; },
    (value) => { value.data.clusters[0].loci[0].genes[0].end = -1; },
    (value) => { value.state.camera.k = -1; },
  ]) { const value = structuredClone(snapshot); edit(value); invalid.push(value); }
  for (const value of invalid) assert.throws(() => prepareProjectImport(value, context.config));
  assert.deepEqual(context.config, beforeConfig); assert.deepEqual(context.data.links.snapshotEdits(), beforeBase);
  assert.deepEqual(saved(context), snapshot);
});
