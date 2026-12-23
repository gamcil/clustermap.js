import { select } from "d3-selection";
import { zoomIdentity } from "d3-zoom";
import { renderCanvas, CANVAS_LAYERS } from "./canvas.js";
import { worldViewport } from "../scene/camera.mjs";

function clamp(value, minimum, maximum) {
  return Math.max(minimum, Math.min(maximum, value));
}

/** Project the complete chart bounds into a fixed-size screen-space minimap. */
export function createMinimapProjection({ bounds, width, height, padding = 4 }) {
  if (!bounds || !width || !height) return null;
  const worldWidth = Math.max(1, bounds.maxX - bounds.minX);
  const worldHeight = Math.max(1, bounds.maxY - bounds.minY);
  const availableWidth = Math.max(1, width - padding * 2);
  const availableHeight = Math.max(1, height - padding * 2);
  const scaleX = availableWidth / worldWidth;
  const scaleY = availableHeight / worldHeight;
  const frame = { x: padding, y: padding, width: worldWidth * scaleX, height: worldHeight * scaleY };
  return {
    bounds, width, height, scaleX, scaleY, frame,
    x: frame.x - bounds.minX * scaleX,
    y: frame.y - bounds.minY * scaleY,
  };
}

/** Use track geometry when individual minimap rows are subpixel-sized. */
export function minimapUsesTracksOnly(scene, options, projection, clusterSpacing) {
  return Boolean(scene && !options.showLinks && projection && projection.scaleY * clusterSpacing < 0.5);
}

/** Return the main viewport rectangle in minimap screen coordinates. */
export function minimapViewport(projection, camera, viewport) {
  if (!projection || !camera || !viewport) return null;
  const { minX, maxX, minY, maxY } = worldViewport(camera, viewport, 0);
  const { scaleX, scaleY, x, y, frame } = projection;
  const left = clamp(x + minX * scaleX, frame.x, frame.x + frame.width);
  const right = clamp(x + maxX * scaleX, frame.x, frame.x + frame.width);
  const top = clamp(y + minY * scaleY, frame.y, frame.y + frame.height);
  const bottom = clamp(y + maxY * scaleY, frame.y, frame.y + frame.height);
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** Centre the existing camera scale on a point selected in the minimap. */
export function cameraForMinimapPoint(projection, point, viewport, camera) {
  const worldX = clamp(
    (point.x - projection.x) / projection.scaleX,
    projection.bounds.minX,
    projection.bounds.maxX
  );
  const worldY = clamp(
    (point.y - projection.y) / projection.scaleY,
    projection.bounds.minY,
    projection.bounds.maxY
  );
  return {
    ...camera,
    x: viewport.width / 2 - worldX * camera.k,
    y: viewport.height / 2 - worldY * camera.k,
  };
}

/** Composite a cached overview raster with the live main-camera viewport. */
function renderCanvasMinimap({
  canvas,
  baseCanvas = null,
  projection,
  camera,
  viewport,
  pixelRatio = globalThis.devicePixelRatio || 1,
}) {
  if (!projection) return null;
  const { width, height, frame } = projection;
  const pixelWidth = Math.round(width * pixelRatio);
  const pixelHeight = Math.round(height * pixelRatio);
  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
  }
  const context = canvas.getContext("2d");
  context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  context.clearRect(0, 0, width, height);
  if (baseCanvas) context.drawImage(baseCanvas, 0, 0, width, height);
  else {
    context.fillStyle = "white";
    context.fillRect(0, 0, width, height);
  }
  context.strokeStyle = "rgba(0, 0, 0, 0.55)";
  context.lineWidth = 1;
  context.strokeRect(frame.x, frame.y, frame.width, frame.height);
  const visible = minimapViewport(projection, camera, viewport);
  if (visible && visible.width > 0 && visible.height > 0) {
    // Keep the indicator visible even when thousands of rows share a pixel.
    const indicatorWidth = Math.min(frame.width, Math.max(3, visible.width));
    const indicatorHeight = Math.min(frame.height, Math.max(3, visible.height));
    const left = clamp(visible.x + (visible.width - indicatorWidth) / 2, frame.x, frame.x + frame.width - indicatorWidth);
    const top = clamp(visible.y + (visible.height - indicatorHeight) / 2, frame.y, frame.y + frame.height - indicatorHeight);
    context.fillStyle = "rgba(30, 120, 255, 0.16)";
    context.fillRect(left, top, indicatorWidth, indicatorHeight);
    context.strokeStyle = "rgb(30, 120, 255)";
    context.strokeRect(left, top, indicatorWidth, indicatorHeight);
  }
  return { width, height, pixelRatio, viewport: visible };
}

