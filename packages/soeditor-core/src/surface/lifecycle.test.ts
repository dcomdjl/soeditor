import { describe, expect, it, vi } from "vitest";

import { createSurfaceLifecycle } from "./lifecycle.js";
import { SurfaceDisposedError } from "./types.js";

describe("surface lifecycle", () => {
  it("resolves ready once and runs LIFO cleanup once", async () => {
    const lifecycle = createSurfaceLifecycle();
    const calls: number[] = [];
    lifecycle.addCleanup(() => calls.push(1));
    lifecycle.addCleanup(() => calls.push(2));

    lifecycle.markReady();
    lifecycle.markReady();
    await expect(lifecycle.ready).resolves.toBeUndefined();

    lifecycle.dispose();
    lifecycle.dispose();
    await expect(lifecycle.closed).resolves.toBeUndefined();
    expect(calls).toEqual([2, 1]);
    expect(lifecycle.getState()).toBe("disposed");
  });

  it("rejects ready and revokes authority when disposed while attaching", async () => {
    const lifecycle = createSurfaceLifecycle();
    const cleanup = vi.fn();
    lifecycle.addCleanup(cleanup);

    lifecycle.dispose();

    await expect(lifecycle.ready).rejects.toBeInstanceOf(SurfaceDisposedError);
    expect(cleanup).toHaveBeenCalledOnce();
    expect(lifecycle.canInteract()).toBe(false);
    expect(() => lifecycle.assertUsable()).toThrow(SurfaceDisposedError);
  });

  it("continues cleanup after an error and reports an aggregate failure", async () => {
    const lifecycle = createSurfaceLifecycle();
    const cleanup = vi.fn();
    const primaryFailure = new Error("paint failed");
    const cleanupFailure = new Error("cleanup failed");
    lifecycle.addCleanup(cleanup);
    lifecycle.addCleanup(() => {
      throw cleanupFailure;
    });

    lifecycle.fail(primaryFailure);

    await expect(lifecycle.ready).rejects.toBeInstanceOf(AggregateError);
    await expect(lifecycle.closed).resolves.toBeUndefined();
    expect(cleanup).toHaveBeenCalledOnce();
    expect(lifecycle.getState()).toBe("failed");
    expect(lifecycle.getFailure()).toBeInstanceOf(AggregateError);
    expect(lifecycle.getPrimaryFailure()).toBe(primaryFailure);
    expect(lifecycle.canInteract()).toBe(false);
  });

  it("reports the terminal failure once and isolates the observer", async () => {
    const primaryFailure = new Error("interaction failed");
    const onFailure = vi.fn(() => {
      throw new Error("observer failed");
    });
    const lifecycle = createSurfaceLifecycle({ onFailure });

    lifecycle.markReady();
    lifecycle.fail(primaryFailure);
    lifecycle.fail(new Error("duplicate failure"));

    await expect(lifecycle.ready).resolves.toBeUndefined();
    await expect(lifecycle.closed).resolves.toBeUndefined();
    expect(onFailure).toHaveBeenCalledOnce();
    expect(onFailure).toHaveBeenCalledWith(primaryFailure);
    expect(lifecycle.getPrimaryFailure()).toBe(primaryFailure);
    expect(lifecycle.getFailure()).toBe(primaryFailure);
  });

  it("reports the structured primary cause without cleanup aggregation", async () => {
    const primaryFailure = new Error("render failed");
    const cleanupFailure = new Error("cleanup failed");
    const onFailure = vi.fn();
    const lifecycle = createSurfaceLifecycle({ onFailure });
    lifecycle.addCleanup(() => {
      throw cleanupFailure;
    });

    lifecycle.fail(primaryFailure);

    await expect(lifecycle.ready).rejects.toEqual(
      expect.objectContaining({
        errors: [primaryFailure, cleanupFailure],
      }),
    );
    expect(onFailure).toHaveBeenCalledExactlyOnceWith(primaryFailure);
    expect(lifecycle.getPrimaryFailure()).toBe(primaryFailure);
  });

  it("does not emit unhandledRejection when disposed while attaching without awaiting ready", async () => {
    const unhandled: unknown[] = [];
    const onWindowUnhandled = (event: PromiseRejectionEvent) => {
      unhandled.push(event.reason);
    };
    const nodeProcess = (
      globalThis as unknown as {
        readonly process?: {
          on(event: string, listener: (reason: unknown) => void): void;
          off(event: string, listener: (reason: unknown) => void): void;
        };
      }
    ).process;
    const onProcessUnhandled = (reason: unknown) => unhandled.push(reason);
    window.addEventListener("unhandledrejection", onWindowUnhandled);
    nodeProcess?.on("unhandledRejection", onProcessUnhandled);
    try {
      const lifecycle = createSurfaceLifecycle();
      lifecycle.dispose();
      await lifecycle.closed;
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(unhandled).toEqual([]);
      await expect(lifecycle.ready).rejects.toBeInstanceOf(
        SurfaceDisposedError,
      );
    } finally {
      window.removeEventListener("unhandledrejection", onWindowUnhandled);
      nodeProcess?.off("unhandledRejection", onProcessUnhandled);
    }
  });
});
