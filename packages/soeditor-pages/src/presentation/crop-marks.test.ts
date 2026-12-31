import { describe, expect, it } from "vitest";

import { normalizePageFormat } from "../model/page-format.js";
import { createPageCropMarks } from "./crop-marks.js";
import {
  DEFAULT_PAGES_VISUAL_THEME,
  normalizePagesVisualTheme,
} from "./visual-theme.js";

const style = { color: "#c0c0c0", width: 1, length: 22 };
const format = normalizePageFormat({
  size: { width: 200, height: 300 },
  margins: { left: 30, right: 40, top: 50, bottom: 60 },
});

describe("page crop marks", () => {
  it("uses the default guide style when a custom theme omits cropMarks", () => {
    const { cropMarks, ...theme } = DEFAULT_PAGES_VISUAL_THEME;
    expect(cropMarks).toEqual(style);
    expect(normalizePagesVisualTheme(theme).cropMarks).toEqual(style);
    expect(
      normalizePagesVisualTheme({ ...theme, cropMarks: null }).cropMarks,
    ).toBeNull();
  });
  it("anchors outward arms to all four body corners", () => {
    const marks = createPageCropMarks(format, style);
    expect(marks.map(({ rect }) => rect)).toEqual([
      { x: 8, y: 49.5, width: 22, height: 1 },
      { x: 29.5, y: 28, width: 1, height: 22 },
      { x: 8, y: 239.5, width: 22, height: 1 },
      { x: 29.5, y: 240, width: 1, height: 22 },
      { x: 160, y: 49.5, width: 22, height: 1 },
      { x: 159.5, y: 28, width: 1, height: 22 },
      { x: 160, y: 239.5, width: 22, height: 1 },
      { x: 159.5, y: 240, width: 1, height: 22 },
    ]);
    expect(Object.isFrozen(marks[0]?.rect)).toBe(true);
  });

  it("clips narrow margins and emits no arms for zero margins", () => {
    const narrow = normalizePageFormat({
      ...format,
      headerDistance: 0,
      footerDistance: 0,
      margins: { left: 2, right: 2, top: 2, bottom: 2 },
    });
    for (const { rect } of createPageCropMarks(narrow, style)) {
      expect(rect.x).toBeGreaterThanOrEqual(0);
      expect(rect.y).toBeGreaterThanOrEqual(0);
      expect(rect.x + rect.width).toBeLessThanOrEqual(200);
      expect(rect.y + rect.height).toBeLessThanOrEqual(300);
    }
    expect(
      createPageCropMarks(
        { ...format, margins: { left: 0, right: 0, top: 0, bottom: 0 } },
        style,
      ),
    ).toEqual([]);
    expect(createPageCropMarks(format, null)).toEqual([]);
    expect(createPageCropMarks(format, undefined)).toEqual([]);
  });

  it("validates and snapshots view styles without changing page format", () => {
    const input = { ...style };
    const theme = normalizePagesVisualTheme({
      ...DEFAULT_PAGES_VISUAL_THEME,
      cropMarks: input,
    });
    input.length = 10;
    expect(theme.cropMarks?.length).toBe(22);
    expect(Object.isFrozen(theme.cropMarks)).toBe(true);
    for (const invalid of [
      { width: 0 },
      { width: 30 },
      { length: NaN },
      { length: -1 },
      { length: 10001 },
      { color: "url(example)" },
    ]) {
      expect(() =>
        normalizePagesVisualTheme({
          ...DEFAULT_PAGES_VISUAL_THEME,
          cropMarks: { ...style, ...invalid },
        }),
      ).toThrow();
    }
  });
});
