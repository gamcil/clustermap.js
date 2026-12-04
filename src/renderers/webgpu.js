// Deliberately small, direct WebGPU renderer for the renderer-neutral scene.
// It owns dense geometric marks and annotation rectangles. Canvas still draws
// text and other decorations; SVG provides static export.

import { color } from "d3-color";
import { sameCoordinate } from "../utils/values.mjs";
import { worldViewport } from "../scene/camera.mjs";
import { sceneRecordsInViewport } from "../scene/viewport.mjs";
import { allIndexedIds } from "../scene/spatialIndex.mjs";
import { comparePainterOrder } from "../scene/painterOrder.mjs";
import { figureConfig } from "../ui/theme.mjs";
import { clusterPairKey, endpointGeneId, endpointLocus, projectSceneEndpoint } from "../links/layout.mjs";
import { linkColours } from "../links/style.mjs";
import {
  clusterPreviewInViewport,
  genePolygonForPreview,
  linkGeometryForPreview,
  linkVisibleForPreview,
  recordsForPreview,
  clusterOffsetForPreview,
  geneVisibleForPreview,
  locusGeometryForPreview,
  locusOffsetForPreview,
  previewOffsetsForLocus,
} from "../scene/preview.mjs";
import { annotationOffsetForPreview, annotationPanelsForFrame, annotationPanelsInViewport } from "../annotations/model.mjs";

const shader = /* wgsl */ `
struct Camera {
  // camera x/y, zoom, shared annotation x offset.
  transform: vec4f,
  viewport: vec2f,
  // vec4 alignment leaves two padding floats after viewport.
  // asLine, straight, stroke width, reserved.
  linkStyle: vec4f,
}
@group(0) @binding(0) var<uniform> camera: Camera;
struct ClusterOffsets {
  values: array<vec2f>,
}
@group(0) @binding(1) var<storage, read> clusterOffsets: ClusterOffsets;
struct LinkRecord {
  query: vec4f,
  mate: vec4f,
  fill: vec4f,
  stroke: vec4f,
}
struct LinkRecords {
  values: array<LinkRecord>,
}
struct LinkIndices {
  values: array<u32>,
}
@group(0) @binding(2) var<storage, read> linkRecords: LinkRecords;
@group(0) @binding(3) var<storage, read> linkIndices: LinkIndices;
struct LocusTransforms {
  // x translation, reserved, x scale, flip axis (in retained coordinates).
  values: array<vec4f>,
}
@group(0) @binding(4) var<storage, read> locusTransforms: LocusTransforms;

fn transformPoint(point: vec2f, slot: u32) -> vec2f {
  let transform = locusTransforms.values[slot];
  return vec2f(
    transform.w + (point.x - transform.w) * transform.z + transform.x,
    point.y,
  ) + clusterOffsets.values[slot];
}

fn transformEndpoint(endpoint: vec4f) -> vec4f {
  let slot = u32(endpoint.w);
  let first = transformPoint(vec2f(endpoint.x, endpoint.z), slot);
  let second = transformPoint(vec2f(endpoint.y, endpoint.z), slot);
  return vec4f(first.x, second.x, first.y, endpoint.w);
}

struct VertexInput {
  @location(0) position: vec2f,
  @location(1) colour: vec4f,
  @location(2) transformSlot: f32,
}
struct VertexOutput {
  @builtin(position) position: vec4f,
  @location(0) colour: vec4f,
}

struct RectangleInput {
  @location(0) rect: vec4f,
  @location(1) colour: vec4f,
  @location(2) rowSlot: f32,
}

@vertex fn rectangleVertex(input: RectangleInput, @builtin(vertex_index) vertexIndex: u32) -> VertexOutput {
  var corners = array<vec2f, 6>(
    vec2f(0.0, 0.0), vec2f(1.0, 0.0), vec2f(0.0, 1.0),
    vec2f(0.0, 1.0), vec2f(1.0, 0.0), vec2f(1.0, 1.0),
  );
  // Annotation columns stay aligned when a cluster moves horizontally; only
  // its row translation is inherited. Locus flips never reflect heatmaps.
  let offset = vec2f(camera.transform.w, clusterOffsets.values[u32(input.rowSlot)].y);
  let world = input.rect.xy + corners[vertexIndex] * input.rect.zw + offset;
  let screen = world * camera.transform.z + camera.transform.xy;
  var output: VertexOutput;
  output.position = vec4f(screen.x / camera.viewport.x * 2.0 - 1.0,
    1.0 - screen.y / camera.viewport.y * 2.0, 0.0, 1.0);
  output.colour = input.colour;
  return output;
}

struct StrokeInput {
  @location(0) first: vec2f,
  @location(1) second: vec2f,
  @location(2) colour: vec4f,
  @location(3) transformSlot: f32,
  @location(4) width: f32,
}

@vertex fn vertexMain(input: VertexInput) -> VertexOutput {
  let screen = transformPoint(input.position, u32(input.transformSlot))
    * camera.transform.z + camera.transform.xy;
  var output: VertexOutput;
  output.position = vec4f(
    screen.x / camera.viewport.x * 2.0 - 1.0,
    1.0 - screen.y / camera.viewport.y * 2.0,
    0.0,
    1.0
  );
  output.colour = input.colour;
  return output;
}

// WebGPU line-list primitives are always one *physical* pixel wide. Draw
// gene outlines as quads instead so their configured stroke width matches
// Canvas and SVG at every device-pixel ratio and camera scale.
fn projectStroke(
  worldFirst: vec2f,
  worldSecond: vec2f,
  width: f32,
  corner: u32,
  colour: vec4f,
) -> VertexOutput {
  let first = worldFirst * camera.transform.z + camera.transform.xy;
  let second = worldSecond * camera.transform.z + camera.transform.xy;
  let delta = second - first;
  let segmentLength = max(length(delta), 0.0001);
  let direction = delta / segmentLength;
  let normal = vec2f(-direction.y, direction.x);
  let halfWidth = width * camera.transform.z / 2.0;
  let useSecond = corner == 1u || corner == 2u || corner == 4u;
  let positiveSide = corner == 2u || corner == 4u || corner == 5u;
  // Extending each endpoint by half a stroke joins adjacent edge quads at
  // polygon corners without a CPU-side miter calculation.
  let point = select(first - direction * halfWidth, second + direction * halfWidth, useSecond);
  let screen = point + normal * select(-halfWidth, halfWidth, positiveSide);
  var output: VertexOutput;
  output.position = vec4f(
    screen.x / camera.viewport.x * 2.0 - 1.0,
    1.0 - screen.y / camera.viewport.y * 2.0,
    0.0,
    1.0
  );
  output.colour = colour;
  return output;
}

@vertex fn strokeVertex(
  input: StrokeInput,
  @builtin(vertex_index) vertexIndex: u32,
) -> VertexOutput {
  return projectStroke(
    transformPoint(input.first, u32(input.transformSlot)),
    transformPoint(input.second, u32(input.transformSlot)),
    input.width,
    vertexIndex % 6u,
    input.colour,
  );
}

@fragment fn fragmentMain(input: VertexOutput) -> @location(0) vec4f {
  return input.colour;
}

fn cubic(start: f32, controlA: f32, controlB: f32, end: f32, amount: f32) -> f32 {
  let inverse = 1.0 - amount;
  return inverse * inverse * inverse * start +
    3.0 * inverse * inverse * amount * controlA +
    3.0 * inverse * amount * amount * controlB +
    amount * amount * amount * end;
}

fn ribbonPoint(link: LinkRecord, edge: u32, amount: f32) -> vec2f {
  let query = transformEndpoint(link.query);
  let mate = transformEndpoint(link.mate);
  let queryIsTop = query.z <= mate.z;
  let top = select(mate, query, queryIsTop);
  let bottom = select(query, mate, queryIsTop);
  let topY = top.z;
  let bottomY = bottom.z;
  let topX = select(top.x, top.y, edge == 0u);
  let bottomX = select(bottom.x, bottom.y, edge == 0u);
  let middle = topY + abs(bottomY - topY) / 2.0;
  if (camera.linkStyle.y > 0.5) {
    return vec2f(
      mix(topX, bottomX, amount),
      mix(topY, bottomY, amount)
    );
  }
  return vec2f(
    cubic(topX, topX, bottomX, bottomX, amount),
    cubic(topY, middle, middle, bottomY, amount)
  );
}

fn linkCentrePoint(link: LinkRecord, amount: f32) -> vec2f {
  let query = transformEndpoint(link.query);
  let mate = transformEndpoint(link.mate);
  let queryX = (query.x + query.y) / 2.0;
  let mateX = (mate.x + mate.y) / 2.0;
  let queryY = query.z;
  let mateY = mate.z;
  if (camera.linkStyle.y > 0.5) {
    return vec2f(mix(queryX, mateX, amount), mix(queryY, mateY, amount));
  }
  let middle = (queryY + mateY) / 2.0;
  return vec2f(
    cubic(queryX, queryX, mateX, mateX, amount),
    cubic(queryY, middle, middle, mateY, amount)
  );
}

fn projectWorld(point: vec2f, colour: vec4f) -> VertexOutput {
  let screen = point * camera.transform.z + camera.transform.xy;
  var output: VertexOutput;
  output.position = vec4f(
    screen.x / camera.viewport.x * 2.0 - 1.0,
    1.0 - screen.y / camera.viewport.y * 2.0,
    0.0,
    1.0
  );
  output.colour = colour;
  return output;
}

@vertex fn linkFillVertex(
  @builtin(vertex_index) vertexIndex: u32,
  @builtin(instance_index) instanceIndex: u32
) -> VertexOutput {
  let link = linkRecords.values[linkIndices.values[instanceIndex]];
  if (camera.linkStyle.x > 0.5) {
    return projectWorld(linkCentrePoint(link, 0.0), vec4f(link.fill.rgb, 0.0));
  }
  let segment = vertexIndex / 6u;
  let corner = vertexIndex % 6u;
  let start = f32(segment) / 10.0;
  let end = select(f32(segment + 1u) / 10.0, 1.0, camera.linkStyle.y > 0.5);
  var edge = 0u;
  var amount = start;
  if (corner == 1u || corner == 3u) {
    amount = end;
  } else if (corner == 4u) {
    edge = 1u;
    amount = end;
  } else if (corner == 2u || corner == 5u) {
    edge = 1u;
  }
  return projectWorld(ribbonPoint(link, edge, amount), link.fill);
}

@vertex fn linkEdgeVertex(
  @builtin(vertex_index) vertexIndex: u32,
  @builtin(instance_index) instanceIndex: u32
) -> VertexOutput {
  let link = linkRecords.values[linkIndices.values[instanceIndex]];
  var segment = vertexIndex / 6u;
  let corner = vertexIndex % 6u;
  if (camera.linkStyle.y > 0.5 && camera.linkStyle.x <= 0.5) {
    if (segment == 1u) { segment = 10u; }
    else if (segment == 2u) { segment = 20u; }
    else if (segment == 3u) { segment = 21u; }
  }
  if (camera.linkStyle.x > 0.5) {
    if (segment >= 10u) {
      return projectWorld(linkCentrePoint(link, 0.0), vec4f(link.stroke.rgb, 0.0));
    }
    return projectStroke(
      linkCentrePoint(link, f32(segment) / 10.0),
      linkCentrePoint(link, select(f32(segment + 1u) / 10.0, 1.0, camera.linkStyle.y > 0.5)),
      camera.linkStyle.z,
      corner,
      link.stroke,
    );
  }
  if (segment < 10u) {
    return projectStroke(
      ribbonPoint(link, 0u, f32(segment) / 10.0),
      ribbonPoint(link, 0u, select(f32(segment + 1u) / 10.0, 1.0, camera.linkStyle.y > 0.5)),
      camera.linkStyle.z,
      corner,
      link.stroke,
    );
  }
  if (segment < 20u) {
    return projectStroke(
      ribbonPoint(link, 1u, f32(segment - 10u) / 10.0),
      ribbonPoint(link, 1u, select(f32(segment - 9u) / 10.0, 1.0, camera.linkStyle.y > 0.5)),
      camera.linkStyle.z,
      corner,
      link.stroke,
    );
  }
  if (segment == 20u) {
    return projectStroke(ribbonPoint(link, 0u, 0.0), ribbonPoint(link, 1u, 0.0), camera.linkStyle.z, corner, link.stroke);
  }
  return projectStroke(ribbonPoint(link, 0u, 1.0), ribbonPoint(link, 1u, 1.0), camera.linkStyle.z, corner, link.stroke);
}`;

