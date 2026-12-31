import { describe, expect, it } from "vitest";

import type {
  DirectedTextRect,
  ParagraphArtifact,
  ParagraphHit,
  ParagraphInput,
  ParagraphLineFragment,
  ParagraphPlaceholderRect,
  ParagraphRange,
  RasterSurface,
  VisualCaretDirection,
} from "../graphics/types.js";
import {
  createParagraphIntrinsicLayout,
  type ParagraphIntrinsicProvider,
} from "./paragraph-intrinsic-layout.js";

const baseStyle = Object.freeze({
  fontFamilies: Object.freeze(["Body"]),
  fontSize: 16,
});

describe("paragraph intrinsic layout", () => {
  it("partitions natural flow by line origins while retaining overlapping native metrics", () => {
    const fixture = createFixture(undefined, 0.4);
    const layout = createParagraphIntrinsicLayout(fixture.provider, {
      id: "body:paragraph-1",
      sourceText: "abIMAGEcd",
      inlineSize: 100,
      baseStyle,
      placeholders: [
        {
          id: "image-1",
          sourceKey: "image-node",
          start: 2,
          end: 7,
          width: 20,
          height: 16,
        },
      ],
    });

    expect(layout.lines.map(({ rect }) => [rect.y, rect.height])).toEqual([
      [0, 20.4],
      [20, 20.4],
    ]);
    expect(layout.flowLines.map(({ rect }) => [rect.y, rect.height])).toEqual([
      [0, 20],
      [20, 20],
    ]);
    expect(layout.flowHeight).toBe(40);
  });

  it("rejects non-increasing natural line origins at the provider boundary", () => {
    const fixture = createFixture(undefined, 0, 0);
    expect(() =>
      createParagraphIntrinsicLayout(fixture.provider, {
        id: "body:paragraph-1",
        sourceText: "abIMAGEcd",
        inlineSize: 100,
        baseStyle,
        placeholders: [
          {
            id: "image-1",
            sourceKey: "image-node",
            start: 2,
            end: 7,
            width: 20,
            height: 16,
          },
        ],
      }),
    ).toThrow(/flow line origins must strictly increase/i);
  });

  it("retains conservative text-shadow paint overflow outside layout geometry", () => {
    const fixture = createFixture();
    const shadowStyle = Object.freeze({
      ...baseStyle,
      shadows: Object.freeze([
        Object.freeze({
          color: Object.freeze({
            red: 0,
            green: 0,
            blue: 0,
            alpha: 0.5,
          }),
          offsetX: 5,
          offsetY: 12,
          blurRadius: 4,
        }),
      ]),
    });
    const layout = createParagraphIntrinsicLayout(fixture.provider, {
      id: "body:paragraph-1",
      sourceText: "abc",
      inlineSize: 100,
      baseStyle,
      textRuns: [
        {
          sourceKey: "shadowed",
          start: 0,
          end: 3,
          style: shadowStyle,
        },
      ],
    });

    expect(layout.paintBounds).toEqual({
      x: -8,
      y: -1,
      width: 126,
      height: 66,
    });
  });

  it("normalizes atom source spans and exposes block-local paragraph geometry", () => {
    const fixture = createFixture();
    const layout = createParagraphIntrinsicLayout(fixture.provider, {
      id: "body:paragraph-1",
      sourceText: "abIMAGEcd",
      inlineSize: 100,
      baseStyle,
      textRuns: [
        { sourceKey: "text-a", start: 0, end: 2, style: baseStyle },
        { sourceKey: "text-b", start: 7, end: 9, style: baseStyle },
      ],
      placeholders: [
        {
          id: "image-1",
          sourceKey: "image-node",
          start: 2,
          end: 7,
          width: 20,
          height: 16,
        },
      ],
    });

    expect(fixture.input).toMatchObject({
      id: "body:paragraph-1",
      text: "ab\uFFFCcd",
      width: 100,
      runs: [
        { start: 0, end: 2 },
        { start: 3, end: 5 },
      ],
      placeholders: [
        {
          id: "image-1",
          offset: 2,
          width: 20,
          height: 16,
        },
      ],
    });
    expect(layout.offsetMap.sourceToParagraph(2)).toBe(2);
    expect(layout.offsetMap.sourceToParagraph(4, "floor")).toBe(2);
    expect(layout.offsetMap.sourceToParagraph(4, "ceil")).toBe(3);
    expect(() => layout.offsetMap.sourceToParagraph(4)).toThrow(
      /inside placeholder/i,
    );
    expect(layout.offsetMap.paragraphToSource(3)).toBe(7);
    expect(layout.lines).toEqual([
      expect.objectContaining({
        lineIndex: 0,
        paragraphStart: 0,
        paragraphEnd: 3,
        sourceStart: 0,
        sourceEnd: 7,
        rect: { x: 0, y: 0, width: 40, height: 20 },
      }),
      expect.objectContaining({
        lineIndex: 1,
        paragraphStart: 3,
        paragraphEnd: 5,
        sourceStart: 7,
        sourceEnd: 9,
        rect: { x: 0, y: 20, width: 20, height: 20 },
      }),
    ]);
    expect(layout.textRuns).toEqual([
      expect.objectContaining({
        sourceKey: "text-a",
        start: 0,
        end: 2,
        paragraphStart: 0,
        paragraphEnd: 2,
        rects: [
          {
            x: 0,
            y: 0,
            width: 20,
            height: 20,
            direction: "ltr",
          },
        ],
      }),
      expect.objectContaining({
        sourceKey: "text-b",
        start: 7,
        end: 9,
        paragraphStart: 3,
        paragraphEnd: 5,
        rects: [
          {
            x: 0,
            y: 20,
            width: 20,
            height: 20,
            direction: "ltr",
          },
        ],
      }),
    ]);
    expect(layout.placeholders).toEqual([
      expect.objectContaining({
        id: "image-1",
        sourceKey: "image-node",
        start: 2,
        end: 7,
        paragraphOffset: 2,
        rect: {
          x: 20,
          y: 2,
          width: 20,
          height: 16,
          direction: "ltr",
        },
      }),
    ]);
    expect("advances" in layout.lines[0]!).toBe(false);
  });

  it("maps hit, selection, and affinity-aware caret geometry without advances", () => {
    const fixture = createFixture();
    const layout = createParagraphIntrinsicLayout(fixture.provider, {
      id: "body:paragraph-1",
      sourceText: "abIMAGEcd",
      inlineSize: 100,
      baseStyle,
      placeholders: [
        {
          id: "image-1",
          sourceKey: "image-node",
          start: 2,
          end: 7,
          width: 20,
          height: 16,
        },
      ],
    });

    fixture.paragraph.nextHit = Object.freeze({
      offset: 3,
      affinity: "downstream",
    });
    expect(layout.hitTest(4, 24)).toEqual({
      sourceOffset: 7,
      paragraphOffset: 3,
      affinity: "downstream",
    });

    expect(layout.selectionRects({ start: 1, end: 8 })).toEqual({
      sourceRange: { start: 1, end: 8 },
      paragraphRange: { start: 1, end: 4 },
      rects: [
        {
          x: 10,
          y: 0,
          width: 30,
          height: 20,
          direction: "ltr",
        },
        {
          x: 0,
          y: 20,
          width: 10,
          height: 20,
          direction: "ltr",
        },
      ],
    });
    expect(layout.selectionRects({ start: 4, end: 4 })).toEqual({
      sourceRange: { start: 2, end: 7 },
      paragraphRange: { start: 2, end: 3 },
      rects: [
        {
          x: 20,
          y: 2,
          width: 20,
          height: 16,
          direction: "ltr",
        },
      ],
    });

    expect(layout.caretRect(4, "upstream")).toEqual({
      sourceOffset: 2,
      paragraphOffset: 2,
      affinity: "upstream",
      lineIndex: 0,
      direction: "ltr",
      rect: { x: 20, y: 0, width: 0, height: 20 },
    });
    expect(layout.caretRect(4, "downstream")).toEqual({
      sourceOffset: 7,
      paragraphOffset: 3,
      affinity: "downstream",
      lineIndex: 1,
      direction: "ltr",
      rect: { x: 0, y: 20, width: 0, height: 20 },
    });

    fixture.paragraph.nextVisualNeighbor = Object.freeze({
      offset: 2,
      affinity: "upstream",
    });
    expect(layout.visualCaretNeighbor(4, "downstream", "left")).toEqual({
      sourceOffset: 2,
      paragraphOffset: 2,
      affinity: "upstream",
    });
    expect(fixture.paragraph.lastVisualRequest).toEqual({
      offset: 3,
      affinity: "downstream",
      direction: "left",
    });
    fixture.paragraph.nextVisualNeighbor = null;
    expect(layout.visualCaretNeighbor(7, "downstream", "right")).toBeNull();
  });

  it("owns paragraph disposal and rejects inconsistent backend identity", () => {
    const fixture = createFixture();
    const layout = createParagraphIntrinsicLayout(fixture.provider, {
      id: "body:paragraph-1",
      sourceText: "abc",
      inlineSize: 100,
      baseStyle,
    });
    layout.dispose();
    layout.dispose();
    expect(fixture.paragraph.disposeCalls).toBe(1);
    expect(layout.disposed).toBe(true);
    expect(() => layout.hitTest(0, 0)).toThrow(/disposed/i);

    const invalid = createFixture("wrong");
    expect(() =>
      createParagraphIntrinsicLayout(invalid.provider, {
        id: "body:paragraph-1",
        sourceText: "abc",
        inlineSize: 100,
        baseStyle,
      }),
    ).toThrow(/identity/i);
    expect(invalid.paragraph.disposeCalls).toBe(1);
  });

  it("normalizes TextNode style splits to extended grapheme boundaries", () => {
    const fixture = createFixture();
    const boldStyle = Object.freeze({ ...baseStyle, fontWeight: 700 });
    const italicStyle = Object.freeze({
      ...baseStyle,
      fontSlant: "italic" as const,
    });
    const layout = createParagraphIntrinsicLayout(fixture.provider, {
      id: "body:paragraph-1",
      sourceText: "e\u0301x",
      inlineSize: 100,
      baseStyle,
      textRuns: [
        { sourceKey: "base", start: 0, end: 1, style: boldStyle },
        { sourceKey: "mark", start: 1, end: 2, style: italicStyle },
        { sourceKey: "tail", start: 2, end: 3, style: baseStyle },
      ],
    });

    expect(fixture.input?.runs).toEqual([
      { start: 0, end: 2, style: boldStyle },
      { start: 2, end: 3, style: baseStyle },
    ]);
    expect(layout.textRuns).toHaveLength(3);
  });
});

