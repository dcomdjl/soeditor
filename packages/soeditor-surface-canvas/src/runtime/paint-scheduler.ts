export type CanvasRenderInvalidation = "overlay" | "paint" | "layout";

/**
 * Single-flight rAF render scheduler with monotonic invalidation priority.
 * Priority is overlay < paint < layout. A weaker request never downgrades
 * already pending work.
 */
export function createPaintScheduler(
  render: (invalidation: CanvasRenderInvalidation) => void,
  ownerWindow: Window = window,
): {
  schedule(invalidation?: CanvasRenderInvalidation): void;
  cancel(): void;
  flush(invalidation?: CanvasRenderInvalidation): void;
  dispose(): void;
  isPending(): boolean;
} {
  let raf = 0;
  let disposed = false;
  let pending: CanvasRenderInvalidation | null = null;

  const cancelFrame = (): void => {
    if (raf !== 0) {
      ownerWindow.cancelAnimationFrame(raf);
      raf = 0;
    }
  };

  const invalidate = (next: CanvasRenderInvalidation): void => {
    if (
      pending === null ||
      invalidationPriority(next) > invalidationPriority(pending)
    ) {
      pending = next;
    }
  };

  return {
    schedule(invalidation = "layout"): void {
      if (disposed) {
        return;
      }
      invalidate(invalidation);
      if (raf !== 0) {
        return;
      }
      raf = ownerWindow.requestAnimationFrame(() => {
        raf = 0;
        if (disposed) {
          return;
        }
        const next = pending ?? "layout";
        pending = null;
        render(next);
      });
    },
    cancel(): void {
      cancelFrame();
      pending = null;
    },
    flush(invalidation = "layout"): void {
      if (disposed) {
        return;
      }
      invalidate(invalidation);
      cancelFrame();
      const next = pending ?? invalidation;
      pending = null;
      render(next);
    },
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      this.cancel();
    },
    isPending(): boolean {
      return raf !== 0;
    },
  };
}

function invalidationPriority(invalidation: CanvasRenderInvalidation): number {
  return invalidation === "layout" ? 2 : invalidation === "paint" ? 1 : 0;
}

export function createCaretBlinkController(options: {
  readonly onTick: (visible: boolean) => void;
  readonly intervalMs?: number;
  readonly ownerWindow?: Pick<Window, "setInterval" | "clearInterval">;
}): {
  restart(): void;
  stop(): void;
  /** Current visibility (true after stop). */
  isVisible(): boolean;
} {
  const intervalMs = options.intervalMs ?? 530;
  const ownerWindow = options.ownerWindow ?? window;
  let timer: number | null = null;
  let visible = true;

  return {
    restart(): void {
      if (timer !== null) {
        ownerWindow.clearInterval(timer);
        timer = null;
      }
      visible = true;
      options.onTick(visible);
      timer = ownerWindow.setInterval(() => {
        visible = !visible;
        options.onTick(visible);
      }, intervalMs);
    },
    stop(): void {
      if (timer !== null) {
        ownerWindow.clearInterval(timer);
        timer = null;
      }
      visible = true;
    },
    isVisible(): boolean {
      return visible;
    },
  };
}
