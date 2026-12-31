export type CanvasSurfaceGestureKind =
  | "selection"
  | "grid-resize"
  | "atom-resize"
  | "block-grid-controls"
  | "isolated-dom-overlay";

export type CanvasSurfaceGestureCancelReason =
  | "pointer-cancel"
  | "lost-pointer-capture"
  | "escape"
  | "window-blur"
  | "page-hidden"
  | "pointer-up-unhandled"
  | "authority-invalidated"
  | "composition-start"
  | "superseded"
  | "surface-disposed";

export interface CanvasSurfaceGestureReceipt {
  readonly kind: CanvasSurfaceGestureKind;
  readonly pointerId: number;
  /** Whether this receipt still owns the Surface gesture authority. */
  isCurrent(): boolean;
  /** Finish a normally completed gesture. Idempotent. */
  complete(): void;
  /** Cancel this gesture through the same top-level lifecycle. */
  cancel(reason: CanvasSurfaceGestureCancelReason): void;
}

export interface CanvasSurfaceGestureArbiter {
  /**
   * Start one exclusive persistent gesture. No owner can preempt another;
   * selection therefore remains authoritative until it completes or cancels.
   */
  tryBegin(input: {
    readonly kind: CanvasSurfaceGestureKind;
    readonly pointerId: number;
    readonly onCancel: (reason: CanvasSurfaceGestureCancelReason) => void;
  }): CanvasSurfaceGestureReceipt | null;
  hasActiveGesture(): boolean;
  cancelActive(reason: CanvasSurfaceGestureCancelReason): void;
  dispose(): void;
}

interface ActiveGesture {
  readonly kind: CanvasSurfaceGestureKind;
  readonly pointerId: number;
  readonly token: object;
  readonly onCancel: (reason: CanvasSurfaceGestureCancelReason) => void;
}

/**
 * The sole persistent-pointer authority for one Canvas Surface.
 *
 * Canvas content, Surface-owned native overlays and product-backed generic
 * controls must acquire this arbiter before capture, document listeners or
 * durable mutation. Transient hover/click routing remains outside this state.
 */
export function createCanvasSurfaceGestureArbiter(options: {
  readonly ownerDocument: Document;
  readonly onError: (error: unknown) => void;
}): CanvasSurfaceGestureArbiter {
  const { ownerDocument } = options;
  const ownerWindow = ownerDocument.defaultView;
  let active: ActiveGesture | null = null;
  let disposed = false;
  const pointerUpFallbackTimers = new Set<number>();

  const cancelActive = (reason: CanvasSurfaceGestureCancelReason): void => {
    const gesture = active;
    if (gesture === null) {
      return;
    }
    active = null;
    try {
      gesture.onCancel(reason);
    } catch (error) {
      options.onError(error);
    }
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === "Escape" && active !== null) {
      event.preventDefault();
      event.stopPropagation();
      cancelActive("escape");
    }
  };
  const onVisibilityChange = (): void => {
    if (ownerDocument.visibilityState !== "visible") {
      cancelActive("page-hidden");
    }
  };
  const onWindowBlur = (): void => cancelActive("window-blur");
  const onPointerUp = (event: PointerEvent): void => {
    const gesture = active;
    if (gesture === null || gesture.pointerId !== event.pointerId) {
      return;
    }
    const token = gesture.token;
    // The arbiter observes pointerup from ownerDocument capture, before the
    // concrete gesture owner receives the same event on its target/bubble
    // path. A microtask is too early here: real browser engines may run a
    // microtask checkpoint before event propagation reaches that owner. Give
    // the owner the remainder of the current event task, and only cancel on
    // the next task if it still did not complete the receipt.
    const timer = (ownerWindow ?? window).setTimeout(() => {
      pointerUpFallbackTimers.delete(timer);
      if (active?.token === token) {
        // The owning target did not observe/complete pointerup (for example an
        // isolated overlay swallowed it after pointer capture was lost).
        cancelActive("pointer-up-unhandled");
      }
    }, 0);
    pointerUpFallbackTimers.add(timer);
  };
  const onPointerCancel = (event: PointerEvent): void => {
    if (active?.pointerId === event.pointerId) {
      cancelActive("pointer-cancel");
    }
  };
  const onLostPointerCapture = (event: PointerEvent): void => {
    if (active?.pointerId === event.pointerId) {
      cancelActive("lost-pointer-capture");
    }
  };

  ownerDocument.addEventListener("keydown", onKeyDown, true);
  ownerDocument.addEventListener("visibilitychange", onVisibilityChange);
  ownerDocument.addEventListener("pointerup", onPointerUp, true);
  ownerDocument.addEventListener("pointercancel", onPointerCancel, true);
  ownerDocument.addEventListener(
    "lostpointercapture",
    onLostPointerCapture,
    true,
  );
  ownerWindow?.addEventListener("blur", onWindowBlur);

  return Object.freeze({
    tryBegin(input: {
      readonly kind: CanvasSurfaceGestureKind;
      readonly pointerId: number;
      readonly onCancel: (reason: CanvasSurfaceGestureCancelReason) => void;
    }): CanvasSurfaceGestureReceipt | null {
      if (
        disposed ||
        active !== null ||
        !Number.isSafeInteger(input.pointerId) ||
        input.pointerId < 0
      ) {
        return null;
      }
      const token = Object.freeze({});
      active = Object.freeze({
        kind: input.kind,
        pointerId: input.pointerId,
        token,
        onCancel: input.onCancel,
      });
      let finished = false;
      const isCurrent = (): boolean =>
        !finished && !disposed && active?.token === token;
      return Object.freeze({
        kind: input.kind,
        pointerId: input.pointerId,
        isCurrent,
        complete(): void {
          if (finished) {
            return;
          }
          finished = true;
          if (active?.token === token) {
            active = null;
          }
        },
        cancel(reason: CanvasSurfaceGestureCancelReason): void {
          if (!isCurrent()) {
            finished = true;
            return;
          }
          finished = true;
          cancelActive(reason);
        },
      });
    },
    hasActiveGesture(): boolean {
      return active !== null;
    },
    cancelActive,
    dispose(): void {
      if (disposed) {
        return;
      }
      cancelActive("surface-disposed");
      disposed = true;
      for (const timer of pointerUpFallbackTimers) {
        (ownerWindow ?? window).clearTimeout(timer);
      }
      pointerUpFallbackTimers.clear();
      ownerDocument.removeEventListener("keydown", onKeyDown, true);
      ownerDocument.removeEventListener("visibilitychange", onVisibilityChange);
      ownerDocument.removeEventListener("pointerup", onPointerUp, true);
      ownerDocument.removeEventListener("pointercancel", onPointerCancel, true);
      ownerDocument.removeEventListener(
        "lostpointercapture",
        onLostPointerCapture,
        true,
      );
      ownerWindow?.removeEventListener("blur", onWindowBlur);
    },
  });
}
