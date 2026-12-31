import { describe, expect, it, vi } from "vitest";
import { createDomGeometryScheduler } from "../interaction/dom/geometry-scheduler.js";

describe("table geometry scheduling", () => {
  it("cancels frames against the old window and rejects callbacks from prior roots", () => {
    const callbacks: FrameRequestCallback[] = [];
    const first = {
      requestAnimationFrame: vi.fn((callback: FrameRequestCallback) =>
        callbacks.push(callback),
      ),
      cancelAnimationFrame: vi.fn(),
    };
    const second = {
      requestAnimationFrame: vi.fn((callback: FrameRequestCallback) =>
        callbacks.push(callback),
      ),
      cancelAnimationFrame: vi.fn(),
    };
    let view = first;
    const sync = vi.fn();
    const scheduler = createDomGeometryScheduler(
      () => view as unknown as Window,
      sync,
    );
    scheduler.request();
    scheduler.request();
    expect(first.requestAnimationFrame).toHaveBeenCalledOnce();
    view = second;
    scheduler.reset();
    expect(first.cancelAnimationFrame).toHaveBeenCalledWith(1);
    scheduler.request();
    callbacks[0]!(0);
    expect(sync).not.toHaveBeenCalled();
    scheduler.dispose();
    scheduler.dispose();
    expect(second.cancelAnimationFrame).toHaveBeenCalledOnce();
    callbacks[1]!(0);
    scheduler.request();
    expect(sync).not.toHaveBeenCalled();
    expect(second.requestAnimationFrame).toHaveBeenCalledOnce();
  });
});
