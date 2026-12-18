// A scene owns the group membership snapshot used by every renderer and bounds calculation.
const groupMaps = new WeakMap();
const scopes = new WeakMap();

export function geneLabelText(gene, settings, scene) {
  if (!settings.show) return "";
  const scope = settings.scope;
  if (scope?.mode === "selected") {
    let sets = scopes.get(scope);
    if (!sets) { sets = Object.fromEntries(["clusters", "loci", "genes"].map((key) => [key, new Set(scope[key])])); scopes.set(scope, sets); }
    if (!sets.clusters.has(gene.clusterUid) && !sets.loci.has(gene.locusUid) && !sets.genes.has(gene.uid)) return "";
  }
  if (settings.name === "group") {
    if (!scene) return "";
    let groups = groupMaps.get(scene);
    if (!groups) {
      groups = new Map();
      for (const group of scene.chrome?.geneLabelGroups || []) for (const uid of group.genes || []) groups.set(uid, group);
      groupMaps.set(scene, groups);
    }
    const group = groups.get(gene.uid);
    return group ? String(group.label || group.name || group.uid) : "";
  }
  const value = gene[settings.name ?? "uid"];
  return value == null ? "" : String(value);
}

export const geneLabelBaseline = (position) => ({ top: "bottom", middle: "middle", bottom: "top" }[position] || "alphabetic");
