import { describe, expect, it, vi } from "vitest";

import type { CanvasAttachOptions } from "../../types.js";
import { createDeterministicCanvasGraphicsProvider } from "../../testing.js";
import {
  canvasRenderFailure,
  runSurfaceCleanupCallbacks,
} from "./canvas-surface-failure.js";
import { normalizeCanvasSurfaceRuntimeOptions } from "./canvas-surface-options.js";

describe("Canvas Surface runtime boundary", () => {
  it("snapshots validated attach options before lifecycle callbacks run", () => {
    const graphicsProvider = createDeterministicCanvasGraphicsProvider();
    const originalOnError = vi.fn();
    const families = ["Soeditor Test"];
    const options = {
      graphicsProvider,
      textStyle: {
        fontFamilies: families,
        fontSize: 20,
        heightMultiplier: 1.25,
        color: { red: 1, green: 0.5, blue: 0, alpha: 1 },
      },
      padding: 4,
      zoom: 2,
      onError: originalOnError,
    } satisfies CanvasAttachOptions;

    const normalized = normalizeCanvasSurfaceRuntimeOptions(options);
    families[0] = "Mutated";
    (options as { onError?: (error: unknown) => void }).onError = vi.fn();

    expect(normalized.textStyle.fontFamilies).toEqual(["Soeditor Test"]);
    expect(normalized.onError).toBe(originalOnError);
    expect(normalized.initialZoom).toBe(2);
    expect(normalized.lineHeight).toBe(25);
    expect(normalized.blockGap).toBe(8.75);
    expect(normalized.color).toBe("rgba(255, 128, 0, 1)");
    graphicsProvider.dispose();
  });

  it("preserves managed failure classification across extracted mappings", () => {
    const budget = canvasRenderFailure(
      new RangeError("Canvas raster plan exceeds the raster plan budget"),
      "layout",
    );
    expect(budget).toMatchObject({
      diagnosticCode: "CANVAS_RASTER_BUDGET_EXCEEDED",
      stage: "resource",
      capability: "canvas-raster-budget",
    });

    const recovery = canvasRenderFailure(
      new AggregateError(
        [new Error("candidate"), new Error("restore")],
        "Canvas candidate failed and the preceding accepted frame could not be restored",
      ),
      "layout",
    );
    expect(recovery).toMatchObject({
      diagnosticCode: "SURFACE_RENDER_FAILED",
      stage: "paint",
      capability: "accepted-frame-recovery",
    });

    expect(canvasRenderFailure(new Error("overlay"), "overlay")).toMatchObject({
      diagnosticCode: "SURFACE_OVERLAY_FAILED",
      stage: "overlay",
      capability: "canvas-overlay",
    });
  });

  it("runs every cleanup and retains all terminal cleanup failures", () => {
    const calls: string[] = [];
    const errors = runSurfaceCleanupCallbacks([
      () => {
        calls.push("first");
        throw new Error("first failure");
      },
      () => calls.push("second"),
      () => {
        calls.push("third");
        throw new Error("third failure");
      },
    ]);

    expect(calls).toEqual(["first", "second", "third"]);
    expect(errors).toEqual([
      expect.objectContaining({ message: "first failure" }),
      expect.objectContaining({ message: "third failure" }),
    ]);
  });
});
