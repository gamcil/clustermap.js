/** Shared eye glyph for domain visibility controls. */
export function visibilityIcon(document, hidden = false) {
  const namespace = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(namespace, "svg");
  svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("aria-hidden", "true");
  const eye = document.createElementNS(namespace, "path"); eye.setAttribute("d", "M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z");
  const pupil = document.createElementNS(namespace, "circle"); pupil.setAttribute("cx", "12"); pupil.setAttribute("cy", "12"); pupil.setAttribute("r", "3");
  const slash = document.createElementNS(namespace, "path"); slash.setAttribute("d", "M4 4l16 16"); slash.setAttribute("data-visibility-slash", "");
  if (!hidden) slash.setAttribute("display", "none");
  svg.append(eye, pupil, slash); return svg;
}
