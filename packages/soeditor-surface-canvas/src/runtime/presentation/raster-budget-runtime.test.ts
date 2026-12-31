import { afterEach, describe, expect, it, vi } from "vitest";

import { createCanvasTestEditor as createEditor } from "../../testing.js";
import { attachCanvasSurface } from "../../index.js";
import {
  createDeterministicCanvasAttachOptions,
  createDeterministicCanvasGraphicsProvider,
} from "../../testing.js";
import { connectedContainer, stubCanvas2d } from "../dom.test-support.js";

function stubCountingCanvas2d() {
  const restoreStub = stubCanvas2d();
  const getContext = vi.spyOn(HTMLCanvasElement.prototype, "getContext");
  return Object.freeze({
    getContext,
    restore(): void {
      getContext.mockRestore();
      restoreStub();
    },
  });
}

describe("Canvas public active raster budget", () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it.each([0, -1, 1.5, Number.POSITIVE_INFINITY])(
    "rejects invalid maxActiveRasterBytes %s before taking container ownership",
    (maxActiveRasterBytes) => {
      const editor = createEditor();
      const container = connectedContainer();
      const graphicsProvider = createDeterministicCanvasGraphicsProvider();
      const options = createDeterministicCanvasAttachOptions({
        graphicsProvider,
        attach: { maxActiveRasterBytes },
      });

      try {
        expect(() =>
          attachCanvasSurface(editor, { mode: "canvas", container, options }),
        ).toThrow(/maxActiveRasterBytes must be a positive safe integer/i);
        expect(container.childNodes).toHaveLength(0);
      } finally {
        editor.dispose();
        graphicsProvider.dispose();
      }
    },
  );

  it("applies a custom budget before mounting the first target raster", async () => {
    const canvas2d = stubCountingCanvas2d();
    const editor = createEditor();
    const container = connectedContainer();
    const graphicsProvider = createDeterministicCanvasGraphicsProvider();
    const options = createDeterministicCanvasAttachOptions({
      graphicsProvider,
      attach: { maxActiveRasterBytes: 1 },
    });
    const surface = attachCanvasSurface(editor, {
      mode: "canvas",
      container,
      options,
    });

    try {
      await expect(surface.ready).rejects.toMatchObject({
        message: "Canvas raster budget was exceeded",
        diagnosticCode: "CANVAS_RASTER_BUDGET_EXCEEDED",
        stage: "resource",
        capability: "canvas-raster-budget",
      });
      await surface.closed;
      expect(surface.getDiagnostics()).toMatchObject([
        {
          code: "SURFACE_FAILED",
          message: "Canvas raster budget was exceeded",
          diagnosticCode: "CANVAS_RASTER_BUDGET_EXCEEDED",
          stage: "resource",
          capability: "canvas-raster-budget",
        },
      ]);
      expect(container.childNodes).toHaveLength(0);
      expect(canvas2d.getContext).toHaveBeenCalledTimes(1);
    } finally {
      surface.dispose();
      editor.dispose();
      graphicsProvider.dispose();
      canvas2d.restore();
    }
  });
});
