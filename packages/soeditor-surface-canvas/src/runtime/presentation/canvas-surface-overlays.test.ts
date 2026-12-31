import { describe, expect, it } from "vitest";

import { createCanvasTestEditor as createEditor } from "../../testing.js";
import type { CanvasSurfaceRegistry } from "../../extension/canvas-surface-extension.js";
import { createCanvasSurfaceGestureArbiter } from "../interaction/surface-gesture-arbiter.js";
import { createCanvasSurfaceOverlayCoordinator } from "./canvas-surface-overlays.js";

describe("Canvas Surface overlay coordinator", () => {
  it("owns and idempotently disposes native overlay roots without accepted state", () => {
    const editor = createEditor();
    const host = document.createElement("div");
    const overlayRoot = document.createElement("div");
    const gestureArbiter = createCanvasSurfaceGestureArbiter({
      ownerDocument: document,
      onError(error) {
        throw error;
      },
    });
    const coordinator = createCanvasSurfaceOverlayCoordinator({
      editor,
      host,
      overlayRoot,
      registry: {} as CanvasSurfaceRegistry,
      gestureArbiter,
      getAccepted: () => null,
      isPresentationCurrent: () => false,
      getViewportRect: () => ({ x: 0, y: 0, width: 100, height: 100 }),
      getActiveVisualAddress: () => null,
      getZoom: () => 1,
      getTransientRangeOverlays: () => Object.freeze([]),
      canInteract: () => true,
      focusCell: () => false,
      focusSurface() {},
      onOverlayError(error) {
        throw error;
      },
      onIsolatedFocus() {},
      onIsolatedPointerDown() {},
    });

    expect(
      overlayRoot.querySelector(".soeditor-block-grid-controls"),
    ).not.toBeNull();
    expect(
      overlayRoot.querySelector("[data-soeditor-transient-range-labels]"),
    ).not.toBeNull();

    coordinator.sync();
    coordinator.clearInteractionOverlays();
    expect(() => coordinator.dispose()).not.toThrow();
    expect(() => coordinator.dispose()).not.toThrow();
    expect(overlayRoot.childNodes).toHaveLength(0);

    gestureArbiter.dispose();
    editor.dispose();
  });
});
