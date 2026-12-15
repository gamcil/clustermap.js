import { CompactLinkStore } from "./linkStore.mjs";
import { FactorisedMatches } from "./factorisedMatches.mjs";
import { MixedLinkStore } from "./mixedLinkStore.mjs";
import { endpointGeneId } from "../links/layout.mjs";
import { treeMetrics } from "../tree/model.mjs";
import { organizationRows } from "./organization.mjs";
import { collapsedRowCount } from "../scene/clusterLabels.mjs";
/** Prune absent leaves and collapse unary ancestors without changing source records. */
export function visibleTree(tree, clusterIds, aliases = new Map(), collapsedRows = new Map()) {
  if (!tree) return tree;
  const nodes = treeMetrics(tree).nodes;
  const retained = new Map();
  const visit = (uid) => {
    const node = nodes.get(uid);
    if (!node.children) {
      if (!clusterIds.has(node.cluster)) return null;
      retained.set(uid, node);
      return node;
    }
    const children = node.children.map(visit).filter(Boolean);
    if (!children.length) return null;
    if (children.length === 1 && !collapsedRows.has(uid)) {
      const child = { ...children[0] };
      if (uid !== tree.root) {
        if (Number.isFinite(node.branchLength) && Number.isFinite(child.branchLength)) child.branchLength += node.branchLength;
        else delete child.branchLength;
      }
      aliases.set(uid, child.uid);
      retained.set(child.uid, child);
      return child;
    }
    const result = { ...node, children: children.map((child) => child.uid) };
    retained.set(uid, result);
    return result;
  };
  let root = visit(tree.root);
  if (!root) return null;
  if (root.uid !== tree.root) {
    root = { ...root };
    delete root.branchLength;
    delete root.support;
    retained.set(root.uid, root);
  }
  const presentation = tree.presentation && { ...tree.presentation };
  if (presentation) {
    const styles = new Map(Object.entries(presentation.nodes || {}).filter(([uid]) => retained.has(uid)));
    const subtrees = new Map();
    const inherit = (uid) => {
      const target = aliases.get(uid) ?? uid, record = presentation.subtrees?.[uid];
      if (record && retained.has(target)) {
        const previous = subtrees.get(target);
        subtrees.set(target, { ...previous, ...record,
          ...(record.branch ? { branch: { ...previous?.branch, ...record.branch } } : {}) });
      }
      for (const child of nodes.get(uid).children || []) inherit(child);
    };
    inherit(tree.root);
    for (const [uid, style] of subtrees) if (!retained.get(uid).children) {
      if (style.branch) styles.set(uid, { ...styles.get(uid), branch: { ...style.branch, ...styles.get(uid)?.branch } });
      subtrees.delete(uid);
    }
    if (root.uid !== tree.root && styles.has(root.uid)) {
      const { branch, ...style } = styles.get(root.uid);
      styles.set(root.uid, style);
    }
    if (presentation.nodes || styles.size) presentation.nodes = Object.fromEntries(styles);
    if (presentation.subtrees) presentation.subtrees = Object.fromEntries(subtrees);
  }
  return { ...tree, root: root.uid,
    nodes: tree.nodes.filter((node) => retained.has(node.uid)).map((node) => retained.get(node.uid)),
    ...(presentation ? { presentation } : {}) };
}

/** Resolve active row collapses against the source tree and user exclusions. */
function collapsedTreeRows(tree, available) {
  const result = new Map(), hidden = new Set();
  if (!tree) return { result, hidden };
  const nodes = treeMetrics(tree).nodes, settings = tree.presentation?.subtrees || {};
  const leaves = (uid, result) => {
    const node = nodes.get(uid);
    if (node.children) node.children.forEach((child) => leaves(child, result));
    else if (available.has(node.cluster)) result.push(node.cluster);
  };
  const visit = (uid) => {
    const node = nodes.get(uid), setting = settings[uid];
    if (node.children && setting?.rowsCollapsed) {
      const members = [];
      leaves(uid, members);
      if (!members.length) return;
      const representative = members.includes(setting.rowRepresentative) ? setting.rowRepresentative : members[0];
      result.set(uid, { representative, count: members.length });
      for (const member of members) if (member !== representative) hidden.add(member);
    } else for (const child of node.children || []) visit(child);
  };
  visit(tree.root);
  return { result, hidden };
}

