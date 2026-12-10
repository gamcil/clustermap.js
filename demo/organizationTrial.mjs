/** Demo-only exact gene-content groups; unassigned regions remain separate. */
export function geneContentTrial(data) {
  const geneGroup = new Map();
  for (const group of data.groups || []) for (const gene of group.genes) geneGroup.set(gene, group.uid);
  const patterns = new Map(), incomplete = [];
  for (const cluster of data.clusters) {
    const genes = cluster.loci.flatMap((locus) => locus.genes);
    if (!genes.length || genes.some((gene) => !geneGroup.has(gene.uid))) { incomplete.push(cluster.uid); continue; }
    const key = JSON.stringify([...new Set(genes.map((gene) => geneGroup.get(gene.uid)))].sort());
    if (!patterns.has(key)) patterns.set(key, []);
    patterns.get(key).push(cluster.uid);
  }
  const ordered = [...patterns.values()].sort((a, b) => b.length - a.length);
  return { id: "gene-content", label: "Gene content", order: [...ordered.flat(), ...incomplete],
    groups: ordered.filter((members) => members.length > 1).map((members, i) => ({ id: `pattern-${i + 1}`,
      label: `Pattern ${i + 1}`, representative: members[0], members })) };
}
