import { describe, expect, it } from "vitest";

import {
  stackBlocks,
  layoutBlockParagraph,
  createBlockBoxGeometry,
  resolveCanvasBlockBoxStyle,
} from "@soeditor/render-kernel";
import type {
  BlockInlineFormattingRun,
  UnpositionedBlock,
  DocumentLayout,
} from "@soeditor/render-kernel";
import {
  createDeterministicLayoutOptions,
  createDeterministicUnpositionedBlock,
} from "../layout/layout.test-support.js";
import {
  deletionRangeForVisualSelection,
  navigateVisualSelection,
  navigateVisualSelectionToLineBoundary,
} from "./navigation.js";
import type { VisualSelection } from "./selection-types.js";

const measureText = (text: string): number => text.length * 10;

function layoutFor(
  texts: readonly string[],
  contentWidth = 100,
  locale?: string,
  textDirection?: "ltr" | "rtl",
): DocumentLayout {
  const options = createDeterministicLayoutOptions({
    contentWidth,
    padding: 0,
    lineHeight: 20,
    measureText,
    ...(locale === undefined
      ? {}
      : {
          textStyle: {
            fontFamilies: ["Soeditor Test"],
            fontSize: 20,
            locale,
          },
        }),
    ...(textDirection === undefined
      ? {}
      : { paragraphStyle: { textDirection } }),
  });
  return stackBlocks(
    texts.map((text, index) =>
      Object.freeze({
        ...createDeterministicUnpositionedBlock({
          key: `block-${index}`,
          text,
          options,
        }),
        textNodeKeys: Object.freeze([`text-${index}`]),
        textNodeRanges: Object.freeze([{ start: 0, end: text.length }]),
      }),
    ),
    options,
  );
}

function collapsed(blockKey: string, offset: number): VisualSelection {
  const point = { blockKey, offset };
  return { anchor: point, focus: point, collapsed: true };
}

