// Map the current hierarchy to immutable analysis ranks. The displayed row
// order can change without changing which directed links exist.
export function factorisedLinkIndex(source, clusters) {
  const rankByCluster = new Map(), clusterByRank = new Map(), visibleGenes = new Set();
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
  function views(source) {
    const rebind = (next) => source.sharesBase(next) ? views(next) : factorisedLinkIndex(next, clusters);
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
      withStore: (next) => rebind(next).linksByGeneId,
    };
    const byPair = {
      get: (key) => {
        if (typeof key !== "string") return;
        let pair;
        try { pair = JSON.parse(key); } catch { return; }
        if (!Array.isArray(pair) || pair.length !== 2) return;
        const [left, right] = pair;
        const links = [...adapter.linksForClusters(left, right)].map((link) => link.uid);
        return links.length ? links : undefined;
      },
      withStore: (next) => rebind(next).linksByClusterPair,
    };
    const byLocus = { get: () => undefined, withStore: () => byLocus };
    return { ...adapter, linksByGeneId: byGene, linksByClusterPair: byPair, linksByLocusId: byLocus };
  }
  return views(source);
}
