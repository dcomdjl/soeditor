import { describe, expect, it } from "vitest";
import { resolveAtomResizeDimensions } from "@soeditor/render-kernel";

const limits = {
  minimumWidth: 24,
  minimumHeight: 24,
  maximumWidth: 4096,
  maximumHeight: 4096,
  preserveAspectRatio: true,
};

describe("Canvas atom resize dimensions", () => {
  it.each([
    ["n", 100, -20],
    ["ne", 40, -20],
    ["e", 40, 100],
    ["se", 40, 20],
    ["s", 100, 20],
    ["sw", -40, 20],
    ["w", -40, 100],
    ["nw", -40, -20],
  ] as const)(
    "uses the physical %s direction and ignores inactive axes",
    (handle, dx, dy) => {
      expect(
        resolveAtomResizeDimensions(200, 100, dx, dy, limits, handle),
      ).toEqual({
        width: 240,
        height: 120,
      });
    },
  );
  it("changes only the requested axis when the aspect ratio is unlocked", () => {
    expect(
      resolveAtomResizeDimensions(
        200,
        100,
        -40,
        200,
        { ...limits, preserveAspectRatio: false },
        "w",
      ),
    ).toEqual({ width: 240, height: 100 });
    expect(
      resolveAtomResizeDimensions(
        200,
        100,
        200,
        -20,
        { ...limits, preserveAspectRatio: false },
        "n",
      ),
    ).toEqual({ width: 200, height: 120 });
  });
  it("resizes legal subnormal squares without an infinite scale", () => {
    expect(resolveAtomResizeDimensions(1e-320, 1e-320, 40, 0, limits)).toEqual({
      width: 40,
      height: 40,
    });
    expect(resolveAtomResizeDimensions(1e-320, 1e-320, 0, 40, limits)).toEqual({
      width: 40,
      height: 40,
    });
  });
  it("keeps a zero-delta gesture unchanged even outside current editing limits", () => {
    expect(resolveAtomResizeDimensions(10, 5, 0, 0, limits)).toEqual({
      width: 10,
      height: 5,
    });
    expect(
      resolveAtomResizeDimensions(5000, 5000, 0, 0, {
        ...limits,
        preserveAspectRatio: false,
      }),
    ).toEqual({ width: 5000, height: 5000 });
  });
  it("enforces both axes and rejects infeasible locked ratios", () => {
    expect(resolveAtomResizeDimensions(200, 100, -199, 0, limits)).toEqual({
      width: 48,
      height: 24,
    });
    expect(resolveAtomResizeDimensions(200, 100, 10_000, 0, limits)).toEqual({
      width: 4096,
      height: 2048,
    });
    expect(resolveAtomResizeDimensions(16384, 1, 40, 20, limits)).toBeNull();
  });
  it("preserves aspect ratio within bounds across fractional dimensions", () => {
    for (const [width, height] of [
      [119.7, 53.8],
      [53.8, 119.7],
      [240, 240],
    ]) {
      for (const [dx, dy] of [
        [-1000, -1000],
        [40.2, 13.4],
        [10_000, 3000],
      ]) {
        const result = resolveAtomResizeDimensions(
          width!,
          height!,
          dx!,
          dy!,
          limits,
        )!;
        expect(result.width).toBeGreaterThanOrEqual(limits.minimumWidth);
        expect(result.height).toBeGreaterThanOrEqual(limits.minimumHeight);
        expect(result.width).toBeLessThanOrEqual(limits.maximumWidth);
        expect(result.height).toBeLessThanOrEqual(limits.maximumHeight);
        expect(result.width / result.height).toBeCloseTo(width! / height!, 10);
      }
    }
  });
});
