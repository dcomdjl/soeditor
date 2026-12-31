import { describe, expect, it } from "vitest";

import {
  resolveAtomResizeDimensions,
  resolveAtomResizePreserveAspectRatio,
} from "./atom-resize.js";
import { atomResizePreviewRect } from "../layout/atom-resize-geometry.js";
import type { CanvasAtomResizeConfig } from "../projection/types.js";

function resizeConfig(
  anchor: NonNullable<CanvasAtomResizeConfig["anchor"]>,
): CanvasAtomResizeConfig {
  return {
    command: { type: "test/resize" },
    minimumWidth: 40,
    minimumHeight: 30,
    anchor,
  };
}

describe("atom resize math and preview anchoring", () => {
  it("toggles aspect-ratio locking when Shift is held", () => {
    expect(resolveAtomResizePreserveAspectRatio(true, false)).toBe(true);
    expect(resolveAtomResizePreserveAspectRatio(true, true)).toBe(false);
    expect(resolveAtomResizePreserveAspectRatio(false, false)).toBe(false);
    expect(resolveAtomResizePreserveAspectRatio(false, true)).toBe(true);
  });

  it("supports free-form resize when Shift overrides a locked aspect ratio and locked resize when Shift overrides free-form", () => {
    const lockedLimits = {
      minimumWidth: 40,
      minimumHeight: 30,
      maximumWidth: 600,
      maximumHeight: 400,
      preserveAspectRatio: true,
    };
    const freeLimits = {
      ...lockedLimits,
      preserveAspectRatio: false,
    };

    const lockedDefault = resolveAtomResizeDimensions(
      200,
      100,
      100,
      20,
      lockedLimits,
      "se",
      false,
    );
    expect(lockedDefault).toEqual({ width: 300, height: 150 });

    const unlockedWithShift = resolveAtomResizeDimensions(
      200,
      100,
      100,
      20,
      lockedLimits,
      "se",
      true,
    );
    expect(unlockedWithShift).toEqual({ width: 300, height: 120 });

    const lockedWithShift = resolveAtomResizeDimensions(
      200,
      100,
      100,
      20,
      freeLimits,
      "se",
      true,
    );
    expect(lockedWithShift).toEqual({ width: 300, height: 150 });
  });

  it("anchors opposite edges for north and west handles in preview geometry", () => {
    const origin = { x: 100, y: 80, width: 200, height: 100 };

    expect(
      atomResizePreviewRect(
        origin,
        resizeConfig("start"),
        { width: 260, height: 140 },
        "se",
      ),
    ).toEqual({ x: 100, y: 80, width: 260, height: 140 });

    expect(
      atomResizePreviewRect(
        origin,
        resizeConfig("start"),
        { width: 260, height: 140 },
        "nw",
      ),
    ).toEqual({ x: 40, y: 40, width: 260, height: 140 });

    expect(
      atomResizePreviewRect(
        origin,
        resizeConfig("start"),
        { width: 200, height: 130 },
        "n",
      ),
    ).toEqual({ x: 100, y: 50, width: 200, height: 130 });

    expect(
      atomResizePreviewRect(
        origin,
        resizeConfig("center"),
        { width: 260, height: 100 },
        "w",
      ),
    ).toEqual({ x: 70, y: 80, width: 260, height: 100 });

    expect(
      atomResizePreviewRect(
        origin,
        resizeConfig("end"),
        { width: 260, height: 130 },
        "n",
      ),
    ).toEqual({ x: 40, y: 50, width: 260, height: 130 });
  });
});
