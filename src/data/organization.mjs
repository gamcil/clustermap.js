import { isRecordId } from "../utils/values.mjs";

/** Validate an externally supplied row view against the committed cluster IDs. */
export function normalizeOrganizationView(view, clusters) {
  const fail = (message) => { throw new TypeError(`Invalid organization view: ${message}.`); };
  if (!view || typeof view !== "object" || Array.isArray(view)) fail("expected an object");
  if (typeof view.id !== "string" || !view.id) fail("id must be nonempty text");
  if (typeof view.label !== "string" || !view.label) fail("label must be nonempty text");
  const ids = new Set(clusters.map((cluster) => cluster.uid));
  if (!Array.isArray(view.order) || view.order.length !== ids.size || new Set(view.order).size !== ids.size || view.order.some((id) => !ids.has(id))) fail("order must contain every cluster exactly once");
  if (view.groups !== undefined && !Array.isArray(view.groups)) fail("groups must be an array");
  const positions = new Map(view.order.map((id, i) => [id, i])), groupIds = new Set(), members = new Set();
  const groups = (view.groups || []).map((group) => {
    if (!group || typeof group !== "object" || typeof group.id !== "string" || !group.id || groupIds.has(group.id)) fail("groups require unique nonempty IDs");
    groupIds.add(group.id);
    if (group.label !== undefined && typeof group.label !== "string") fail("group labels must be text");
    if (!Array.isArray(group.members) || !group.members.length) fail("groups require members");
    const sorted = [...group.members].sort((a, b) => positions.get(a) - positions.get(b));
    for (const [i, id] of sorted.entries()) {
      if (!isRecordId(id) || !ids.has(id) || members.has(id)) fail("group members must be unique known clusters");
      if (i && positions.get(id) !== positions.get(sorted[i - 1]) + 1) fail("group members must be contiguous in order");
      members.add(id);
    }
    if (!sorted.includes(group.representative)) fail("representative must be a group member");
    return { id: group.id, ...(group.label === undefined ? {} : { label: group.label }), representative: group.representative, members: sorted };
  });
  const expanded = view.expanded ?? [];
  if (!Array.isArray(expanded) || new Set(expanded).size !== expanded.length || expanded.some((id) => !groupIds.has(id))) fail("expanded must contain unique group IDs");
  return { id: view.id, label: view.label, ...(view.description === undefined ? {} : { description: String(view.description) }), order: [...view.order], groups, expanded: [...expanded] };
}

/** Resolve groups against currently available rows without modifying the view. */
export function organizationRows(view, available) {
  const hidden = new Set(), counts = new Map(), expanded = new Set(view.expanded);
  for (const group of view.groups) {
    if (expanded.has(group.id)) continue;
    const visible = group.members.filter((id) => available.has(id));
    if (!visible.length) continue;
    const representative = visible.includes(group.representative) ? group.representative : visible[0];
    counts.set(representative, visible.length);
    for (const id of visible) if (id !== representative) hidden.add(id);
  }
  return { hidden, counts };
}