describe("Canvas formal-layout navigation", () => {
  it("resolves Home/End against the current inner visual line and preserves a Shift anchor", () => {
    const fixture = inlineContextLayout("LabcdefghR", [
      { key: "owner", start: 1, end: 9, width: 32 },
    ]);
    try {
      const selection = collapsed("context-block", 6);
      expect(
        navigateVisualSelectionToLineBoundary(
          fixture.layout,
          selection,
          "start",
          false,
        )?.focus,
      ).toEqual({
        blockKey: "context-block",
        offset: 5,
        formattingContext: { key: "owner" },
      });
      expect(
        navigateVisualSelectionToLineBoundary(
          fixture.layout,
          selection,
          "end",
          false,
        )?.focus,
      ).toEqual({
        blockKey: "context-block",
        offset: 9,
        formattingContext: { key: "owner" },
      });
      const extended = navigateVisualSelectionToLineBoundary(
        fixture.layout,
        selection,
        "end",
        true,
      );
      expect(extended?.anchor).toEqual(selection.anchor);
      expect(extended?.focus).toEqual({
        blockKey: "context-block",
        offset: 9,
        formattingContext: { key: "owner" },
      });
    } finally {
      fixture.dispose();
    }
  });
  it("moves between real internal rows of one indivisible inline formatting context", () => {
    const fixture = inlineContextLayout("LabcdefghR", [
      { key: "owner", start: 1, end: 9, width: 32 },
    ]);
    try {
      expect(fixture.layout.blocks[0]?.lines).toHaveLength(1);
      const down = navigateVisualSelection(
        fixture.layout,
        collapsed("context-block", 2),
        "down",
        false,
      );
      expect(down?.focus).toEqual({
        blockKey: "context-block",
        offset: 6,
        formattingContext: { key: "owner" },
      });
      const up = navigateVisualSelection(
        fixture.layout,
        collapsed("context-block", 6),
        "up",
        false,
      );
      expect(up?.focus).toEqual({
        blockKey: "context-block",
        offset: 2,
        formattingContext: { key: "owner" },
      });
    } finally {
      fixture.dispose();
    }
  });

  it("skips parallel contexts on the same baseline while retaining horizontal intent", () => {
    const fixture = inlineContextLayout("LabcdefghijklmnopR", [
      { key: "first", start: 1, end: 9, width: 32 },
      { key: "second", start: 9, end: 17, width: 32 },
    ]);
    try {
      const down = navigateVisualSelection(
        fixture.layout,
        collapsed("context-block", 10),
        "down",
        false,
      );
      expect(down?.focus).toEqual({
        blockKey: "context-block",
        offset: 14,
        formattingContext: { key: "second" },
      });
      const up = navigateVisualSelection(
        fixture.layout,
        collapsed("context-block", 14),
        "up",
        false,
      );
      expect(up?.focus).toEqual({
        blockKey: "context-block",
        offset: 10,
        formattingContext: { key: "second" },
      });
    } finally {
      fixture.dispose();
    }
  });
  it("stops horizontal movement on a shell edge that means a content edge", () => {
    const options = createDeterministicLayoutOptions({
      contentWidth: 1_000,
      padding: 0,
      lineHeight: 20,
      measureText,
    });
    const boundary = (
      start: number,
      end: number,
      edge: "before" | "after",
    ) => ({
      key: "owner",
      type: "element" as const,
      start,
      end,
      mapping: "node-boundary" as const,
      boundaryEdge: edge,
      sourceStart: 0,
      sourceEnd: 0,
    });
    const text = (key: string, start: number, end: number) => ({
      key,
      type: "text" as const,
      start,
      end,
      mapping: "identity" as const,
      sourceStart: 0,
      sourceEnd: end - start,
    });
    // `A[xy]B` without a content caret run: the `[`/`]` shell edges still
    // mean content-first/last (resolved later through Lexical topology).
    const layout = stackBlocks(
      [
        Object.freeze({
          ...createDeterministicUnpositionedBlock({
            key: "block-0",
            text: "A[xy]B",
            options,
          }),
          textNodeKeys: ["before", "value", "after"],
          textNodeRanges: [
            { start: 0, end: 1 },
            { start: 2, end: 4 },
            { start: 5, end: 6 },
          ],
          sourceRanges: [
            text("before", 0, 1),
            boundary(1, 2, "before"),
            text("value", 2, 4),
            boundary(4, 5, "after"),
            text("after", 5, 6),
          ],
          inlineDecorationCaretRuns: [
            {
              ownerKey: "owner",
              boundaryKey: "owner",
              partId: "open",
              start: 1,
              end: 2,
              caret: {
                start: "owner-before" as const,
                end: "content-first" as const,
              },
            },
            {
              ownerKey: "owner",
              boundaryKey: "owner",
              partId: "close",
              start: 4,
              end: 5,
              caret: {
                start: "content-last" as const,
                end: "owner-after" as const,
              },
            },
          ],
        }),
      ],
      options,
    );
    const left = navigateVisualSelection(
      layout,
      collapsed("block-0", 3),
      "left",
      false,
    );
    expect(left?.focus.offset).toBe(2);
    expect(left?.focusInlineCaret).toMatchObject({
      partId: "open",
      localOffset: 1,
      action: "content-first",
    });
    const right = navigateVisualSelection(
      layout,
      collapsed("block-0", 3),
      "right",
      false,
    );
    expect(right?.focus.offset).toBe(4);
    expect(right?.focusInlineCaret).toBeUndefined();
  });

  it("skips source-free boundary decorations instead of trapping the caret", () => {
    const options = createDeterministicLayoutOptions({
      contentWidth: 1_000,
      padding: 0,
      lineHeight: 20,
      measureText,
    });
    const layout = stackBlocks(
      [
        Object.freeze({
          ...createDeterministicUnpositionedBlock({
            key: "block-0",
            text: "A商品数量:[20]件后缀B",
            options,
          }),
          textNodeKeys: ["before", "value", "after"],
          textNodeRanges: [
            { start: 0, end: 1 },
            { start: 7, end: 9 },
            { start: 13, end: 14 },
          ],
          sourceRanges: [
            {
              key: "before",
              type: "text" as const,
              start: 0,
              end: 1,
              mapping: "identity" as const,

              sourceStart: 0,
              sourceEnd: 1,
            },
            {
              key: "owner",
              type: "element" as const,
              start: 1,
              end: 6,
              mapping: "node-boundary" as const,
              boundaryEdge: "before" as const,

              sourceStart: 0,
              sourceEnd: 0,
            },
            {
              key: "owner",
              type: "element" as const,
              start: 6,
              end: 7,
              mapping: "node-boundary" as const,
              boundaryEdge: "before" as const,

              sourceStart: 0,
              sourceEnd: 0,
            },
            {
              key: "value",
              type: "text" as const,
              start: 7,
              end: 9,
              sourceStart: 0,
              sourceEnd: 2,
              mapping: "identity" as const,
            },
            {
              key: "owner",
              type: "element" as const,
              start: 9,
              end: 10,
              mapping: "node-boundary" as const,
              boundaryEdge: "after" as const,

              sourceStart: 0,
              sourceEnd: 0,
            },
            {
              key: "owner",
              type: "element" as const,
              start: 10,
              end: 11,
              mapping: "node-boundary" as const,
              boundaryEdge: "after" as const,

              sourceStart: 0,
              sourceEnd: 0,
            },
            {
              key: "owner",
              type: "element" as const,
              start: 11,
              end: 13,
              mapping: "node-boundary" as const,
              boundaryEdge: "after" as const,

              sourceStart: 0,
              sourceEnd: 0,
            },
            {
              key: "after",
              type: "text" as const,
              start: 13,
              end: 14,
              mapping: "identity" as const,

              sourceStart: 0,
              sourceEnd: 1,
            },
          ],
        }),
      ],
      options,
    );

    expect(
      navigateVisualSelection(layout, collapsed("block-0", 1), "right", false)
        ?.focus,
    ).toEqual({ blockKey: "block-0", offset: 7 });
    expect(
      navigateVisualSelection(layout, collapsed("block-0", 7), "left", false)
        ?.focus,
    ).toEqual({ blockKey: "block-0", offset: 1 });
    expect(
      navigateVisualSelection(layout, collapsed("block-0", 9), "right", false)
        ?.focus,
    ).toEqual({ blockKey: "block-0", offset: 13 });
  });

  it("walks explicit read-only presentation grapheme stops without making them source", () => {
    const options = createDeterministicLayoutOptions({
      contentWidth: 1_000,
      padding: 0,
      lineHeight: 20,
      measureText,
    });
    const layout = stackBlocks(
      [
        Object.freeze({
          ...createDeterministicUnpositionedBlock({
            key: "block-0",
            text: "A商品数量:[20]件后缀B",
            options,
          }),
          textNodeKeys: ["before", "value", "after"],
          textNodeRanges: [
            { start: 0, end: 1 },
            { start: 7, end: 9 },
            { start: 13, end: 14 },
          ],
          sourceRanges: [
            {
              key: "before",
              type: "text" as const,
              start: 0,
              end: 1,
              mapping: "identity" as const,

              sourceStart: 0,
              sourceEnd: 1,
            },
            {
              key: "owner",
              type: "element" as const,
              start: 1,
              end: 6,
              mapping: "node-boundary" as const,
              boundaryEdge: "before" as const,

              sourceStart: 0,
              sourceEnd: 0,
            },
            {
              key: "owner",
              type: "element" as const,
              start: 6,
              end: 7,
              mapping: "node-boundary" as const,
              boundaryEdge: "before" as const,

              sourceStart: 0,
              sourceEnd: 0,
            },
            {
              key: "value",
              type: "text" as const,
              start: 7,
              end: 9,
              mapping: "identity" as const,

              sourceStart: 0,
              sourceEnd: 2,
            },
            {
              key: "owner",
              type: "element" as const,
              start: 9,
              end: 10,
              mapping: "node-boundary" as const,
              boundaryEdge: "after" as const,

              sourceStart: 0,
              sourceEnd: 0,
            },
            {
              key: "owner",
              type: "element" as const,
              start: 10,
              end: 11,
              mapping: "node-boundary" as const,
              boundaryEdge: "after" as const,

              sourceStart: 0,
              sourceEnd: 0,
            },
            {
              key: "owner",
              type: "element" as const,
              start: 11,
              end: 13,
              mapping: "node-boundary" as const,
              boundaryEdge: "after" as const,

              sourceStart: 0,
              sourceEnd: 0,
            },
            {
              key: "after",
              type: "text" as const,
              start: 13,
              end: 14,
              mapping: "identity" as const,

              sourceStart: 0,
              sourceEnd: 1,
            },
          ],
          inlineContentCaretRuns: [
            { key: "owner", start: 7, end: 9, preference: "inside" as const },
          ],
          inlineDecorationCaretRuns: [
            {
              ownerKey: "owner",
              boundaryKey: "owner",
              partId: "prefix",
              start: 1,
              end: 6,
              caret: {
                start: "owner-before" as const,
                interior: "presentation-before" as const,
                end: "presentation-before" as const,
              },
            },
            {
              ownerKey: "owner",
              boundaryKey: "owner",
              partId: "tag-open",
              start: 6,
              end: 7,
              caret: {
                start: "presentation-before" as const,
                interior: "presentation-before" as const,
                end: "content-first" as const,
              },
            },
            {
              ownerKey: "owner",
              boundaryKey: "owner",
              partId: "tag-close",
              start: 9,
              end: 10,
              caret: {
                start: "content-last" as const,
                interior: "presentation-after" as const,
                end: "presentation-after" as const,
              },
            },
            {
              ownerKey: "owner",
              boundaryKey: "owner",
              partId: "unit",
              start: 10,
              end: 11,
              caret: {
                start: "presentation-after" as const,
                interior: "presentation-after" as const,
                end: "presentation-after" as const,
              },
            },
            {
              ownerKey: "owner",
              boundaryKey: "owner",
              partId: "suffix",
              start: 11,
              end: 13,
              caret: {
                start: "presentation-after" as const,
                interior: "presentation-after" as const,
                end: "owner-after" as const,
              },
            },
          ],
        }),
      ],
      options,
    );

    const leading = navigateVisualSelection(
      layout,
      collapsed("block-0", 1),
      "right",
      false,
    )!;
    expect(leading.focus).toEqual({
      blockKey: "block-0",
      offset: 2,
      presentationCaret: {
        ownerKey: "owner",
        boundaryKey: "owner",
        partId: "prefix",
        textLength: 5,
        localOffset: 1,
        affinity: "upstream",
        action: "presentation-before",
      },
    });
    const trailing = navigateVisualSelection(
      layout,
      collapsed("block-0", 9),
      "right",
      false,
    )!;
    expect(trailing.focus).toEqual({
      blockKey: "block-0",
      offset: 10,
      presentationCaret: {
        ownerKey: "owner",
        boundaryKey: "owner",
        partId: "tag-close",
        textLength: 1,
        localOffset: 1,
        affinity: "upstream",
        action: "presentation-after",
      },
    });
    // Deletion intentionally ignores the presentation-only stops.
    expect(
      deletionRangeForVisualSelection(
        layout,
        collapsed("block-0", 9),
        "forward",
        "character",
      ),
    ).toEqual({
      anchor: { blockKey: "block-0", offset: 9 },
      focus: { blockKey: "block-0", offset: 13 },
    });
  });

  it("evaluates caret eligibility against the exact affinity instead of borrowing the other side of a seam", () => {
    const options = createDeterministicLayoutOptions({
      contentWidth: 1_000,
      padding: 0,
      lineHeight: 20,
      measureText,
    });
    const base = createDeterministicUnpositionedBlock({
      key: "block-0",
      text: "ab",
      options,
    });
    const paragraph = {
      paragraphText: base.paragraph!.paragraphText,
      visualCaretNeighbor(
        offset: number,
        affinity: "upstream" | "downstream",
        direction: "left" | "right",
      ) {
        if (direction !== "left") return null;
        if (offset === 2 && affinity === "upstream") {
          return { sourceOffset: 1, affinity: "downstream" as const };
        }
        if (offset === 1 && affinity === "downstream") {
          return { sourceOffset: 1, affinity: "upstream" as const };
        }
        return null;
      },
    } as NonNullable<typeof base.paragraph>;
    const layout = stackBlocks(
      [
        Object.freeze({
          ...base,
          paragraph,
          sourceRanges: [
            {
              key: "owner",
              type: "element" as const,
              start: 0,
              end: 1,
              mapping: "node-boundary" as const,
              boundaryEdge: "before" as const,

              sourceStart: 0,
              sourceEnd: 0,
            },
            {
              key: "owner",
              type: "element" as const,
              start: 1,
              end: 2,
              mapping: "node-boundary" as const,
              boundaryEdge: "before" as const,

              sourceStart: 0,
              sourceEnd: 0,
            },
          ],
          inlineDecorationCaretRuns: [
            {
              ownerKey: "owner",
              boundaryKey: "owner",
              partId: "left",
              start: 0,
              end: 1,
              caret: {
                start: "owner-before" as const,
                interior: "presentation-before" as const,
                end: "presentation-before" as const,
              },
            },
            {
              ownerKey: "owner",
              boundaryKey: "owner",
              partId: "right",
              start: 1,
              end: 2,
              caret: {
                start: "preserve" as const,
                interior: "preserve" as const,
                end: "owner-after" as const,
              },
            },
          ],
        }),
      ],
      options,
    );

    const moved = navigateVisualSelection(
      layout,
      collapsed("block-0", 2),
      "left",
      false,
      "upstream",
    );
    expect(moved?.focusAffinity).toBe("upstream");
    expect(moved?.focus).toMatchObject({
      blockKey: "block-0",
      offset: 1,
      presentationCaret: {
        partId: "left",
        localOffset: 1,
        affinity: "upstream",
        action: "presentation-before",
      },
    });
  });

  it("allows a physical soft-wrap transition whose offset stays the same but affinity changes", () => {
    const options = createDeterministicLayoutOptions({
      contentWidth: 1_000,
      padding: 0,
      lineHeight: 20,
      measureText,
    });
    const base = createDeterministicUnpositionedBlock({
      key: "block-0",
      text: "ab",
      options,
    });
    const paragraph = {
      paragraphText: base.paragraph!.paragraphText,
      visualCaretNeighbor(
        offset: number,
        affinity: "upstream" | "downstream",
        direction: "left" | "right",
      ) {
        return direction === "right" &&
          offset === 1 &&
          affinity === "downstream"
          ? { sourceOffset: 1, affinity: "upstream" as const }
          : null;
      },
    } as NonNullable<typeof base.paragraph>;
    const layout = stackBlocks(
      [
        Object.freeze({
          ...base,
          paragraph,
          textNodeKeys: ["value"],
          textNodeRanges: [{ start: 0, end: 2 }],
          sourceRanges: [
            {
              key: "value",
              type: "text" as const,
              start: 0,
              end: 2,
              mapping: "identity" as const,

              sourceStart: 0,
              sourceEnd: 2,
            },
          ],
        }),
      ],
      options,
    );

    expect(
      navigateVisualSelection(
        layout,
        collapsed("block-0", 1),
        "right",
        false,
        "downstream",
      ),
    ).toMatchObject({
      focus: { blockKey: "block-0", offset: 1 },
      focusAffinity: "upstream",
    });
  });

  it("moves vertically through soft lines, hard lines, and blocks with Shift", () => {
    const layout = layoutFor(["abcdefghijk\nlm", "QR"]);
    const initial = collapsed("block-0", 2);

    const first = navigateVisualSelection(layout, initial, "down", true)!;
    expect(first.focus).toEqual({ blockKey: "block-0", offset: 11 });
    expect(first.anchor).toEqual(initial.anchor);

    const second = navigateVisualSelection(
      layout,
      { ...first, collapsed: false },
      "down",
      true,
      first.focusAffinity,
      first.preferredX,
    )!;
    expect(second.focus).toEqual({ blockKey: "block-0", offset: 14 });
    expect(second.anchor).toEqual(initial.anchor);

    const third = navigateVisualSelection(
      layout,
      { ...second, collapsed: false },
      "down",
      true,
      second.focusAffinity,
      second.preferredX,
    )!;
    expect(third.focus).toEqual({ blockKey: "block-1", offset: 2 });
    expect(third.anchor).toEqual(initial.anchor);
  });

  it("honors soft-wrap affinity and never splits a grapheme", () => {
    const wrapped = layoutFor(["abcdefghijk"]);
    const seam = navigateVisualSelection(
      wrapped,
      collapsed("block-0", 9),
      "right",
      false,
    )!;
    expect(seam.focus).toEqual({ blockKey: "block-0", offset: 10 });
    expect(seam.focusAffinity).toBe("upstream");
    const nextLineStart = navigateVisualSelection(
      wrapped,
      collapsed("block-0", 10),
      "right",
      false,
      seam.focusAffinity,
    )!;
    expect(nextLineStart.focus.offset).toBe(10);
    expect(nextLineStart.focusAffinity).toBe("downstream");
    const afterSeam = navigateVisualSelection(
      wrapped,
      collapsed("block-0", 10),
      "right",
      false,
      nextLineStart.focusAffinity,
    )!;
    expect(afterSeam.focus.offset).toBe(11);

    const family = "👨‍👩‍👧‍👦";
    const graphemeLayout = layoutFor([`A${family}B`], 1_000);
    const afterFamily = navigateVisualSelection(
      graphemeLayout,
      collapsed("block-0", 1),
      "right",
      false,
    )!;
    expect(afterFamily.focus.offset).toBe(1 + family.length);
    const deletion = deletionRangeForVisualSelection(
      graphemeLayout,
      collapsed("block-0", 1 + family.length),
      "backward",
      "character",
    )!;
    expect(deletion).toEqual({
      anchor: { blockKey: "block-0", offset: 1 },
      focus: { blockKey: "block-0", offset: 1 + family.length },
    });

    const combining = layoutFor(["Ae\u0301B"], 1_000);
    expect(
      deletionRangeForVisualSelection(
        combining,
        collapsed("block-0", 3),
        "backward",
        "character",
      ),
    ).toEqual({
      anchor: { blockKey: "block-0", offset: 1 },
      focus: { blockKey: "block-0", offset: 3 },
    });
  });

  it("uses physical caret adjacency for Hebrew and Arabic RTL paragraphs", () => {
    const rtl = layoutFor(["אבגד", "مرحبا"], 1_000, "he", "rtl");
    expect(
      navigateVisualSelection(rtl, collapsed("block-0", 2), "left", false)
        ?.focus,
    ).toEqual({ blockKey: "block-0", offset: 3 });
    expect(
      navigateVisualSelection(rtl, collapsed("block-0", 2), "right", false)
        ?.focus,
    ).toEqual({ blockKey: "block-0", offset: 1 });
    expect(
      navigateVisualSelection(rtl, collapsed("block-1", 2), "left", false)
        ?.focus,
    ).toEqual({ blockKey: "block-1", offset: 3 });

    const range: VisualSelection = {
      anchor: { blockKey: "block-0", offset: 1 },
      focus: { blockKey: "block-0", offset: 3 },
      collapsed: false,
    };
    const left = navigateVisualSelection(rtl, range, "left", false)!;
    const right = navigateVisualSelection(rtl, range, "right", false)!;
    expect(left.focus).toEqual({ blockKey: "block-0", offset: 3 });
    expect(left.focusAffinity).toBe("upstream");
    expect(right.focus).toEqual({ blockKey: "block-0", offset: 1 });
    expect(right.focusAffinity).toBe("downstream");
  });

  it("navigates from an ellipsis-hidden legal offset via its canonical visible stop", () => {
    const base = layoutFor(["abcdef"], 1_000);
    const block = base.blocks[0]!;
    const paragraph = block.paragraph!;
    const canonicalParagraph = new Proxy(paragraph, {
      get(target, property) {
        if (property === "visualCaretNeighbor") {
          return (
            sourceOffset: number,
            _affinity: "upstream" | "downstream",
            direction: "left" | "right",
          ) =>
            sourceOffset === 6 && direction === "left"
              ? {
                  sourceOffset: 1,
                  paragraphOffset: 1,
                  affinity: "upstream" as const,
                }
              : null;
        }
        const value = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const truncated = Object.freeze({
      ...base,
      blocks: Object.freeze([
        Object.freeze({ ...block, paragraph: canonicalParagraph }),
      ]),
    });

    expect(
      navigateVisualSelection(
        truncated,
        collapsed("block-0", 6),
        "left",
        false,
        "upstream",
      )?.focus,
    ).toEqual({ blockKey: "block-0", offset: 1 });
    expect(
      navigateVisualSelection(
        truncated,
        collapsed("block-0", 6),
        "right",
        false,
        "upstream",
      )?.focus,
    ).toEqual({ blockKey: "block-0", offset: 6 });
  });

  it("does not canonicalize an illegal non-grapheme caret offset", () => {
    const layout = layoutFor(["A😀B"], 1_000);
    expect(() =>
      navigateVisualSelection(layout, collapsed("block-0", 2), "left", false),
    ).toThrow(RangeError);
  });

  it("derives word and cross-block character deletion ranges", () => {
    const words = layoutFor(["one two"]);
    expect(
      deletionRangeForVisualSelection(
        words,
        collapsed("block-0", 7),
        "backward",
        "word",
      ),
    ).toEqual({
      anchor: { blockKey: "block-0", offset: 4 },
      focus: { blockKey: "block-0", offset: 7 },
    });

    const blocks = layoutFor(["AB", "CD"]);
    expect(
      deletionRangeForVisualSelection(
        blocks,
        collapsed("block-1", 0),
        "backward",
        "character",
      ),
    ).toEqual({
      anchor: { blockKey: "block-0", offset: 2 },
      focus: { blockKey: "block-1", offset: 0 },
    });

    const cjk = layoutFor(["你好世界"], 1_000, "zh-CN");
    expect(
      deletionRangeForVisualSelection(
        cjk,
        collapsed("block-0", 4),
        "backward",
        "word",
      ),
    ).toEqual({
      anchor: { blockKey: "block-0", offset: 2 },
      focus: { blockKey: "block-0", offset: 4 },
    });
  });
});

function inlineContextLayout(
  text: string,
  runs: readonly BlockInlineFormattingRun[],
) {
  const options = createDeterministicLayoutOptions({
    contentWidth: 200,
    unitWidth: 8,
    lineHeight: 20,
  });
  const built = layoutBlockParagraph(
    "context-block",
    text,
    [],
    [],
    options,
    200,
    undefined,
    true,
    runs,
  );
  const block: UnpositionedBlock = {
    key: "context-block",
    type: "paragraph",
    text,
    paragraph: built.paragraph,
    paragraphResource: built.resource,
    box: createBlockBoxGeometry(
      resolveCanvasBlockBoxStyle(),
      200,
      built.paragraph.flowHeight,
    ),
    textNodeKeys: ["value"],
    textNodeRanges: [{ start: 0, end: text.length }],
    sourceRanges: [
      {
        key: "value",
        type: "text",
        start: 0,
        end: text.length,
        sourceStart: 0,
        sourceEnd: text.length,
        mapping: "identity" as const,
      },
    ],
    inlineFormattingRuns: runs,
  };
  return {
    layout: stackBlocks([block], options),
    dispose: () => options.graphicsProvider.dispose(),
  };
}
