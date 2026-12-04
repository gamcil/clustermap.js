/** Small screen-sized actions shared by the SVG and raster tree renderers. */
export function createTreeNodeActions(host, { rotate, toggle, isCollapsed }) {
  const doc = host.ownerDocument;
  const panel = doc.createElement("div");
  panel.className = "cm-tree-node-actions";
  panel.hidden = true;
  panel.setAttribute("role", "group");
  panel.setAttribute("aria-label", "Tree node actions");
  const rotateButton = doc.createElement("button");
  const toggleButton = doc.createElement("button");
  rotateButton.type = toggleButton.type = "button";
  const icon = (paths) => {
    const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("aria-hidden", "true");
    for (const d of paths) {
      const path = doc.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", d);
      svg.append(path);
    }
    return svg;
  };
  const rotateIcon = icon(["M5 13V3m-2 2 2-2 2 2", "M11 3v10m-2-2 2 2 2-2"]);
  const collapseIcon = icon(["M8 2v4m-2-2 2 2 2-2", "M8 14v-4m-2 2 2-2 2 2", "M3 8h10"]);
  const expandIcon = icon(["M8 6V2M6 4l2-2 2 2", "M8 10v4m-2-2 2 2 2-2", "M3 8h10"]);
  rotateButton.append(rotateIcon);
  rotateButton.title = "Rotate branches";
  rotateButton.setAttribute("aria-label", "Rotate branches");
  panel.append(rotateButton, toggleButton);
  host.append(panel);
  let uid = null, timer = null;
  const cancelHide = () => { clearTimeout(timer); timer = null; };
  const hide = () => { cancelHide(); panel.hidden = true; uid = null; };
  const scheduleHide = () => { cancelHide(); timer = setTimeout(hide, 250); };
  panel.addEventListener("pointerenter", cancelHide);
  panel.addEventListener("pointerleave", scheduleHide);
  panel.addEventListener("focusin", cancelHide);
  panel.addEventListener("focusout", (event) => { if (!panel.contains(event.relatedTarget)) scheduleHide(); });
  panel.addEventListener("keydown", (event) => { if (event.key === "Escape") { event.stopPropagation(); hide(); } });
  rotateButton.addEventListener("click", () => { const target = uid; hide(); rotate(target); });
  toggleButton.addEventListener("click", () => { const target = uid; hide(); toggle(target); });
  return {
    show(event, nodeUid) {
      cancelHide();
      if (uid === nodeUid && !panel.hidden) return;
      uid = nodeUid;
      const collapsed = isCollapsed(uid);
      const action = collapsed ? "Expand rows" : "Collapse rows";
      toggleButton.replaceChildren(collapsed ? expandIcon : collapseIcon);
      toggleButton.title = action;
      toggleButton.setAttribute("aria-label", action);
      const hostRect = host.getBoundingClientRect();
      const rect = event.currentTarget?.getBoundingClientRect?.();
      const x = event.type === "focus" && rect ? rect.right : event.clientX;
      const y = event.type === "focus" && rect ? rect.top + rect.height / 2 : event.clientY;
      panel.hidden = false;
      panel.style.left = `${Math.max(0, Math.min(x - hostRect.left + 6, hostRect.width - panel.offsetWidth))}px`;
      panel.style.top = `${Math.max(0, Math.min(y - hostRect.top - panel.offsetHeight / 2, hostRect.height - panel.offsetHeight))}px`;
    },
    focus() { if (!panel.hidden) rotateButton.focus(); },
    hide, scheduleHide,
    dispose() { hide(); panel.remove(); },
  };
}
