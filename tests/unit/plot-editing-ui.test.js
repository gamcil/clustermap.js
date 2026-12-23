import test from "node:test";
import assert from "node:assert/strict";
import { createPlotEditingUi } from "../../src/ui/plotEditing.mjs";

const flush = () => new Promise(setImmediate);
class Element extends EventTarget {
  constructor(tag, document) {
    super(); this.tagName = tag; this.ownerDocument = document; this.children = []; this.dataset = {}; this.attributes = new Map(); this.listeners = new Map();
  }
  addEventListener(type, callback) { super.addEventListener(type, callback); if (!this.listeners.has(type)) this.listeners.set(type, new Set()); this.listeners.get(type).add(callback); }
  removeEventListener(type, callback) { super.removeEventListener(type, callback); this.listeners.get(type)?.delete(callback); }
  setAttribute(name, value) { this.attributes.set(name, value); }
  toggleAttribute(name, enabled) { if (enabled) this.attributes.set(name, ""); else this.attributes.delete(name); }
  append(node) { node.parentElement = this; this.children.push(node); }
  remove() { if (this.parentElement) this.parentElement.children = this.parentElement.children.filter((child) => child !== this); this.parentElement = null; }
  querySelectorAll(selector) { return this.children.flatMap((child) => [...(selector === child.tagName ? [child] : []), ...child.querySelectorAll(selector)]); }
  closest() { return this.tagName === "button" ? this : null; }
  contains(node) { return node === this || this.children.some((child) => child.contains(node)); }
  click() { this.onclick?.({ target: this }); }
  getBoundingClientRect() { return { left: 0, top: 0, right: 500, bottom: 300, width: 500, height: 300 }; }
}
function fixture() {
  const document = { createElement: (tag) => new Element(tag, document) };
  const host = () => document.createElement("div");
  const loads = [], overlays = [], events = [];
  let otherOpen = false;
  const create = (kind, { container }) => {
    const overlay = { kind, container, context: null, isOpen: false, hasHover: false,
      update(context) { this.context = context; },
      dispose() { events.push(["dispose", this]); },
      open() { this.isOpen = true; events.push(["open", this]); },
      clearHover() { this.hasHover = false; }, refresh() { events.push(["refresh", this]); },
      move(point) { events.push(["move", this, point]); },
      startFeaturePlacement(button) { events.push(["place", this, button]); },
    };
    overlays.push(overlay); return overlay;
  };
  const module = { createPlotOverlay: (options) => create("plot", options), createAnnotationOverlay: (options) => create("annotation", options) };
  const ui = createPlotEditingUi({ chart: { patch() {} }, getData: () => ({}), getScene: () => null, getPreview: () => null,
    getCamera: () => null, getConfig: () => ({}), isBusy: () => false,
    otherMenuOpen: () => otherOpen, hideTreeActions: () => events.push(["hide tree"]),
    load: () => new Promise((resolve, reject) => loads.push({ resolve: () => resolve(module), reject })),
  });
  const data = (features) => ({ clusters: [{ loci: [{ features: features ? [{}] : [] }] }] });
  return { ui, loads, overlays, events, host, document,
    update: (container, { annotations = false, features = false, surface = container } = {}) => ui.update({ container, surface, data: data(features), annotationsEnabled: annotations }),
    setOtherOpen(value) { otherOpen = value; },
  };
}

test("late imports cannot recreate controls after disposal or attach them to a new mount", async () => {
  const f = fixture(), oldHost = f.host(), newHost = f.host();
  f.update(oldHost, { annotations: true, features: true }); await flush();
  assert.equal(f.loads.length, 2);
  f.ui.dispose(); f.update(newHost, { annotations: true, features: true }); await flush();
  f.loads[0].resolve(); f.loads[1].resolve(); await flush();
  assert.equal(f.overlays.length, 0);
  assert.equal(oldHost.children.length, 0);
  assert.ok([...oldHost.listeners.values()].every((listeners) => listeners.size === 0));
  // Completing an old load must not clear a new mount's pending promise.
  f.update(newHost, { annotations: true, features: true }); await flush();
  assert.equal(f.loads.length, 4);
  f.loads[2].resolve(); f.loads[3].resolve(); await flush();
  assert.equal(f.overlays.length, 2);
  assert.ok(f.overlays.every(({ container }) => container === newHost));
  f.ui.dispose(); assert.equal(f.events.filter(([name]) => name === "dispose").length, 2);
});

