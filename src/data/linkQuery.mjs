import { clusterPairKey } from "../links/layout.mjs";

// A query captures both the link store and its index, so an older chart view
// continues to describe the links it was created with after a later edit.
const sources = new WeakMap();
export function linkQuery(source, index) {
  const genes = index.linksByGeneId, pairs = index.linksByClusterPair;
  const query = {
    get: (uid) => source.get(uid),
    has: (uid) => source.has(uid),
    values: () => source.values(),
    forGene: (uid) => genes.records(uid),
    forClusters: (left, right) => pairs.records(clusterPairKey(left, right)),
  };
  // Position access lets the editor sort explicit columns without creating a
  // record for every row. Factorised sources intentionally remain streaming.
  if (typeof source.getAt === "function") {
    query.size = source.size;
    for (const name of ["getAt", "queryAt", "targetAt", "endpointAt", "identityAt", "labelAt"]) {
      query[name] = (...args) => source[name](...args);
    }
  }
  sources.set(query, source);
  return Object.freeze(query);
}

export function linkQuerySource(value) { return sources.get(value) || value; }
