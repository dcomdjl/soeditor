import { describe, expect, it } from "vitest";

import {
  layoutBlockParagraph,
  mergeParagraphTextStyle,
  normalizeParagraphLineHeight,
  resolveInlineTextStyle,
  resolveParagraphTypography,
} from "@soeditor/render-kernel";
import type { TextStyleSpec } from "@soeditor/render-kernel";
import { createDeterministicLayoutOptions } from "./layout.test-support.js";

const BASE_STYLE: TextStyleSpec = Object.freeze({
  fontFamilies: Object.freeze(["Roboto"]),
  fontSize: 16,
  color: Object.freeze({ red: 0, green: 0, blue: 0, alpha: 1 }),
});

describe("Canvas resolved glyph style bridge", () => {
  it("maps the controlled rich style domain into one SkParagraph style", () => {
    const resolved = mergeParagraphTextStyle(BASE_STYLE, {
      fontFamily: "Inter",
      fontSize: 18,
      fontWeight: 650,
      fontStyle: "oblique",
      fontWidth: "semi-expanded",
      color: "#112233",
      textDecorations: ["underline", "overline", "line-through"],
      textDecorationColor: "#445566",
      textDecorationStyle: "wavy",
      textDecorationThickness: 1.5,
      heightMultiplier: 1.4,
      halfLeading: true,
      letterSpacing: 0.75,
      wordSpacing: 2,
      locale: "zh-CN",
      fontFeatures: [{ tag: "liga", value: 0 }],
      fontVariations: [{ axis: "wght", value: 650 }],
      textShadows: [
        {
          color: "rgba(0, 0, 0, 0.5)",
          offsetX: 1,
          offsetY: 2,
          blurRadius: 3,
        },
      ],
    });

    expect(resolved).toMatchObject({
      fontFamilies: ["Inter"],
      fontSize: 18,
      fontWeight: 650,
      fontSlant: "oblique",
      fontWidth: "semi-expanded",
      decorations: ["underline", "overline", "line-through"],
      decorationStyle: "wavy",
      decorationThickness: 1.5,
      heightMultiplier: 1.4,
      halfLeading: true,
      letterSpacing: 0.75,
      wordSpacing: 2,
      locale: "zh-CN",
      fontFeatures: [{ tag: "liga", value: 0 }],
      fontVariations: [{ axis: "wght", value: 650 }],
      shadows: [
        {
          offsetX: 1,
          offsetY: 2,
          blurRadius: 3,
          color: { red: 0, green: 0, blue: 0, alpha: 0.5 },
        },
      ],
    });
    expect(resolved.color).toEqual({
      red: 17 / 255,
      green: 34 / 255,
      blue: 51 / 255,
      alpha: 1,
    });
    expect(resolved.decorationColor).toEqual({
      red: 68 / 255,
      green: 85 / 255,
      blue: 102 / 255,
      alpha: 1,
    });
    expect(Object.isFrozen(resolved.fontFeatures)).toBe(true);
    expect(Object.isFrozen(resolved.shadows?.[0])).toBe(true);
  });

  it("uses the canonical textDecorations representation", () => {
    expect(
      mergeParagraphTextStyle(BASE_STYLE, {
        textDecorations: ["underline", "line-through"],
      }).decorations,
    ).toEqual(["underline", "line-through"]);
  });

  it("resolves paragraph and nested inline relative sizes once per layer", () => {
    const paragraph = resolveParagraphTypography({
      hostTextStyle: BASE_STYLE,
      textStyleLayers: [{ fontSizeScale: 1.5 }],
    });
    const inline = resolveInlineTextStyle(paragraph.textStyle, [
      { fontSizeScale: 1.25 },
      { fontSizeScale: 1.2 },
    ]);

    expect(paragraph.textStyle.fontSize).toBe(24);
    expect(paragraph.declaredLineHeight).toBe(24);
    expect(inline.fontSize).toBe(36);
    expect(paragraph.fingerprint).toMatch(/^soid\/1:/);
  });

  it("compiles line height once with run > paragraph > base precedence", () => {
    const defaults = normalizeParagraphLineHeight(
      Object.freeze({ ...BASE_STYLE, heightMultiplier: 1.1 }),
      Object.freeze({
        textAlign: "center",
        heightMultiplier: 1.5,
      }),
    );

    expect(defaults.textStyle.heightMultiplier).toBe(1.5);
    expect(defaults.paragraphStyle).toEqual({ textAlign: "center" });
    expect(defaults.paragraphStyle).not.toHaveProperty("heightMultiplier");
    expect(
      mergeParagraphTextStyle(defaults.textStyle, {
        heightMultiplier: 2,
      }).heightMultiplier,
    ).toBe(2);
  });

  it("publishes the same precedence to the paragraph resource fingerprint", () => {
    const layout = layoutBlockParagraph(
      "line-height-precedence",
      "value",
      Object.freeze([
        Object.freeze({
          key: "text",
          start: 0,
          end: 5,
          textStyleLayers: Object.freeze([
            Object.freeze({ heightMultiplier: 2 }),
          ]),
        }),
      ]),
      Object.freeze([]),
      createDeterministicLayoutOptions({
        textStyle: Object.freeze({
          ...BASE_STYLE,
          heightMultiplier: 1.1,
        }),
        paragraphStyle: Object.freeze({
          heightMultiplier: 1.5,
        }),
      }),
      200,
    );

    const fingerprint = JSON.parse(layout.resource.fingerprint) as {
      readonly input: {
        readonly baseStyle: TextStyleSpec;
        readonly paragraphStyle?: Readonly<Record<string, unknown>>;
        readonly runs?: readonly Readonly<{
          readonly style: TextStyleSpec;
        }>[];
      };
    };
    expect(fingerprint.input.baseStyle.heightMultiplier).toBe(1.5);
    expect(fingerprint.input.paragraphStyle).toBeUndefined();
    expect(fingerprint.input.runs?.[0]?.style.heightMultiplier).toBe(2);

    layout.paragraph.dispose();
    layout.resource.artifact.dispose();
  });
});
