import test from "node:test";
import assert from "node:assert/strict";
import { createScenePlayback } from "../../src/renderers/playback.mjs";

const emptyScene = (name) => ({ name, loci: new Map(), genes: new Map(), clusters: new Map(), links: new Map() });
const locus = { uid: "locus", clusterUid: "cluster" };
function fixture(renderer = "webgpu") {
  const frames = [], deferred = [], animations = [], flips = [], paints = [], adopted = [], completed = [];
  const source = emptyScene("source"), target = emptyScene("target");
  source.loci.set(locus.uid, { source: locus, worldStart: 0, worldEnd: 10 });
  const state = { renderer, duration: 100, prepared: 0, committed: 0, attached: true, clearFlip: 0 };
  let playback;
  playback = createScenePlayback({
    canvasBackend: {
      clearFlip: () => state.clearFlip++,
      animateFlip: (uid, scene, hooks) => { const pending = { uid, scene, ...hooks, cancelled: false }; flips.push(pending); return () => { pending.cancelled = true; }; },
    },
    options: () => ({ renderer: state.renderer, duration: state.duration, labelTextFor: () => "label" }),
    canPaint: () => state.attached,
    paint: () => paints.push({ scene: playback.scene, preview: playback.preview }),
    prepareFlip: (geneLocus, scene) => { assert.equal(geneLocus, locus); assert.equal(scene, source); state.prepared++; return target; },
    commitFlip: () => { state.committed++; state.onCommit?.(); },
    setGpuScene: (scene, prior) => adopted.push({ scene, prior }),
    onFlipComplete: (scene) => completed.push(scene),
    animate: (duration, update, complete) => { const pending = { duration, update, complete, cancelled: false }; animations.push(pending); return () => { pending.cancelled = true; }; },
    defer: (callback) => { const pending = { callback, cancelled: false }; deferred.push(pending); return () => { pending.cancelled = true; }; },
    requestFrame: (callback) => { frames.push({ callback, cancelled: false }); return frames.length - 1; },
    cancelFrame: (id) => { frames[id].cancelled = true; },
  });
  return { playback, state, source, target, frames, deferred, animations, flips, paints, adopted, completed };
}

test("playback owns queued paints and deferred commits and ignores callbacks cancelled too late", () => {
  const f = fixture();
  f.playback.schedulePaint(); f.playback.schedulePaint(); assert.equal(f.frames.length, 1);
  f.playback.cancelPaint(); f.playback.schedulePaint();
  f.frames[0].callback(); assert.equal(f.paints.length, 0);
  f.frames[1].callback(); assert.equal(f.paints.length, 1);
  const commits = [];
  f.playback.deferCommit(() => commits.push("old"));
  f.playback.deferCommit(() => commits.push("current"));
  f.deferred[0].callback(); assert.deepEqual(commits, []);
  f.deferred[1].callback(); assert.deepEqual(commits, ["current"]);
  f.playback.preview = { type: "drag" };
  f.playback.schedulePaint(); f.playback.deferCommit(() => commits.push("cancelled"));
  f.playback.cancel();
  f.frames[2].callback(); f.deferred[2].callback();
  assert.equal(f.playback.busy, false); assert.equal(f.playback.preview, null);
  assert.deepEqual(commits, ["current"]);
});

for (const renderer of ["svg", "webgpu"]) test(`${renderer}: direct flip keeps history deferred and commits/adopts once`, () => {
  const f = fixture(renderer);
  f.playback.startFlip(locus, f.source);
  const animation = f.animations[0];
  animation.update(0.5);
  assert.equal(f.playback.preview.progress, 0.5);
  assert.equal(f.state.prepared, 0); assert.equal(f.state.committed, 0);
  assert.equal(f.source.loci.get(locus.uid).worldStart, 0);
  f.playback.finishFlip();
  assert.equal(f.state.prepared, 1); assert.equal(f.state.committed, 1);
  assert.deepEqual(f.completed, [f.target]);
  assert.equal(f.playback.preview, null); assert.equal(f.playback.flip, null);
  animation.update(0.8); animation.complete(); f.playback.finishFlip();
  assert.equal(f.state.committed, 1); assert.equal(f.playback.preview, null);
  if (renderer === "webgpu") assert.deepEqual(f.adopted, [{ scene: f.target, prior: f.source }]);
  else assert.deepEqual(f.adopted, []);
});

