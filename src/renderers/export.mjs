import { select } from "d3-selection";
import { renderSvg } from "./svg.js";
import { figureConfig } from "../ui/theme.mjs";
import { appendLabelFilter } from "./svgSurface.mjs";

/** Publication output uses the live SVG renderer with interaction affordances removed. */
export function exportChartSvg({
  data,
  scene,
  config,
  scales,
  ids,
  padding = 20,
  documentRef = document,
}) {
  if (!scene) throw new Error("Cannot export an SVG before the chart has rendered.");
  config = figureConfig(config);
  const namespace = "http://www.w3.org/2000/svg";
  const svgNode = documentRef.createElementNS(namespace, "svg");
  // Attach invisibly for reliable native SVG export bounds.
  select(documentRef.body)
    .append(() => svgNode)
    .style("position", "fixed")
    .style("visibility", "hidden")
    .style("pointer-events", "none");
  try {
    appendLabelFilter(select(svgNode), "filter_solid");
    const plot = select(svgNode).append("g").attr("class", "clusterMapG");
    const exportIds = { ...ids, filter: "filter_solid", colourGradient: "colour-gradient" };
    renderSvg({
      plot,
      data,
      scene,
      animate: false,
      config,
      scales,
      ids: exportIds,
    });
    // Event listeners do not serialize, but hover/trim affordances would still
    // be visible as nodes in an exported publication figure.
    plot.selectAll("g.hover").remove();
    plot.selectAll('[opacity="0"], [display="none"]').remove();
    // This is a static figure, so strip interaction affordances even when an
    // element's cursor or pointer policy was set by the live renderer.
    plot.selectAll("*").each(function () {
      this.removeAttribute("cursor");
      this.removeAttribute("tabindex");
      this.removeAttribute("role");
      this.removeAttribute("aria-label");
      this.removeAttribute("pointer-events");
      this.style.removeProperty("cursor");
      this.style.removeProperty("pointer-events");
      this.classList.remove("active");
    });
    const bounds = plot.node().getBBox();
    svgNode.removeAttribute("style");
    svgNode.setAttribute(
      "viewBox",
      `${bounds.x - padding} ${bounds.y - padding} ${bounds.width + padding * 2} ${bounds.height + padding * 2}`
    );
    svgNode.setAttribute("width", bounds.width + padding * 2);
    svgNode.setAttribute("height", bounds.height + padding * 2);
    svgNode.setAttribute("xmlns", namespace);
    select(svgNode).insert("rect", ":first-child")
      .attr("x", bounds.x - padding).attr("y", bounds.y - padding)
      .attr("width", bounds.width + padding * 2).attr("height", bounds.height + padding * 2)
      .attr("fill", config.figureStyle.background);
    return new XMLSerializer().serializeToString(svgNode);
  } finally {
    svgNode.remove();
  }
}

/** Rasterize an already-serialized figure SVG to a bounded PNG Blob. */
export async function rasterizeChartPng(svg, { scale = 1, maxWidth = 1600, maxHeight = 1600, documentRef = document } = {}) {
  for (const [name, value] of Object.entries({ scale, maxWidth, maxHeight })) {
    if (!Number.isFinite(value) || value <= 0 || (name !== "scale" && value < 1)) throw new TypeError(`${name} must be a positive finite number${name === "scale" ? "" : " of at least 1"}.`);
  }
  const win = documentRef.defaultView;
  if (!win?.DOMParser || !win?.URL?.createObjectURL) throw new Error("PNG export requires a browser with image and canvas support.");
  const root = new win.DOMParser().parseFromString(svg, "image/svg+xml").documentElement;
  const width = Number(root.getAttribute("width")), height = Number(root.getAttribute("height"));
  if (!(width > 0) || !(height > 0) || !Number.isFinite(width) || !Number.isFinite(height)) throw new Error("PNG export requires finite, positive figure dimensions.");
  const factor = Math.min(scale, maxWidth / width, maxHeight / height);
  const pixelWidth = Math.max(1, Math.floor(width * factor)), pixelHeight = Math.max(1, Math.floor(height * factor));
  // Browsers impose varying canvas limits; fail explicitly instead of returning
  // a blank or truncated image when a host requests an impractical size.
  if (pixelWidth > 16384 || pixelHeight > 16384 || pixelWidth * pixelHeight > 64000000) throw new RangeError("PNG dimensions exceed the supported canvas limit.");
  const canvas = documentRef.createElement("canvas"); canvas.width = pixelWidth; canvas.height = pixelHeight;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Could not create a canvas for PNG export.");
  const url = win.URL.createObjectURL(new win.Blob([svg], { type: "image/svg+xml;charset=utf-8" }));
  try {
    const image = new win.Image();
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error("Could not decode the figure SVG for PNG export."));
      image.src = url;
    });
    context.drawImage(image, 0, 0, pixelWidth, pixelHeight);
    const png = await new Promise((resolve, reject) => {
      try { canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Could not encode the figure as PNG.")), "image/png"); }
      catch (error) { reject(error); }
    });
    return png;
  } finally {
    win.URL.revokeObjectURL(url);
    canvas.width = canvas.height = 0;
  }
}
