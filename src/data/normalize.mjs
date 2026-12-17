import { CompactLinkStore, linkStoreFromRecords } from "./linkStore.mjs";
import { linkQuerySource } from "./linkQuery.mjs";
import { FactorisedMatches } from "./factorisedMatches.mjs";
import { MixedLinkStore } from "./mixedLinkStore.mjs";
import { validateTreePresentation } from "../tree/model.mjs";
import { validateAnnotationPanels } from "../annotations/model.mjs";
import { clonePlainValue, isPlainObject, isRecordId } from "../utils/values.mjs";
import { validateRecordFields, validateMarkerFields } from "./validation.mjs";
import { resetTreeRoot } from "../tree/rooting.mjs";
import { endpointGeneId } from "../links/layout.mjs";
import { sbolRole } from "../features/sbol.mjs";

const linkStore = (value) => value instanceof CompactLinkStore || value instanceof FactorisedMatches || value instanceof MixedLinkStore;

// Chart data is JSON-like: it is also the format used for data/project export.
// Clone plain values at the boundary so chart edits never mutate caller-owned
// records, including nested link endpoints and user metadata.
function normalizeGene(gene, locusUid, clusterUid) {
  return {
    ...gene,
    locusUid,
    clusterUid,
    bio: gene.bio || {
      start: gene.start,
      end: gene.end,
      strand: gene.strand,
    },
  };
}

function normalizeLocus(locus, clusterUid) {
  const bio = locus.bio || { start: locus.start, end: locus.end };
  return {
    ...locus,
    clusterUid,
    bio,
    start: 0,
    end: bio.end - bio.start,
    genes: locus.genes.map((gene) =>
      normalizeGene(gene, locus.uid, clusterUid)
    ),
  };
}

function validateRecordIds(data) {
  const ids = new Map();
  const records = (kind, values) => {
    if (!Array.isArray(values)) throw new TypeError(`Invalid chart data: ${kind} must be an array.`);
    const known = ids.get(kind) || new Set();
    ids.set(kind, known);
    for (const record of values) {
      if (!isPlainObject(record) || !isRecordId(record.uid)) throw new TypeError(`Invalid chart data: ${kind} require records with non-empty string or finite numeric IDs.`);
      validateRecordFields(record, (message) => { throw new TypeError(`Invalid chart data: ${kind} '${record.uid}' ${message}.`); });
      if (known.has(record.uid)) throw new TypeError(`Invalid chart data: duplicate ${kind} ID '${record.uid}'.`);
      known.add(record.uid);
    }
  };
  if (!isPlainObject(data)) throw new TypeError("Chart data must be an object.");
  records("clusters", data.clusters);
  for (const cluster of data.clusters) {
    records("loci", cluster.loci);
    for (const locus of cluster.loci) {
      records("genes", locus.genes);
      if (locus.features !== undefined) records("features", locus.features);
    }
  }
  if (!linkStore(data.links)) records("links", data.links);
  records("groups", data.groups ?? []);
}