/** Own overview rendering, deferred work and navigation of the shared camera. */
export function createRasterMinimap({
  getView,
  measureBounds,
  beginMotion,
  endMotion,
  render = renderCanvas,
  requestFrame = globalThis.requestAnimationFrame,
  cancelFrame = globalThis.cancelAnimationFrame,
  createCanvas = () => document.createElement("canvas"),
} = {}) {
  let baseCanvas = null;
  let projection = null;
  let baseFrame = null;
  let gesture = false;
  let binding = null;
  let revision = 0;

  const cameraForPointer = ({ event, minimap, surface, camera }) => {
    if (!projection || !minimap || !surface) return null;
    const minimapBounds = minimap.getBoundingClientRect();
    const surfaceBounds = surface.getBoundingClientRect();
    return cameraForMinimapPoint(
      projection,
      { x: event.clientX - minimapBounds.left, y: event.clientY - minimapBounds.top },
      { width: surfaceBounds.width, height: surfaceBounds.height },
      camera
    );
  };

  const owner = {
    clear() {
      revision++;
      if (baseFrame !== null) cancelFrame(baseFrame);
      baseFrame = projection = null;
      gesture = false;
      binding?.on(".minimap", null); binding = null;
    },

    paint() {
      const { minimap: canvas, surface, camera } = getView();
      if (!canvas || !surface || !projection) return null;
      const bounds = surface.getBoundingClientRect();
      return renderCanvasMinimap({ canvas, baseCanvas, projection, camera,
        viewport: { width: bounds.width, height: bounds.height } });
    },

    schedule(scene) {
      const { minimap: canvas, tree, config, scales } = getView();
      const options = config.plot.minimap;
      if (!canvas || !options?.show || !scene?.bounds) return;
      const bounds = tree && config.tree.show ? measureBounds(scene) : scene.figureBounds || scene.bounds;
      const nextProjection = createMinimapProjection({ bounds, width: options.width, height: options.height });
      if (bounds !== scene.figureBounds) scene = { ...scene, figureBounds: bounds };
      if (baseFrame !== null) cancelFrame(baseFrame);
      const scheduled = ++revision;
      baseFrame = requestFrame(() => {
        if (scheduled !== revision) return;
        baseFrame = null;
        if (!nextProjection || !canvas.isConnected) return;
        if (!baseCanvas) baseCanvas = createCanvas();
        // Subpixel rows use tracks so the overview does not project every gene.
        const tracksOnly = minimapUsesTracksOnly(scene, options, nextProjection, config.cluster.spacing);
        const pixelRatio = globalThis.devicePixelRatio || 1;
        const overviewConfig = tracksOnly ? { ...config, locus: { ...config.locus,
          trackBar: { ...config.locus.trackBar,
            stroke: Math.max(config.locus.trackBar.stroke, 1 / (nextProjection.scaleY * pixelRatio)) } } } : config;
        render({ canvas: baseCanvas, scene, tree, treeTrackAnchor: false,
          camera: { x: nextProjection.x, y: nextProjection.y, k: nextProjection.scaleY,
            kx: nextProjection.scaleX, ky: nextProjection.scaleY },
          config: overviewConfig, scales, dimensions: nextProjection, fullScene: true,
          trackOpacity: tracksOnly ? Math.min(1, 0.5 * nextProjection.frame.height * pixelRatio / scene.clusters.size) : 1,
          layers: CANVAS_LAYERS.filter((layer) => layer !== "geneLabels" && layer !== "chrome" &&
            (!tracksOnly || layer !== "genes") && (options.showLinks || layer !== "links" && layer !== "linkLabels")),
          pixelRatio });
        projection = nextProjection;
        owner.paint();
      });
    },

    cameraForPointer,

    bind(selection) {
      if (binding?.node() === selection.node()) return;
      binding?.on(".minimap", null); binding = selection;
      gesture = false;
      const move = (minimap, event) => {
        const { surface, camera: currentCamera, zoom } = getView();
        const camera = cameraForPointer({ event, minimap, surface, camera: currentCamera });
        if (!camera || !surface) return;
        // Use D3's public transform so the next pan or wheel remains continuous.
        select(surface).call(zoom.transform, zoomIdentity.translate(camera.x, camera.y).scale(camera.k));
        owner.paint();
      };
      selection
        .on("pointerdown.minimap", function (event) {
          if (event.button) return;
          gesture = true;
          beginMotion();
          this.setPointerCapture(event.pointerId);
          select(this).style("cursor", "grabbing");
          move(this, event);
          event.preventDefault();
        })
        .on("pointermove.minimap", function (event) {
          if (!gesture) return;
          move(this, event);
          event.preventDefault();
        })
        .on("pointerup.minimap pointercancel.minimap", function (event) {
          if (!gesture) return;
          gesture = false;
          if (this.hasPointerCapture(event.pointerId)) this.releasePointerCapture(event.pointerId);
          select(this).style("cursor", "grab");
          endMotion();
        });
    },
  };
  return owner;
}
