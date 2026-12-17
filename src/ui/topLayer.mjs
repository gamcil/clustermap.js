// Top-layer menus remain above host application panels and ancestor stacking contexts.
// Manual popovers retain the existing outside-click and Escape handling.
export function showTopLayer(element) {
  if (typeof element?.showPopover !== "function") return;
  element.setAttribute("popover", "manual");
  if (!element.matches(":popover-open")) element.showPopover();
}

export function hideTopLayer(element) {
  if (typeof element?.hidePopover === "function" && element.matches(":popover-open")) element.hidePopover();
}
