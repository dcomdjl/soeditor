import { describe, expect, it } from "vitest";

import { normalizePageFormat } from "@soeditor/pages";

import {
  clampHorizontalPageMargins,
  clampPageHeaderFooterDistances,
  clampRulerBlockFormat,
  clampVerticalPageMargins,
  createRulerHorizontalSegments,
  createRulerTicks,
  createRulerVerticalRegionTicks,
  cssPixelsToRulerUnits,
  rulerUnitsToCssPixels,
  snapRulerCssPixels,
} from "../model/geometry.js";
import {
  getRulerHorizontalHandleRange,
  getRulerVerticalHandleRange,
  moveRulerHorizontalHandle,
  moveRulerVerticalHandle,
} from "../model/interaction.js";
import { getRulerSurfaceCapabilities } from "../model/capabilities.js";

describe("ruler geometry", () => {
  it("reports unsupported Canvas first-line geometry and tab stops", () => {
    expect(getRulerSurfaceCapabilities("dom")).toMatchObject({
      paragraphFirstLineIndent: true,
      paragraphHangingIndent: true,
      paragraphTabStops: false,
    });
    expect(getRulerSurfaceCapabilities("canvas")).toMatchObject({
      paragraphFirstLineIndent: false,
      paragraphHangingIndent: false,
      paragraphTabStops: false,
    });
  });

  it("converts units and generates deterministic major/minor ticks", () => {
    expect(rulerUnitsToCssPixels(1, "inch")).toBe(96);
    expect(cssPixelsToRulerUnits(96, "centimeter")).toBeCloseTo(2.54);
    expect(snapRulerCssPixels(14, "inch")).toBe(12);
    const ticks = createRulerTicks(96, "inch");
    expect(ticks[0]).toEqual({
      offset: 0,
      level: "major",
      major: true,
      label: "0",
    });
    expect(ticks[4]).toEqual({
      offset: 48,
      level: "half",
      major: false,
      label: null,
    });
    expect(ticks[1]).toEqual({
      offset: 12,
      level: "minor",
      major: false,
      label: null,
    });
    expect(ticks.at(-1)).toMatchObject({
      level: "major",
      major: true,
      label: "1",
    });

    // Low zoom coarsens tick density so labels never collide.
    const zoomedOutCm = createRulerTicks(400, "centimeter", 0, 40);
    const fullCm = createRulerTicks(400, "centimeter", 0, 100);
    expect(zoomedOutCm.length).toBeLessThan(fullCm.length);
    expect(
      zoomedOutCm.filter((tick) => tick.major).map((tick) => tick.label),
    ).toEqual(["0", "2", "4", "6", "8", "10"]);

    const contentOriginTicks = createRulerTicks(288, "inch", 96);
    expect(contentOriginTicks.find(({ label }) => label === "0")?.offset).toBe(
      96,
    );
    expect(contentOriginTicks.find(({ label }) => label === "-1")?.offset).toBe(
      0,
    );
  });

  it("derives horizontal margin, column and gutter segments from Pages columns", () => {
    const format = normalizePageFormat({
      size: { width: 400, height: 600 },
      margins: { top: 60, right: 40, bottom: 60, left: 40 },
    });
    const bodySegments = createRulerHorizontalSegments(
      format,
      { count: 2, gap: 20 },
      "body",
    );
    expect(bodySegments).toEqual([
      { kind: "margin-start", start: 0, end: 40, width: 40 },
      { kind: "column", start: 40, end: 190, width: 150, columnIndex: 0 },
      { kind: "gutter", start: 190, end: 210, width: 20 },
      { kind: "column", start: 210, end: 360, width: 150, columnIndex: 1 },
      { kind: "margin-end", start: 360, end: 400, width: 40 },
    ]);

    // Header and footer span full content width without body column gutters.
    const headerSegments = createRulerHorizontalSegments(
      format,
      { count: 2, gap: 20 },
      "header",
    );
    expect(headerSegments).toEqual([
      { kind: "margin-start", start: 0, end: 40, width: 40 },
      { kind: "column", start: 40, end: 360, width: 320, columnIndex: 0 },
      { kind: "margin-end", start: 360, end: 400, width: 40 },
    ]);
  });

  it("computes authoritative handle ranges for all horizontal and vertical handles", () => {
    const format = normalizePageFormat({
      size: { width: 400, height: 600 },
      margins: { top: 80, right: 40, bottom: 80, left: 40 },
      headerDistance: 20,
      footerDistance: 20,
    });
    const horizontal = {
      pageMarginLeft: 40,
      pageMarginRight: 40,
      startIndent: 40,
      firstLineIndent: -16,
      endIndent: 20,
    };
    expect(
      getRulerHorizontalHandleRange("paragraph-start", horizontal, format, {
        minimumTextWidth: 48,
      }),
    ).toEqual({ minimum: 16, maximum: 252 });
    expect(
      getRulerHorizontalHandleRange(
        "paragraph-first-line",
        horizontal,
        format,
        { minimumTextWidth: 48 },
      ),
    ).toEqual({ minimum: 0, maximum: 252 });
    expect(
      getRulerHorizontalHandleRange("paragraph-end", horizontal, format, {
        minimumTextWidth: 48,
      }),
    ).toEqual({ minimum: 0, maximum: 232 });

    const vertical = {
      pageMarginTop: 80,
      pageMarginBottom: 80,
      headerDistance: 20,
      footerDistance: 20,
      headerHeight: 30,
      footerHeight: 25,
    };
    expect(
      getRulerVerticalHandleRange("page-margin-top", vertical, format, {
        minimumTextHeight: 48,
      }),
    ).toEqual({ minimum: 50, maximum: 472 });
    expect(
      getRulerVerticalHandleRange("header-distance", vertical, format, {
        minimumTextHeight: 48,
      }),
    ).toEqual({ minimum: 0, maximum: 50 });
  });

  it("creates independent top, body, and bottom vertical number regions", () => {
    const ticks = createRulerVerticalRegionTicks(
      normalizePageFormat({
        size: { width: 400, height: 600 },
        margins: { top: 120, right: 40, bottom: 120, left: 40 },
      }),
      "inch",
    ).filter(({ major }) => major);

    expect(
      ticks
        .filter(({ region }) => region === "top")
        .map(({ label, localOffset, offset }) => ({
          label,
          localOffset,
          offset,
        })),
    ).toEqual([{ label: "1", localOffset: 96, offset: 24 }]);
    expect(
      ticks
        .filter(({ region }) => region === "body")
        .map(({ label, offset }) => ({ label, offset })),
    ).toEqual([
      { label: "0", offset: 120 },
      { label: "1", offset: 216 },
      { label: "2", offset: 312 },
      { label: "3", offset: 408 },
    ]);
    expect(
      ticks
        .filter(({ region }) => region === "bottom")
        .map(({ label, offset }) => ({ label, offset })),
    ).toEqual([
      { label: "0", offset: 480 },
      { label: "1", offset: 576 },
    ]);
  });

  it("clamps first-line and hanging indents against every visual line", () => {
    expect(
      clampRulerBlockFormat(
        { startIndent: 40, firstLineIndent: -80, endIndent: 20 },
        200,
        48,
        "firstLineIndent",
      ),
    ).toEqual({ startIndent: 40, firstLineIndent: -40, endIndent: 20 });
    expect(
      clampRulerBlockFormat(
        { startIndent: 40, firstLineIndent: 160, endIndent: 20 },
        200,
        48,
        "firstLineIndent",
      ),
    ).toEqual({ startIndent: 40, firstLineIndent: 92, endIndent: 20 });
    expect(
      clampRulerBlockFormat(
        { startIndent: 4, firstLineIndent: -20, endIndent: 20 },
        200,
        48,
        "startIndent",
      ),
    ).toEqual({ startIndent: 20, firstLineIndent: -20, endIndent: 20 });
  });

  it("repairs an oversized hanging indent when the available width shrinks", () => {
    expect(
      clampRulerBlockFormat(
        { startIndent: 210, firstLineIndent: -200, endIndent: 0 },
        120,
        48,
        "startIndent",
      ),
    ).toEqual({ startIndent: 72, firstLineIndent: -72, endIndent: 0 });
  });

  it("maps physical Google Docs-style handles to logical document values", () => {
    const page = normalizePageFormat({
      size: { width: 400, height: 600 },
      margins: { top: 60, right: 50, bottom: 60, left: 50 },
      headerDistance: 20,
      footerDistance: 20,
    });
    const horizontal = {
      pageMarginLeft: 50,
      pageMarginRight: 50,
      startIndent: 20,
      firstLineIndent: 0,
      endIndent: 10,
    };
    expect(
      moveRulerHorizontalHandle(
        "paragraph-first-line",
        -12,
        horizontal,
        page,
        "ltr",
        { minimumTextWidth: 48 },
        "point",
        true,
      ).firstLineIndent,
    ).toBe(-12);
    expect(
      moveRulerHorizontalHandle(
        "paragraph-start",
        18,
        horizontal,
        page,
        "rtl",
        { minimumTextWidth: 48 },
        "point",
        true,
      ).startIndent,
    ).toBe(2);

    const vertical = {
      pageMarginTop: 60,
      pageMarginBottom: 60,
      headerDistance: 20,
      footerDistance: 20,
    };
    expect(
      moveRulerVerticalHandle(
        "header-distance",
        15,
        vertical,
        page,
        { minimumTextHeight: 48 },
        "point",
        true,
      ).headerDistance,
    ).toBe(35);
    expect(
      moveRulerVerticalHandle(
        "page-margin-top",
        -120,
        vertical,
        page,
        { minimumTextHeight: 48 },
        "point",
        true,
      ),
    ).toMatchObject({ pageMarginTop: 20, headerDistance: 20 });
    expect(
      clampPageHeaderFooterDistances(page, {
        headerDistance: 80,
        footerDistance: 90,
      }),
    ).toEqual({ headerDistance: 60, footerDistance: 60 });
  });

  it("preserves minimum page content and paragraph line dimensions", () => {
    const page = normalizePageFormat({
      size: { width: 200, height: 300 },
      margins: { top: 40, right: 40, bottom: 40, left: 40 },
      headerDistance: 20,
      footerDistance: 20,
    });
    expect(
      clampHorizontalPageMargins(page, { left: 180, right: 80 }, 48),
    ).toEqual({ left: 72, right: 80 });
    expect(
      clampVerticalPageMargins(page, { top: 290, bottom: 80 }, 48),
    ).toEqual({ top: 172, bottom: 80 });
    expect(
      clampRulerBlockFormat(
        { startIndent: 200, firstLineIndent: 0, endIndent: 100 },
        240,
        48,
      ),
    ).toEqual({
      startIndent: 92,
      firstLineIndent: 0,
      endIndent: 100,
    });
    expect(
      clampHorizontalPageMargins(page, { left: 50, right: 140 }, 48, "left"),
    ).toEqual({ left: 12, right: 140 });
    expect(
      clampRulerBlockFormat(
        { startIndent: 50, firstLineIndent: 0, endIndent: 140 },
        200,
        48,
        "startIndent",
      ),
    ).toEqual({
      startIndent: 12,
      firstLineIndent: 0,
      endIndent: 140,
    });
  });

  it("allows zero page margins while still rejecting impossible dimensions", () => {
    const page = normalizePageFormat({
      size: { width: 200, height: 100 },
      margins: { top: 45, right: 20, bottom: 45, left: 20 },
      headerDistance: 45,
      footerDistance: 45,
    });
    expect(
      clampVerticalPageMargins(page, { top: 0, bottom: 45 }, 48, "top"),
    ).toEqual({ top: 0, bottom: 45 });
    expect(() =>
      clampVerticalPageMargins(page, { top: 0, bottom: 0 }, 120),
    ).toThrow(/minimumTextHeight/);
    expect(() =>
      clampRulerBlockFormat(
        { startIndent: 0, firstLineIndent: 0, endIndent: 0 },
        40,
        48,
      ),
    ).toThrow(/minimumTextWidth/);
  });

  it("preserves accepted header and footer content while moving vertical controls", () => {
    const page = normalizePageFormat({
      size: { width: 400, height: 600 },
      margins: { top: 80, right: 40, bottom: 70, left: 40 },
      headerDistance: 24,
      footerDistance: 20,
    });
    const values = {
      pageMarginTop: 80,
      pageMarginBottom: 70,
      headerDistance: 24,
      footerDistance: 20,
      headerHeight: 18,
      footerHeight: 16,
    };

    expect(
      moveRulerVerticalHandle(
        "page-margin-top",
        -200,
        values,
        page,
        { minimumTextHeight: 48 },
        "point",
        true,
      ),
    ).toMatchObject({ pageMarginTop: 42, headerDistance: 24 });
    expect(
      moveRulerVerticalHandle(
        "header-distance",
        200,
        values,
        page,
        { minimumTextHeight: 48 },
        "point",
        true,
      ),
    ).toMatchObject({ headerDistance: 62, headerHeight: 18 });
  });
});
