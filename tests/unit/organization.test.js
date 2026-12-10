import test from "node:test";
import assert from "node:assert/strict";
import { normalizeOrganizationView, organizationRows } from "../../src/data/organization.mjs";

const clusters = ["a", "b", "c"].map((uid) => ({ uid }));
const view = { id: "content", label: "Content", order: ["b", "a", "c"], groups: [
  { id: "ab", representative: "a", members: ["a", "b"] },
] };

test("organization validates ordering, group membership and expansion", () => {
  const normalized = normalizeOrganizationView(view, clusters);
  assert.deepEqual(normalized.groups[0].members, ["b", "a"]);
  assert.throws(() => normalizeOrganizationView({ ...view, order: ["a", "b", "b"] }, clusters), /order/);
  assert.throws(() => normalizeOrganizationView({ ...view, groups: [{ id: "g", representative: "c", members: ["b", "a"] }] }, clusters), /representative/);
  assert.throws(() => normalizeOrganizationView({ ...view, groups: [{ id: "g", representative: "b", members: ["b", "c"] }] }, clusters), /contiguous/);
  assert.throws(() => normalizeOrganizationView({ ...view, expanded: ["missing"] }, clusters), /expanded/);
  assert.throws(() => normalizeOrganizationView({ ...view, groups: [...view.groups, { id: "other", representative: "a", members: ["a"] }] }, clusters), /unique/);
});

test("organization visibility uses a visible fallback without changing membership", () => {
  const normalized = normalizeOrganizationView(view, clusters);
  const original = structuredClone(normalized);
  const result = organizationRows(normalized, new Set(["b", "c"]));
  assert.deepEqual([...result.counts], [["b", 1]]);
  assert.equal(result.hidden.size, 0);
  assert.deepEqual(normalized, original);
  assert.equal(organizationRows({ ...normalized, expanded: ["ab"] }, new Set(["a", "b", "c"])).hidden.size, 0);
  assert.equal(organizationRows(normalized, new Set(["c"])).counts.size, 0);
});
