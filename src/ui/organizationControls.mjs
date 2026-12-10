import { clusterDisplayName, clusterLabelLayout, clusterLabelWidth } from "../scene/clusterLabels.mjs";
import { textFont } from "../scene/text.mjs";

/** Small, viewport-limited group controls; biological marks stay in the renderer. */
export function createOrganizationControls(host, toggle) {
  const document = host.ownerDocument, layer = document.createElement("div");
  layer.className = "cm-organization-controls"; host.append(layer);
  const context = document.createElement("canvas").getContext("2d");
  const buttons = new Map();
  let lastScene = null, lastView = null, anchors = [], widths = new Map();
  const measure = (text, style) => { context.font = textFont(style); return context.measureText(text); };
  const clear = () => { layer.replaceChildren(); buttons.clear(); lastScene = lastView = null; anchors = []; widths.clear(); };
  return {
    update({ view, scene, camera, config, surface, clusters, excluded }) {
      if (!view || !scene || !surface?.isConnected) { clear(); return; }
      if (lastScene !== scene || lastView !== view) {
        lastScene = scene; lastView = view; widths.clear();
        const expanded = new Set(view.expanded), available = new Set(clusters.map((cluster) => cluster.uid));
        anchors = view.groups.flatMap((group) => {
          const visible = group.members.filter((id) => available.has(id) && !excluded.has(id));
          if (visible.length < 2) return [];
          const isExpanded = expanded.has(group.id);
          const uid = isExpanded ? visible[0] : visible.includes(group.representative) ? group.representative : visible[0];
          const row = scene.clusters.get(uid);
          return row ? [{ group, row, count: visible.length, expanded: isExpanded }] : [];
        }).sort((a, b) => a.row.y - b.row.y);
      }
      const box = surface.getBoundingClientRect(), hostBox = host.getBoundingClientRect();
      const label = clusterLabelLayout(config), active = new Set();
      let previousY = -Infinity;
      for (const item of anchors) {
        const { row, group, expanded, count } = item;
        const y = box.top + camera.y + (row.y + label.nameY) * camera.k;
        if (y < box.top + 10 || y > box.bottom - 10 || y - previousY < 22) continue;
        let width = widths.get(row.source.uid);
        if (width === undefined) {
          width = clusterLabelWidth(clusterDisplayName(row.source), row.info.locusText || "", config, measure);
          widths.set(row.source.uid, width);
        }
        const labelX = box.left + camera.x + (row.x + row.info.x) * camera.k;
        const labelLeft = row.info.anchor === "start" ? labelX : labelX - width * camera.k;
        const labelRight = row.info.anchor === "start" ? labelX + width * camera.k : labelX;
        if (labelRight < box.left || labelLeft > box.right) continue;
        const left = Math.max(box.left + 2, Math.min(labelLeft - 24, box.right - 22));
        previousY = y; active.add(group.id);
        let button = buttons.get(group.id);
        if (!button) {
          button = document.createElement("button"); button.type = "button"; button.dataset.groupId = group.id;
          button.addEventListener("click", () => toggle(group.id)); layer.append(button); buttons.set(group.id, button);
        }
        button.textContent = expanded ? "▾" : "▸";
        button.setAttribute("aria-label", `${expanded ? "Collapse" : "Expand"} ${group.label || "group"} (${count} regions)`);
        button.setAttribute("aria-expanded", String(expanded)); button.title = button.getAttribute("aria-label");
        button.style.left = `${left - hostBox.left}px`; button.style.top = `${y - hostBox.top - 10}px`;
      }
      for (const [id, button] of buttons) if (!active.has(id)) { button.remove(); buttons.delete(id); }
    },
    dispose() { clear(); layer.remove(); },
  };
}
