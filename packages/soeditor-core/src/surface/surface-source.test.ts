import { describe, expect, it, vi } from "vitest";

import { createEditorSurfaceStore } from "./surface-source.js";

describe("EditorSurfaceSource store", () => {
  it("tracks monotonic sessionId across mount, ready, release, and remount", () => {
    const store = createEditorSurfaceStore();
    expect(store.source.getSnapshot()).toEqual({ status: "idle", revision: 0 });

    const first = store.beginMount("canvas");
    expect(store.source.getSnapshot()).toEqual({
      status: "mounted",
      revision: 1,
      sessionId: first,
      kind: "canvas",
      phase: "attaching",
    });
    expect(Object.isFrozen(store.source.getSnapshot())).toBe(true);

    store.markReady(first);
    store.markReady(first);
    expect(store.source.getSnapshot()).toEqual({
      status: "mounted",
      revision: 2,
      sessionId: first,
      kind: "canvas",
      phase: "ready",
    });

    store.release(first);
    store.release(first);
    expect(store.source.getSnapshot()).toEqual({
      status: "idle",
      revision: 3,
      termination: { reason: "disposed", kind: "canvas", sessionId: first },
    });

    // Stale markReady from an earlier session is ignored.
    const second = store.beginMount("dom");
    store.markReady(first);
    expect(store.source.getSnapshot()).toEqual({
      status: "mounted",
      revision: 4,
      sessionId: second,
      kind: "dom",
      phase: "attaching",
    });
    expect(second).toBeGreaterThan(first);

    store.dispose();
  });

  it("isolates subscriber exceptions and handles reentrant release", () => {
    const store = createEditorSurfaceStore();
    const seen: string[] = [];
    store.source.subscribe(() => {
      const snap = store.source.getSnapshot();
      seen.push(`first:${snap.status}:${snap.revision}`);
      if (snap.status === "mounted") {
        store.release(snap.sessionId);
      }
      throw new Error("observer failed");
    });
    store.source.subscribe(() => {
      const snap = store.source.getSnapshot();
      seen.push(`second:${snap.status}:${snap.revision}`);
    });

    store.beginMount("canvas");

    expect(seen).toEqual(["first:mounted:1", "first:idle:2", "second:idle:2"]);
    store.dispose();
  });

  it("gives repeated callbacks independent leases and rejects post-dispose subscribe", () => {
    const store = createEditorSurfaceStore();
    const listener = vi.fn();
    const unsubA = store.source.subscribe(listener);
    const unsubB = store.source.subscribe(listener);

    const sessionId = store.beginMount("dom");
    expect(listener).toHaveBeenCalledTimes(2);

    unsubA();
    store.markReady(sessionId);
    expect(listener).toHaveBeenCalledTimes(3);

    unsubB();
    store.dispose();
    expect(store.source.getSnapshot()).toEqual({
      status: "idle",
      revision: 3,
      termination: { reason: "disposed", kind: "dom", sessionId },
    });
    expect(() => store.source.subscribe(() => undefined)).toThrow(
      /editor has been disposed/u,
    );
  });
});
