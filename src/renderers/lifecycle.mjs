import { afterPaint } from "./animation.mjs";

/** Own completion promises and invalidate outstanding work when a figure changes. */
export function createRenderCompletion({ isAttached, isBusy, rendererStatus, whenWorkDone,
  deferPaint = afterPaint, nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve)) }) {
  let current = null, revision = 0;
  const check = (state) => {
    if (state !== current || !isAttached()) throw new DOMException("Chart was replaced or destroyed.", "AbortError");
    state.controller.signal.throwIfAborted();
  };
  const wait = (state, work) => new Promise((resolve, reject) => {
    const signal = state.controller.signal;
    const abort = () => reject(signal.reason);
    if (signal.aborted) reject(signal.reason);
    else signal.addEventListener("abort", abort, { once: true });
    Promise.resolve(work).then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
  const cancel = (message) => {
    if (!current) return;
    const state = current;
    current = null;
    state.cancelPaint?.();
    const error = new DOMException(message, "AbortError");
    state.controller.abort(error);
    if (!state.done) { state.done = true; state.reject(error); }
  };
  const fail = (error) => {
    if (!current) return;
    const state = current;
    state.cancelPaint?.();
    if (!state.done) { state.done = true; state.reject(error); }
    state.controller.abort(error);
  };
  const whenReady = () => current?.promise ?? Promise.reject(new Error("Chart is not mounted."));
  return {
    start() {
      cancel("Chart data was replaced.");
      const state = { done: false, revision: 0, controller: new AbortController() };
      state.promise = new Promise((resolve, reject) => { state.resolve = resolve; state.reject = reject; });
      // Hosts need not observe initial drawing before replacing a figure.
      state.promise.catch(() => {});
      current = state;
    },
    cancel,
    fail,
    invalidate() { revision++; },
    schedule() {
      const state = current;
      if (!state || state.done) return;
      const scheduled = ++state.revision;
      state.cancelPaint?.();
      const latest = () => current === state && !state.done && state.revision === scheduled;
      try {
        const status = rendererStatus();
        if (status.state === "error") { fail(new Error(status.reason)); return; }
        if (status.state !== "active" && status.state !== "fallback") return;
        const work = status.active === "webgpu" ? whenWorkDone() : null;
        Promise.resolve(work).then(() => {
          if (!latest()) return;
          state.cancelPaint = deferPaint(() => {
            if (latest()) { state.done = true; state.resolve(); }
          });
        }).catch((error) => { if (latest()) fail(error); });
      } catch (error) { if (latest()) fail(error); }
    },
    whenReady,
    async whenIdle() {
      const state = current;
      await whenReady();
      while (true) {
        check(state);
        const before = revision;
        await wait(state, nextFrame());
        check(state);
        if (isBusy() || before !== revision) continue;
        const status = rendererStatus();
        if (status?.state === "error") throw new Error(status.reason || "Renderer failed.");
        if (status?.state !== "active" && status?.state !== "fallback") continue;
        if (status.active === "webgpu") await wait(state, whenWorkDone());
        await wait(state, nextFrame());
        check(state);
        const latest = rendererStatus();
        if (latest?.state === "error") throw new Error(latest.reason || "Renderer failed.");
        if (before === revision && !isBusy() && (latest?.state === "active" || latest?.state === "fallback")) return;
      }
    },
  };
}

/** Select, paint, and release renderer resources, including shared fallbacks. */
export function createRendererLifecycle(renderers) {
  let active = null;
  const release = () => {
    for (const renderer of Object.values(renderers)) renderer.destroy?.();
  };

  const select = (name) => {
    if (!Object.hasOwn(renderers, name)) throw new TypeError(`Unknown renderer: ${name}`);
    if (active === name) return;
    if (active !== null) release();
    active = name;
  };

  return {
    select,
    paint(name, request) {
      select(name);
      return renderers[name].paint(request);
    },
    destroy() {
      release();
      active = null;
    },
  };
}
