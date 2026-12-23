import { measureTreeLayout } from "../scene/measure.mjs";

/** Own the raster collapse guide and its world-space measurement cache. */
export function createCollapseLineOverlay() {
  let canvas = null, layout = null;
  function clear() {
    canvas?.remove(); canvas = null; layout = null;
  }
  function paint({ host, surface, tree, scene, config, cut, preview = false, camera,
    refresh = false, pixelRatio = globalThis.devicePixelRatio || 1 }) {
    if (!host || !surface) { clear(); return; }
    if (canvas?.parentNode !== host) {
      clear();
      canvas = host.ownerDocument.createElement("canvas");
      canvas.className = "clusterMapCollapseLine";
      host.appendChild(canvas);
    }
    const viewport = surface.getBoundingClientRect(), origin = host.getBoundingClientRect();
    Object.assign(canvas.style, { left: `${viewport.left - origin.left}px`, top: `${viewport.top - origin.top}px`,
      width: `${viewport.width}px`, height: `${viewport.height}px` });
    const width = Math.round(viewport.width * pixelRatio), height = Math.round(viewport.height * pixelRatio);
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const context = canvas.getContext("2d");
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    context.clearRect(0, 0, viewport.width, viewport.height);
    if (refresh) layout = measureTreeLayout(context, tree, scene, config);
    const mark = cut?.height !== undefined && cut.showLine !== false
      ? layout?.collapseLineForHeight(cut.height, Boolean(preview)) : null;
    if (!mark) return;
    context.translate(camera.x, camera.y); context.scale(camera.k, camera.k);
    context.strokeStyle = mark.colour; context.lineWidth = mark.width; context.setLineDash([4, 3]);
    context.beginPath(); context.moveTo(mark.x1, mark.y1); context.lineTo(mark.x2, mark.y2); context.stroke();
    context.setLineDash([]); context.fillStyle = mark.colour;
    context.font = `${mark.label.fontSize}px ${mark.label.fontFamily}`;
    context.textAlign = "center"; context.textBaseline = "bottom";
    context.fillText(mark.label.text, mark.label.x, mark.label.y);
  }
  return { paint, clear, get canvas() { return canvas; } };
}
