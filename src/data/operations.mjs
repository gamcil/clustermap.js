import { CompactLinkStore } from "./linkStore.mjs";
import { createChartIndex } from "./index.mjs";
import { isTreeOperation, isTreePresentationOperation, isTreeTopologyOperation, normalizeTreeOperation, applyTreeOperation, inverseTreeOperation, validateTreeOperationBatch } from "../tree/operations.mjs";
import { isAnnotationOperation, normalizeAnnotationOperation, applyAnnotationOperation,
  inverseAnnotationOperation, validateAnnotationChanges } from "../annotations/operations.mjs";
import { isPlainObject, isRecordId } from "../utils/values.mjs";
import { editableLinkFields, validateRecordFields, validateMarkerFields } from "./validation.mjs";
import { sbolRole } from "../features/sbol.mjs";

// Public editing operations deliberately distinguish presentation updates from
// structural group edits. Group membership is exclusive: assigning a gene to
// one group removes it from every other group.
const fieldsForType = {
  "genes.update": new Set(["label", "colour", "name"]),
  "groups.update": new Set(["label", "subtitle", "colour", "hidden"]),
  "loci.update": new Set(["label", "name"]),
  "clusters.update": new Set(["label", "name"]),
  "links.update": editableLinkFields,
};
const structuralGroupTypes = new Set(["groups.create", "groups.delete", "groups.merge", "groups.restore"]);

// Group edits only replace the group lookup; gene/link structure edits also
// invalidate the biological indexes and automatic grouping.
export function operationEffects(operations) {
  let reindex = false, rebuildState = false, captureState = false;
  const presentationOnly = Array.isArray(operations) && operations.every((operation) =>
    isAnnotationOperation(operation) || isTreePresentationOperation(operation));
  for (const operation of Array.isArray(operations) ? operations : []) {
    const type = operation?.type;
    if (isTreeTopologyOperation(operation)) rebuildState = true;
    if (type === "genes.delete" || type === "genes.restore") {
      reindex = "data"; rebuildState = true; captureState = true;
    } else if (type === "links.delete" || type === "links.restore") {
      reindex = "data";
    } else if (!reindex && structuralGroupTypes.has(type)) {
      reindex = "groups";
    }
  }
  const featuresOnly = Array.isArray(operations) && operations.every((operation) => ["features.set", "domains.recolour", "domains.update"].includes(operation?.type));
  return { presentationOnly, refilterLinks: !presentationOnly && !featuresOnly, reindex, rebuildState, captureState };
}

function operationError(message) {
  return new TypeError(`Invalid chart operation: ${message}`);
}

function uniqueIds(value, description) {
  if (!Array.isArray(value) || !value.length) {
    throw operationError(`${description} requires a non-empty array`);
  }
  return [...new Set(value)];
}

function validateGeneIds(index, geneIds, description) {
  const ids = uniqueIds(geneIds, description);
  for (const uid of ids) {
    if (!index.geneById.has(uid)) throw operationError(`${description} refers to unknown gene ${uid}`);
  }
  return ids;
}

function validateOptionalGeneIds(index, geneIds, description) {
  if (!Array.isArray(geneIds)) throw operationError(`${description} requires a geneIds array`);
  const ids = [...new Set(geneIds)];
  for (const uid of ids) {
    if (!index.geneById.has(uid)) throw operationError(`${description} refers to unknown gene ${uid}`);
  }
  return ids;
}

function recordsForOperation(index, type) {
  if (type === "genes.update") return index.geneById;
  if (type === "groups.update") return index.groupById;
  if (type === "loci.update") return index.locusById;
  if (type === "links.update") return index.linkById;
  return index.clusterById;
}

