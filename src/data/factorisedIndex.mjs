// Map the current hierarchy to immutable analysis ranks. The displayed row
// order can change without changing which directed links exist.
export function factorisedLinkIndex(source, clusters) {
  const rankByCluster = new Map(), clusterByRank = new Map(), clusterByText = new Map(), visibleGenes = new Set();
  for (const cluster of clusters) {
    const text = String(cluster.uid);
    if (clusterByText.has(text) && clusterByText.get(text) !== cluster.uid) {
      throw new TypeError("Factorised cluster IDs must have distinct text representations.");
    }
    clusterByText.set(text, cluster.uid);
  }
  for (const cluster of clusters) for (const locus of cluster.loci) for (const gene of locus.genes) {
    const rank = source.clusterRankForGene(gene.uid);
    if (rank === undefined) continue;
    if ((rankByCluster.has(cluster.uid) && rankByCluster.get(cluster.uid) !== rank) ||
        (clusterByRank.has(rank) && clusterByRank.get(rank) !== cluster.uid)) {
      throw new TypeError("Factorised gene cluster does not match the analysis order.");
    }
    rankByCluster.set(cluster.uid, rank); clusterByRank.set(rank, cluster.uid); visibleGenes.add(gene.uid);
  }
  const visible = (link) => visibleGenes.has(link.query.uid) && visibleGenes.has(link.target.uid);
  const adapter = {
    *linksForClusters(left, right) {
      const a = rankByCluster.get(left), b = rankByCluster.get(right);
      if (a === undefined || b === undefined) return;
      for (const link of source.linksForClusters(a, b)) if (visible(link)) yield link;
    },
    *linksForGene(uid) {
      if (!visibleGenes.has(uid)) return;
      for (const link of source.linksForGene(uid)) if (visible(link)) yield link;
    },
  };
  const byGene = {
    get: (uid) => {
      const links = [...adapter.linksForGene(uid)];
      return links.length ? links : undefined;
    },
    withStore: (next) => factorisedLinkIndex(next, clusters).linksByGeneId,
  };
  const byPair = {
    get: (key) => {
      if (typeof key !== "string") return;
      const separator = key.indexOf("\0");
      if (separator < 0) return;
      const left = clusterByText.get(key.slice(0, separator)), right = clusterByText.get(key.slice(separator + 1));
      if (left === undefined || right === undefined) return;
      const links = [...adapter.linksForClusters(left, right)].map((link) => link.uid);
      return links.length ? links : undefined;
    },
    withStore: (next) => factorisedLinkIndex(next, clusters).linksByClusterPair,
  };
  const byLocus = { get: () => undefined, withStore: () => byLocus };
  return { ...adapter, linksByGeneId: byGene, linksByClusterPair: byPair, linksByLocusId: byLocus };
}
