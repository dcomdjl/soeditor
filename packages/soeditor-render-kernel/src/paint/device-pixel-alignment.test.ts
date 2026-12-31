import { describe, expect, it } from "vitest";

import {
  materializeDevicePixelAlignedFillRect,
  materializeDevicePixelAlignedStrokePath,
  materializeDevicePixelAlignedStrokeRect,
} from "./device-pixel-alignment.js";

describe("device-pixel non-text materialization", () => {
  it("puts odd and even transformed stroke widths on the correct center lattice", () => {
    const rect = { x: 10.2, y: 20.2, width: 18, height: 18 };
    const odd = materializeDevicePixelAlignedStrokeRect(rect, 1, {
      a: 3,
      b: 0,
      c: 0,
      d: 3,
      e: 0.75,
      f: 0.75,
    });
    const even = materializeDevicePixelAlignedStrokeRect(rect, 1, {
      a: 2,
      b: 0,
      c: 0,
      d: 2,
      e: 0.6,
      f: 0.6,
    });

    expect(odd?.strokeWidth).toBe(1);
    expect(deviceCoordinate(odd!.strokeRect.x, 3, 0.75) % 1).toBe(0.5);
    expect(deviceCoordinate(even!.strokeRect.x, 2, 0.6) % 1).toBe(0);
    expect(deviceCoordinate(odd!.outerRect.x, 3, 0.75) % 1).toBe(0);
    expect(deviceCoordinate(even!.outerRect.x, 2, 0.6) % 1).toBe(0);
  });

  it("rounds DPR×zoom width only in the disposable paint artifact", () => {
    const source = Object.freeze({ x: 0.2, y: 1.1, width: 10, height: 1 });
    const aligned = materializeDevicePixelAlignedFillRect(source, {
      a: 3,
      b: 0,
      c: 0,
      d: 3,
      e: 0.6,
      f: 0.6,
    });

    expect(source).toEqual({ x: 0.2, y: 1.1, width: 10, height: 1 });
    expect(aligned).not.toBe(source);
    expect(deviceCoordinate(aligned!.x, 3, 0.6) % 1).toBe(0);
    expect(deviceCoordinate(aligned!.y, 3, 0.6) % 1).toBe(0);
    expect(aligned!.height * 3).toBe(3);
  });

  it.each([1, 1.5, 2])(
    "snaps translated one-pixel fills at scale %s",
    (scale) => {
      const aligned = materializeDevicePixelAlignedFillRect(
        { x: 0.2, y: 0.2, width: 8, height: 1 },
        { a: scale, b: 0, c: 0, d: scale, e: 0.4, f: 0.4 },
      );
      expect(deviceCoordinate(aligned!.x, scale, 0.4) % 1).toBe(0);
      expect(deviceCoordinate(aligned!.y, scale, 0.4) % 1).toBe(0);
      expect(deviceCoordinate(aligned!.height, scale, 0) % 1).toBe(0);
    },
  );

  it.each([1, 1.25, 1.5, 2, 2.5, 3])(
    "keeps top and end border fills inside the same snapped clip at device scale %s",
    (scale) => {
      for (const phase of [0.4, 0.6]) {
        const sourceClip = Object.freeze({
          x: 0.2,
          y: phase,
          width: 20.2,
          height: 62.2,
        });
        const matrix = {
          a: scale,
          b: 0,
          c: 0,
          d: scale,
          e: 4 * scale,
          f: 8 * scale,
        };
        const clip = materializeDevicePixelAlignedFillRect(sourceClip, matrix)!;
        for (const y of [sourceClip.y, sourceClip.y + sourceClip.height - 1]) {
          const source = Object.freeze({
            x: sourceClip.x,
            y,
            width: sourceClip.width,
            height: 1,
          });
          const fill = materializeDevicePixelAlignedFillRect(source, matrix)!;
          expect(deviceCoordinate(fill.y, scale, matrix.f) % 1).toBe(0);
          expect(
            deviceCoordinate(fill.y + fill.height, scale, matrix.f) % 1,
          ).toBe(0);
          expect(fill.y + 1e-9).toBeGreaterThanOrEqual(clip.y);
          expect(fill.y + fill.height).toBeLessThanOrEqual(
            clip.y + clip.height + 1e-9,
          );
          expect(fill.height).toBeGreaterThan(0);
          expect(source.y).toBe(y);
          expect(source.height).toBe(1);
        }
        expect(sourceClip.y).toBe(phase);
        expect(sourceClip.height).toBe(62.2);
      }
    },
  );

  it("supports reflected axis-aligned transforms without changing source geometry", () => {
    const source = Object.freeze({ x: 2.2, y: 3.2, width: 8, height: 6 });
    const aligned = materializeDevicePixelAlignedFillRect(source, {
      a: -2,
      b: 0,
      c: 0,
      d: -2,
      e: 30.6,
      f: 30.6,
    });
    expect(aligned?.width).toBe(8);
    expect(aligned?.height).toBe(6);
    expect(source).toEqual({ x: 2.2, y: 3.2, width: 8, height: 6 });
  });

  it("materializes dash/path width from the same rounded device width", () => {
    const aligned = materializeDevicePixelAlignedStrokePath(1.2, {
      a: 2,
      b: 0,
      c: 0,
      d: 2,
      e: 0.4,
      f: 0.4,
    });

    expect(aligned?.strokeWidth).toBe(1);
    expect(deviceCoordinate(aligned!.snapX(4.2), 2, 0.4) % 1).toBe(0);
  });

  it("preserves native geometry for non-uniform, rotated or sheared transforms", () => {
    expect(
      materializeDevicePixelAlignedFillRect(
        { x: 0, y: 0, width: 10, height: 1 },
        { a: 2, b: 0, c: 0, d: 3, e: 0, f: 0 },
      ),
    ).toBeUndefined();
    expect(
      materializeDevicePixelAlignedStrokeRect(
        { x: 0, y: 0, width: 10, height: 10 },
        1,
        { a: 2, b: 0, c: 0, d: 3, e: 0, f: 0 },
      ),
    ).toBeUndefined();
    expect(
      materializeDevicePixelAlignedStrokePath(1, {
        a: 1,
        b: 0.2,
        c: 0,
        d: 1,
        e: 0,
        f: 0,
      }),
    ).toBeUndefined();
    expect(
      materializeDevicePixelAlignedStrokeRect(
        { x: 0, y: 0, width: 10, height: 10 },
        0,
        { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 },
      ),
    ).toBeUndefined();
    expect(
      materializeDevicePixelAlignedStrokePath(Number.NaN, {
        a: 1,
        b: 0,
        c: 0,
        d: 1,
        e: 0,
        f: 0,
      }),
    ).toBeUndefined();
  });
});

function deviceCoordinate(
  logical: number,
  scale: number,
  translate: number,
): number {
  return Math.round((logical * scale + translate) * 1e9) / 1e9;
}
