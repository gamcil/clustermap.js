import test from "node:test";
import assert from "node:assert/strict";
import { createRenderCompletion } from "../../src/renderers/lifecycle.mjs";

const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
const flush = () => new Promise(setImmediate);
function fixture() {
  const paints = [], frames = [];
  const state = { attached: true, busy: false, status: { state: "active", active: "canvas" }, work: () => Promise.resolve() };
  const completion = createRenderCompletion({
    isAttached: () => state.attached, isBusy: () => state.busy,
    rendererStatus: () => state.status, whenWorkDone: () => state.work(),
    deferPaint: (callback) => { const paint = { callback, cancelled: false }; paints.push(paint); return () => { paint.cancelled = true; }; },
    nextFrame: () => { const frame = deferred(); frames.push(frame); return frame.promise; },
  });
  return { completion, paints, frames, state };
}
async function ready(f) {
  f.completion.start(); f.completion.schedule(); await flush();
  f.paints.shift().callback(); await f.completion.whenReady();
}

test("readiness ignores superseded paints even if cancellation was too late", async () => {
  const f = fixture();
  await assert.rejects(f.completion.whenReady(), /not mounted/);
  f.completion.start(); f.completion.schedule(); await flush();
  const first = f.paints.shift();
  f.completion.schedule(); await flush();
  assert.equal(first.cancelled, true);
  let done = false;
  const promise = f.completion.whenReady().then(() => { done = true; });
  first.callback(); await flush(); assert.equal(done, false);
  f.paints.shift().callback(); await promise;
  assert.equal(done, true);
});

test("replacing data rejects its old readiness and ignores late GPU work", async () => {
  const f = fixture(), gpu = deferred();
  f.state.status = { state: "active", active: "webgpu" }; f.state.work = () => gpu.promise;
  f.completion.start(); f.completion.schedule();
  const rejected = assert.rejects(f.completion.whenReady(), { name: "AbortError" });
  f.completion.start(); await rejected;
  gpu.resolve(); await flush(); assert.equal(f.paints.length, 0);
  f.completion.schedule(); await flush();
  f.paints.shift().callback(); await f.completion.whenReady();
});

test("readiness waits for initialization and reports synchronous and asynchronous GPU failures", async () => {
  for (const work of [() => { throw new Error("GPU failed"); }, () => Promise.reject(new Error("GPU failed"))]) {
    const f = fixture(); f.completion.start();
    f.state.status = { state: "initializing", active: null };
    f.completion.schedule(); await flush(); assert.equal(f.paints.length, 0);
    f.state.status = { state: "active", active: "webgpu" }; f.state.work = work;
    f.completion.schedule(); await assert.rejects(f.completion.whenReady(), /GPU failed/);
  }
});

test("destroy cancels queued paint and rejects an unready figure", async () => {
  const f = fixture(); f.completion.start(); f.completion.schedule(); await flush();
  const paint = f.paints.shift(), rejected = assert.rejects(f.completion.whenReady(), { name: "AbortError" });
  f.completion.cancel("Chart was destroyed."); await rejected;
  assert.equal(paint.cancelled, true);
  paint.callback();
  await assert.rejects(f.completion.whenReady(), /not mounted/);
});

test("idle belongs to the figure that was current when called", async () => {
  const f = fixture(); await ready(f);
  const pending = f.completion.whenIdle();
  f.completion.start();
  await assert.rejects(pending, { name: "AbortError" });
});

test("idle checks both frame boundaries and retries work started between them", async () => {
  const f = fixture(); await ready(f);
  let done = false;
  const idle = f.completion.whenIdle().then(() => { done = true; }); await flush();
  f.frames.shift().resolve(); await flush();
  f.state.busy = true;
  f.frames.shift().resolve(); await flush(); assert.equal(done, false);
  f.state.busy = false;
  f.frames.shift().resolve(); await flush();
  f.completion.invalidate();
  f.frames.shift().resolve(); await flush(); assert.equal(done, false);
  f.frames.shift().resolve(); await flush();
  f.frames.shift().resolve(); await idle;
  assert.equal(done, true);
});

test("idle aborts GPU work immediately when destroyed and ignores its later rejection", async () => {
  const f = fixture(); await ready(f);
  const gpu = deferred(); let submitted = false;
  f.state.status = { state: "active", active: "webgpu" };
  f.state.work = () => { submitted = true; return gpu.promise; };
  const idle = f.completion.whenIdle(); await flush();
  f.frames.shift().resolve(); await flush(); assert.equal(submitted, true);
  f.completion.cancel("Chart was destroyed.");
  await assert.rejects(idle, { name: "AbortError" });
  gpu.reject(new Error("device lost")); await flush();
});

test("idle detects disconnection and late renderer failure", async () => {
  const f = fixture(); await ready(f);
  const idle = f.completion.whenIdle(); await flush();
  f.frames.shift().resolve(); await flush();
  f.state.status = { state: "error", reason: "Device lost" };
  f.frames.shift().resolve(); await assert.rejects(idle, /Device lost/);
  f.state.attached = false;
  await assert.rejects(f.completion.whenIdle(), { name: "AbortError" });
});
