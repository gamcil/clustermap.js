# Editor integration

## Editor navigation

```js
await editor.openAppearance({ section: "tree", focus: true });
editor.close();
```

`open({ tab: "data" | "appearance" })` and `close()` return the editor.
Omit `tab` to retain the current tab when opening.
`openAppearance({ section: null, focus: true })` returns a `Promise<boolean>`.
Assign `.chart` and connect the editor before calling it. It opens the editor,
selects Appearance, clears the appearance filter, expands the target section,
scrolls it into view and optionally focuses its first enabled control. It waits
for layout internally. `section: null` selects the first section.

Supported section IDs: `plot`, `legend`, `links`, `link-labels`,
`tree`, `clusters-loci`, `genes`, `scale-bars`, `plot-navigation`. Unknown IDs,
an unconnected editor or a missing chart return `false` without opening it.
Closing, changing tabs or superseding navigation before layout completes can
also return `false`; focus will not be moved into hidden controls.
The standalone appearance panel exposes the same section IDs through `.sections`
and `openSection(section, { focus: true })`.

The connected editor dispatches `clinker-editor-open` and `clinker-editor-close`
when its visibility changes, including direct changes to `hidden`. Both bubble
and cross shadow boundaries; neither fires for initial connection or unchanged
visibility. Hosts can synchronize their toggle button from these events without
querying shadow roots. Annotation and selection editing entry points are retained.

## UI styling

Styles are included with the components. Set public properties on a common
wrapper, the chart container or an editor host; they inherit through nested
components. Explicit public properties override theme defaults. For example:

```css
.plot-workspace {
  --cm-surface: var(--app-surface);
  --cm-foreground: var(--app-foreground);
  --cm-border: var(--app-border);
  --cm-accent: var(--app-accent);
  --cm-font: 13px/1.4 system-ui, sans-serif;
}
```

| Property | Light default | Dark default |
| --- | --- | --- |
| `--cm-background` (workspace outside the figure) | `#ffffff` | `#171b22` |
| `--cm-surface` | `#ffffff` | `#232a35` |
| `--cm-subtle` | `#f3f6fa` | `#293241` |
| `--cm-hover` | `#e3ecf8` | `#354660` |
| `--cm-foreground` | `#20252c` | `#e5eaf1` |
| `--cm-muted` | `#687586` | `#a0adbd` |
| `--cm-border` | `#cbd3de` | `#465365` |
| `--cm-accent`, `--cm-focus-ring` | `#1677ff` | `#85b7ff` |
| `--cm-selection` | `#d6e6fc` | `#3a5276` |
| `--cm-danger` | `#b42318` | `#ffaaa3` |
| `--cm-font` | `13px/1.4 system-ui,sans-serif` | same |
| `--cm-control-height` | `30px` | same |
| `--cm-control-padding` | `4px 8px` | same |
| `--cm-control-radius` | `6px` | same |

Some compact controls have smaller defaults; virtualized data rows retain their
fixed row height. `--_cm-*` properties and component implementation classes are
private. The previous app-specific `--clinker-*` hooks have been removed.

Editors and standalone panels follow their attached chart's UI preference, or
the system when unattached. Set `appearance="light"`, `"dark"` or `"auto"` on an
editor/panel to override that preference locally. The override reaches nested
components. Native controls use the same colour scheme; `auto` responds to
system changes. Colour overrides do not infer a native colour scheme, so set
the UI preference/attribute as well when supplying a custom dark or light palette.

Library-created light DOM controls use an owned `.cm-ui` scope. Floating menus
and tooltips remain inside their chart container and inherit its public tokens.
Selection toolbars mounted elsewhere follow the chart's UI mode; their placement
container must receive the same public tokens, normally through a shared wrapper.
Two independent charts can have different modes and palettes on the same page.
Host CSS should scope app-owned controls; library rules do not theme arbitrary
host buttons or scientific SVG content.

Importing `clinker/editor` or `clinker/editor/controls` registers the full editor.
The controls-only entry exports `mountPlotSelectionToolbar` and consumes the
chart instance supplied by the host; it does not import or re-export core.
The existing `clinker/editor` entry also re-exports the chart API.
The standalone panel
imports register their own elements; styles are bundled with each component,
so no separate stylesheet or registration call is needed.

## Deployment

When deploying the editor with a bundled chart:

- Import `{ ClusterMap }` from `clinker/editor` to use the chart and register the editor. The `clinker` entry remains available for chart-only use.
- If the host already imports core, import controls from `clinker/editor/controls`.
  For direct browser imports this is `dist/editor-controls.mjs`. A versioned
  core URL can be used independently; controls need no core URL rewriting.
- Deploy the core bundle, `dist/editor-controls.mjs`, `dist/annotationOverlay.mjs` and
  the `dist/editor/` chunk directory together. Styles are embedded.
  Include `dist/editor.mjs` as well when using the combined entry.
- Map host theme tokens to the `--cm-*` properties above and set the chart's
  UI appearance with `chart.uiAppearance()`.

Clustermap owns editing controls and validation; the host owns file parsing,
matching, project workflows, placement and application appearance. No external
stylesheet service or CSS build dependency is needed.

For the optional in-plot locus batch controls, import
`mountPlotSelectionToolbar` from `clinker/editor/controls` (or `clinker/editor`) and call it with the mounted
chart and a positioned plot container. Pass `{ editor }` as the optional third
argument to enable its “Edit data…” action. It does not search the document or
mount an editor. It includes its styles and returns a cleanup function.

Annotation requests use the cancelable `clustermap:edit-annotation` event. Hosts
which provide an editor connect it explicitly:

```js
plotContainer.addEventListener("clustermap:edit-annotation", (event) => {
  event.preventDefault();
  editor.editAnnotations(event.detail.panelUid);
});
```