function validateRecords(data) {
  const fail = (message) => { throw new TypeError(`Invalid chart data: ${message}.`); };
  const range = (record, description, gene = false) => {
    if (!isPlainObject(record) || !Number.isFinite(record.start) || !Number.isFinite(record.end) || record.end < record.start) {
      fail(`${description} requires finite start <= end`);
    }
    if (gene && ![-1, 0, 1].includes(record.strand)) fail(`${description} strand must be -1, 0 or 1`);
  };
  for (const cluster of data.clusters) for (const locus of cluster.loci) {
    range(locus, `locus '${locus.uid}'`);
    if (locus.offset !== undefined && !Number.isFinite(locus.offset)) fail(`locus '${locus.uid}' offset must be finite`);
    if (locus.bio !== undefined) range(locus.bio, `locus '${locus.uid}' bio`);
    for (const feature of locus.features || []) {
      range(feature, `feature '${feature.uid}'`);
      validateMarkerFields(feature, (message) => fail(`feature '${feature.uid}' ${message}`));
      const role = sbolRole(feature.role);
      if (!role) fail(`feature '${feature.uid}' requires a supported SBOL role`);
      if (![-1, 0, 1].includes(feature.strand)) fail(`feature '${feature.uid}' strand must be -1, 0 or 1`);
      if ((role === "promoter" || role === "transcription_start_site") && feature.strand === 0) {
        fail(`feature '${feature.uid}' requires a direction`);
      }
    }
    for (const gene of locus.genes) {
      range(gene, `gene '${gene.uid}'`, true);
      if (gene.bio !== undefined) range(gene.bio, `gene '${gene.uid}' bio`, true);
      if (gene.domains !== undefined) {
        if (!Array.isArray(gene.domains)) fail(`gene '${gene.uid}' domains must be an array`);
        const bio = gene.bio || gene, length = bio.end - bio.start;
        if (gene.domains.length && ![-1, 1].includes(bio.strand)) fail(`gene '${gene.uid}' domains require a directional strand`);
        for (const domain of gene.domains) {
          if (!isPlainObject(domain) || !Number.isSafeInteger(domain.start) || !Number.isSafeInteger(domain.end) ||
              domain.start < 0 || domain.start >= domain.end || domain.end > length ||
              (domain.accession != null && typeof domain.accession !== "string") ||
              (domain.source != null && (typeof domain.source !== "string" || !domain.source.trim()))) {
            fail(`gene '${gene.uid}' contains an invalid domain`);
          }
          validateRecordFields(domain, (message) => fail(`gene '${gene.uid}' domain ${message}`));
        }
      }
    }
  }
  for (const link of linkStore(data.links) ? [] : data.links) {
    for (const side of ["query", "target"]) {
      const endpoint = link[side];
      if (!isPlainObject(endpoint)) fail(`link '${link.uid}' ${side} requires an endpoint`);
      if (endpoint.kind === "span") {
        if (!isRecordId(endpoint.locusId) || !Number.isSafeInteger(endpoint.start) ||
            !Number.isSafeInteger(endpoint.end) || endpoint.start < 0 || endpoint.end <= endpoint.start) {
          fail(`link '${link.uid}' ${side} requires a locus ID and a non-empty zero-based half-open span`);
        }
      } else if ((endpoint.kind !== undefined && endpoint.kind !== "gene") || !isRecordId(endpointGeneId(endpoint))) {
        fail(`link '${link.uid}' ${side} requires a gene ID`);
      }
    }
    if (link.orientation !== undefined && link.orientation !== 1 && link.orientation !== -1) {
      fail(`link '${link.uid}' orientation must be 1 or -1`);
    }
  }
  const members = new Set();
  for (const group of data.groups ?? []) {
    if (!Array.isArray(group.genes)) fail(`group '${group.uid}' genes must be an array`);
    for (const uid of group.genes) {
      if (!isRecordId(uid)) fail(`group '${group.uid}' requires gene IDs`);
      if (members.has(uid)) fail(`duplicate group membership for gene '${uid}'`);
      members.add(uid);
    }
  }
  if (data.config !== undefined) {
    if (!isPlainObject(data.config)) fail("config must be an object");
    if (data.config.updateGroups !== undefined && typeof data.config.updateGroups !== "boolean") fail("config.updateGroups must be boolean");
  }
}

export function normalizeChartData(data, treeConfig = {}) {
  if (isPlainObject(data)) data = { ...data, links: linkQuerySource(data.links) };
  validateRecordIds(data);
  validateRecords(data);
  const source = clonePlainValue({ ...data, links: [] });
  const links = linkStore(data.links) ? data.links : linkStoreFromRecords(data.links);
  if (source.tree != null) {
    validateTree(source.tree, source.clusters);
    validateTreePresentation(source.tree, treeConfig);
  }
  validateAnnotationPanels(source.annotationPanels, source.clusters, { tree: source.tree });
  return {
    ...source,
    clusters: source.clusters.map((cluster) => ({
      ...cluster,
      loci: cluster.loci.map((locus) => normalizeLocus(locus, cluster.uid)),
    })),
    links,
    groups: source.groups?.map((group) => ({
      ...group,
      genes: group.genes ? [...group.genes] : group.genes,
    })),
  };
}