function validateUpdate(operation, index, groupIds) {
  const fields = fieldsForType[operation.type];
  if (!fields) return null;
  const ids = uniqueIds(operation.ids, operation.type);
  if (!isPlainObject(operation.changes)) {
    throw operationError(`${operation.type} requires a changes object`);
  }
  const changeKeys = Object.keys(operation.changes);
  if (!changeKeys.length || changeKeys.some((key) => !fields.has(key))) {
    throw operationError(`${operation.type} contains an unsupported field`);
  }
  validateRecordFields(operation.changes, (message) => { throw operationError(`${operation.type} ${message}`); });
  const records = recordsForOperation(index, operation.type);
  for (const uid of ids) {
    if (operation.type === "groups.update") requireKnownGroup(groupIds, uid, operation.type);
    else if (!records.has(uid)) throw operationError(`${operation.type} refers to unknown ID ${uid}`);
  }
  return { type: operation.type, ids, changes: { ...operation.changes } };
}

function requireKnownGroup(groupIds, uid, type) {
  if (!groupIds.has(uid)) throw operationError(`${type} refers to unknown group ${uid}`);
}

function validateStructuralGroupOperation(operation, index, groupIds) {
  switch (operation.type) {
    case "groups.assignGenes": {
      requireKnownGroup(groupIds, operation.groupId, operation.type);
      return { type: operation.type, groupId: operation.groupId, geneIds: validateGeneIds(index, operation.geneIds, operation.type) };
    }
    case "groups.unassignGenes":
      return { type: operation.type, geneIds: validateGeneIds(index, operation.geneIds, operation.type) };
    case "groups.delete": {
      const ids = uniqueIds(operation.ids, operation.type);
      ids.forEach((uid) => requireKnownGroup(groupIds, uid, operation.type));
      ids.forEach((uid) => groupIds.delete(uid));
      return { type: operation.type, ids };
    }
    case "groups.merge": {
      requireKnownGroup(groupIds, operation.targetId, operation.type);
      const sourceIds = uniqueIds(operation.sourceIds, operation.type).filter((uid) => uid !== operation.targetId);
      if (!sourceIds.length) throw operationError(`${operation.type} requires at least one source group other than the target`);
      sourceIds.forEach((uid) => requireKnownGroup(groupIds, uid, operation.type));
      sourceIds.forEach((uid) => groupIds.delete(uid));
      return { type: operation.type, targetId: operation.targetId, sourceIds };
    }
    case "groups.reorder": {
      const ids = uniqueIds(operation.ids, operation.type);
      if (ids.length !== groupIds.size || ids.some((uid) => !groupIds.has(uid))) {
        throw operationError(`${operation.type} must contain every group exactly once`);
      }
      return { type: operation.type, ids };
    }
    case "groups.create": {
      const group = operation.group;
      if (!isPlainObject(group)) throw operationError("groups.create requires a group object");
      if (!isRecordId(group.uid)) throw operationError("groups.create requires a non-empty string or finite numeric group.uid");
      validateRecordFields(group, (message) => { throw operationError(`groups.create ${message}`); });
      if (groupIds.has(group.uid)) throw operationError(`groups.create refers to existing group ${group.uid}`);
      const unsupported = Object.keys(group).filter((key) => !["uid", "label", "subtitle", "colour", "hidden"].includes(key));
      if (unsupported.length) throw operationError("groups.create contains an unsupported group field");
      groupIds.add(group.uid);
      return {
        type: operation.type,
        group: {
          uid: group.uid,
          ...(group.label !== undefined ? { label: group.label } : {}),
          ...(group.subtitle !== undefined ? { subtitle: group.subtitle } : {}),
          ...(group.colour !== undefined ? { colour: group.colour } : {}),
          ...(group.hidden !== undefined ? { hidden: group.hidden } : {}),
        },
        geneIds: operation.geneIds === undefined ? [] : validateOptionalGeneIds(index, operation.geneIds, operation.type),
      };
    }
    default:
      throw operationError(`unsupported type ${String(operation.type)}`);
  }
}