test("Canvas bitmap preparation commits once before playback completes", () => {
  const f = fixture("canvas"); f.playback.startFlip(locus, f.source);
  const hooks = f.flips[0];
  hooks.onUpdate(0.12, false); assert.equal(f.state.prepared, 0);
  assert.equal(hooks.onPrepare(), f.target); assert.equal(hooks.onPrepare(), f.target);
  assert.equal(f.state.prepared, 1); assert.equal(f.state.committed, 1);
  hooks.onUpdate(0.7, true); assert.equal(f.playback.preview.progress, 0.7);
  hooks.onComplete(); assert.equal(f.playback.scene, f.target);
  assert.equal(f.playback.flip, null); assert.equal(f.playback.preview, null);
  const paints = f.paints.length;
  hooks.onUpdate(0.9, true); hooks.onPrepare(); hooks.onComplete();
  assert.equal(f.paints.length, paints); assert.equal(f.state.committed, 1);
});

test("replacement during a flip commit prevents adoption of the old target", () => {
  const f = fixture();
  f.state.onCommit = () => { f.playback.cancel(); f.playback.clearScene(); };
  f.playback.startFlip(locus, f.source); f.playback.finishFlip();
  assert.equal(f.state.committed, 1);
  assert.deepEqual(f.adopted, []); assert.deepEqual(f.completed, []);
  assert.equal(f.playback.scene, null); assert.equal(f.playback.busy, false);
});

test("GPU transitions interpolate and ignore stale completion after a newer transition", () => {
  const f = fixture();
  const first = emptyScene("first"), second = emptyScene("second"), third = emptyScene("third");
  f.playback.transitionTo(first, { animate: false });
  f.playback.transitionTo(second, { animate: true, sourceScene: first });
  const old = f.animations[0]; old.update(0.4);
  assert.notEqual(f.playback.scene, second);
  assert.equal(f.playback.animation.progress, 0.4);
  f.playback.transitionTo(third, { animate: true, sourceScene: second });
  const active = f.animations[1], previous = f.playback.scene;
  assert.equal(old.cancelled, true);
  old.update(0.9); old.complete(); assert.equal(f.playback.scene, previous);
  active.update(1); assert.equal(f.playback.scene, previous, "completion adopts the target in one paint");
  active.complete(); assert.equal(f.playback.scene, third); assert.equal(f.playback.animation, null);
  assert.deepEqual(f.adopted.map(({ scene }) => scene), [first, third]);
});

test("a direct flip cancels earlier interpolation and cannot be overwritten by its callbacks", () => {
  const f = fixture();
  f.playback.transitionTo(emptyScene("first"), { animate: false });
  f.playback.transitionTo(emptyScene("second"), { animate: true });
  const previous = f.animations[0];
  f.playback.startFlip(locus, f.source);
  assert.equal(previous.cancelled, true); assert.equal(f.playback.animation, null);
  previous.complete(); f.animations[1].update(0.5); f.animations[1].complete();
  assert.equal(f.playback.scene, f.target);
  assert.equal(f.adopted.at(-1).scene, f.target);
});

test("cancelling Canvas playback makes every backend callback inert", () => {
  const f = fixture("canvas"); f.playback.startFlip(locus, f.source);
  const old = f.flips[0]; f.playback.cancel();
  assert.equal(old.cancelled, true);
  old.onPrepare(); old.onUpdate(0.5, true); old.onComplete();
  assert.equal(f.state.prepared, 0); assert.equal(f.state.committed, 0);
  assert.equal(f.playback.busy, false); assert.deepEqual(f.paints, []);
});
