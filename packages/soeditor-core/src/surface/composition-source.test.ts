import { describe, expect, it, vi } from "vitest";

import { createSurfaceCompositionStore } from "./composition-source.js";

describe("Surface composition source", () => {
  it("gives repeated callbacks independent subscription leases", () => {
    const store = createSurfaceCompositionStore();
    const publisher = store.acquirePublisher("dom", "native-editor-state");
    const listener = vi.fn();
    const unsubscribeFirst = store.source.subscribe(listener);
    const unsubscribeSecond = store.source.subscribe(listener);

    publisher.publish({ preedit: "first", range: null });
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribeFirst();
    publisher.publish({ preedit: "second", range: null });
    expect(listener).toHaveBeenCalledTimes(3);

    unsubscribeFirst();
    unsubscribeSecond();
    publisher.publish({ preedit: "third", range: null });
    expect(listener).toHaveBeenCalledTimes(3);

    publisher.dispose();
    store.dispose();
  });

  it("restarts from the latest snapshot after a reentrant publication", () => {
    const store = createSurfaceCompositionStore();
    const publisher = store.acquirePublisher("canvas", "surface-draft");
    const seen: string[] = [];
    store.source.subscribe(() => {
      const snapshot = store.source.getSnapshot();
      seen.push(`first:${snapshot.status}:${snapshot.revision}`);
      if (snapshot.status === "composing") {
        publisher.dispose();
      }
    });
    store.source.subscribe(() => {
      const snapshot = store.source.getSnapshot();
      seen.push(`second:${snapshot.status}:${snapshot.revision}`);
    });

    publisher.publish({ preedit: "draft", range: null });

    expect(seen).toEqual([
      "first:composing:1",
      "first:idle:2",
      "second:idle:2",
    ]);
    store.dispose();
  });

  it("publishes one final idle snapshot during a reentrant store dispose", () => {
    const store = createSurfaceCompositionStore();
    const publisher = store.acquirePublisher("dom", "native-editor-state");
    const seen: string[] = [];
    store.source.subscribe(() => {
      const snapshot = store.source.getSnapshot();
      seen.push(`first:${snapshot.status}:${snapshot.revision}`);
      if (snapshot.status === "composing") {
        store.dispose();
      }
    });
    store.source.subscribe(() => {
      const snapshot = store.source.getSnapshot();
      seen.push(`second:${snapshot.status}:${snapshot.revision}`);
    });

    publisher.publish({ preedit: "draft", range: null });

    expect(seen).toEqual([
      "first:composing:1",
      "first:idle:2",
      "second:idle:2",
    ]);
    expect(store.source.getSnapshot()).toEqual({ status: "idle", revision: 2 });
    expect(() => store.source.subscribe(() => undefined)).toThrow(
      /editor has been disposed/u,
    );
  });

  it("isolates listener failures and honors unsubscription during delivery", () => {
    const store = createSurfaceCompositionStore();
    const publisher = store.acquirePublisher("dom", "native-editor-state");
    const surviving = vi.fn();
    const removed = vi.fn();
    const unsubscribeRemoved = store.source.subscribe(removed);
    store.source.subscribe(() => {
      unsubscribeRemoved();
      throw new Error("observer failed");
    });
    store.source.subscribe(surviving);

    publisher.publish({ preedit: "draft", range: null });

    // The removed listener was registered first, so it receives the current
    // notification. Its lease is still absent from subsequent deliveries.
    expect(removed).toHaveBeenCalledTimes(1);
    expect(surviving).toHaveBeenCalledTimes(1);
    publisher.publish({ preedit: "updated", range: null });
    expect(removed).toHaveBeenCalledTimes(1);
    expect(surviving).toHaveBeenCalledTimes(2);

    publisher.dispose();
    store.dispose();
  });

  it("freezes snapshots and keeps session ids per composition", () => {
    const store = createSurfaceCompositionStore();
    const publisher = store.acquirePublisher("canvas", "surface-draft");
    const point = {
      key: "text",
      offset: 2,
      type: "text" as const,
    };
    const range = { anchor: point, focus: { ...point, offset: 4 } };

    publisher.publish({ preedit: "first", range });
    const first = store.source.getSnapshot();
    expect(first).toMatchObject({
      status: "composing",
      revision: 1,
      sessionId: 1,
      surface: "canvas",
      storage: "surface-draft",
      preedit: "first",
    });
    expect(Object.isFrozen(first)).toBe(true);
    expect(first).toMatchObject({ range });
    if (first.status !== "composing" || first.range === null) {
      throw new Error("Expected a composing snapshot with range");
    }
    expect(Object.isFrozen(first.range)).toBe(true);
    expect(Object.isFrozen(first.range.anchor)).toBe(true);
    expect(Object.isFrozen(first.range.focus)).toBe(true);
    point.offset = 99;
    expect(first.range.anchor.offset).toBe(2);

    publisher.publish({ preedit: "second", range: null });
    expect(store.source.getSnapshot()).toMatchObject({
      status: "composing",
      revision: 2,
      sessionId: 1,
      preedit: "second",
    });

    publisher.publish(null);
    expect(store.source.getSnapshot()).toEqual({ status: "idle", revision: 3 });
    publisher.publish(null);
    expect(store.source.getSnapshot()).toEqual({ status: "idle", revision: 3 });
    publisher.publish({ preedit: "next", range: null });
    expect(store.source.getSnapshot()).toMatchObject({
      status: "composing",
      revision: 4,
      sessionId: 2,
    });

    publisher.dispose();
    store.dispose();
  });

  it("enforces exclusive publishers and makes stale publishers inert", () => {
    const store = createSurfaceCompositionStore();
    const first = store.acquirePublisher("dom", "native-editor-state");
    expect(() => store.acquirePublisher("canvas", "surface-draft")).toThrow(
      /publisher is already active/u,
    );

    first.publish({ preedit: "native", range: null });
    first.dispose();
    const second = store.acquirePublisher("canvas", "surface-draft");
    first.publish({ preedit: "stale", range: null });
    expect(store.source.getSnapshot()).toEqual({ status: "idle", revision: 2 });

    second.publish({ preedit: "canvas", range: null });
    expect(store.source.getSnapshot()).toMatchObject({
      status: "composing",
      surface: "canvas",
      storage: "surface-draft",
      preedit: "canvas",
    });
    store.dispose();
    second.publish({ preedit: "stale-after-dispose", range: null });
    expect(store.source.getSnapshot()).toMatchObject({ status: "idle" });
    expect(() => store.acquirePublisher("dom", "native-editor-state")).toThrow(
      /editor has been disposed/u,
    );
  });
});
