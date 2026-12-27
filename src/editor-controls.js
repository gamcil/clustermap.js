// Controls consume the host's chart API without importing its core module.
export { mountPlotSelectionToolbar } from "./editor/plotSelectionToolbar.js";

import { defineClinkerEditor } from "./editor/element.js";
if (globalThis.customElements) defineClinkerEditor();
