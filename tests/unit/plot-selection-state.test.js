import test from "node:test";
import assert from "node:assert/strict";
import { createPlotSelection } from "../../src/interaction/plotSelection.mjs";

function fixture() {
  const locus = (uid, clusterUid) => ({ uid, clusterUid, genes: [{ uid: `gene-${uid}` }] });
  const clusters = [
    { uid: "a", loci: [locus("la", "a"), locus("la2", "a")] },
    { uid: "b", loci: [locus("lb", "b")] },
    { uid: "c", loci: [locus("lc", "c")] },
  ];
  const index = { clusterById: new Map(clusters.map((record) => [record.uid, record])),
    locusById: new Map(clusters.flatMap(({ loci }) => loci.map((record) => [record.uid, record]))) };
  const view = { index, source: index, state: { excludedClusters: new Set(), excludedLoci: new Set() }, order: ["a", "b", "c"] };
  const selection = createPlotSelection({ getIndex: () => view.index, getSourceIndex: () => view.source,
    getState: () => view.state, getOrder: () => view.order });
  return { selection, view, index };
}

test("selection normalizes IDs, ignores missing/excluded records and returns independent snapshots", () => {
  const { selection, view, index } = fixture();
  index.locusById.set(7, { uid: 7, clusterUid: "b", genes: [] });
  view.state.excludedClusters.add("c"); view.state.excludedLoci.add("la2");
  const input = ["la", "7", "missing", "lc", "la2"];
  assert.equal(selection.select({ ids: input }), true);
  assert.deepEqual(selection.selection(), { kind: "loci", ids: ["la", 7] });
  input.push("lb"); const snapshot = selection.selection(); snapshot.ids.push("lb");
  assert.deepEqual(selection.selection().ids, ["la", 7]);
  assert.equal(selection.select({ ids: [7, "la"] }), false);
  assert.throws(() => selection.select({ kind: "genes", ids: [] }), /Selection kind/);
  assert.deepEqual(selection.selection().ids, ["la", 7]);
});

test("selection supplied before mounting is reconciled against the installed view", () => {
  const { selection, view, index } = fixture(); view.index = null;
  selection.select({ ids: ["la", "missing"] });
  assert.deepEqual(selection.selection().ids, ["la", "missing"]);
  view.index = index;
  assert.equal(selection.reconcile(), true);
  assert.deepEqual(selection.selection().ids, ["la"]);
  assert.equal(selection.reconcile(), false);
});

test("range addition/subtraction uses displayed order and an empty selection resets its anchor", () => {
  const { selection, view } = fixture();
  selection.toggle("loci", "la"); selection.toggle("loci", "lc", { range: true });
  assert.deepEqual(selection.selection().ids, ["la", "la2", "lb", "lc"]);
  selection.toggle("loci", "lb", { range: true, subtract: true });
  assert.deepEqual(selection.selection().ids, ["lc"]);
  selection.toggle("loci", "lc"); selection.toggle("loci", "la2", { range: true });
  assert.deepEqual(selection.selection().ids, ["la2"]);
  selection.reset(); view.order = ["c", "b", "a"];
  selection.toggle("clusters", "c"); selection.toggle("clusters", "a", { range: true });
  assert.deepEqual(selection.selection(), { kind: "clusters", ids: ["c", "b", "a"] });
});

test("changing selection kind invalidates the previous gesture anchor", () => {
  const { selection, index } = fixture();
  // Record kinds may share an ID. A host can switch kinds in a change listener.
  const locus = index.clusterById.get("a").loci[0];
  index.locusById.delete(locus.uid); locus.uid = "b"; index.locusById.set("b", locus);
  selection.toggle("loci", "b");
  selection.select({ kind: "clusters", ids: ["a"] });
  selection.toggle("clusters", "c", { range: true });
  assert.deepEqual(selection.selection(), { kind: "clusters", ids: ["a", "c"] });
});