function rgba(value, fallback = [0.6, 0.6, 0.6, 1]) {
  const colour = color(value)?.rgb();
  return colour
    ? [Number.isFinite(colour.r) ? colour.r / 255 : 0,
      Number.isFinite(colour.g) ? colour.g / 255 : 0,
      Number.isFinite(colour.b) ? colour.b / 255 : 0, colour.opacity ?? 1]
    : fallback;
}

function pushStrokeSegment(vertices, first, second, colour, clusterSlot, width) {
  vertices.push(...first, ...second, ...colour, clusterSlot, width);
}

const GENE_TRIANGLE_INDICES = [0, 1, 6, 1, 5, 6, 1, 2, 5, 2, 4, 5, 2, 3, 4];

function pushGene(
  vertices,
  edges,
  gene,
  colour,
  points = gene.polygon,
  stroke = [0, 0, 0, 1],
  clusterSlot = 0,
  strokeWidth = 1
) {
  if (points.length !== 14) return;
  // The seven-point gene arrow is concave at its shaft/arrow junction. This
  // fixed triangulation matches the Canvas/SVG polygon without a general
  // triangulation dependency.
  for (const index of GENE_TRIANGLE_INDICES) {
    vertices.push(points[index * 2], points[index * 2 + 1], ...colour, clusterSlot);
  }
  for (let index = 0; index < 7; index += 1) {
    const next = (index + 1) % 7;
    edges.push(points[index * 2], points[index * 2 + 1], points[next * 2], points[next * 2 + 1],
      ...stroke, clusterSlot, strokeWidth);
  }
}

// A committed trim can make a gene or link invisible in the retained scene.
// Keep its GPU range while the containing locus remains trimmed: a later
// handle drag may expand the boundary and must be able to reveal it without a
// complete scene rebuild.
function locusCanChangeTrimVisibility(locus) {
  return (
    locus?.state?.start > locus?.source?.start ||
    locus?.state?.end < locus?.source?.end
  );
}

function transparent(colour) {
  return [colour[0], colour[1], colour[2], 0];
}

function geneVertices(gene, scales, preview = null, clusterSlot = 0, strokeWidth = 1, strokeColour = "black") {
  const fill = [];
  const edge = [];
  const visible = geneVisibleForPreview(preview, gene);
  const colour = rgba(gene.source.colour || scales.colour(scales.group(gene.source.uid)));
  pushGene(
    fill,
    edge,
    gene,
    visible ? colour : transparent(colour),
    genePolygonForPreview(preview, gene, { includeClusterOffset: false }),
    visible ? rgba(strokeColour) : [0, 0, 0, 0],
    clusterSlot,
    strokeWidth
  );
  return { genes: new Float32Array(fill), geneEdges: new Float32Array(edge) };
}

function linkEndpointForGpu(gene, clusterSlot, offsetX = 0, offsetY = 0) {
  const forward = gene.display.strand === 1;
  return [
    (forward ? gene.bounds.minX : gene.bounds.maxX) - offsetX,
    (forward ? gene.bounds.maxX : gene.bounds.minX) - offsetX,
    gene.locus.y + gene.locus.track.y - offsetY,
    clusterSlot,
  ];
}

function linkRecordForGpu(scene, link, scales, config, locusSlots, clusterOffsetX = () => 0, clusterOffsetY = () => 0,
  values = new Float32Array(16), offset = 0) {
  const query = endpointLocus(link.source.query, scene), target = endpointLocus(link.source.target, scene);
  if (!query || !target) return null;
  const endpoint = (source, locus, reverse = false) => {
    const x = clusterOffsetX(locus.cluster.uid), y = clusterOffsetY(locus.cluster.uid);
    const slot = locusSlots.get(locus.source.uid);
    if (source.kind !== "span") {
      const values = linkEndpointForGpu(scene.genes.get(endpointGeneId(source)), slot, x, y);
      return reverse ? [values[1], values[0], values[2], values[3]] : values;
    }
    const projected = projectSceneEndpoint(source, scene);
    if (!projected) return null;
    const [a, b, row] = projected.anchors;
    return [(reverse ? b : a) - x, (reverse ? a : b) - x, row - y, slot];
  };
  const queryValues = endpoint(link.source.query, query), targetValues = endpoint(link.source.target, target,
    link.source.orientation === -1 && (link.source.query.kind === "span" || link.source.target.kind === "span"));
  if (!queryValues || !targetValues) return null;
  const colours = linkColours(link.source, scales, config);
  const fill = rgba(colours.fill), stroke = rgba(colours.stroke);
  fill[3] *= link.opacity ?? 1;
  stroke[3] *= link.opacity ?? 1;
  values.set(queryValues, offset);
  values.set(targetValues, offset + 4);
  values.set(fill, offset + 8);
  values.set(stroke, offset + 12);
  return values;
}

function sceneLinkCandidates(scene) {
  // Projected adjacent links are already indexed, including hidden trimmed
  // links. Reuse them instead of expanding every pair a second time.
  if (scene.index?.links?.boundsById && !scene.animationLinkIds?.length) {
    return allIndexedIds(scene.index.links).map((uid) => scene.links.get(uid)).filter(Boolean);
  }
  if (!scene.clusterOrder || !scene.linksByClusterPair) return [...scene.links.values()];
  const ids = new Set(scene.animationLinkIds || []);
  for (let i = 1; i < scene.clusterOrder.length; i++) {
    if (scene.initialVisibleClusters && (!scene.initialVisibleClusters.has(scene.clusterOrder[i-1]) || !scene.initialVisibleClusters.has(scene.clusterOrder[i]))) continue;
    for (const uid of scene.linksByClusterPair.get(clusterPairKey(scene.clusterOrder[i - 1], scene.clusterOrder[i])) || []) ids.add(uid);
  }
  return [...ids].map((uid) => scene.links.get(uid)).filter(Boolean).sort((a, b) => comparePainterOrder(a.order, b.order));
}

