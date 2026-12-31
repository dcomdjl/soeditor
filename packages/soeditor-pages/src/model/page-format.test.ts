import { describe, expect, it } from "vitest";

import {
  DEFAULT_PAGE_FORMAT,
  PAGE_SIZE_PRESETS,
  millimetersToCssPixels,
  normalizePageFormat,
  parsePageFormat,
  orientationForSize,
} from "./page-format.js";

describe("page format", () => {
  it("accepts only complete serialized formats while retaining an omitted default state", () => {
    expect(parsePageFormat(undefined)).toBe(DEFAULT_PAGE_FORMAT);
    expect(parsePageFormat(DEFAULT_PAGE_FORMAT)).toEqual(DEFAULT_PAGE_FORMAT);
    expect(() => parsePageFormat({})).toThrow(/size and margins/);
    const { headerDistance: _headerDistance, ...incomplete } =
      DEFAULT_PAGE_FORMAT;
    expect(() => parsePageFormat(incomplete)).toThrow(/header distance/);
    expect(() =>
      parsePageFormat({ ...DEFAULT_PAGE_FORMAT, margins: { top: 0 } }),
    ).toThrow(/right margin/);
  });

  it("uses stable physical presets in 96-dpi logical pixels", () => {
    expect(PAGE_SIZE_PRESETS.A4.width).toBeCloseTo(793.7008, 3);
    expect(PAGE_SIZE_PRESETS.A4.height).toBeCloseTo(1122.5197, 3);
    expect(millimetersToCssPixels(25.4)).toBeCloseTo(96, 10);
    expect(orientationForSize(PAGE_SIZE_PRESETS.A4)).toBe("portrait");
  });

  it("normalizes orientation without persisting view-only state", () => {
    const format = normalizePageFormat({
      size: "Letter",
      orientation: "landscape",
    });

    expect(format.size).toEqual({ width: 1056, height: 816 });
    expect(format).not.toHaveProperty("orientation");
    expect(Object.isFrozen(format)).toBe(true);
    expect(Object.isFrozen(format.size)).toBe(true);
    expect(Object.isFrozen(format.margins)).toBe(true);
  });

  it("rejects geometry that leaves no body or escapes page margins", () => {
    expect(() =>
      normalizePageFormat({
        size: { width: 200, height: 300 },
        margins: { left: 100, right: 100 },
      }),
    ).toThrow(/positive content width/);
    expect(() =>
      normalizePageFormat({
        margins: { top: 20 },
        headerDistance: 21,
      }),
    ).toThrow(/Header distance/);
    expect(() => millimetersToCssPixels(Number.NaN)).toThrow(/finite/);
  });

  it("rejects invalid runtime orientation values", () => {
    for (const orientation of ["diagonal", "", 1, null]) {
      expect(() =>
        normalizePageFormat({
          orientation: orientation as never,
        }),
      ).toThrow(/orientation must be portrait or landscape/);
    }
  });

  it("does not put zoom, page gap or viewport state in the format", () => {
    expect(DEFAULT_PAGE_FORMAT).toEqual(
      expect.objectContaining({
        size: expect.any(Object),
        margins: expect.any(Object),
        headerDistance: expect.any(Number),
        footerDistance: expect.any(Number),
      }),
    );
    expect(Object.keys(DEFAULT_PAGE_FORMAT).sort()).toEqual([
      "footerDistance",
      "headerDistance",
      "margins",
      "pageColor",
      "size",
    ]);
  });
});