function validateOperation(operation, index, groupIds) {
  if (!operation || typeof operation !== "object") throw operationError("each operation must be an object");
  // History restores retained memberships, including IDs of deleted genes.
  if (operation.type === "groups.restore") {
    if (!Array.isArray(operation.records) || !Array.isArray(operation.removeIds) || operation.removeIds.some((uid) => !isRecordId(uid))) {
      throw operationError("groups.restore requires records and removeIds arrays");
    }
    const restored = new Set(), members = new Set();
    for (const record of operation.records) {
      const group = record?.group;
      if (!Number.isInteger(record?.index) || record.index < 0 || !isPlainObject(group) || !isRecordId(group.uid) ||
          !Array.isArray(group.genes) || group.genes.some((uid) => !isRecordId(uid))) throw operationError("groups.restore contains an invalid record");
      validateRecordFields(group, (message) => { throw operationError(`groups.restore ${message}`); });
      if (restored.has(group.uid)) throw operationError("groups.restore contains duplicate group IDs");
      restored.add(group.uid);
      for (const uid of group.genes) {
        if (members.has(uid)) throw operationError("groups.restore contains duplicate memberships");
        members.add(uid);
      }
    }
    operation.removeIds.forEach((uid) => { requireKnownGroup(groupIds, uid, operation.type); groupIds.delete(uid); });
    restored.forEach((uid) => groupIds.add(uid));
    return structuredClone(operation);
  }
  if (operation.type === "genes.delete") {
    return { type: operation.type, ids: validateGeneIds(index, operation.ids, operation.type) };
  }
  if (operation.type === "links.delete") {
    const ids = uniqueIds(operation.ids, operation.type);
    for (const uid of ids) {
      if (!index.linkById.has(uid)) throw operationError(`${operation.type} refers to unknown link ${uid}`);
    }
    return { type: operation.type, ids };
  }
  // Restore operations are generated by chart history. They deliberately are
  // not part of the documented editing API, but keeping them serializable
  // means undo never needs a full copy of a chart's links or genes.
  if (operation.type === "genes.restore") {
    if (!Array.isArray(operation.records) || !operation.records.length) {
      throw operationError("genes.restore requires records");
    }
    return {
      type: operation.type,
      records: operation.records.map(({ locusId, index: position, gene }) => {
        if (!index.locusById.has(locusId) || !gene || typeof gene !== "object") {
          throw operationError("genes.restore contains an invalid record");
        }
        return { locusId, index: Math.max(0, Math.trunc(position) || 0), gene: structuredClone(gene) };
      }),
    };
  }
  if (operation.type === "links.restore") {
    if (!Array.isArray(operation.records) || !operation.records.length) {
      throw operationError("links.restore requires records");
    }
    return {
      type: operation.type,
      records: operation.records.map(({ index: position, link }) => {
        if (!link || typeof link !== "object") throw operationError("links.restore contains an invalid record");
        return { index: Math.max(0, Math.trunc(position) || 0), link: structuredClone(link) };
      }),
    };
  }
  return validateUpdate(operation, index, groupIds) || validateStructuralGroupOperation(operation, index, groupIds);
}

function removeGenesFromGroups(groups, geneIds) {
  const genes = new Set(geneIds);
  groups.forEach((group) => {
    group.genes = (group.genes || []).filter((uid) => !genes.has(uid));
  });
}

function assignGenes(groups, groupId, geneIds) {
  removeGenesFromGroups(groups, geneIds);
  const group = groups.find((candidate) => candidate.uid === groupId);
  group.genes = [...new Set([...(group.genes || []), ...geneIds])];
}

