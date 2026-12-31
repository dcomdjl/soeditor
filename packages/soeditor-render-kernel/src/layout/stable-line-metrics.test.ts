import { describe, expect, it } from "vitest";

import type { TextStyleSpec } from "../graphics/types.js";
import { prepareParagraphIntrinsicLayout } from "./paragraph-intrinsic-layout.js";

const BASE_STYLE = Object.freeze({
  fontFamilies: Object.freeze(["Primary", "CJK Fallback"]),
  fontSize: 16,
  fontWeight: 400,
  heightMultiplier: 1.65,
  halfLeading: true,
});

describe("stable primary-font paragraph metrics", () => {
  it("compiles one intrinsic line-metric recipe for eligible ordinary text", () => {
    const prepared = prepareParagraphIntrinsicLayout({
      id: "ordinary",
      sourceText: "English 123",
      inlineSize: 320,
      baseStyle: BASE_STYLE,
      stabilizeLineMetrics: true,
      textRuns: [
        {
          sourceKey: "emphasis",
          start: 0,
          end: 7,
          style: { ...BASE_STYLE, fontWeight: 700, fontSlant: "italic" },
        },
      ],
    });

    expect(prepared.paragraphInput.lineMetricStyle).toEqual({
      fontFamily: "Primary",
      fontSize: 16,
      fontWeight: 400,
      heightMultiplier: 1.65,
      halfLeading: true,
    });
  });

  it("accepts a uniform effective metric override across the complete source", () => {
    const prepared = prepareParagraphIntrinsicLayout({
      id: "uniform",
      sourceText: "English 中文",
      inlineSize: 320,
      baseStyle: BASE_STYLE,
      stabilizeLineMetrics: true,
      textRuns: [
        {
          sourceKey: "whole",
          start: 0,
          end: 10,
          style: {
            ...BASE_STYLE,
            fontFamilies: ["Alternate", "CJK Fallback"],
            fontSize: 18,
          },
        },
      ],
    });

    expect(prepared.paragraphInput.lineMetricStyle).toMatchObject({
      fontFamily: "Alternate",
      fontSize: 18,
      heightMultiplier: 1.65,
    });
  });

  it("distinguishes deferred empty source from baseline-placeholder candidates", () => {
    const empty = prepareParagraphIntrinsicLayout({
      id: "empty",
      sourceText: "",
      inlineSize: 320,
      baseStyle: BASE_STYLE,
      stabilizeLineMetrics: true,
    });
    const placeholder = prepareParagraphIntrinsicLayout({
      id: "baseline-placeholder",
      sourceText: "atom",
      inlineSize: 320,
      baseStyle: BASE_STYLE,
      stabilizeLineMetrics: true,
      placeholders: [
        {
          id: "atom",
          sourceKey: "atom",
          start: 0,
          end: 4,
          width: 24,
          height: 26.4,
          alignment: "baseline",
          baseline: "alphabetic",
          baselineOffset: 18,
        },
      ],
    });

    expect(empty.lineMetricEligibility).toBe("deferred-empty");
    expect(empty.paragraphInput.lineMetricStyle).toBeUndefined();
    expect(placeholder.lineMetricEligibility).toBe("stable-candidate");
    expect(placeholder.paragraphInput.lineMetricStyle).toMatchObject({
      fontFamily: "Primary",
      fontSize: 16,
      heightMultiplier: 1.65,
    });
  });

  it("fails closed for empty, atom, auxiliary, or heterogeneous metrics", () => {
    const base = {
      id: "ineligible",
      sourceText: "abcd",
      inlineSize: 320,
      baseStyle: BASE_STYLE,
      stabilizeLineMetrics: true as const,
    };
    const candidates = [
      prepareParagraphIntrinsicLayout({ ...base, sourceText: "" }),
      prepareParagraphIntrinsicLayout({
        ...base,
        sourceText: "atom",
        placeholders: [
          {
            id: "atom",
            sourceKey: "atom",
            start: 0,
            end: 4,
            width: 24,
            height: 24,
          },
        ],
      }),
      prepareParagraphIntrinsicLayout({
        id: "auxiliary",
        sourceText: "abcd",
        inlineSize: 320,
        baseStyle: BASE_STYLE,
      }),
      preparedWithPartialOverride(base, { fontSize: 18 }),
      preparedWithPartialOverride(base, { fontFamilies: ["Alternate"] }),
      preparedWithPartialOverride(base, { heightMultiplier: 1.2 }),
      preparedWithPartialOverride(base, { halfLeading: false }),
    ];

    expect(
      candidates.every(
        (prepared) => prepared.paragraphInput.lineMetricStyle === undefined,
      ),
    ).toBe(true);
  });
});

function preparedWithPartialOverride(
  base: {
    readonly id: string;
    readonly sourceText: string;
    readonly inlineSize: number;
    readonly baseStyle: typeof BASE_STYLE;
    readonly stabilizeLineMetrics: true;
  },
  override: Partial<TextStyleSpec>,
) {
  return prepareParagraphIntrinsicLayout({
    ...base,
    textRuns: [
      {
        sourceKey: "partial",
        start: 0,
        end: 2,
        style: { ...BASE_STYLE, ...override },
      },
    ],
  });
}
