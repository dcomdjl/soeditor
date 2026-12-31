import { describe, expect, it, vi } from "vitest";

import {
  createCaretBlinkController,
  createPaintScheduler,
  type CanvasRenderInvalidation,
} from "./paint-scheduler.js";

function animationWindow() {
  let callback: FrameRequestCallback | null = null;
  const ownerWindow = {
    requestAnimationFrame(next: FrameRequestCallback): number {
      callback = next;
      return 1;
    },
    cancelAnimationFrame(): void {
      callback = null;
    },
  } as unknown as Window;
  return {
    ownerWindow,
    runFrame(): void {
      const next = callback;
      callback = null;
      next?.(0);
    },
  };
}

describe("Canvas render scheduler", () => {
  it("coalesces work and never lets overlay invalidate a pending layout", () => {
    const rendered: CanvasRenderInvalidation[] = [];
    const animation = animationWindow();
    const scheduler = createPaintScheduler(
      (invalidation) => rendered.push(invalidation),
      animation.ownerWindow,
    );

    scheduler.schedule("overlay");
    scheduler.schedule("layout");
    scheduler.schedule("overlay");
    expect(scheduler.isPending()).toBe(true);
    animation.runFrame();

    expect(rendered).toEqual(["layout"]);
    expect(scheduler.isPending()).toBe(false);
  });

  it("flushes the strongest pending invalidation synchronously", () => {
    const rendered: CanvasRenderInvalidation[] = [];
    const animation = animationWindow();
    const scheduler = createPaintScheduler(
      (invalidation) => rendered.push(invalidation),
      animation.ownerWindow,
    );

    scheduler.schedule("layout");
    scheduler.flush("overlay");
    animation.runFrame();

    expect(rendered).toEqual(["layout"]);
  });

  it("orders pointer-only paint between caret overlays and layout", () => {
    const rendered: CanvasRenderInvalidation[] = [];
    const animation = animationWindow();
    const scheduler = createPaintScheduler(
      (invalidation) => rendered.push(invalidation),
      animation.ownerWindow,
    );

    scheduler.schedule("overlay");
    scheduler.schedule("paint");
    scheduler.schedule("overlay");
    animation.runFrame();
    expect(rendered).toEqual(["paint"]);

    scheduler.schedule("paint");
    scheduler.schedule("layout");
    animation.runFrame();
    expect(rendered).toEqual(["paint", "layout"]);
  });

  it("stops scheduled render and blink callbacks after disposal", () => {
    const animation = animationWindow();
    const render = vi.fn();
    const scheduler = createPaintScheduler(render, animation.ownerWindow);
    scheduler.schedule("overlay");
    scheduler.dispose();
    animation.runFrame();
    scheduler.flush();
    expect(render).not.toHaveBeenCalled();

    const onTick = vi.fn();
    const interval: { callback: (() => void) | null } = { callback: null };
    const blink = createCaretBlinkController({
      onTick,
      ownerWindow: {
        setInterval(callback) {
          interval.callback = callback as () => void;
          return 1;
        },
        clearInterval() {
          interval.callback = null;
        },
      },
    });
    blink.restart();
    expect(onTick).toHaveBeenLastCalledWith(true);
    interval.callback?.();
    expect(onTick).toHaveBeenLastCalledWith(false);
    blink.stop();
    expect(interval.callback).toBeNull();
  });
});