function applyOperation(data, index, operation, preparedLinks = null) {
  if (operation.type === "domains.update") {
    const domain = index.geneById.get(operation.geneId).domains[operation.index];
    for (const [key, value] of Object.entries(operation.changes)) {
      if (value === null) delete domain[key]; else domain[key] = value;
    }
    return;
  }
  if (operation.type === "domains.recolour") {
    for (const { geneId, index: position } of operation.targets) {
      const domain = index.geneById.get(geneId).domains[position];
      if (operation.colour == null) delete domain.colour; else domain.colour = operation.colour;
    }
    return;
  }
  if (operation.type === "features.set") {
    index.locusById.get(operation.locusId).features = structuredClone(operation.features);
    return;
  }
  const updateRecords = fieldsForType[operation.type] && recordsForOperation(index, operation.type);
  if (updateRecords) {
    if (operation.type === "links.update") {
      data.links = preparedLinks;
      index.linkById = data.links;
      index.linksByGeneId = index.linksByGeneId.withStore(data.links);
      index.linksByLocusId = index.linksByLocusId.withStore(data.links);
      if (index.linksByClusterPair.withStore) index.linksByClusterPair = index.linksByClusterPair.withStore(data.links);
      return;
    }
    operation.ids.forEach((uid) => Object.assign(updateRecords.get(uid), operation.changes));
    return;
  }
  switch (operation.type) {
    case "genes.delete": {
      const ids = new Set(operation.ids);
      data.clusters.forEach((cluster) => cluster.loci.forEach((locus) => {
        locus.genes = locus.genes.filter((gene) => !ids.has(gene.uid));
      }));
      return;
    }
    case "genes.restore": {
      const loci = index.locusById;
      for (const { locusId, index: position, gene } of operation.records) {
        const locus = loci.get(locusId);
        locus.genes.splice(Math.min(position, locus.genes.length), 0, structuredClone(gene));
      }
      return;
    }
    case "links.delete": {
      data.links = preparedLinks;
      return;
    }
    case "links.restore":
      data.links = preparedLinks;
      return;
    case "groups.assignGenes":
      assignGenes(data.groups, operation.groupId, operation.geneIds);
      return;
    case "groups.unassignGenes":
      removeGenesFromGroups(data.groups, operation.geneIds);
      return;
    case "groups.create":
      removeGenesFromGroups(data.groups, operation.geneIds);
      data.groups.push({ ...operation.group, genes: [...operation.geneIds] });
      return;
    case "groups.delete": {
      const ids = new Set(operation.ids);
      data.groups = data.groups.filter((group) => !ids.has(group.uid));
      return;
    }
    case "groups.restore": {
      const ids = new Set([...operation.removeIds, ...operation.records.map(({ group }) => group.uid)]);
      data.groups = data.groups.filter((group) => !ids.has(group.uid));
      for (const { index: position, group } of [...operation.records].sort((a, b) => a.index - b.index)) {
        data.groups.splice(Math.min(position, data.groups.length), 0, structuredClone(group));
      }
      return;
    }
    case "groups.merge": {
      const target = data.groups.find((group) => group.uid === operation.targetId);
      const sourceIds = new Set(operation.sourceIds);
      const sourceGenes = data.groups.filter((group) => sourceIds.has(group.uid)).flatMap((group) => group.genes || []);
      target.genes = [...new Set([...(target.genes || []), ...sourceGenes])];
      data.groups = data.groups.filter((group) => !sourceIds.has(group.uid));
      return;
    }
    case "groups.reorder": {
      const groups = new Map(data.groups.map((group) => [group.uid, group]));
      data.groups = operation.ids.map((uid) => groups.get(uid));
      return;
    }
  }
}