test("visibility reconciliation prunes selections without changing a retained selection snapshot", () => {
  const { selection, view, index } = fixture();
  selection.toggle("loci", "la"); selection.toggle("loci", "lb");
  const before = selection.locusIds;
  view.index = { ...index, locusById: new Map([["la", index.locusById.get("la")]]) };
  assert.equal(selection.reconcile(), true);
  assert.deepEqual([...before], ["la", "lb"]);
  assert.deepEqual(selection.selection().ids, ["la"]);
  view.state.excludedClusters.add("a"); selection.reconcile();
  view.state.excludedClusters.clear(); view.index = index;
  selection.toggle("loci", "lc", { range: true });
  assert.deepEqual(selection.selection().ids, ["lc"]);
});

test("hiding a range anchor clears it even when other selected records remain visible", () => {
  const { selection, view } = fixture();
  selection.toggle("loci", "la"); selection.toggle("loci", "lc", { range: true });
  view.state.excludedLoci.add("la"); selection.reconcile();
  assert.deepEqual(selection.selection().ids, ["la2", "lb", "lc"]);
  view.state.excludedLoci.clear(); selection.reconcile();
  selection.toggle("loci", "lc", { range: true });
  assert.deepEqual(selection.selection().ids, ["la2", "lb"]);
});

test("cluster selections expand visible loci while locus highlights include their source genes", () => {
  const { selection, view, index } = fixture();
  const cluster = { ...index.clusterById.get("a"), loci: [index.locusById.get("la")] };
  view.index = { ...index, clusterById: new Map([["a", cluster]]) };
  selection.highlight({ genes: ["explicit"], links: ["link"] });
  selection.select({ kind: "clusters", ids: ["a"] });
  assert.deepEqual([...selection.selectedLoci()], ["la"]);
  assert.deepEqual([...selection.locusIds], []);
  assert.deepEqual([...selection.geneHighlights()], ["explicit"]);
  selection.select({ kind: "loci", ids: ["la"] });
  assert.deepEqual([...selection.clusterIds], []);
  assert.deepEqual([...selection.geneHighlights()], ["explicit", "gene-la"]);
  assert.deepEqual(selection.highlights(), ["explicit"]);
  assert.deepEqual([...selection.linkHighlights], ["link"]);
});

test("highlight ownership transfers even for identical IDs and stale owners cannot clear it", () => {
  const { selection } = fixture(), first = {}, second = {};
  assert.equal(selection.highlight(["one"], { owner: first }), true);
  const before = selection.geneHighlights();
  assert.equal(selection.highlight(["one"], { owner: second }), false);
  assert.equal(selection.geneHighlights(), before);
  assert.equal(selection.highlight([], { owner: first }), false);
  assert.deepEqual(selection.highlights(), ["one"]);
  assert.equal(selection.highlight([], { owner: second }), true);
  assert.equal(selection.highlight({ links: ["link"] }, { owner: first }), true);
  assert.deepEqual(selection.highlights(), []);
  assert.equal(selection.highlight([], { owner: second }), false);
  assert.equal(selection.highlight([]), true, "ordinary host calls remain authoritative");
});

test("reset clears selection, range and highlight ownership without mutating previous frame sets", () => {
  const { selection } = fixture(), owner = {};
  selection.toggle("clusters", "a"); selection.highlight({ genes: ["gene"], links: ["link"] }, { owner });
  const clusters = selection.clusterIds, genes = selection.geneHighlights(), links = selection.linkHighlights;
  selection.reset();
  assert.deepEqual(selection.selection(), { kind: "clusters", ids: [] });
  assert.deepEqual(selection.highlights(), []); assert.equal(selection.linkHighlights.size, 0);
  selection.toggle("clusters", "c", { range: true });
  assert.deepEqual(selection.selection().ids, ["c"]);
  assert.deepEqual([...clusters], ["a"]); assert.deepEqual([...genes], ["gene"]); assert.deepEqual([...links], ["link"]);
  selection.highlight(["new"]); selection.highlight([], { owner });
  assert.deepEqual(selection.highlights(), ["new"]);
});