// A row translation can reuse gene and track vertices with the same cluster
// transforms used by dragging. Reject any change in local geometry.
function animationRowOffsets(base, frame) {
  if (!base || !frame.changes || !frame.animationLinkIds ||
      base.clusters.size !== frame.clusters.size || base.loci.size !== frame.loci.size ||
      base.genes.size !== frame.genes.size) return null;
  const offsets = new Map();
  for (const [uid, cluster] of frame.clusters) {
    const before = base.clusters.get(uid);
    if (!before || !Number.isFinite(cluster.x) || !Number.isFinite(cluster.y) ||
        !Number.isFinite(before.x) || !Number.isFinite(before.y)) return null;
    offsets.set(uid, { x: cluster.x - before.x, y: cluster.y - before.y });
  }
  for (const [uid, locus] of frame.loci) {
    const before = base.loci.get(uid), offset = offsets.get(locus.cluster.uid);
    if (!before || !offset || !sameCoordinate(locus.x, before.x + offset.x) ||
        !sameCoordinate(locus.y, before.y + offset.y) ||
        !sameCoordinate(locus.track.x1, before.track.x1) || !sameCoordinate(locus.track.x2, before.track.x2) ||
        !sameCoordinate(locus.track.y, before.track.y)) return null;
  }
  for (const [uid, gene] of frame.genes) {
    const before = base.genes.get(uid), offset = offsets.get(gene.locus.cluster.uid);
    if (!before || !offset || before.source !== gene.source || before.visible !== gene.visible ||
        before.polygon.length !== gene.polygon.length) return null;
    for (let i = 0; i < gene.polygon.length; i++) {
      if (!sameCoordinate(gene.polygon[i], before.polygon[i] + (i % 2 ? offset.y : offset.x))) return null;
    }
  }
  return offsets;
}

function buildLinkRecords(scene, links, scales, config, locusSlots, device, offsetX, offsetY) {
  const retained = links.filter((link) => (link.allowed !== false || link.visible) &&
    endpointLocus(link.source.query, scene) && endpointLocus(link.source.target, scene));
  checkBufferSize(device, retained.length * 16 * 4, "link records", true);
  const values = new Float32Array(retained.length * 16), indexByUid = new Map();
  for (const link of retained) {
    const record = linkRecordForGpu(scene, link, scales, config, locusSlots, offsetX, offsetY, values, indexByUid.size * 16);
    if (!record) continue;
    indexByUid.set(link.source.uid, indexByUid.size);
  }
  return { values, indexByUid };
}

function trackVertices(locus, config, preview = null, clusterSlot = 0) {
  const geometry = locusGeometryForPreview(preview, locus);
  const { x, y: previewY } = geometry.offsets || { x: 0, y: 0 };
  const y = preview?.type === "cluster-drag" ? 0 : previewY;
  const track = geometry.track || locus.track;
  const vertices = [];
  pushStrokeSegment(
    vertices,
    [locus.x + track.x1 + x, locus.y + track.y + y],
    [locus.x + track.x2 + x, locus.y + track.y + y],
    rgba(config.locus.trackBar.colour, [0.07, 0.07, 0.07, 1]),
    clusterSlot,
    config.locus.trackBar.stroke
  );
  return new Float32Array(vertices);
}

function geometryBuffer() {
  let data = new Float32Array(0), length = 0;
  return {
    append(values) {
      const offset = length;
      length += values.length;
      if (length > data.length) {
        const next = new Float32Array(Math.max(length, 4096, Math.ceil(data.length * 1.5)));
        next.set(data.subarray(0, offset)); data = next;
      }
      data.set(values, offset);
      return { offset, length: values.length };
    },
    finish: () => data.subarray(0, length),
  };
}

function translateVertices(values, offsetX, offsetY, stride) {
  if (!offsetX && !offsetY) return values;
  const translated = new Float32Array(values);
  for (let index = 0; index < translated.length; index += stride) {
    translated[index] -= offsetX;
    translated[index + 1] -= offsetY;
    if (stride === 10) {
      translated[index + 2] -= offsetX;
      translated[index + 3] -= offsetY;
    }
  }
  return translated;
}

function buildGeometry(scene, scales, config, selection = null) {
  const genes = geometryBuffer();
  const geneEdges = geometryBuffer(), tracks = geometryBuffer();
  const ranges = { genes: new Map(), loci: new Map() };
  const slots = new Map(
    [...scene.clusters.keys()].map((uid, index) => [uid, index + 1])
  );
  // Each locus gets one slot shared by its genes, track, and link endpoints.
  // Cluster slots retain committed translations; locus slots inherit them.
  const locusSlots = new Map();
  let nextSlot = slots.size + 1;
  for (const uid of scene.loci.keys()) {
    locusSlots.set(uid, nextSlot++);
  }
  // Incremental uploads need only newly materialized genes. Their insertion
  // order matches the scene, so do not scan every previously visited row.
  const selectedGenes = selection ? [...selection].map((uid) => scene.genes.get(uid)).filter(Boolean) : scene.genes.values();
  for (const gene of selectedGenes) {
    // Retain hidden genes belonging to committed trims so a later drag can
    // reveal them by changing alpha in-place. Other hidden records stay out
    // of the dense buffer as before.
    if (!gene.visible && !locusCanChangeTrimVisibility(gene.locus)) continue;
    const vertices = geneVertices(
      gene,
      scales,
      null,
      locusSlots.get(gene.locus.source.uid),
      config.gene.shape.strokeWidth, config.gene.shape.stroke
    );
    ranges.genes.set(gene.source.uid, {
      genes: genes.append(vertices.genes),
      geneEdges: geneEdges.append(vertices.geneEdges),
    });
  }
  for (const locus of scene.loci.values()) {
    if (selection) continue;
    ranges.loci.set(locus.source.uid, {
      tracks: tracks.append(trackVertices(locus, config, null, locusSlots.get(locus.source.uid))),
    });
  }
  return {
    data: {
      tracks: tracks.finish(),
      genes: genes.finish(),
      geneEdges: geneEdges.finish(),
    },
    ranges,
    clusterSlots: slots,
    locusSlots,
    slotCount: nextSlot,
  };
}

function isLocusTransformPreview(preview) {
  return ["locus-offsets", "locus-flip"].includes(preview?.type);
}

function checkBufferSize(device, size, label, storage = false) {
  const limits = device.limits;
  if (size > (limits?.maxBufferSize ?? Infinity)) {
    throw new RangeError(`WebGPU ${label} buffer requires ${size} bytes, exceeding maxBufferSize ${limits.maxBufferSize}.`);
  }
  if (storage && size > (limits?.maxStorageBufferBindingSize ?? Infinity)) {
    throw new RangeError(`WebGPU ${label} buffer requires ${size} bytes, exceeding maxStorageBufferBindingSize ${limits.maxStorageBufferBindingSize}.`);
  }
}

function bufferFor(device, existing, data) {
  if (!data.byteLength) { existing?.destroy(); return null; }
  checkBufferSize(device, data.byteLength, "geometry");
  if (!existing || existing.size < data.byteLength) {
    existing?.destroy();
    existing = device.createBuffer({
      size: Math.max(data.byteLength, 4),
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
    });
  }
  device.queue.writeBuffer(existing, 0, data);
  return existing;
}

/** Create an opt-in direct WebGPU renderer for dense scene geometry. */
export async function createWebGpuRenderer(canvas, options = {}) {
  if (!globalThis.navigator?.gpu) return null;
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) return null;
  const device = await adapter.requestDevice();
  try { return await initializeWebGpuRenderer(canvas, device, options); }
  catch (error) { device.destroy(); throw error; }
}

