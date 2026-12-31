import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type {
  ParagraphArtifact,
  ParagraphInput,
  TextStyleSpec,
} from "@soeditor/render-kernel";
import {
  createFontRegistry,
  type CanvasKitFontRegistry,
} from "./font-registry.js";
import { loadCanvasKit } from "./runtime.js";
import {
  TEST_CJK_FONT_FAMILY,
  TEST_FONT_FAMILY,
  TEST_FONT_ID,
  loadDeterministicMixedTextFonts,
  loadDeterministicTestFont,
  resolveCanvasKitWasmPath,
} from "../testing.js";

/**
 * CSS line-box parity of the SkParagraph backend: every line keeps the block
 * container's strut (the paragraph base style), the rounding hack is fixed
 * off, and line advance is SkParagraph's own whole-pixel pitch.
 */
const BASE: TextStyleSpec = Object.freeze({
  fontFamilies: Object.freeze([TEST_FONT_FAMILY, TEST_CJK_FONT_FAMILY]),
  fontSize: 16,
  fontWeight: 400,
  heightMultiplier: 1.65,
  halfLeading: true,
});
const LINE_HEIGHT = 16 * 1.65;
/** SkParagraph rounds every line advance and stable line box to whole px. */
const LINE_ADVANCE = Math.round(LINE_HEIGHT);

let registry: CanvasKitFontRegistry;
let sequence = 0;

beforeAll(async () => {
  const canvasKit = await loadCanvasKit(() => resolveCanvasKitWasmPath());
  const cjk = (await loadDeterministicMixedTextFonts()).find(
    (font) => font.family === TEST_CJK_FONT_FAMILY,
  )!;
  registry = createFontRegistry(canvasKit, [
    {
      id: TEST_FONT_ID,
      family: TEST_FONT_FAMILY,
      bytes: await loadDeterministicTestFont(),
      style: { weight: 400 },
    },
    cjk,
  ]);
});
afterAll(() => registry.dispose());

function sized(fontSize: number): TextStyleSpec {
  return Object.freeze({ ...BASE, fontSize });
}

function lineMetricStyle(style: TextStyleSpec) {
  return Object.freeze({
    fontFamily: style.fontFamilies[0]!,
    fontSize: style.fontSize,
    fontWeight: 400,
    heightMultiplier: style.heightMultiplier!,
    halfLeading: true,
  });
}

function paragraph(
  text: string,
  options: Partial<ParagraphInput> = {},
): ParagraphArtifact {
  return registry.createParagraph({
    id: `css-line-box-${sequence++}`,
    text,
    width: 480,
    baseStyle: BASE,
    unresolvedCodepointPolicy: "report",
    ...options,
  });
}

/** One run covering the whole text, as an inline `font-size` span does. */
function uniformRun(text: string, style: TextStyleSpec) {
  return Object.freeze([Object.freeze({ start: 0, end: text.length, style })]);
}

describe("SkParagraph CSS line box", () => {
  it("keeps the block strut under uniformly smaller stable text", () => {
    const reference = paragraph("Body", {
      lineMetricStyle: lineMetricStyle(BASE),
    });
    for (const text of ["small 12px text", "小字号文本"]) {
      const small = paragraph(text, {
        runs: uniformRun(text, sized(12)),
        lineMetricStyle: lineMetricStyle(sized(12)),
      });
      // CSS: max(strut 16px/1.65, inline 12px/1.65) is the strut.
      expect(small.lineMetricResolution).toEqual({
        mode: "stable-primary",
        style: lineMetricStyle(BASE),
      });
      expect(small.lines).toHaveLength(1);
      expect(small.lines[0]!.height).toBeCloseTo(LINE_ADVANCE, 5);
      expect(small.lines[0]!.baseline).toBeCloseTo(
        reference.lines[0]!.baseline,
        5,
      );
      expect(small.lines[0]!.ascent).toBeCloseTo(reference.lines[0]!.ascent, 5);
      small.dispose();
    }
    reference.dispose();
  });

  it("lets uniformly larger stable text own its taller line box", () => {
    const text = "Big 24px 文本";
    const big = paragraph(text, {
      runs: uniformRun(text, sized(24)),
      lineMetricStyle: lineMetricStyle(sized(24)),
    });
    expect(big.lineMetricResolution).toEqual({
      mode: "stable-primary",
      style: lineMetricStyle(sized(24)),
    });
    expect(big.lines[0]!.height).toBeCloseTo(Math.round(24 * 1.65), 5);
    big.dispose();
  });

  it("advances natural lines of mixed smaller runs by the block strut", () => {
    const text = "tiny and small";
    const reference = paragraph("Body");
    const mixed = paragraph(text, {
      runs: Object.freeze([
        Object.freeze({ start: 0, end: 4, style: sized(10) }),
        Object.freeze({ start: 4, end: text.length, style: sized(12) }),
      ]),
    });
    expect(mixed.lineMetricResolution).toEqual({ mode: "natural" });
    // Native advance (whole-pixel) includes the soft strut; the line rect
    // stays the runs' own glyph line inside it.
    expect(mixed.height).toBe(reference.height);
    expect(mixed.lines[0]!.baseline).toBeCloseTo(
      reference.lines[0]!.baseline,
      5,
    );
    expect(mixed.lines[0]!.height).toBeLessThan(LINE_HEIGHT);
    reference.dispose();
    mixed.dispose();
  });

  it("never applies SkParagraph's width rounding hack", () => {
    const text = "Fractional width text";
    const probe = paragraph(text, { width: 1000 });
    const { max } = probe.intrinsicWidths;
    expect(Number.isInteger(max)).toBe(false);
    expect(probe.lines[0]!.width).toBeCloseTo(max, 5);
    // The fractional intrinsic width is itself a valid constraint: the
    // layout width is not floored below the content.
    const fitted = paragraph(text, { width: max });
    expect(fitted.lines).toHaveLength(1);
    expect(fitted.lines[0]!.endOffset).toBe(text.length);
    probe.dispose();
    fitted.dispose();
  });

  it("advances lines by SkParagraph's whole-pixel line pitch", () => {
    // SkParagraph rounds every line height (InternalLineMetrics::height) to
    // whole pixels regardless of applyRoundingHack; the DOM Surface rounds
    // CSS line-height identically.
    const text = Array.from({ length: 6 }, () => "wrap these words").join(" ");
    const wrapped = paragraph(text, {
      width: 120,
      lineMetricStyle: lineMetricStyle(BASE),
    });
    expect(wrapped.lines.length).toBeGreaterThan(2);
    for (let index = 1; index < wrapped.lines.length; index += 1) {
      expect(
        wrapped.lines[index]!.baseline - wrapped.lines[index - 1]!.baseline,
      ).toBeCloseTo(LINE_ADVANCE, 5);
    }
    // Stable line boxes tile the paragraph: each ends at the next origin.
    for (const line of wrapped.lines) {
      expect(line.height).toBeCloseTo(LINE_ADVANCE, 5);
    }
    expect(wrapped.height).toBeCloseTo(wrapped.lines.length * LINE_ADVANCE, 5);
    wrapped.dispose();
  });
});