/** A display view; source records and saved annotation values remain intact. */
export function visibleChartData(data, state, organization = null) {
  const hasRowCollapse = Object.values(data.tree?.presentation?.subtrees || {}).some((entry) => entry.rowsCollapsed);
  if (!organization && !state.excludedClusters.size && !state.excludedLoci.size && !hasRowCollapse && !state.minimumGenes) return data;
  let clusters = data.clusters.filter((cluster) => !state.excludedClusters.has(cluster.uid)).map((cluster) => {
    const loci = cluster.loci.filter((locus) => !state.excludedLoci.has(locus.uid));
    return loci.length === cluster.loci.length ? cluster : { ...cluster, loci };
  }).filter((cluster) => cluster.loci.reduce((count, locus) => count + locus.genes.length, 0) >= (state.minimumGenes ?? 0));
  const available = new Set(clusters.map((cluster) => cluster.uid));
  const treeRows = !organization && hasRowCollapse ? collapsedTreeRows(data.tree, available) : { result: new Map(), hidden: new Set() };
  const collapsedRows = treeRows.result;
  const { hidden, counts } = organization ? organizationRows(organization, available) : { hidden: treeRows.hidden, counts: new Map([...collapsedRows.values()].map(({ representative, count }) => [representative, count])) };
  clusters = clusters.filter((cluster) => !hidden.has(cluster.uid)).map((cluster) => counts.has(cluster.uid)
    ? { ...cluster, [collapsedRowCount]: counts.get(cluster.uid) } : cluster);
  if (organization) {
    const positions = new Map(organization.order.map((uid, index) => [uid, index]));
    clusters.sort((a, b) => (positions.get(a.uid) ?? Infinity) - (positions.get(b.uid) ?? Infinity));
  }
  const clusterIds = new Set(clusters.map((cluster) => cluster.uid));
  const rowIds = new Set(clusters.map((cluster) => String(cluster.uid)));
  const geneIds = new Set(clusters.flatMap((cluster) => cluster.loci.flatMap((locus) => locus.genes.map((gene) => gene.uid))));
  const locusIds = new Set(clusters.flatMap((cluster) => cluster.loci.map((locus) => locus.uid)));
  const aliases = new Map();
  const tree = organization ? null : visibleTree(data.tree, clusterIds, aliases, collapsedRows);
  const nodeIds = new Set(tree?.nodes.map((node) => node.uid));
  const hasEndpoint = (endpoint) => endpoint.kind === "span"
    ? locusIds.has(endpoint.locusId) : geneIds.has(endpointGeneId(endpoint));
  const links = data.links instanceof FactorisedMatches || data.links instanceof MixedLinkStore ? data.links : data.links instanceof CompactLinkStore
    ? data.links.filterEndpoints(geneIds, locusIds)
    : data.links.filter((link) => hasEndpoint(link.query) && hasEndpoint(link.target));
  return { ...data, clusters, tree,
    links,
    groups: data.groups?.map((group) => ({ ...group, genes: group.genes?.filter((uid) => geneIds.has(uid)) })),
    annotationPanels: data.annotationPanels?.map((panel) => panel.type === "groups"
      ? { ...panel, groups: panel.groups.flatMap((group) => {
        if (group.nodeUid !== undefined) {
          const nodeUid = aliases.get(group.nodeUid) ?? group.nodeUid;
          return nodeIds.has(nodeUid) ? [{ ...group, nodeUid }] : [];
        }
        const ids = group.clusterIds.filter((uid) => clusterIds.has(uid));
        return ids.length ? [{ ...group, clusterIds: ids }] : [];
      }) }
      : { ...panel, values: Object.fromEntries(Object.entries(panel.values).filter(([uid]) =>
        rowIds.has(uid))) }).filter((panel) => panel.type !== "groups" || panel.groups.length),
  };
}