function inverseOperation(data, index, operation) {
  if (operation.type === "domains.update") {
    const domain = index.geneById.get(operation.geneId).domains[operation.index];
    return [{ type: "domains.update", geneId: operation.geneId, index: operation.index,
      changes: Object.fromEntries(Object.keys(operation.changes).map((key) => [key, domain[key] ?? null])) }];
  }
  if (operation.type === "domains.recolour") return operation.targets.map(({ geneId, index: position }) => ({
    type: "domains.recolour", targets: [{ geneId, index: position }], colour: index.geneById.get(geneId).domains[position].colour ?? null,
  }));
  if (operation.type === "features.set") return [{ type: "features.set", locusId: operation.locusId,
    features: structuredClone(index.locusById.get(operation.locusId).features || []) }];
  if (operation.type.startsWith("groups.") && !["groups.reorder", "groups.update"].includes(operation.type)) {
    const affected = new Set(operation.ids || operation.removeIds || []);
    if (operation.type === "groups.create") affected.add(operation.group.uid);
    if (operation.type === "groups.assignGenes") affected.add(operation.groupId);
    if (operation.type === "groups.merge") {
      affected.add(operation.targetId);
      operation.sourceIds.forEach((uid) => affected.add(uid));
    }
    if (operation.type === "groups.restore") operation.records.forEach(({ group }) => affected.add(group.uid));
    const genes = new Set(operation.geneIds);
    for (const group of data.groups) if (group.genes.some((uid) => genes.has(uid))) affected.add(group.uid);
    const records = data.groups.flatMap((group, position) => affected.has(group.uid)
      ? [{ index: position, group: structuredClone(group) }] : []);
    const existing = new Set(records.map(({ group }) => group.uid));
    return [{ type: "groups.restore", records, removeIds: [...affected].filter((uid) => !existing.has(uid)) }];
  }
  const records = fieldsForType[operation.type] && recordsForOperation(index, operation.type);
  if (records) {
    const fields = Object.keys(operation.changes);
    return operation.ids.map((uid) => {
      const record = records.get(uid);
      return {
        type: operation.type,
        ids: [record.uid],
        changes: Object.fromEntries(fields.map((field) => [field, structuredClone(record[field])])),
      };
    });
  }
  if (operation.type === "genes.delete") {
    const removed = new Set(operation.ids);
    return [{
      type: "genes.restore",
      records: data.clusters.flatMap((cluster) => cluster.loci.flatMap((locus) => locus.genes
        .map((gene, position) => removed.has(gene.uid) && { locusId: locus.uid, index: position, gene: structuredClone(gene) })
        .filter(Boolean))),
    }];
  }
  if (operation.type === "genes.restore") {
    return [{ type: "genes.delete", ids: operation.records.map(({ gene }) => gene.uid) }];
  }
  if (operation.type === "links.delete") {
    const records = operation.ids.map((uid) => index.linkById.restoreRecord(uid)).sort((a, b) => a.index - b.index);
    return [{ type: "links.restore", records }];
  }
  if (operation.type === "links.restore") {
    return [{ type: "links.delete", ids: operation.records.map(({ link }) => link.uid) }];
  }
  if (operation.type === "groups.reorder") {
    return [{ type: "groups.reorder", ids: data.groups.map((group) => group.uid) }];
  }
  return [];
}

/**
 * Validate then apply a serializable batch of chart edits. Structural group
 * edits are validated against a virtual group ID set first, so a malformed
 * later operation cannot leave earlier records partially modified.
 */
