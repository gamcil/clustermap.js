// Two viewport-sized buffers are enough to shift a label layer during a pan.
const MAX_BYTES = 64 * 1024 * 1024;
const textProperties = ["direction", "fontKerning", "fontStretch", "fontVariantCaps", "letterSpacing", "wordSpacing"];

export function createClusterLabelCache() {
  let state = null, previous = null, fonts = null;
  const clear = () => {
    if (state) for (const canvas of state.buffers) { canvas.width = 0; canvas.height = 0; }
    state = previous = null;
  };
  const setFonts = (next) => {
    if (fonts === next) return;
    fonts?.removeEventListener("loadingdone", clear);
    fonts?.removeEventListener("loadingerror", clear);
    fonts = next;
    fonts?.addEventListener("loadingdone", clear);
    fonts?.addEventListener("loadingerror", clear);
  };
  return {
    clear,
    destroy() { clear(); setFonts(null); },
    paint({ canvas, context, scene, config, camera, pixelRatio, width, height, draw }) {
      const doc = canvas.ownerDocument;
      const w = Math.round(width * pixelRatio), h = Math.round(height * pixelRatio);
      if (!doc || !w || !h || w * h * 8 > MAX_BYTES) { clear(); return false; }
      setFonts(doc.fonts);
      const properties = textProperties.map((name) => context[name]);
      const frame = { doc, scene, config, k: camera.k, x: camera.x, y: camera.y, pixelRatio, w, h, properties };
      const compatible = (before) => before && before.doc === doc && before.scene === scene && before.config === config &&
        before.k === camera.k && before.pixelRatio === pixelRatio && before.w === w && before.h === h &&
        properties.every((value, i) => value === before.properties[i]);
      if (!compatible(previous)) { clear(); previous = frame; return false; }
      const deltaX = (camera.x - previous.x) * pixelRatio, deltaY = (camera.y - previous.y) * pixelRatio;
      const dx = Math.round(deltaX), dy = Math.round(deltaY);
      if (Math.abs(deltaX - dx) > 1e-6 || Math.abs(deltaY - dy) > 1e-6 ||
          Math.abs(dx) >= w || Math.abs(dy) >= h) { clear(); previous = frame; return false; }
      if (!state) {
        if (!dx && !dy) { previous = frame; return false; }
        const buffers = [doc.createElement("canvas"), doc.createElement("canvas")];
        for (const buffer of buffers) { buffer.width = w; buffer.height = h; }
        const target = buffers[0].getContext("2d");
        if (!target) { clear(); previous = frame; return false; }
        textProperties.forEach((name, i) => { if (properties[i] !== undefined) target[name] = properties[i]; });
        target.setTransform(pixelRatio * camera.k, 0, 0, pixelRatio * camera.k, pixelRatio * camera.x, pixelRatio * camera.y);
        draw(target);
        state = { buffers, current: 0 };
      } else if (dx || dy) {
        const source = state.buffers[state.current], next = 1 - state.current, target = state.buffers[next].getContext("2d");
        target.setTransform(1, 0, 0, 1, 0, 0);
        target.clearRect(0, 0, w, h);
        target.drawImage(source, Math.round(dx), Math.round(dy));
        target.save(); target.beginPath();
        if (dx > 0) target.rect(0, 0, dx, h); else if (dx < 0) target.rect(w + dx, 0, -dx, h);
        if (dy > 0) target.rect(0, 0, w, dy); else if (dy < 0) target.rect(0, h + dy, w, -dy);
        target.clip();
        textProperties.forEach((name, i) => { if (properties[i] !== undefined) target[name] = properties[i]; });
        target.setTransform(pixelRatio * camera.k, 0, 0, pixelRatio * camera.k, pixelRatio * camera.x, pixelRatio * camera.y);
        draw(target, dx ? null : dy > 0 ? [0, dy] : [h + dy, h]);
        target.restore();
        state.current = next;
      }
      context.save(); context.setTransform(1, 0, 0, 1, 0, 0);
      context.drawImage(state.buffers[state.current], 0, 0); context.restore();
      previous = frame;
      return true;
    },
  };
}
