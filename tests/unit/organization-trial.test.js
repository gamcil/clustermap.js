import test from "node:test";
import assert from "node:assert/strict";
import { geneContentTrial } from "../../demo/organizationTrial.mjs";

test("the demo groups exact assigned gene sets and leaves incomplete regions separate", () => {
  const cluster = (uid, genes) => ({ uid, loci: [{ genes: genes.map((uid) => ({ uid })) }] });
  const view = geneContentTrial({ clusters: [cluster("a", ["a1", "a2"]), cluster("b", ["b2", "b1", "b1"]),
    cluster("c", ["c1"]), cluster("d", ["unknown"]), cluster("e", [])], groups: [
    { uid: "g1", genes: ["a1", "b1", "c1"] }, { uid: "g2", genes: ["a2", "b2"] },
  ] });
  assert.deepEqual(view.order, ["a", "b", "c", "d", "e"]);
  assert.deepEqual(view.groups, [{ id: "pattern-1", label: "Pattern 1", representative: "a", members: ["a", "b"] }]);
});