function createFixture(
  paragraphIdOverride?: string,
  lineOverlap = 0,
  secondLineY = 20,
): {
  readonly provider: ParagraphIntrinsicProvider;
  readonly paragraph: FakeParagraphArtifact;
  readonly input: ParagraphInput | null;
} {
  const paragraph = new FakeParagraphArtifact();
  let input: ParagraphInput | null = null;
  const provider: ParagraphIntrinsicProvider = {
    fontRevision: 3,
    createParagraph(nextInput: ParagraphInput): ParagraphArtifact {
      input = nextInput;
      paragraph.id = paragraphIdOverride ?? nextInput.id;
      paragraph.text = nextInput.text;
      paragraph.fontRevision = 3;
      paragraph.lines =
        nextInput.text === "ab\uFFFCcd"
          ? Object.freeze([
              line(0, 0, 3, 0, 40, 20 + lineOverlap),
              line(1, 3, 5, secondLineY, 20, 20 + lineOverlap),
            ])
          : Object.freeze([line(0, 0, nextInput.text.length, 0, 30)]);
      return paragraph;
    },
  };
  return {
    provider,
    paragraph,
    get input() {
      return input;
    },
  };
}

class FakeParagraphArtifact implements ParagraphArtifact {
  id = "";
  text = "";
  width = 100;
  height = 40;
  readonly intrinsicWidths = Object.freeze({ min: 0, max: 100 });
  fontRevision = 3;
  lines: readonly ParagraphLineFragment[] = Object.freeze([]);
  unresolvedCodepoints: readonly number[] = Object.freeze([]);
  lineMetricResolution = Object.freeze({ mode: "natural" as const });
  disposed = false;
  disposeCalls = 0;
  nextHit: ParagraphHit = Object.freeze({
    offset: 0,
    affinity: "downstream",
  });
  nextVisualNeighbor: ParagraphHit | null = null;
  lastVisualRequest: Readonly<{
    offset: number;
    affinity: ParagraphHit["affinity"];
    direction: VisualCaretDirection;
  }> | null = null;

