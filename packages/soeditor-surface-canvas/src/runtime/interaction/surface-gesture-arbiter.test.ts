import { describe, expect, it, vi } from "vitest";

import { createCanvasSurfaceGestureArbiter } from "./surface-gesture-arbiter.js";

describe("Canvas Surface gesture arbiter", () => {
  it("keeps the first gesture authoritative until normal completion", () => {
    const arbiter = createArbiter();
    const selection = arbiter.tryBegin({
      kind: "selection",
      pointerId: 1,
      onCancel: vi.fn(),
    });

    expect(selection).not.toBeNull();
    expect(selection?.isCurrent()).toBe(true);
    expect(selection).toMatchObject({ kind: "selection", pointerId: 1 });
    expect(arbiter.hasActiveGesture()).toBe(true);
    expect(
      arbiter.tryBegin({
        kind: "block-grid-controls",
        pointerId: 2,
        onCancel: vi.fn(),
      }),
    ).toBeNull();

    selection?.complete();
    selection?.complete();
    expect(selection?.isCurrent()).toBe(false);
    expect(arbiter.hasActiveGesture()).toBe(false);
    expect(
      arbiter.tryBegin({
        kind: "grid-resize",
        pointerId: 2,
        onCancel: vi.fn(),
      }),
    ).not.toBeNull();
    arbiter.dispose();
  });

  it.each([["Escape", "escape"]] as const)(
    "cancels the active gesture on %s",
    (key, reason) => {
      const onCancel = vi.fn();
      const arbiter = createArbiter();
      const receipt = arbiter.tryBegin({
        kind: "selection",
        pointerId: 1,
        onCancel,
      });

      document.dispatchEvent(new KeyboardEvent("keydown", { key }));

      expect(receipt?.isCurrent()).toBe(false);
      expect(onCancel).toHaveBeenCalledWith(reason);
      expect(arbiter.hasActiveGesture()).toBe(false);
      arbiter.dispose();
    },
  );

  it("cancels active gestures when the Surface window loses focus", () => {
    const onCancel = vi.fn();
    const arbiter = createArbiter();
    const receipt = arbiter.tryBegin({
      kind: "block-grid-controls",
      pointerId: 5,
      onCancel,
    });

    window.dispatchEvent(new Event("blur"));

    expect(receipt?.isCurrent()).toBe(false);
    expect(onCancel).toHaveBeenCalledWith("window-blur");
    arbiter.dispose();
  });

  it("cancels active gestures when the owner document becomes hidden", () => {
    const visibility = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("hidden");
    const onCancel = vi.fn();
    const arbiter = createArbiter();
    const receipt = arbiter.tryBegin({
      kind: "selection",
      pointerId: 6,
      onCancel,
    });

    document.dispatchEvent(new Event("visibilitychange"));

    expect(receipt?.isCurrent()).toBe(false);
    expect(onCancel).toHaveBeenCalledWith("page-hidden");
    arbiter.dispose();
    visibility.mockRestore();
  });

  it("routes explicit cancellation through the owner callback", () => {
    const onCancel = vi.fn();
    const arbiter = createArbiter();
    const receipt = arbiter.tryBegin({
      kind: "isolated-dom-overlay",
      pointerId: 7,
      onCancel,
    });

    receipt?.cancel("pointer-cancel");

    expect(onCancel).toHaveBeenCalledWith("pointer-cancel");
    expect(receipt?.isCurrent()).toBe(false);
    expect(arbiter.hasActiveGesture()).toBe(false);
    arbiter.dispose();
  });

  it("hands composition-start cancellation to the current pointer owner", () => {
    const onCancel = vi.fn();
    const arbiter = createArbiter();
    const receipt = arbiter.tryBegin({
      kind: "block-grid-controls",
      pointerId: 9,
      onCancel,
    });

    arbiter.cancelActive("composition-start");

    expect(receipt?.isCurrent()).toBe(false);
    expect(onCancel).toHaveBeenCalledWith("composition-start");
    expect(
      arbiter.tryBegin({
        kind: "selection",
        pointerId: 10,
        onCancel: vi.fn(),
      }),
    ).not.toBeNull();
    arbiter.dispose();
  });

  it("cancels a pointerup that no gesture owner completed", async () => {
    const onCancel = vi.fn();
    const arbiter = createArbiter();
    const receipt = arbiter.tryBegin({
      kind: "selection",
      pointerId: 8,
      onCancel,
    });

    document.dispatchEvent(new PointerEvent("pointerup", { pointerId: 8 }));
    await Promise.resolve();

    // document capture runs before the concrete gesture owner's target/bubble
    // handler. The fallback must not decide within a microtask checkpoint.
    expect(receipt?.isCurrent()).toBe(true);

    await nextTask();

    expect(receipt?.isCurrent()).toBe(false);
    expect(onCancel).toHaveBeenCalledWith("pointer-up-unhandled");
    arbiter.dispose();
  });

  it("lets the pointer owner complete after document capture before fallback", async () => {
    const onCancel = vi.fn();
    const arbiter = createArbiter();
    const receipt = arbiter.tryBegin({
      kind: "grid-resize",
      pointerId: 11,
      onCancel,
    });

    document.dispatchEvent(new PointerEvent("pointerup", { pointerId: 11 }));
    await Promise.resolve();
    expect(receipt?.isCurrent()).toBe(true);

    receipt?.complete();
    await nextTask();

    expect(onCancel).not.toHaveBeenCalled();
    expect(arbiter.hasActiveGesture()).toBe(false);
    arbiter.dispose();
  });

  it("cancels the owner and rejects new gestures after Surface disposal", () => {
    const onCancel = vi.fn();
    const arbiter = createArbiter();
    const receipt = arbiter.tryBegin({
      kind: "atom-resize",
      pointerId: 3,
      onCancel,
    });

    arbiter.dispose();

    expect(receipt?.isCurrent()).toBe(false);
    expect(onCancel).toHaveBeenCalledWith("surface-disposed");
    expect(
      arbiter.tryBegin({
        kind: "selection",
        pointerId: 4,
        onCancel: vi.fn(),
      }),
    ).toBeNull();
  });
});

function createArbiter() {
  return createCanvasSurfaceGestureArbiter({
    ownerDocument: document,
    onError(error) {
      throw error;
    },
  });
}

function nextTask(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
