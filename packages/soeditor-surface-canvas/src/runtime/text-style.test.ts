import { describe, expect, it } from "vitest";

import {
  canvasInlineFormattingFromLexical,
  canvasTextStyleFromLexical,
  UnsupportedCanvasTextStyleError,
} from "./text-style.js";

const UNSUPPORTED_FORMAT_FIXTURES = [
  { format: "lowercase", bit: 1 << 8 },
  { format: "uppercase", bit: 1 << 9 },
  { format: "capitalize", bit: 1 << 10 },
] as const;

function captureUnsupportedStyleError(
  operation: () => unknown,
): UnsupportedCanvasTextStyleError {
  try {
    operation();
  } catch (error) {
    expect(error).toBeInstanceOf(UnsupportedCanvasTextStyleError);
    return error as UnsupportedCanvasTextStyleError;
  }
  throw new Error("Expected an unsupported Canvas text style error");
}

describe("Lexical persisted style to Canvas style", () => {
  it("parses the controlled SkParagraph style domain with a top-level scanner", () => {
    expect(
      canvasTextStyleFromLexical(
        0,
        [
          "font-style: oblique",
          "font-stretch: semi-expanded",
          "letter-spacing: 1.5px",
          "word-spacing: 2pt",
          "line-height: 1.4",
          "text-decoration-line: underline overline",
          "text-decoration-color: rgb(1, 2, 3)",
          "text-decoration-style: wavy",
          "text-decoration-thickness: 1px",
          'font-family: "A;B"',
          "text-shadow: 1px 2px 3px rgba(0, 0, 0, 0.25), -1px 0 #fff",
        ].join(";"),
      ),
    ).toEqual({
      fontStyle: "oblique",
      fontWidth: "semi-expanded",
      letterSpacing: 1.5,
      wordSpacing: 16 / 6,
      heightMultiplier: 1.4,
      textDecorations: ["underline", "overline"],
      textDecorationColor: "rgb(1, 2, 3)",
      textDecorationStyle: "wavy",
      textDecorationThickness: 1,
      fontFamily: "A;B",
      textShadows: [
        {
          color: "rgba(0, 0, 0, 0.25)",
          offsetX: 1,
          offsetY: 2,
          blurRadius: 3,
        },
        {
          color: "#fff",
          offsetX: -1,
          offsetY: 0,
          blurRadius: 0,
        },
      ],
    });
  });

  it("lets an explicit overline declaration replace legacy format decorations", () => {
    expect(
      canvasTextStyleFromLexical(
        // Lexical underline format bit.
        1 << 3,
        "text-decoration-line: overline",
      ),
    ).toMatchObject({
      textDecorations: ["overline"],
    });
    expect(
      canvasTextStyleFromLexical(1 << 3, "text-decoration-line: overline"),
    ).not.toHaveProperty("textDecoration");
  });

  it.each(UNSUPPORTED_FORMAT_FIXTURES)(
    "fails closed for the unmapped Lexical $format format",
    ({ format, bit }) => {
      const error = captureUnsupportedStyleError(() =>
        canvasTextStyleFromLexical(bit, ""),
      );

      expect(error).toMatchObject({
        name: "UnsupportedCanvasTextStyleError",
        code: "UNSUPPORTED_CANVAS_TEXT_STYLE",
        evidence: {
          kind: "format",
          formatBits: bit,
          formats: [format],
          unknownFormatBits: 0,
        },
      });
      expect(error.message).toContain(format);
      expect(Object.isFrozen(error.evidence)).toBe(true);
      if (error.evidence.kind !== "format") {
        throw new Error("Expected format evidence");
      }
      expect(Object.isFrozen(error.evidence.formats)).toBe(true);
    },
  );

  it("maps Lexical code, subscript, and superscript formats to deterministic text styles and baseline contexts", () => {
    expect(canvasTextStyleFromLexical(1 << 4, "")).toEqual({
      backgroundColor: "rgba(15, 23, 42, 0.08)",
      fontSizeScale: 0.875,
      fontFeatures: [{ tag: "tnum", value: 1 }],
    });
    expect(canvasInlineFormattingFromLexical(1 << 4)).toBeUndefined();

    expect(canvasTextStyleFromLexical(1 << 5, "")).toEqual({
      fontSizeScale: 0.75,
    });
    expect(canvasInlineFormattingFromLexical(1 << 5)).toEqual({
      verticalAlign: "sub",
    });

    expect(canvasTextStyleFromLexical(1 << 6, "")).toEqual({
      fontSizeScale: 0.75,
    });
    expect(canvasInlineFormattingFromLexical(1 << 6)).toEqual({
      verticalAlign: "super",
    });

    expect(canvasTextStyleFromLexical(1 << 4, "font-size: 20px")).toEqual({
      backgroundColor: "rgba(15, 23, 42, 0.08)",
      fontSize: 20,
      fontFeatures: [{ tag: "tnum", value: 1 }],
    });
  });

  it("distinguishes unknown Lexical format bits from known unmapped formats", () => {
    const unknownBit = 1 << 11;
    const error = captureUnsupportedStyleError(() =>
      canvasTextStyleFromLexical((1 << 9) | unknownBit, ""),
    );

    expect(error.evidence).toEqual({
      kind: "format",
      formatBits: (1 << 9) | unknownBit,
      formats: ["uppercase"],
      unknownFormatBits: unknownBit,
    });
    expect(error.message).toContain("unknown bits 2048");
  });

  it("fails closed for a persisted CSS property outside the Canvas text DTO", () => {
    const error = captureUnsupportedStyleError(() =>
      canvasTextStyleFromLexical(0, "custom-property: retained"),
    );

    expect(error).toMatchObject({
      code: "UNSUPPORTED_CANVAS_TEXT_STYLE",
      evidence: {
        kind: "property",
        property: "custom-property",
        value: "retained",
      },
    });
    expect(error.message).toContain("custom-property: retained");
  });

  it("fails closed for malformed controlled values", () => {
    expect(() => canvasTextStyleFromLexical(0, "text-shadow: 1px red")).toThrow(
      /unsupported controlled text-shadow/i,
    );
    expect(() => canvasTextStyleFromLexical(0, "letter-spacing: 1em")).toThrow(
      /does not support letter-spacing/i,
    );
    expect(() => canvasTextStyleFromLexical(0, 'color: "unterminated')).toThrow(
      /unbalanced css-like value/i,
    );
    expect(() =>
      canvasTextStyleFromLexical(0, 'font-family: "A", "B"'),
    ).toThrow(/exactly one font-family alias/i);
  });

  it("canonicalizes valid CSS family syntax to one backend font alias", () => {
    expect(
      canvasTextStyleFromLexical(0, 'font-family: "Soeditor Roboto Fixture"'),
    ).toEqual({
      fontFamily: "Soeditor Roboto Fixture",
    });
    expect(
      canvasTextStyleFromLexical(0, "font-family: Soeditor Roboto Fixture"),
    ).toEqual({
      fontFamily: "Soeditor Roboto Fixture",
    });
  });
});
