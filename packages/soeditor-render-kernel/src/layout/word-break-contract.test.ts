import { describe, expect, it } from "vitest";

import { createParagraphArtifactStore } from "../graphics/paragraph-artifact-store.js";
import type { ParagraphInput, TextStyleSpec } from "../graphics/types.js";
import { freezeTextStyle } from "../projection/projection-style-snapshot.js";
import { mergeCanvasTextStyleLayers } from "../style/merge.js";
import type { CanvasTextStyle } from "../style/types.js";
import {
  paragraphResourceFingerprint,
  resolveInlineTextStyle,
  resolveParagraphTypography,
} from "./graphics-text-style.js";
import { layoutBlockParagraph } from "./inline-formatting-layout.js";
import {
  prepareParagraphIntrinsicLayout,
  type ParagraphIntrinsicProvider,
} from "./paragraph-intrinsic-layout.js";

const baseStyle: TextStyleSpec = Object.freeze({
  fontFamilies: Object.freeze(["Body"]),
  fontSize: 16,
  wordBreak: "normal",
});

describe("text word-break contract", () => {
  it.each(["normal", "break-all"] as const)(
    "snapshots the supported %s intent at the projection boundary",
    (wordBreak) => {
      const source: CanvasTextStyle = { wordBreak };
      const snapshot = freezeTextStyle(source, "fixture", "text");
      expect(snapshot).toEqual({ wordBreak });
      expect(snapshot).not.toBe(source);
      expect(Object.isFrozen(snapshot)).toBe(true);
    },
  );

  it.each(["keep-all", "break-word", "", null, 1])(
    "rejects unsupported word-break intent %j",
    (wordBreak) => {
      expect(() =>
        freezeTextStyle(
          { wordBreak } as unknown as CanvasTextStyle,
          "fixture",
          "text",
        ),
      ).toThrow(/wordBreak must be normal or break-all/);
    },
  );

  it("lets an explicit normal run override inherited break-all", () => {
    const parent = freezeTextStyle(
      { wordBreak: "break-all" },
      "fixture",
      "parent",
    );
    const child = freezeTextStyle({ wordBreak: "normal" }, "fixture", "child");
    expect(mergeCanvasTextStyleLayers(parent, child)?.wordBreak).toBe("normal");
    expect(resolveInlineTextStyle(baseStyle, [parent]).wordBreak).toBe(
      "break-all",
    );
    expect(resolveInlineTextStyle(baseStyle, [parent, child]).wordBreak).toBe(
      "normal",
    );
  });

  it("preserves run intent while normalizing source styles to whole graphemes", () => {
    const breakAllStyle = { ...baseStyle, wordBreak: "break-all" as const };
    const input = prepareParagraphIntrinsicLayout({
      id: "graphemes",
      sourceText: "e\u0301xy",
      inlineSize: 100,
      baseStyle: breakAllStyle,
      textRuns: [
        { sourceKey: "base", start: 0, end: 1, style: breakAllStyle },
        { sourceKey: "mark", start: 1, end: 2, style: baseStyle },
        { sourceKey: "tail", start: 2, end: 4, style: baseStyle },
      ],
    }).paragraphInput;

    expect(input.text).toBe("e\u0301xy");
    expect(input.baseStyle.wordBreak).toBe("break-all");
    expect(input.runs).toEqual([
      { start: 0, end: 2, style: breakAllStyle },
      { start: 2, end: 4, style: baseStyle },
    ]);
  });

  it("changes paragraph resource identity when only word-break changes", () => {
    const provider: ParagraphIntrinsicProvider = {
      fontRevision: 1,
      createParagraph() {
        throw new Error("Fingerprinting must not allocate a paragraph");
      },
    };
    const fingerprint = (wordBreak: "normal" | "break-all") => {
      const input = prepareParagraphIntrinsicLayout({
        id: "value",
        sourceText: "12345678",
        inlineSize: 80,
        baseStyle,
        textRuns: [
          {
            sourceKey: "value",
            start: 0,
            end: 8,
            style: resolveInlineTextStyle(baseStyle, [{ wordBreak }]),
          },
        ],
      }).paragraphInput;
      return paragraphResourceFingerprint(provider, input);
    };

    expect(fingerprint("normal")).not.toBe(fingerprint("break-all"));
    expect(
      resolveParagraphTypography({
        hostTextStyle: baseStyle,
        textStyleLayers: [{ wordBreak: "break-all" }],
      }).fingerprint,
    ).not.toBe(
      resolveParagraphTypography({ hostTextStyle: baseStyle }).fingerprint,
    );
  });

  it("passes value word-break into an independent inline context intrinsic probe", () => {
    const inputs: ParagraphInput[] = [];
    const stopAtBackend = new Error("Observe prepared intrinsic input");
    const store = createParagraphArtifactStore(0);
    try {
      const candidate = store.derive(0, "formal", (paragraphArtifacts) => {
        expect(() =>
          layoutBlockParagraph(
            "outer",
            "A[12345678]Z",
            [
              { key: "prefix", start: 0, end: 2 },
              {
                key: "value",
                start: 2,
                end: 10,
                textStyleLayers: [{ wordBreak: "break-all" }],
              },
              { key: "suffix", start: 10, end: 12 },
            ],
            [],
            {
              contentWidth: 100,
              padding: 0,
              lineHeight: 20,
              blockGap: 0,
              textStyle: baseStyle,
              paragraphArtifacts,
              graphicsProvider: {
                fontRevision: 0,
                createParagraph(input) {
                  inputs.push(input);
                  throw stopAtBackend;
                },
              },
            },
            100,
            undefined,
            false,
            [{ key: "owner", start: 1, end: 11 }],
          ),
        ).toThrow(stopAtBackend);
      });
      store.discard(candidate);
      expect(inputs).toHaveLength(1);
      expect(inputs[0]?.text).toBe("[12345678]");
      expect(inputs[0]?.runs).toEqual([
        { start: 0, end: 1, style: baseStyle },
        {
          start: 1,
          end: 9,
          style: { ...baseStyle, wordBreak: "break-all" },
        },
        { start: 9, end: 10, style: baseStyle },
      ]);
    } finally {
      store.dispose();
    }
  });
});
