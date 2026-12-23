import { isPlainObject } from "../utils/values.mjs";
import { CompactLinkStore } from "../data/linkStore.mjs";
import { FactorisedMatches } from "../data/factorisedMatches.mjs";
import { MixedLinkStore } from "../data/mixedLinkStore.mjs";
import { normalizeChartData } from "../data/normalize.mjs";
import { createChartState } from "./state.mjs";
import { chartStateFromSnapshot } from "./snapshot.mjs";
import { mergeConfig } from "./config.js";

const projectFormat = "clinker-project", projectVersion = 1;
const linkStore = (value) => value instanceof CompactLinkStore || value instanceof FactorisedMatches || value instanceof MixedLinkStore;

/** Prepare shared records for immediate serialization into owned bytes/objects. */
export function prepareProjectExport({ data, config, state = null, tree }, { base, extensions = {} } = {}) {
  if (!data) throw new Error("Cannot export a project before the chart has rendered.");
  if (!isPlainObject(extensions)) throw new TypeError("Project extensions must be a plain object.");
  const fields = {};
  for (const key of Object.keys(extensions)) {
    const descriptor = Object.getOwnPropertyDescriptor(extensions, key);
    if (!("value" in descriptor)) throw new TypeError("Project export does not support accessors.");
    if (key === "linkEdits") continue;
    Object.defineProperty(fields, key, { value: descriptor.value, enumerable: true });
  }
  const links = data.links;
  let linkEdits;
  if (base !== undefined) {
    if (!linkStore(base) || !base.isUnedited || !linkStore(links) || !links.sharesBase(base)) {
      throw new TypeError("Project export requires its original unedited link base.");
    }
    const { links: omitted, ...rest } = data;
    data = rest;
    linkEdits = links.snapshotEdits();
  } else if (links instanceof FactorisedMatches || links instanceof MixedLinkStore) {
    throw new TypeError("Project export requires the original link base.");
  }
  if (tree !== undefined) data = { ...data, tree };
  return { ...fields, format: projectFormat, version: projectVersion, data, config, state,
    ...(linkEdits ? { linkEdits } : {}) };
}

/** Validate and prepare a project without changing the mounted chart or link base. */
export function prepareProjectImport(snapshot, currentConfig, { base } = {}) {
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) throw new TypeError("A project snapshot must be an object.");
  if (snapshot.format !== projectFormat || snapshot.version !== projectVersion) throw new TypeError("Unsupported ClusterMap project snapshot.");
  if (!snapshot.data || !snapshot.config) throw new TypeError("A project snapshot requires data and config.");
  let source = snapshot.data;
  if (Object.hasOwn(snapshot, "linkEdits")) {
    if (!isPlainObject(source) || Object.hasOwn(source, "links") || !linkStore(base)) {
      throw new TypeError("Project link edits require their original link base.");
    }
    source = { ...source, links: base.applyEdits(snapshot.linkEdits) };
  } else if (base !== undefined) throw new TypeError("Project does not contain link edits for a base.");
  const config = mergeConfig(currentConfig, snapshot.config);
  // Normalization validates both the tree and its presentation against config.
  const data = normalizeChartData(source, config.tree);
  const state = snapshot.state ? chartStateFromSnapshot(data, snapshot.state) : createChartState(data);
  return { data, config, state, hasState: Boolean(snapshot.state), preserveGroups: Array.isArray(source.groups) };
}


// Serialize synchronously so the chart cannot change between chunks. The Blob
// owns its bytes; no chart-owned objects escape after this function returns.
function projectChunks(project, chunkSize = 1024 * 1024) {
  const chunks = [], ancestors = new Set();
  let fragments = [], length = 0;
  const flush = () => { if (length) chunks.push(fragments.join("")); fragments = []; length = 0; };
  const append = (part) => {
    fragments.push(part); length += part.length;
    if (length >= chunkSize) flush();
  };
  const write = (value, inArray = false) => {
    if (value === null || typeof value !== "object") {
      if (typeof value === "undefined" || typeof value === "function" || typeof value === "symbol") {
        if (inArray) append("null");
        return;
      }
      append(JSON.stringify(value));
      return;
    }
    if (value instanceof CompactLinkStore) {
      append("[");
      let first = true;
      for (const link of value.values()) {
        if (!first) append(",");
        first = false;
        write(link, true);
      }
      append("]");
      return;
    }
    if (!Array.isArray(value) && !isPlainObject(value)) {
      throw new TypeError("Project export requires JSON-like plain objects and arrays.");
    }
    if (ancestors.has(value)) throw new TypeError("Cannot serialize a circular project.");
    ancestors.add(value);
    if (Array.isArray(value)) {
      append("[");
      for (let i = 0; i < value.length; i++) {
        if (i) append(",");
        const descriptor = Object.getOwnPropertyDescriptor(value, i);
        if (descriptor && !("value" in descriptor)) throw new TypeError("Project export does not support accessors.");
        write(descriptor?.value, true);
      }
      append("]");
    } else {
      append("{");
      let first = true;
      for (const key of Object.keys(value)) {
        const descriptor = Object.getOwnPropertyDescriptor(value, key);
        if (!("value" in descriptor)) throw new TypeError("Project export does not support accessors.");
        const child = descriptor.value;
        if (child === undefined || typeof child === "function" || typeof child === "symbol") continue;
        if (!first) append(",");
        first = false;
        append(JSON.stringify(key)); append(":"); write(child);
      }
      append("}");
    }
    ancestors.delete(value);
  };
  write(project);
  flush();
  return chunks;
}

export function projectBlob(project, { chunkSize = 1024 * 1024 } = {}) {
  return new Blob(projectChunks(project, chunkSize), { type: "application/json;charset=utf-8" });
}

export function projectObject(project) {
  return JSON.parse(projectChunks(project).join(""));
}