export function applyChartOperations(data, index, operations, treeConfig = {}) {
  if (!Array.isArray(operations) || !operations.length) {
    throw operationError("operations must be a non-empty array");
  }
  const originalIndex = index;
  const featureDraft = operations.some((operation) => operation?.type === "features.set")
    ? new Map([...index.locusById].map(([uid, locus]) => [uid, locus.features || []])) : null;
  const groupIds = new Set(index.groupById.keys());
  // Track only IDs changed in the batch, never copy the full link index.
  const presence = (records) => {
    const changed = new Map();
    return { has: (uid) => changed.has(uid) ? changed.get(uid) : records.has(uid),
      set: (uid, present) => changed.set(uid, present) };
  };
  const genePresence = presence(index.geneById), linkPresence = presence(index.linkById);
  const validationIndex = { ...index, geneById: genePresence, linkById: linkPresence };
  const annotationDraft = { annotationPanels: data.annotationPanels, clusters: data.clusters };
  const domainDraft = new Map();
  const applied = operations.map((operation) => {
    if (operation?.type === "domains.update") {
      const { geneId, index: position, changes } = operation, gene = index.geneById.get(geneId);
      if (!genePresence.has(geneId) || !gene || !Number.isSafeInteger(position) || position < 0 || !gene.domains?.[position]) throw operationError("domains.update requires a known domain");
      if (!isPlainObject(changes) || !Object.keys(changes).length || Object.keys(changes).some((key) => !["start", "end", "name", "accession", "source", "colour", "hidden"].includes(key))) throw operationError("domains.update contains an unsupported field");
      const key = JSON.stringify([geneId, position]);
      const next = { ...(domainDraft.get(key) || gene.domains[position]), ...changes };
      if (next.hidden === null) delete next.hidden;
      const bio = gene.bio || gene, length = bio.end - bio.start;
      if (!Number.isSafeInteger(next.start) || !Number.isSafeInteger(next.end) || next.start < 0 || next.start >= next.end || next.end > length) throw operationError("domains.update requires 0 <= start < end <= gene length");
      if (next.source != null && (typeof next.source !== "string" || !next.source.trim())) throw operationError("domains.update source must be nonempty text or null");
      if (next.accession != null && typeof next.accession !== "string") throw operationError("domains.update accession must be text or null");
      validateRecordFields(next, (message) => { throw operationError(`domains.update ${message}`); });
      domainDraft.set(key, next);
      return { type: operation.type, geneId, index: position, changes: { ...changes } };
    }
    if (operation?.type === "domains.recolour") {
      if (!Array.isArray(operation.targets) || !operation.targets.length) throw operationError("domains.recolour requires targets");
      if (operation.colour !== null && typeof operation.colour !== "string") throw operationError("domains.recolour requires a colour or null");
      validateRecordFields({ colour: operation.colour }, (message) => { throw operationError(`domains.recolour ${message}`); });
      const seen = new Set();
      const targets = operation.targets.map(({ geneId, index: position }) => {
        const gene = index.geneById.get(geneId), key = JSON.stringify([geneId, position]);
        if (!genePresence.has(geneId) || !gene || !Number.isSafeInteger(position) || position < 0 || !gene.domains?.[position] || seen.has(key)) throw operationError("domains.recolour contains an invalid or duplicate target");
        seen.add(key); return { geneId, index: position };
      });
      return { type: operation.type, targets, colour: operation.colour };
    }
    if (operation?.type === "features.set") {
      const locus = index.locusById.get(operation.locusId);
      if (!locus || !Array.isArray(operation.features)) throw operationError("features.set requires a known locus and features array");
      const features = structuredClone(operation.features), seen = new Set();
      for (const feature of features) {
        if (!isPlainObject(feature) || !isRecordId(feature.uid) || seen.has(feature.uid)) throw operationError("features.set requires unique feature IDs");
        seen.add(feature.uid);
        validateRecordFields(feature, (message) => { throw operationError(`features.set ${message}`); });
        validateMarkerFields(feature, (message) => { throw operationError(`features.set ${message}`); });
        const role = sbolRole(feature.role), bio = locus.bio || locus;
        if (!role || !Number.isFinite(feature.start) || !Number.isFinite(feature.end) || feature.start < bio.start || feature.end > bio.end || feature.end < feature.start ||
          ![-1, 0, 1].includes(feature.strand) || ((role === "promoter" || role === "transcription_start_site") && feature.strand === 0)) {
          throw operationError("features.set contains an invalid role, position or strand");
        }
      }
      featureDraft.set(operation.locusId, features);
      return { type: operation.type, locusId: operation.locusId, features };
    }
    if (isTreeOperation(operation)) return normalizeTreeOperation(data.tree, operation);
    if (isAnnotationOperation(operation)) {
      const normalized = normalizeAnnotationOperation(annotationDraft, operation);
      applyAnnotationOperation(annotationDraft, normalized);
      return normalized;
    }
    const normalized = validateOperation(operation, validationIndex, groupIds);
    const [kind, action] = normalized.type.split(".");
    const records = kind === "genes" ? genePresence : kind === "links" ? linkPresence : null;
    if (records && action === "delete") normalized.ids.forEach((uid) => records.set(uid, false));
    if (records && action === "restore") {
      const key = kind === "genes" ? "gene" : "link";
      for (const record of normalized.records) {
        const uid = record[key].uid;
        if (!isRecordId(uid) || records.has(uid)) {
          throw operationError(`${kind}.restore can only restore deleted ${kind}; invalid or existing ID ${uid}`);
        }
        records.set(uid, true);
      }
    }
    return normalized;
  });
  const featureIds = new Set();
  for (const features of featureDraft?.values() || []) for (const feature of features) {
    if (featureIds.has(feature.uid)) throw operationError(`duplicate feature ID ${feature.uid}`);
    featureIds.add(feature.uid);
  }
  validateTreeOperationBatch(data.tree, applied, treeConfig, data.clusters);
  validateAnnotationChanges(data, annotationDraft.annotationPanels);
  // Preflight the entire link batch before any chart data is mutated.
  let links = index.linkById;
  const preparedLinks = new Map();
  for (const operation of applied) {
    if (operation.type === "links.update") links = links.withUpdates(operation.ids.map((uid) => ({ uid, changes: operation.changes })));
    else if (operation.type === "links.delete") links = links.withDeleted(operation.ids);
    else if (operation.type === "links.restore") links = links.withRestored(operation.records);
    else continue;
    preparedLinks.set(operation, links);
  }
  // Internal callers may supply raw records; the index already normalized them.
  if (!(data.links instanceof CompactLinkStore) && applied.some(({ type }) => type.startsWith("links."))) data.links = index.linkById;
  const hasStructuralGroupEdit = applied.some((operation) => !["groups.update", "groups.restore"].includes(operation.type) && operation.type.startsWith("groups."));
  let compactLinksChanged = false;
  const inverse = [];
  for (const operation of applied) {
    if (isAnnotationOperation(operation)) {
      inverse.unshift(...inverseAnnotationOperation(data, operation));
      applyAnnotationOperation(data, operation);
      continue;
    }
    if (isTreeOperation(operation)) {
      inverse.unshift(inverseTreeOperation(data.tree, operation));
      applyTreeOperation(data.tree, operation);
      continue;
    }
    inverse.unshift(...inverseOperation(data, index, operation));
    applyOperation(data, index, operation, preparedLinks.get(operation));
    if (operation.type === "genes.delete" || operation.type === "genes.restore") {
      // Subsequent edits need the new records; the link indexes are unchanged.
      index = { ...index, geneById: new Map(data.clusters.flatMap((cluster) => cluster.loci
        .flatMap((locus) => locus.genes.map((gene) => [gene.uid, gene])))) };
    }
    if (operation.type === "links.delete" || operation.type === "links.restore") {
      // Later edits need current link order, but not the full adjacency index.
      index.linkById = data.links;
      compactLinksChanged = true;
    }
    if (structuralGroupTypes.has(operation.type)) index.groupById = new Map(data.groups.map((group) => [group.uid, group]));
  }
  // Link-derived grouping is useful for an untouched chart, but a deliberate
  // membership edit makes the user's group assignments authoritative.
  if (hasStructuralGroupEdit) data.config = { ...(data.config || {}), updateGroups: false };
  // Compact edits update the chart-owned index in place. Rebuild its full
  // adjacency once after the transaction; retained views keep their old store.
  if (compactLinksChanged) Object.assign(originalIndex, createChartIndex(data));
  return { data, operations: applied, inverse, effects: operationEffects(applied),
    indexPrepared: compactLinksChanged };
}
