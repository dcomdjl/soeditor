import { beforeEach, describe, expect, it, vi } from "vitest";

import type { CanvasNativeTextInputBackend } from "../interaction/native-text-input.js";
import { createCanvasAcceptedInputPresentation } from "./accepted-input-presentation.js";
import { createCanvasInputPresentationController } from "./input-presentation-controller.js";

describe("Canvas input presentation controller", () => {
  beforeEach(() => {
    document.body.replaceChildren();
  });

  it("materializes one snapshot into both caret and native input geometry", () => {
    const caret = createCaret();
    const backend = createNativeBackend();
    const controller = createCanvasInputPresentationController({
      caretElement: caret,
      nativeTextInput: backend,
    });
    const presentation = createPresentation(1, {
      hostX: 30,
      hostY: 240,
    });

    controller.setCaretVisible(true);
    expect(controller.apply(presentation)).toBe(true);

    expect(backend.updateGeometry).toHaveBeenCalledOnce();
    const nativeSnapshot = vi.mocked(backend.updateGeometry).mock.calls[0]?.[0];
    expect(nativeSnapshot).not.toBeNull();
    expect(nativeSnapshot?.caretHostCssRect).toBe(presentation.hostCssRect);
    expect(nativeSnapshot?.caretClientCssRect).toBe(presentation.clientCssRect);
    expect(caret.style.left).toBe("30px");
    expect(caret.style.top).toBe("240px");
    expect(caret.style.width).toBe("1px");
    expect(caret.style.height).toBe("32px");
    expect(caret.style.display).toBe("block");
    expect(controller.getCurrent()).toBe(presentation);
  });

  it("updates geometry while blink is hidden and visibility never recomputes it", () => {
    const caret = createCaret();
    const backend = createNativeBackend();
    const controller = createCanvasInputPresentationController({
      caretElement: caret,
      nativeTextInput: backend,
    });
    const first = createPresentation(1, { hostX: 10, hostY: 20 });
    const second = createPresentation(2, { hostX: 60, hostY: 420 });

    controller.setCaretVisible(false);
    expect(controller.apply(first)).toBe(true);
    expect(controller.apply(second)).toBe(true);
    expect(caret.style.left).toBe("60px");
    expect(caret.style.top).toBe("420px");
    expect(caret.style.display).toBe("none");
    expect(backend.updateGeometry).toHaveBeenCalledTimes(2);

    controller.setCaretVisible(true);
    expect(caret.style.display).toBe("block");
    expect(caret.style.left).toBe("60px");
    expect(caret.style.top).toBe("420px");
    expect(backend.updateGeometry).toHaveBeenCalledTimes(2);

    controller.setCaretVisible(false);
    expect(caret.style.display).toBe("none");
    expect(backend.updateGeometry).toHaveBeenCalledTimes(2);
  });

  it("keeps formal caret policy separate from blink visibility", () => {
    const caret = createCaret();
    const backend = createNativeBackend();
    const controller = createCanvasInputPresentationController({
      caretElement: caret,
      nativeTextInput: backend,
    });
    const presentation = createPresentation(1, {
      hostX: 14,
      hostY: 28,
      visibleCaret: false,
    });

    controller.setCaretVisible(true);
    expect(controller.apply(presentation)).toBe(true);

    expect(caret.style.left).toBe("14px");
    expect(caret.style.top).toBe("28px");
    expect(caret.style.display).toBe("none");
    expect(backend.updateGeometry).toHaveBeenCalledOnce();
  });

  it("rejects stale and conflicting sequences without mutating either consumer", () => {
    const caret = createCaret();
    const backend = createNativeBackend();
    const controller = createCanvasInputPresentationController({
      caretElement: caret,
      nativeTextInput: backend,
    });
    const current = createPresentation(4, { hostX: 40, hostY: 400 });
    const stale = createPresentation(3, { hostX: 30, hostY: 300 });
    const conflict = createPresentation(4, { hostX: 44, hostY: 440 });

    expect(controller.apply(current)).toBe(true);
    expect(controller.apply(current)).toBe(true);
    expect(controller.apply(stale)).toBe(false);
    expect(controller.apply(conflict)).toBe(false);
    expect(controller.clear(3)).toBe(false);

    expect(backend.updateGeometry).toHaveBeenCalledOnce();
    expect(caret.style.left).toBe("40px");
    expect(caret.style.top).toBe("400px");
    expect(controller.getCurrent()).toBe(current);
  });

  it("clears and disposes idempotently without disposing injected resources", () => {
    const caret = createCaret();
    const backend = createNativeBackend();
    const controller = createCanvasInputPresentationController({
      caretElement: caret,
      nativeTextInput: backend,
    });
    const presentation = createPresentation(2, { hostX: 25, hostY: 250 });

    controller.setCaretVisible(true);
    expect(controller.apply(presentation)).toBe(true);
    expect(controller.clear(3)).toBe(true);
    expect(controller.clear(3)).toBe(true);
    expect(caret.style.display).toBe("none");
    expect(caret.style.left).toBe("0px");
    expect(controller.getCurrent()).toBeNull();
    expect(backend.updateGeometry).toHaveBeenCalledTimes(2);
    expect(backend.updateGeometry).toHaveBeenLastCalledWith(null);

    controller.dispose();
    controller.dispose();
    expect(backend.updateGeometry).toHaveBeenCalledTimes(3);
    expect(backend.dispose).not.toHaveBeenCalled();
    expect(controller.apply(createPresentation(4))).toBe(false);
    expect(controller.clear(4)).toBe(false);
  });
});

function createCaret(): HTMLDivElement {
  const caret = document.createElement("div");
  caret.style.position = "absolute";
  caret.style.display = "none";
  document.body.append(caret);
  return caret;
}

function createNativeBackend(): CanvasNativeTextInputBackend {
  const textarea = document.createElement("textarea");
  return {
    kind: "textarea-proxy",
    focusTarget: textarea,
    ownedNodes: Object.freeze([textarea]),
    bind: vi.fn(() => vi.fn()),
    focus: vi.fn(),
    blur: vi.fn(),
    resetTransientText: vi.fn(),
    updateGeometry: vi.fn(),
    dispose: vi.fn(),
  };
}

function createPresentation(
  presentationSequence: number,
  options: {
    readonly hostX?: number;
    readonly hostY?: number;
    readonly visibleCaret?: boolean;
  } = {},
) {
  const hostX = options.hostX ?? 10;
  const hostY = options.hostY ?? 20;
  return createCanvasAcceptedInputPresentation({
    authority: {
      presentationSequence,
      geometryRevision: presentationSequence,
      lane: "formal",
      compositionRevision: null,
    },
    blockKey: "block",
    offset: 5,
    affinity: "downstream",
    flowId: "flow",
    placementAddress: {
      targetId: "page-2",
      placementId: "placement-2",
      fragmentId: "fragment-2",
      flowId: "flow",
      sourceRect: { x: 0, y: 100, width: 200, height: 40 },
    },
    source: "formal-selection",
    sceneCaretRect: { x: 5, y: 10, width: 0, height: 16 },
    hostCssRect: { x: hostX, y: hostY, width: 0, height: 32 },
    clientCssRect: { x: hostX + 100, y: hostY + 50, width: 0, height: 32 },
    controlClientRect: { x: 100, y: 50, width: 800, height: 600 },
    selectionClientRect: {
      x: hostX + 100,
      y: hostY + 50,
      width: 0,
      height: 32,
    },
    visibleCaret: options.visibleCaret ?? true,
  });
}