test("deferred actions and old toolbar buttons cannot operate after remount", async () => {
  const f = fixture(), oldHost = f.host(), next = f.host();
  f.update(oldHost, { features: true }); await flush(); f.loads[0].resolve(); await flush();
  const oldButton = oldHost.querySelectorAll("button")[1];
  oldButton.click(); f.ui.placeSequenceFeature(oldButton);
  f.ui.dispose(); f.update(next, { features: true }); await flush();
  oldButton.click(); await flush();
  assert.equal(f.events.filter(([name]) => name === "open" || name === "place").length, 0);
  f.loads[1].resolve(); await flush();
  const button = next.querySelectorAll("button")[1]; button.click(); await flush();
  f.ui.placeSequenceFeature(button); await flush();
  assert.equal(f.ui.isOpen, true);
  assert.deepEqual(f.events.filter(([name]) => name === "open" || name === "place").map(([name, overlay]) => [name, overlay.container]), [["open", next], ["place", next]]);
  f.ui.dispose(); assert.equal(f.ui.isOpen, false);
});

test("lazy pointer triggers follow the current renderer surface without replaying old pointer events", async () => {
  const f = fixture(), host = f.host(), oldSurface = f.host(), nextSurface = f.host(), latest = f.host();
  f.update(host, { surface: oldSurface });
  f.update(host, { surface: nextSurface });
  oldSurface.dispatchEvent(new Event("pointermove")); await flush(); assert.equal(f.loads.length, 0);
  nextSurface.dispatchEvent(new Event("pointermove")); await flush(); assert.equal(f.loads.length, 1);
  f.update(host, { surface: latest }); f.loads[0].resolve(); await flush();
  assert.equal(f.overlays[0].context.surface, latest);
  assert.equal(f.events.filter(([name]) => name === "move").length, 0);
  f.ui.dispose(); latest.dispatchEvent(new Event("pointermove")); await flush();
  assert.equal(f.loads.length, 1);
});

test("disabling annotations discards pending controls and can enable them again", async () => {
  const f = fixture(), host = f.host();
  f.update(host, { annotations: true }); await flush();
  f.update(host); f.loads[0].resolve(); await flush(); assert.equal(f.overlays.length, 0);
  f.update(host, { annotations: true }); await flush(); f.loads[1].resolve(); await flush();
  assert.equal(f.overlays[0].kind, "annotation");
  f.update(host); assert.equal(f.events.filter(([name]) => name === "dispose").length, 1);
  f.ui.dispose();
});

test("overlay hover claims preserve annotation priority and avoid other open menus", async () => {
  const f = fixture(), host = f.host();
  f.update(host, { annotations: true, features: true }); await flush();
  for (const load of f.loads) load.resolve(); await flush();
  const annotation = f.overlays.find(({ kind }) => kind === "annotation"), plot = f.overlays.find(({ kind }) => kind === "plot");
  annotation.hasHover = true;
  assert.equal(plot.context.claimEditHover("decoration"), false);
  annotation.hasHover = false; plot.isOpen = true;
  assert.equal(annotation.context.claimEditHover("annotation"), false);
  plot.isOpen = false; plot.hasHover = true;
  assert.equal(annotation.context.claimEditHover("annotation"), true); assert.equal(plot.hasHover, false);
  f.setOtherOpen(true); assert.equal(plot.context.claimEditHover("decoration"), false);
  assert.equal(annotation.context.claimEditHover("annotation"), false);
  plot.hasHover = annotation.hasHover = true;
  plot.context.onEditMenuOpen();
  assert.equal(plot.hasHover || annotation.hasHover, false);
  assert.equal(f.events.filter(([name]) => name === "hide tree").length, 1);
  f.ui.dispose();
});

for (const cancel of [null, "leave", "gesture", "refresh", "surface"]) test(`pending annotation hover is ${cancel ? `cleared by ${cancel}` : "replayed after loading"}`, async () => {
  const f = fixture(), host = f.host();
  f.update(host, { annotations: true }); await flush();
  host.dispatchEvent(Object.assign(new Event("pointermove"), { clientX: 120, clientY: 80, buttons: 0 }));
  if (cancel === "leave") host.dispatchEvent(new Event("pointerleave"));
  if (cancel === "gesture") host.dispatchEvent(new Event("pointerdown"));
  if (cancel === "refresh") f.ui.refresh();
  if (cancel === "surface") f.update(host, { annotations: true, surface: f.host() });
  f.loads[0].resolve(); await flush();
  const moves = f.events.filter(([name]) => name === "move");
  assert.equal(moves.length, cancel ? 0 : 1);
  if (!cancel) {
    assert.equal(moves[0][1].kind, "annotation");
    assert.deepEqual(moves[0][2], { currentTarget: host, clientX: 120, clientY: 80, buttons: 0 });
  }
  f.ui.dispose();
});