export function validateTree(tree, clusters) {
  const fail = (message) => { throw new TypeError(`Invalid tree: ${message}`); };
  if (!tree || typeof tree !== "object" || !Array.isArray(tree.nodes)) fail("expected an object with nodes.");
  if (tree.rooted != null && typeof tree.rooted !== "boolean") fail("rooted must be a boolean or null.");
  const nodes = new Map();
  for (const node of tree.nodes) {
    if (!node || typeof node.uid !== "string" || !node.uid.trim()) fail("node IDs must be non-empty strings.");
    if (nodes.has(node.uid)) fail(`duplicate node ID '${node.uid}'.`);
    nodes.set(node.uid, node);
  }
  if (!nodes.has(tree.root)) fail(`root '${tree.root}' does not exist.`);
  const clusterIds = new Set(clusters.map(({ uid }) => uid));
  const seenClusters = new Set();
  const visited = new Set();
  const visiting = new Set();
  const visit = (uid, root = false) => {
    if (visiting.has(uid)) fail(`cycle at node '${uid}'.`);
    if (visited.has(uid)) fail(`node '${uid}' has more than one parent.`);
    const node = nodes.get(uid);
    if (!node) fail(`child '${uid}' does not exist.`);
    if (node.label !== undefined && typeof node.label !== "string") fail(`label for '${uid}' must be text.`);
    if (root && (node.branchLength !== undefined || node.support !== undefined)) fail("the root cannot have branchLength or support.");
    if (node.branchLength !== undefined && (!Number.isFinite(node.branchLength) || node.branchLength < 0)) fail(`branchLength for '${uid}' must be finite and non-negative.`);
    if (node.support !== undefined) {
      const support = node.support;
      if (!support || typeof support !== "object" || Array.isArray(support) || !Number.isFinite(support.value)) {
        fail(`support for '${uid}' must be an object with a finite value.`);
      }
      if (support.scale !== undefined && !["percent", "proportion", "unspecified"].includes(support.scale)) {
        fail(`support scale for '${uid}' must be percent, proportion or unspecified.`);
      }
      if ((support.scale === "percent" && (support.value < 0 || support.value > 100)) ||
          (support.scale === "proportion" && (support.value < 0 || support.value > 1))) {
        fail(`support for '${uid}' is outside its ${support.scale} scale.`);
      }
      if (support.type !== undefined && typeof support.type !== "string") fail(`support type for '${uid}' must be text.`);
    }
    visiting.add(uid);
    if (node.children !== undefined) {
      if (!Array.isArray(node.children) || !node.children.length || node.cluster !== undefined) fail(`internal node '${uid}' must have children and no cluster.`);
      for (const child of node.children) visit(child);
    } else {
      if (!node.cluster || !clusterIds.has(node.cluster)) fail(`leaf '${uid}' must reference an existing cluster.`);
      if (seenClusters.has(node.cluster)) fail(`cluster '${node.cluster}' is referenced more than once.`);
      seenClusters.add(node.cluster);
    }
    visiting.delete(uid); visited.add(uid);
  };
  visit(tree.root, true);
  if (visited.size !== nodes.size) fail("all nodes must be reachable from the root.");
  if (seenClusters.size !== clusterIds.size) fail("every plotted cluster must be referenced by exactly one leaf.");
  validateTreePresentation(tree);
  if (tree.rooting !== undefined) validateTree(resetTreeRoot(tree), clusters);
  return tree;
}