async function initializeWebGpuRenderer(canvas, device, { onError = () => {} } = {}) {
  const context = canvas.getContext("webgpu");
  if (!context) { device.destroy(); return null; }
  const format = navigator.gpu.getPreferredCanvasFormat();
  const module = device.createShaderModule({ code: shader });
  // Browser implementations are allowed to defer WGSL validation until a
  // pipeline is created, which otherwise produces an unhelpful “pipeline is
  // invalid” message. Surface compiler locations and let clusterMap use its
  // established Canvas fallback instead.
  const diagnostics = await module.getCompilationInfo();
  const errors = diagnostics.messages.filter((message) => message.type === "error");
  if (errors.length) {
    throw new Error(
      `WebGPU shader compilation failed:\n${errors
        .map((message) => `line ${message.lineNum}:${message.linePos} ${message.message}`)
        .join("\n")}`
    );
  }
  const vertexBuffers = [{
    arrayStride: 28,
    attributes: [
      { shaderLocation: 0, offset: 0, format: "float32x2" },
      { shaderLocation: 1, offset: 8, format: "float32x4" },
      { shaderLocation: 2, offset: 24, format: "float32" },
    ],
  }];
  const strokeVertexBuffers = [{
    // first.xy, second.xy, colour.rgba, cluster slot, world-space stroke width
    arrayStride: 40,
    attributes: [
      { shaderLocation: 0, offset: 0, format: "float32x2" },
      { shaderLocation: 1, offset: 8, format: "float32x2" },
      { shaderLocation: 2, offset: 16, format: "float32x4" },
      { shaderLocation: 3, offset: 32, format: "float32" },
      { shaderLocation: 4, offset: 36, format: "float32" },
    ],
    stepMode: "instance",
  }];
  const bindGroupLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: "uniform" } },
      { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: "read-only-storage" } },
      { binding: 2, visibility: GPUShaderStage.VERTEX, buffer: { type: "read-only-storage" } },
      { binding: 3, visibility: GPUShaderStage.VERTEX, buffer: { type: "read-only-storage" } },
      { binding: 4, visibility: GPUShaderStage.VERTEX, buffer: { type: "read-only-storage" } },
    ],
  });
  const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [bindGroupLayout] });
  const target = [{
    format,
    blend: {
      color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha" },
      alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha" },
    },
  }];
  const createPipeline = device.createRenderPipelineAsync
    ? (descriptor) => device.createRenderPipelineAsync(descriptor)
    : (descriptor) => Promise.resolve(device.createRenderPipeline(descriptor));
  const pipeline = await createPipeline({
    layout: pipelineLayout,
    vertex: { module, entryPoint: "vertexMain", buffers: vertexBuffers },
    fragment: { module, entryPoint: "fragmentMain", targets: target },
    primitive: { topology: "triangle-list" },
  });
  const strokePipeline = await createPipeline({
    layout: pipelineLayout,
    vertex: { module, entryPoint: "strokeVertex", buffers: strokeVertexBuffers },
    fragment: { module, entryPoint: "fragmentMain", targets: target },
    primitive: { topology: "triangle-list" },
  });
  const linkPipeline = await createPipeline({
    layout: pipelineLayout,
    vertex: { module, entryPoint: "linkFillVertex" },
    fragment: { module, entryPoint: "fragmentMain", targets: target },
    primitive: { topology: "triangle-list" },
  });
  const linkLinePipeline = await createPipeline({
    layout: pipelineLayout,
    vertex: { module, entryPoint: "linkEdgeVertex" },
    fragment: { module, entryPoint: "fragmentMain", targets: target },
    primitive: { topology: "triangle-list" },
  });
  // Annotation-only pipeline: ordinary synteny charts never compile it.
  let rectanglePipeline = null;
  const rectanglePipelineDescriptor = {
    layout: pipelineLayout,
    vertex: { module, entryPoint: "rectangleVertex", buffers: [{
      arrayStride: 36,
      stepMode: "instance",
      attributes: [
        { shaderLocation: 0, offset: 0, format: "float32x4" },
        { shaderLocation: 1, offset: 16, format: "float32x4" },
        { shaderLocation: 2, offset: 32, format: "float32" },
      ],
    }] },
    fragment: { module, entryPoint: "fragmentMain", targets: target },
    primitive: { topology: "triangle-list" },
  };
  const uniform = device.createBuffer({ size: 48, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  let clusterOffsetBuffer = device.createBuffer({
    size: 8,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  });
  let clusterOffsetCapacity = 1;
  // Each cluster owns a world-space x/y translation. Reusing this tiny
  // buffer lets committed cluster moves avoid rebuilding every gene vertex.
  let clusterBaseOffsets = new Float32Array(clusterOffsetCapacity * 2);
  let linkRecordBuffer = device.createBuffer({
    // A runtime-sized WGSL array must fit at least one LinkRecord, even when
    // the chart has no links. Validation also applies to zero-instance draws.
    size: 64,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  });
  let linkRecordCapacity = 16;
  let previewLinkRecordBuffer = device.createBuffer({ size: 64, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  let previewLinkRecordCapacity = 16;
  let usingPreviewLinkRecords = false;
  let linkIndexBuffer = device.createBuffer({
    size: 4,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  });
  let linkIndexCapacity = 1;
  let locusTransformBuffer = device.createBuffer({
    size: 16,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  });
  let locusTransformCapacity = 1;
  const createBindGroup = () => device.createBindGroup({
    layout: bindGroupLayout,
    entries: [
      { binding: 0, resource: { buffer: uniform } },
      { binding: 1, resource: { buffer: clusterOffsetBuffer } },
      { binding: 2, resource: { buffer: usingPreviewLinkRecords ? previewLinkRecordBuffer : linkRecordBuffer } },
      { binding: 3, resource: { buffer: linkIndexBuffer } },
      { binding: 4, resource: { buffer: locusTransformBuffer } },
    ],
  });
  let bindGroup = createBindGroup();
  const geometryBuffers = { tracks: [], genes: [], geneEdges: [] };
  let previewLinkCount = 0;
  let linkIndicesCulled = false;
  let culledLinkIds = null;
  let retainedClusterGeometry = false;
  let linkRecordIndexByUid = new Map();
  let linkRecordValues = new Float32Array(0);
  let clusterPreviewIndexCache = new Map();
  let uploadedPreviewRecords = null;
  let scene = null;
  let preview = null;
  let geometry = null, geometryConfig = null, animationBaseScene = null;
  let patchedRecords = null;
  let trimLinks = null;
  let configured = false;
  let annotationBuffer = null, annotationKeyBuffer = null;
  let annotationCount = 0, annotationKeyCount = 0;
  let annotationPanels = null, annotationKeyPreview = null, annotationGroupRows = null;
  const annotationRows = new Map(), annotationKeys = new Map();

  const appendRectangle = (values, rect, x, y, slot = 0) => {
    values.push(x + rect.x, y + rect.y, rect.width, rect.height, ...rgba(rect.fill), slot);
  };
  const patchAnnotationCells = (panels) => {
    if (!annotationPanels || panels.length !== annotationPanels.length) return false;
    const patches = [];
    for (let i = 0; i < panels.length; i++) {
      const panel = panels[i], before = annotationPanels[i];
      if (panel.uid !== before.uid || panel.x !== before.x || panel.rowOffset !== before.rowOffset ||
          panel.rows.length !== before.rows.length) return false;
      for (let j = 0; j < panel.rows.length; j++) {
        const row = panel.rows[j], oldRow = before.rows[j];
        if (row === oldRow) continue;
        if (row.uid !== oldRow.uid || row.cells.length !== oldRow.cells.length) return false;
        const offsets = annotationRows.get(panel.uid).get(row.uid);
        const slot = geometry.clusterSlots.get(row.uid);
        const y = (animationBaseScene || scene).clusters.get(row.uid).y + panel.rowOffset - clusterBaseOffsets[slot * 2 + 1];
        for (let k = 0; k < row.cells.length; k++) {
          const rects = row.cells[k].rects, oldRects = oldRow.cells[k].rects;
          if (rects.length !== oldRects.length) return false;
          if (rects === oldRects || rects.every((rect, n) =>
            ["x", "y", "width", "height", "fill"].every((key) => rect[key] === oldRects[n][key]))) continue;
          const offset = offsets[k], last = patches[patches.length - 1];
          const patch = last && last.offset + last.values.length / 9 === offset
            ? last : { offset, values: [] };
          if (patch !== last) patches.push(patch);
          for (const rect of rects) appendRectangle(patch.values, rect, panel.x, y, slot);
        }
      }
    }
    // Validate all ranges before writing: a changed rectangle count requires rebuilding offsets.
    for (const { offset, values } of patches) {
      device.queue.writeBuffer(annotationBuffer, offset * 9 * 4, new Float32Array(values));
    }
    return true;
  };
  const updateAnnotations = (nextPreview) => {
    if (!scene.annotationPanels?.length) {
      annotationBuffer?.destroy(); annotationKeyBuffer?.destroy();
      annotationBuffer = annotationKeyBuffer = null;
      annotationCount = annotationKeyCount = 0;
      annotationPanels = scene.annotationPanels; annotationKeyPreview = annotationGroupRows = null;
      annotationRows.clear(); annotationKeys.clear();
      return;
    }
    const changed = annotationPanels !== scene.annotationPanels;
    const cellsChanged = changed && (!annotationPanels || annotationPanels.length !== scene.annotationPanels.length ||
      scene.annotationPanels.some((panel, i) => {
        const before = annotationPanels[i];
        return panel.uid !== before.uid || panel.rows !== before.rows || panel.x !== before.x || panel.rowOffset !== before.rowOffset;
      }));
    const patched = cellsChanged && patchAnnotationCells(scene.annotationPanels);
    if (changed) annotationPanels = scene.annotationPanels;
    if (cellsChanged && !patched) {
      annotationRows.clear();
      const values = [];
      for (const panel of annotationPanels || []) {
        const rows = new Map(); annotationRows.set(panel.uid, rows);
        for (const row of panel.rows) {
          const offsets = [];
          const slot = geometry.clusterSlots.get(row.uid);
          // Retained gene geometry may still use an earlier row order. Remove
          // that baseline from new cell instances before the GPU adds it back.
          const y = (animationBaseScene || scene).clusters.get(row.uid).y + panel.rowOffset - clusterBaseOffsets[slot * 2 + 1];
          for (const cell of row.cells) {
            offsets.push(values.length / 9);
            for (const rect of cell.rects) appendRectangle(values, rect, panel.x, y, slot);
          }
          offsets.push(values.length / 9); rows.set(row.uid, offsets);
        }
      }
      annotationCount = values.length / 9;
      if (annotationCount) annotationBuffer = bufferFor(device, annotationBuffer, new Float32Array(values));
    }
    // Keys follow the current bottom row. Only this small buffer changes
    // during a row drag; cells remain retained and use cluster transforms.
    const keyPreview = nextPreview?.type === "cluster-drag" || nextPreview?.clusterOffsets?.size ? nextPreview : null;
    const groupRows = annotationPanels.some((panel) => panel.markerGroups || panel.definition.showYAxisLine || panel.definition.showXGridLines) ? scene.clusters : null;
    if (changed || annotationKeyPreview !== keyPreview || annotationGroupRows !== groupRows) {
      annotationGroupRows = groupRows;
      annotationKeyPreview = keyPreview;
      annotationKeys.clear();
      const values = [];
      for (const panel of annotationPanelsForFrame(scene, keyPreview)) {
        annotationKeys.set(panel.uid, values.length / 9);
        for (const rect of panel.rects) appendRectangle(values, rect, panel.x, 0);
      }
      annotationKeyCount = values.length / 9;
      if (annotationKeyCount) annotationKeyBuffer = bufferFor(device, annotationKeyBuffer, new Float32Array(values));
    }
  };

  const annotationDrawRanges = (nextPreview, viewport) => {
    const bounds = scene.figureBounds;
    if (!nextPreview && bounds && viewport.minX <= bounds.minX && viewport.maxX >= bounds.maxX &&
        viewport.minY <= bounds.minY && viewport.maxY >= bounds.maxY) {
      if (!scene.annotationPanels.some((panel) => panel.definition.showXGridLines)) {
        return { background: [], cells: annotationCount ? [[0, annotationCount]] : [], keys: annotationKeyCount ? [[0, annotationKeyCount]] : [] };
      }
      const background = [], keys = [];
      for (let i = 0; i < scene.annotationPanels.length; i++) {
        const panel = scene.annotationPanels[i], first = annotationKeys.get(panel.uid);
        const end = i + 1 < scene.annotationPanels.length ? annotationKeys.get(scene.annotationPanels[i + 1].uid) : annotationKeyCount;
        const middle = first + (panel.definition.showXGridLines ? panel.gridX?.length ?? 0 : 0);
        if (middle > first) background.push([first, middle]);
        if (end > middle) keys.push([middle, end]);
      }
      return { background, cells: annotationCount ? [[0, annotationCount]] : [], keys };
    }
    const cells = [], keys = [], background = [];
    for (const panel of annotationPanelsInViewport(scene, nextPreview, viewport, { labels: false })) {
      const rows = annotationRows.get(panel.uid);
      for (const row of panel.rows) {
        const offsets = rows.get(row.uid);
        cells.push([offsets[row.firstCell], offsets[row.lastCell]]);
      }
      const base = annotationKeys.get(panel.uid);
      for (const rect of panel.rects) (rect.background ? background : keys).push([base + rect.keyIndex, base + rect.keyIndex + 1]);
    }
    const merge = (ranges) => {
      ranges.sort((a, b) => a[0] - b[0]);
      const result = [];
      for (const range of ranges) {
        const last = result[result.length - 1];
        if (last && last[1] >= range[0]) last[1] = Math.max(last[1], range[1]);
        else if (range[1] > range[0]) result.push(range);
      }
      return result;
    };
    return { background: merge(background), cells: merge(cells), keys: merge(keys) };
  };

  const resizeStorageBuffer = (buffer, capacity, values) => {
    if (values.byteLength <= capacity * 4) return { buffer, capacity, resized: false };
    checkBufferSize(device, values.byteLength, "storage", true);
    buffer.destroy();
    return {
      buffer: device.createBuffer({
        size: Math.max(values.byteLength, 4),
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      }),
      capacity: Math.ceil(values.byteLength / 4),
      resized: true,
    };
  };

  const uploadLinkRecords = (records) => {
    trimLinks = null;
    const resized = resizeStorageBuffer(linkRecordBuffer, linkRecordCapacity, records.values);
    linkRecordBuffer = resized.buffer;
    linkRecordCapacity = resized.capacity;
    if (records.values.byteLength) device.queue.writeBuffer(linkRecordBuffer, 0, records.values);
    linkRecordIndexByUid = records.indexByUid;
    linkRecordValues = records.values;
    clusterPreviewIndexCache = new Map();
    uploadedPreviewRecords = null;
    bindGroup = createBindGroup();
  };

  const clusterPreviewLinkRecords = (nextPreview, viewport, scales, config) => {
    const { pairs } = clusterPreviewInViewport(scene, nextPreview, viewport);
    const cacheKey = `${config.link.threshold}:${[...pairs].sort().join("|")}`;
    const cached = clusterPreviewIndexCache.get(cacheKey);
    if (cached) return cached;
    const links = [];
    for (const pair of pairs) for (const uid of scene.linksByClusterPair?.get(pair) || []) {
      const link = scene.links.get(uid);
      if (link && linkVisibleForPreview(scene, link, nextPreview, config)) links.push(link);
    }
    links.sort((a, b) => comparePainterOrder(a.order, b.order));
    const offset = (uid, axis) => {
      const slot = geometry.clusterSlots.get(uid);
      return slot === undefined ? 0 : clusterBaseOffsets[slot * 2 + axis];
    };
    const records = buildLinkRecords(scene, links, scales, config, geometry.locusSlots, device,
      (uid) => offset(uid, 0), (uid) => offset(uid, 1));
    const result = { records, indices: Uint32Array.from({ length: records.indexByUid.size }, (_, i) => i) };
    clusterPreviewIndexCache.clear();
    clusterPreviewIndexCache.set(cacheKey, result);
    return result;
  };

  const usePreviewLinkRecords = (enabled) => {
    if (usingPreviewLinkRecords !== enabled) { usingPreviewLinkRecords = enabled; bindGroup = createBindGroup(); }
  };

  const uploadClusterPreviewRecords = (records) => {
    if (uploadedPreviewRecords === records) { usePreviewLinkRecords(true); return; }
    const resized = resizeStorageBuffer(previewLinkRecordBuffer, previewLinkRecordCapacity, records.values);
    previewLinkRecordBuffer = resized.buffer;
    previewLinkRecordCapacity = resized.capacity;
    if (records.values.byteLength) device.queue.writeBuffer(previewLinkRecordBuffer, 0, records.values);
    // The buffer may have grown while it was already bound.
    usingPreviewLinkRecords = true;
    uploadedPreviewRecords = records;
    bindGroup = createBindGroup();
  };

  const uploadPreviewLinkIndices = (values, culled = false, ids = null) => {
    const resized = resizeStorageBuffer(linkIndexBuffer, linkIndexCapacity, values);
    linkIndexBuffer = resized.buffer;
    linkIndexCapacity = resized.capacity;
    if (values.byteLength) device.queue.writeBuffer(linkIndexBuffer, 0, values);
    previewLinkCount = values.length;
    linkIndicesCulled = culled;
    culledLinkIds = ids;
    // Recreating a bind group per pointer frame costs more than the tiny
    // index upload. It is needed only if the backing buffer grew.
    if (resized.resized) bindGroup = createBindGroup();
  };

  const updateClusterOffsets = (nextPreview) => {
    const size = geometry?.slotCount || 1;
    if (size > clusterOffsetCapacity) {
      checkBufferSize(device, size * 8, "cluster offsets", true);
      clusterOffsetBuffer.destroy();
      clusterOffsetBuffer = device.createBuffer({
        size: size * 8,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      });
      clusterOffsetCapacity = size;
      clusterBaseOffsets = new Float32Array(clusterOffsetCapacity * 2);
      bindGroup = createBindGroup();
    }
    const offsets = new Float32Array(clusterOffsetCapacity * 2);
    offsets.set(clusterBaseOffsets);
    if (nextPreview?.type === "cluster-drag" || (nextPreview?.type === "locus-flip" && nextPreview.clusterOffsets)) {
      for (const [uid, offset] of nextPreview.clusterOffsets) {
        const slot = geometry?.clusterSlots?.get(uid);
        if (slot !== undefined) offsets[slot * 2 + 1] += offset;
      }
    }
    if (nextPreview?.type === "cluster-translation") {
      for (const [uid, offset] of nextPreview.clusterOffsets) {
        const slot = geometry?.clusterSlots?.get(uid);
        if (slot !== undefined) { offsets[slot * 2] += offset.x; offsets[slot * 2 + 1] += offset.y; }
      }
    }
    // Locus slots inherit their cluster's retained and transient translation.
    for (const [uid, slot] of geometry?.locusSlots || []) {
      const locus = scene?.loci.get(uid);
      const clusterSlot = geometry.clusterSlots.get(locus?.cluster.uid);
      offsets[slot * 2] = offsets[clusterSlot * 2];
      offsets[slot * 2 + 1] = offsets[clusterSlot * 2 + 1];
    }
    device.queue.writeBuffer(clusterOffsetBuffer, 0, offsets);
  };

  const updateLocusTransforms = (nextPreview) => {
    const size = geometry?.slotCount || 1;
    if (size > locusTransformCapacity) {
      checkBufferSize(device, size * 16, "locus transforms", true);
      locusTransformBuffer.destroy();
      locusTransformBuffer = device.createBuffer({
        size: size * 16,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      });
      locusTransformCapacity = size;
      bindGroup = createBindGroup();
    }
    const transforms = new Float32Array(locusTransformCapacity * 4);
    for (let slot = 0; slot < locusTransformCapacity; slot++) transforms[slot * 4 + 2] = 1;
    if (isLocusTransformPreview(nextPreview)) {
      const ids = nextPreview.type === "locus-offsets" ? nextPreview.locusOffsets.keys()
        : new Set([...nextPreview.axes.keys(), ...(nextPreview.locusOffsets?.keys() || [])]);
      for (const uid of ids) {
        const slot = geometry.locusSlots.get(uid);
        if (slot === undefined) continue;
        const offset = locusOffsetForPreview(nextPreview, uid);
        transforms[slot * 4] = offset;
        const axis = nextPreview.axes?.get(uid);
        if (axis !== undefined) {
          const locus = scene.loci.get(uid);
          const clusterSlot = geometry.clusterSlots.get(locus.cluster.uid);
          transforms[slot * 4 + 2] = 1 - 2 * nextPreview.progress;
          transforms[slot * 4 + 3] = axis - clusterBaseOffsets[clusterSlot * 2];
        }
      }
    }
    device.queue.writeBuffer(locusTransformBuffer, 0, transforms);
  };

  const write = (name, range, values) => {
    if (!range || range.length !== values.length) return;
    for (const chunk of geometryBuffers[name]) {
      const start = Math.max(range.offset, chunk.offset), end = Math.min(range.offset + range.length, chunk.offset + chunk.length);
      if (start < end) device.queue.writeBuffer(chunk.buffer, (start - chunk.offset) * 4, values.subarray(start - range.offset, end - range.offset));
    }
  };
  const flushRanges = (ranges, upload) => {
    ranges.sort((a, b) => a.offset - b.offset);
    let start = -1, end = -1;
    for (const { offset, length } of ranges) {
      if (!length) continue;
      // Resend at most 1 KiB of unchanged data to avoid another GPU call.
      if (start < 0 || offset > end + 256) {
        if (start >= 0) upload(start, end);
        start = offset; end = offset + length;
      } else end = Math.max(end, offset + length);
    }
    if (start >= 0) upload(start, end);
  };
  const uploadGeometry = (nextGeometry) => {
    for (const [name, data] of Object.entries(nextGeometry.data)) {
      // Triangle buffers must split on a whole triangle; stroke buffers split
      // on a whole instance. Both remain in the original painter order.
      const alignment = name === "genes" ? 21 : 10;
      const limit = device.limits?.maxBufferSize ?? Infinity;
      const chunkLength = Number.isFinite(limit) ? Math.floor(limit / (alignment * 4)) * alignment : data.length;
      if (data.length && !chunkLength) throw new RangeError(`WebGPU ${name} geometry exceeds the device buffer limit.`);
      const previous = geometryBuffers[name], chunks = [];
      for (let offset = 0; offset < data.length; offset += chunkLength) {
        const values = data.subarray(offset, Math.min(offset + chunkLength, data.length));
        chunks.push({ offset, length: values.length, buffer: bufferFor(device, previous[chunks.length]?.buffer, values) });
      }
      for (let i = chunks.length; i < previous.length; i++) previous[i].buffer.destroy();
      geometryBuffers[name] = chunks;
    }
  };
  const drawGeometry = (pass, name, ranges, stride, strokes = false) => {
    for (const chunk of geometryBuffers[name]) {
      pass.setVertexBuffer(0, chunk.buffer);
      for (const [first, last] of ranges || [[chunk.offset, chunk.offset + chunk.length]]) {
        const start = Math.max(first, chunk.offset), end = Math.min(last, chunk.offset + chunk.length);
        if (start >= end) continue;
        if (strokes) pass.draw(6, (end - start) / stride, 0, (start - chunk.offset) / stride);
        else pass.draw((end - start) / stride, 1, (start - chunk.offset) / stride);
      }
    }
  };
  const visibleDrawRanges = (kind, fields, ids) => {
    const rangesByField = Object.fromEntries(fields.map((field) => [field, []]));
    for (const uid of ids) {
      const recordRanges = geometry.ranges[kind].get(uid);
      for (const field of fields) {
        const range = recordRanges?.[field];
        if (range?.length) rangesByField[field].push([range.offset, range.offset + range.length]);
      }
    }
    for (const [field, ranges] of Object.entries(rangesByField)) {
      ranges.sort((left, right) => left[0] - right[0]);
      const merged = [];
      for (const range of ranges) {
        const previous = merged[merged.length - 1];
        if (previous && previous[1] >= range[0]) previous[1] = Math.max(previous[1], range[1]);
        else merged.push(range);
      }
      rangesByField[field] = merged;
    }
    return rangesByField;
  };
  const visibleLinkIndices = (ids = scene.animationLinkIds ?? linkRecordIndexByUid.keys()) => {
    const indices = [];
    for (const uid of ids) {
      const link = scene.links.get(uid);
      if (!link?.visible) continue;
      const index = linkRecordIndexByUid.get(link.source.uid);
      if (index !== undefined) indices.push(index);
    }
    return new Uint32Array(indices);
  };
  const resetRetainedClusterGeometry = () => {
    retainedClusterGeometry = false;
    clusterBaseOffsets.fill(0);
    linkIndicesCulled = false;
    annotationPanels = null;
  };
  const restorePreview = (records) => {
    if (!records || !geometry) return;
    const kinds = ["genes", "loci"];
    for (const kind of kinds) for (const uid of records[kind]) {
      for (const [name, range] of Object.entries(geometry.ranges[kind].get(uid) || {})) {
        write(name, range, geometry.data[name].subarray(range.offset, range.offset + range.length));
      }
    }
  };
  const uploadTrimLinks = (indices) => {
    flushRanges(indices.map((index) => ({ offset: index * 16, length: 16 })), (start, end) =>
      device.queue.writeBuffer(linkRecordBuffer, start * 4, linkRecordValues.subarray(start, end)));
  };
  const finishTrimLinks = () => {
    if (!trimLinks) return;
    for (const [index, values] of trimLinks.backups) linkRecordValues.set(values, index * 16);
    uploadTrimLinks([...trimLinks.backups.keys()]);
    trimLinks = null;
  };
  const applyPreview = (nextPreview, scales, config, viewport) => {
    if (trimLinks && (nextPreview?.type !== "locus-trim" || nextPreview.locusUid !== trimLinks.locusUid)) finishTrimLinks();
    // Trimming still updates gene and track geometry in scene coordinates.
    if (retainedClusterGeometry && nextPreview?.type === "locus-trim") {
      geometry = buildGeometry(scene, scales, config);
      uploadGeometry(geometry);
      uploadLinkRecords(buildLinkRecords(scene, sceneLinkCandidates(scene), scales, config, geometry.locusSlots, device));
      resetRetainedClusterGeometry();
      updateClusterOffsets(null);
    }
    if (nextPreview?.type !== "cluster-drag") usePreviewLinkRecords(false);
    // Cluster-drag links are drawn from a temporary, viewport-limited buffer,
    // so the retained base link buffer never needs restoring or rewriting.
    if (!patchedRecords?.clusterOffsets) restorePreview(patchedRecords);
    updateClusterOffsets(nextPreview);
    updateLocusTransforms(nextPreview);
    if (isLocusTransformPreview(nextPreview)) {
      // Reuse retained polygons and shader-generated ribbons. No per-gene or
      // per-link vertices are generated/uploaded while dragging or flipping.
      if (preview?.type === "cluster-drag" || patchedRecords || linkIndicesCulled) {
        uploadPreviewLinkIndices(visibleLinkIndices());
      }
      patchedRecords = null;
      return;
    }
    patchedRecords = recordsForPreview(scene, nextPreview);
    if (!patchedRecords || !geometry) {
      uploadPreviewLinkIndices(visibleLinkIndices());
      return;
    }
    if (patchedRecords.clusterOffsets) {
      const selected = clusterPreviewLinkRecords(nextPreview, viewport, scales, config);
      uploadClusterPreviewRecords(selected.records);
      uploadPreviewLinkIndices(selected.indices);
      return;
    }
    if (nextPreview?.type === "locus-trim") {
      if (!trimLinks) {
        trimLinks = { locusUid: nextPreview.locusUid, backups: new Map() };
        const hidden = [];
        for (const [uid, index] of linkRecordIndexByUid) if (!scene.links.get(uid)?.visible) {
          const offset = index * 16;
          trimLinks.backups.set(index, linkRecordValues.slice(offset, offset + 16));
          linkRecordValues[offset + 11] = linkRecordValues[offset + 15] = 0;
          hidden.push(index);
        }
        uploadTrimLinks(hidden);
        uploadPreviewLinkIndices(Uint32Array.from({ length: linkRecordIndexByUid.size }, (_, index) => index));
      }
      const changed = [];
      for (const uid of patchedRecords.links) {
        const index = linkRecordIndexByUid.get(uid), link = scene.links.get(uid);
        if (index === undefined || !link) continue;
        const offset = index * 16;
        if (!trimLinks.backups.has(index)) trimLinks.backups.set(index, linkRecordValues.slice(offset, offset + 16));
        linkRecordValues.set(trimLinks.backups.get(index), offset);
        const { visible, anchors } = linkGeometryForPreview(scene, link, nextPreview, config);
        if (visible && anchors) {
          linkRecordValues.set([anchors[0], anchors[1], anchors[2], 0, anchors[3], anchors[4], anchors[5], 0], offset);
        } else linkRecordValues[offset + 11] = linkRecordValues[offset + 15] = 0;
        changed.push(index);
      }
      uploadTrimLinks(changed);
    }
    for (const uid of patchedRecords.genes) {
      const ranges = geometry.ranges.genes.get(uid);
      const gene = scene.genes.get(uid);
      if (!ranges || !gene) continue;
      const vertices = geneVertices(
        gene,
        scales,
        nextPreview,
        geometry.locusSlots.get(gene.locus.source.uid),
        config.gene.shape.strokeWidth, config.gene.shape.stroke
      );
      write("genes", ranges.genes, vertices.genes);
      write("geneEdges", ranges.geneEdges, vertices.geneEdges);
    }
    for (const uid of patchedRecords.loci) {
      const ranges = geometry.ranges.loci.get(uid);
      const locus = scene.loci.get(uid);
      if (ranges && locus) {
        write(
          "tracks",
          ranges.tracks,
          trackVertices(locus, config, nextPreview, geometry.locusSlots.get(locus.source.uid))
        );
      }
    }
  };

  // Retain translated geometry; only re-upload loci whose local geometry changed.
  const adoptScene = (nextScene, sourceScene, { scales, config }) => {
    finishTrimLinks();
    // Animation frames retain the source vertices and apply temporary row
    // transforms. Adopt from that source when the transition completes.
    if (animationBaseScene && animationBaseScene === sourceScene && scene !== sourceScene) {
      scene = sourceScene;
      animationBaseScene = null;
      usePreviewLinkRecords(false);
      updateClusterOffsets(null);
      updateLocusTransforms(null);
    }
    if (!geometry || scene !== sourceScene || !nextScene.changes) return false;
    for (const uid of nextScene.changes.genes || []) {
      const gene=nextScene.genes.get(uid);
      if (gene && (gene.visible || locusCanChangeTrimVisibility(gene.locus)) && !geometry.ranges.genes.has(uid)) return false;
    }
    const loci = [], offsets = [], affectedGenes = new Set();
    for (const uid of nextScene.changes.clusters) {
      const before = sourceScene.clusters.get(uid), after = nextScene.clusters.get(uid);
      if (!before || !after || !geometry.clusterSlots.has(uid)) return false;
      const dx = after.x - before.x, dy = after.y - before.y;
      if (dx || dy) offsets.push([uid, dx, dy]);
    }
    for (const uid of nextScene.changes.loci) {
      const before = sourceScene.loci.get(uid), locus = nextScene.loci.get(uid);
      if (!before || !locus) return false;
      if (before.localX === locus.localX && before.state.start === locus.state.start &&
          before.state.end === locus.state.end && before.state.flipped === locus.state.flipped) continue;
      loci.push(uid);
      if (!geometry.locusSlots.has(uid)) return false;
      for (const gene of locus.genes) {
        affectedGenes.add(gene.source.uid);
        // Trims normally retain hidden ranges for subsequent expansion. If
        // geometry was omitted earlier, let the ordinary render rebuild it
        // rather than silently dropping a newly revealed gene.
        if (gene.visible && !geometry.ranges.genes.has(gene.source.uid)) return false;
      }
    }
    // Only adjacent scene links have retained GPU records. Nonadjacent
    // preview records are built from the current genes when needed.
    const incidentIds = nextScene.changes.links;
    const incidentLinks = [];
    const affectedLoci = new Set(loci);
    for (const uid of incidentIds) {
      const link = nextScene.links.get(uid);
      if (link && [link.source.query, link.source.target].some((endpoint) => endpoint.kind === "span"
        ? affectedLoci.has(endpoint.locusId) : affectedGenes.has(endpointGeneId(endpoint)))) incidentLinks.push(link);
    }
    for (const link of incidentLinks) {
      if (!link.visible) continue;
      if (!linkRecordIndexByUid.has(link.source.uid)) return false;
    }
    for (const [uid, dx, dy] of offsets) {
      const slot = geometry.clusterSlots.get(uid);
      clusterBaseOffsets[slot * 2] += dx;
      clusterBaseOffsets[slot * 2 + 1] += dy;
    }
    const baseFor = (uid, axis) => {
      const slot = geometry.clusterSlots.get(uid);
      return slot === undefined ? 0 : clusterBaseOffsets[slot * 2 + axis];
    };
    const dirty = { genes: [], geneEdges: [], tracks: [] };
    const dirtyLinkRecords = [];
    const commit = (name, range, values) => {
      if (!range) return;
      geometry.data[name].set(values, range.offset);
      if (range.length === values.length) dirty[name].push(range);
    };
    for (const uid of loci) {
      const locus = nextScene.loci.get(uid);
      if (!locus) continue;
      const slot = geometry.locusSlots.get(uid);
      const x = baseFor(locus.cluster.uid, 0), y = baseFor(locus.cluster.uid, 1);
      for (const gene of locus.genes) {
        const ranges = geometry.ranges.genes.get(gene.source.uid);
        const target = nextScene.genes.get(gene.source.uid);
        if (!ranges || !target) continue;
        const vertices = geneVertices(target, scales, null, slot, config.gene.shape.strokeWidth, config.gene.shape.stroke);
        commit("genes", ranges.genes, translateVertices(vertices.genes, x, y, 7));
        commit("geneEdges", ranges.geneEdges, translateVertices(vertices.geneEdges, x, y, 10));
      }
      const ranges = geometry.ranges.loci.get(uid);
      commit("tracks", ranges?.tracks, translateVertices(trackVertices(locus, config, null, geometry.locusSlots.get(uid)), x, y, 10));
    }
    // Only links incident to edited loci need new endpoint records.
    for (const link of incidentLinks) {
      const index = linkRecordIndexByUid.get(link.source.uid);
      if (index === undefined) continue;
      const record = linkRecordForGpu(nextScene, link, scales, config, geometry.locusSlots,
        (uid) => baseFor(uid, 0), (uid) => baseFor(uid, 1));
      if (record) {
        const offset = index * 16;
        linkRecordValues.set(record, offset);
        dirtyLinkRecords.push({ offset, length: record.length });
      }
    }
    for (const [name, ranges] of Object.entries(dirty)) flushRanges(ranges, (start, end) =>
      write(name, { offset: start, length: end - start }, geometry.data[name].subarray(start, end)));
    flushRanges(dirtyLinkRecords, (start, end) =>
      device.queue.writeBuffer(linkRecordBuffer, start * 4, linkRecordValues.subarray(start, end)));
    const orderChanged = nextScene.clusterOrder?.some((uid, i) => uid !== sourceScene.clusterOrder?.[i]) ||
      nextScene.clusterOrder?.length !== sourceScene.clusterOrder?.length;
    if (orderChanged) {
      usePreviewLinkRecords(false);
      uploadLinkRecords(buildLinkRecords(nextScene, sceneLinkCandidates(nextScene), scales, config, geometry.locusSlots, device,
        (uid) => baseFor(uid, 0), (uid) => baseFor(uid, 1)));
    }
    if (offsets.length) retainedClusterGeometry = true;
    usePreviewLinkRecords(false);
    scene = nextScene;
    preview = null;
    patchedRecords = null;
    clusterPreviewIndexCache = new Map();
    uploadedPreviewRecords = null;
    updateClusterOffsets(null);
    updateLocusTransforms(null);
    uploadPreviewLinkIndices(visibleLinkIndices());
    return true;
  };

  const adoptAnimationFrame = (frame, scales, config) => {
    if (!geometry || preview || geometryConfig !== config) return false;
    const base = animationBaseScene || scene;
    const offsets = animationRowOffsets(base, frame);
    if (!offsets) return false;
    const links = frame.animationLinkIds.map((uid) => frame.links.get(uid)).filter((link) => link?.visible && link.anchors);
    checkBufferSize(device, links.length * 64, "link records", true);
    const values = new Float32Array(links.length * 16), indices = new Uint32Array(links.length);
    let count = 0;
    for (const link of links) {
      const record = linkRecordForGpu(frame, link, scales, config, geometry.locusSlots);
      if (!record) continue;
      // Interpolated anchors already contain the exact fade-in/fade-out and
      // crossing behavior; slot zero prevents a second row translation.
      record.set(link.anchors.slice(0, 3), 0); record[3] = 0;
      record.set(link.anchors.slice(3, 6), 4); record[7] = 0;
      values.set(record, count * 16); indices[count] = count; count++;
    }
    uploadClusterPreviewRecords({ values: values.subarray(0, count * 16) });
    uploadPreviewLinkIndices(indices.subarray(0, count));
    updateClusterOffsets({ type: "cluster-translation", clusterOffsets: offsets });
    animationBaseScene = base;
    scene = frame;
    return true;
  };

  function appendGeometry(target, scales, config) {
    const changes = target.geometryDeltas.filter((change) => change.revision > sceneRevision);
    const geneIds = new Set(changes.flatMap((change) => change.genes).filter((uid) => !geometry.ranges.genes.has(uid)));
    const linkIds = new Set(changes.flatMap((change) => change.links).filter((uid) => !linkRecordIndexByUid.has(uid)));
    const extra = buildGeometry(target, scales, config, geneIds);
    const baseFor = (uid, axis) => {
      const slot = geometry.clusterSlots.get(uid);
      return slot === undefined ? 0 : clusterBaseOffsets[slot * 2 + axis];
    };
    // Newly projected rows already include committed translations. Retained
    // GPU slots apply those translations at draw time, so store local vertices.
    for (const [uid, ranges] of extra.ranges.genes) {
      const cluster = target.genes.get(uid).locus.cluster.uid;
      for (const [name, stride] of [["genes", 7], ["geneEdges", 10]]) {
        const range = ranges[name];
        if (!range) continue;
        const values = extra.data[name].subarray(range.offset, range.offset + range.length);
        values.set(translateVertices(values, baseFor(cluster, 0), baseFor(cluster, 1), stride));
      }
    }
    for (const name of ["genes", "geneEdges"]) {
      const values = extra.data[name];
      if (!values.length) continue;
      const parts = geometryBuffers[name], last = parts.at(-1);
      const offset = last ? last.offset + last.length : 0;
      const required = offset + values.length;
      if (required > geometry.data[name].length) {
        const old = geometry.data[name];
        const grown = new Float32Array(Math.max(required, Math.ceil(old.length * 1.5), 4096));
        grown.set(old);
        geometry.data[name] = grown;
      }
      geometry.data[name].set(values, offset);
      const stride = name === "genes" ? 21 : 10;
      const limit = Math.min(device.limits?.maxBufferSize ?? Infinity, 1024 * 1024);
      const capacity = Math.floor(limit / (stride * 4)) * stride;
      if (!capacity) throw new RangeError("WebGPU geometry limit is too small");
      let written = 0;
      while (written < values.length) {
        let part = parts.at(-1), free = part ? Math.floor(part.buffer.size / 4) - part.length : 0;
        if (!free) {
          part = { offset: offset + written, length: 0,
            buffer: device.createBuffer({ size: capacity * 4, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST }) };
          parts.push(part);
          free = capacity;
        }
        const length = Math.min(free, values.length - written);
        device.queue.writeBuffer(part.buffer, part.length * 4, values.subarray(written, written + length));
        part.length += length;
        written += length;
      }
      for (const [uid, ranges] of extra.ranges.genes) {
        let existing = geometry.ranges.genes.get(uid);
        if (!existing) geometry.ranges.genes.set(uid, existing = {});
        if (ranges[name]) existing[name] = { offset: ranges[name].offset + offset, length: ranges[name].length };
      }
    }
    const links = [...linkIds].map((uid) => target.links.get(uid)).filter(Boolean);
    const records = buildLinkRecords(target, links, scales, config, geometry.locusSlots, device,
      (uid) => baseFor(uid, 0), (uid) => baseFor(uid, 1));
    const old = linkRecordValues, values = new Float32Array(old.length + records.values.length);
    values.set(old);
    values.set(records.values, old.length);
    if (values.length > linkRecordCapacity) {
      checkBufferSize(device, values.length * 4, "link records", true);
      linkRecordBuffer.destroy();
      const limit = Math.min(device.limits?.maxBufferSize ?? Infinity, device.limits?.maxStorageBufferBindingSize ?? Infinity);
      linkRecordCapacity = Math.min(Math.max(values.length, linkRecordCapacity * 2), Math.floor(limit / 4));
      linkRecordBuffer = device.createBuffer({ size: linkRecordCapacity * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
      if (values.length) device.queue.writeBuffer(linkRecordBuffer, 0, values);
      bindGroup = createBindGroup();
    } else if (records.values.length) {
      device.queue.writeBuffer(linkRecordBuffer, old.length * 4, records.values);
    }
    for (const [uid, index] of records.indexByUid) linkRecordIndexByUid.set(uid, old.length / 16 + index);
    linkRecordValues = values;
    clusterPreviewIndexCache = new Map();
  }
  let sceneRevision = -1;
  let destroyed = false;
  const deviceError = (event) => {
    event.preventDefault?.();
    if (!destroyed) onError(event.error);
  };
  device.addEventListener?.("uncapturederror", deviceError);
  device.lost?.then((info) => {
    if (!destroyed) onError(new Error(`WebGPU device lost: ${info.message || info.reason}`));
  });

  return {
    whenWorkDone: () => device.queue.onSubmittedWorkDone(),
    render({ nextScene, preview: nextPreview = null, camera, scales, config, width, height, pixelRatio }) {
      config = figureConfig(config);
      const pixelWidth = Math.max(1, Math.round(width * pixelRatio));
      const pixelHeight = Math.max(1, Math.round(height * pixelRatio));
      const resized = canvas.width !== pixelWidth || canvas.height !== pixelHeight;
      if (resized) {
        canvas.width = pixelWidth;
        canvas.height = pixelHeight;
      }
      if (resized || !configured) {
        context.configure({ device, format, alphaMode: "premultiplied" });
        configured = true;
      }
      if (scene !== nextScene && nextScene.genes === scene?.genes && nextScene.links === scene?.links &&
          nextScene.loci === scene?.loci &&
          (nextScene.clusters === scene?.clusters || nextScene.changes?.clusterLabels)) {
        // Presentation edits retain biological geometry and GPU buffers.
        scene = nextScene;
      }
      // A new interaction takes precedence over a retained animation frame.
      if (animationBaseScene && nextPreview) { animationBaseScene = null; scene = null; }
      const animatedFrame = Boolean(!nextPreview && (animationBaseScene && scene === nextScene ||
        scene !== nextScene && nextScene.animationLinkIds && adoptAnimationFrame(nextScene, scales, config)));
      if (scene === nextScene && sceneRevision !== (nextScene.geometryRevision || 0)) {
        if (nextScene.geometryDeltas[0]?.revision > sceneRevision + 1) scene = null;
        else {
          appendGeometry(nextScene, scales, config);
          sceneRevision = nextScene.geometryRevision;
        }
      }
      if (scene !== nextScene) {
        sceneRevision = nextScene.geometryRevision || 0;
        animationBaseScene = null;
        usePreviewLinkRecords(false);
        geometry = buildGeometry(nextScene, scales, config);
        geometryConfig = config;
        uploadGeometry(geometry);
        uploadLinkRecords(buildLinkRecords(nextScene, sceneLinkCandidates(nextScene), scales, config, geometry.locusSlots, device));
        resetRetainedClusterGeometry();
        scene = nextScene;
        updateClusterOffsets(null);
        updateLocusTransforms(null);
        preview = null;
        patchedRecords = null;
        uploadPreviewLinkIndices(visibleLinkIndices());
      }
      if (preview !== nextPreview) {
        applyPreview(nextPreview, scales, config, worldViewport(camera, { width, height }));
        preview = nextPreview;
      }
      updateAnnotations(nextPreview);
      device.queue.writeBuffer(
        uniform,
        0,
        new Float32Array([
          camera.x,
          camera.y,
          camera.k,
          annotationOffsetForPreview(scene, nextPreview),
          width,
          height,
          0,
          0,
          config.link.asLine ? 1 : 0,
          config.link.straight ? 1 : 0,
          config.link.strokeWidth,
          0,
        ])
      );
      const encoder = device.createCommandEncoder();
      // Preview transforms can move records away from their indexed bounds.
      // Committed moves update those indexes, even when GPU vertices retain
      // their original coordinates and inherit the move through offsets.
      let cullViewport = null;
      if (!nextPreview && !animatedFrame) {
        const viewport = worldViewport(camera, { width, height });
        const bounds = scene.bounds;
        const containsScene = bounds && viewport.minX <= bounds.minX && viewport.maxX >= bounds.maxX &&
          viewport.minY <= bounds.minY && viewport.maxY >= bounds.maxY;
        if (!containsScene) {
          const padding = Math.max(config.gene.shape.strokeWidth || 0,
            config.locus.trackBar.stroke || 0, config.link.strokeWidth || 0) / camera.k + 2;
          cullViewport = {
            minX: viewport.minX - padding, maxX: viewport.maxX + padding,
            minY: viewport.minY - padding, maxY: viewport.maxY + padding,
          };
        }
      }
      const visibleRecords = cullViewport ? sceneRecordsInViewport(scene, cullViewport) : null;
      const shouldCull = Boolean(cullViewport && visibleRecords);
      const trackDrawRanges = shouldCull
        ? visibleDrawRanges("loci", ["tracks"], visibleRecords.loci) : null;
      const geneDrawRanges = shouldCull
        ? visibleDrawRanges("genes", ["genes", "geneEdges"], visibleRecords.genes) : null;
      if (!nextPreview && !animatedFrame &&
          (shouldCull ? visibleRecords.links !== culledLinkIds : linkIndicesCulled)) {
        // Retained ribbons use an instance-index buffer instead of vertex
        // ranges. Restore the full list when the camera shows everything.
        uploadPreviewLinkIndices(visibleLinkIndices(visibleRecords?.links), shouldCull, visibleRecords?.links ?? null);
      }
      const pass = encoder.beginRenderPass({
        colorAttachments: [{
          view: context.getCurrentTexture().createView(),
          clearValue: [0, 0, 0, 0],
          loadOp: "clear",
          storeOp: "store",
        }],
      });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bindGroup);
      if (config.link.show !== false) {
        if (previewLinkCount) {
          if (!config.link.asLine) {
            pass.setPipeline(linkPipeline);
            pass.setBindGroup(0, bindGroup);
            pass.draw(config.link.straight ? 6 : 60, previewLinkCount);
          }
          pass.setPipeline(linkLinePipeline);
          pass.setBindGroup(0, bindGroup);
          pass.draw(config.link.straight ? (config.link.asLine ? 6 : 24) : (config.link.asLine ? 60 : 132), previewLinkCount);
        }
      }
      pass.setPipeline(strokePipeline);
      pass.setBindGroup(0, bindGroup);
      drawGeometry(pass, "tracks", trackDrawRanges?.tracks, 10, true);
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bindGroup);
      drawGeometry(pass, "genes", geneDrawRanges?.genes, 7);
      pass.setPipeline(strokePipeline);
      pass.setBindGroup(0, bindGroup);
      drawGeometry(pass, "geneEdges", geneDrawRanges?.geneEdges, 10, true);
      if (annotationCount || annotationKeyCount) {
        const ranges = annotationDrawRanges(nextPreview, worldViewport(camera, { width, height }));
        if (ranges.background.length || ranges.cells.length || ranges.keys.length) {
          rectanglePipeline ||= device.createRenderPipeline(rectanglePipelineDescriptor);
          pass.setPipeline(rectanglePipeline);
          pass.setBindGroup(0, bindGroup);
          if (ranges.background.length) {
            pass.setVertexBuffer(0, annotationKeyBuffer);
            for (const [first, end] of ranges.background) pass.draw(6, end - first, 0, first);
          }
          if (ranges.cells.length) {
            pass.setVertexBuffer(0, annotationBuffer);
            for (const [first, end] of ranges.cells) pass.draw(6, end - first, 0, first);
          }
          if (ranges.keys.length) {
            pass.setVertexBuffer(0, annotationKeyBuffer);
            for (const [first, end] of ranges.keys) pass.draw(6, end - first, 0, first);
          }
        }
      }
      pass.end();
      device.queue.submit([encoder.finish()]);
    },
    adoptScene,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      device.removeEventListener?.("uncapturederror", deviceError);
      context.unconfigure?.();
      for (const chunks of Object.values(geometryBuffers)) for (const chunk of chunks) chunk.buffer.destroy();
      linkRecordBuffer.destroy();
      previewLinkRecordBuffer.destroy();
      linkIndexBuffer.destroy();
      annotationBuffer?.destroy();
      annotationKeyBuffer?.destroy();
      clusterOffsetBuffer.destroy();
      locusTransformBuffer.destroy();
      uniform.destroy();
      device.destroy();
    },
  };
}