  hitTest(): ParagraphHit {
    return this.nextHit;
  }

  visualCaretNeighbor(
    offset: number,
    affinity: ParagraphHit["affinity"],
    direction: VisualCaretDirection,
  ): ParagraphHit | null {
    this.lastVisualRequest = Object.freeze({ offset, affinity, direction });
    return this.nextVisualNeighbor;
  }

  rangeRects(range: ParagraphRange): readonly DirectedTextRect[] {
    const key = `${range.start}:${range.end}`;
    const rects: Readonly<Record<string, readonly DirectedTextRect[]>> = {
      "0:2": [rect(0, 0, 20, 20)],
      "1:2": [rect(10, 0, 10, 20)],
      "2:3": [rect(20, 2, 20, 16)],
      "3:4": [rect(0, 20, 10, 20)],
      "3:5": [rect(0, 20, 20, 20)],
      "1:4": [rect(10, 0, 30, 20), rect(0, 20, 10, 20)],
    };
    return Object.freeze([...(rects[key] ?? [])]);
  }

  sourceLineRects(range: ParagraphRange): readonly DirectedTextRect[] {
    return this.rangeRects(range);
  }

  placeholderRects(): readonly ParagraphPlaceholderRect[] {
    if (!this.text.includes("\uFFFC")) {
      return Object.freeze([]);
    }
    return Object.freeze([
      Object.freeze({
        id: "image-1",
        offset: 2,
        ...rect(20, 2, 20, 16),
      }),
    ]);
  }

  paint(_surface: RasterSurface, _x: number, _y: number): void {}

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.disposeCalls += 1;
  }

  [Symbol.dispose](): void {
    this.dispose();
  }
}

function line(
  lineIndex: number,
  startOffset: number,
  endOffset: number,
  y: number,
  width: number,
  height = 20,
): ParagraphLineFragment {
  return Object.freeze({
    paragraphId: "body:paragraph-1",
    fontRevision: 3,
    lineIndex,
    startOffset,
    endOffset,
    endExcludingWhitespace: endOffset,
    endIncludingNewline: endOffset,
    hardBreak: false,
    x: 0,
    y,
    width,
    height,
    ascent: 15,
    descent: 5,
    baseline: y + 15,
  });
}

function rect(
  x: number,
  y: number,
  width: number,
  height: number,
): DirectedTextRect {
  return Object.freeze({ x, y, width, height, direction: "ltr" });
}
