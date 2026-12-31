import { describe, expect, it } from "vitest";

import {
  createDeterministicCanvasAttachOptions,
  createDeterministicCanvasGraphicsProvider,
} from "../index.js";

describe("deterministic Canvas graphics testing backend", () => {
  it("produces line, hit, range and placeholder geometry without Canvas2D", () => {
    const provider = createDeterministicCanvasGraphicsProvider({
      unitWidth: 8,
    });
    const paragraph = provider.createParagraph({
      id: "test",
      text: "ab\uFFFCcd",
      width: 24,
      baseStyle: {
        fontFamilies: ["Soeditor Test"],
        fontSize: 16,
        heightMultiplier: 1.5,
      },
      placeholders: [
        {
          id: "atom",
          offset: 2,
          width: 16,
          height: 12,
        },
      ],
    });

    expect(paragraph.lines).toHaveLength(3);
    expect(
      paragraph.lines.map((line) => [line.startOffset, line.endOffset]),
    ).toEqual([
      [0, 2],
      [2, 4],
      [4, 5],
    ]);
    const [placeholder] = paragraph.placeholderRects();
    expect(placeholder).toMatchObject({
      id: "atom",
      offset: 2,
      x: 0,
      width: 16,
      height: 12,
    });
    expect(placeholder?.y).toBeCloseTo(30);
    expect(paragraph.hitTest(5, 3)).toEqual({
      offset: 1,
      affinity: "upstream",
    });
    const [firstRange, secondRange] = paragraph.rangeRects({
      start: 2,
      end: 5,
    });
    expect(firstRange).toMatchObject({ x: 0, width: 24 });
    expect(firstRange?.y).toBeCloseTo(24);
    expect(firstRange?.height).toBeCloseTo(24);
    expect(secondRange).toMatchObject({ x: 0, width: 8 });
    expect(secondRange?.y).toBeCloseTo(48);
    expect(secondRange?.height).toBeCloseTo(24);
    expect(paragraph.visualCaretNeighbor?.(2, "upstream", "right")).toEqual({
      offset: 2,
      affinity: "downstream",
    });
    expect(paragraph.visualCaretNeighbor?.(2, "downstream", "left")).toEqual({
      offset: 2,
      affinity: "upstream",
    });

    provider.dispose();
    expect(paragraph.disposed).toBe(true);
  });

  it("models RTL physical adjacency and wrapped-line transitions", () => {
    const provider = createDeterministicCanvasGraphicsProvider({
      unitWidth: 8,
    });
    const paragraph = provider.createParagraph({
      id: "rtl",
      text: "abcd",
      width: 16,
      baseStyle: {
        fontFamilies: ["Soeditor Test"],
        fontSize: 16,
      },
      paragraphStyle: { textDirection: "rtl" },
    });

    expect(paragraph.visualCaretNeighbor?.(0, "downstream", "left")).toEqual({
      offset: 1,
      affinity: "upstream",
    });
    expect(paragraph.visualCaretNeighbor?.(2, "upstream", "left")).toEqual({
      offset: 2,
      affinity: "downstream",
    });
    expect(
      paragraph.visualCaretNeighbor?.(0, "downstream", "right"),
    ).toBeNull();
    expect(paragraph.hitTest(2, 3)).toEqual({
      offset: 2,
      affinity: "upstream",
    });
    expect(paragraph.hitTest(14, 3)).toEqual({
      offset: 0,
      affinity: "downstream",
    });
    expect(paragraph.rangeRects({ start: 0, end: 1 })[0]).toMatchObject({
      x: 8,
      width: 8,
      direction: "rtl",
    });
    expect(paragraph.rangeRects({ start: 1, end: 2 })[0]).toMatchObject({
      x: 0,
      width: 8,
      direction: "rtl",
    });

    provider.dispose();
  });

  it("creates a complete required Canvas attach configuration", () => {
    const options = createDeterministicCanvasAttachOptions({
      unitWidth: 10,
      attach: { zoom: 1.25, background: "#fff" },
    });

    expect(options.graphicsProvider.disposed).toBe(false);
    expect(options.textStyle).toMatchObject({
      fontFamilies: ["Soeditor Test"],
      fontSize: 16,
      heightMultiplier: 1.5,
    });
    expect(options.zoom).toBe(1.25);
  });

  it("expands and cumulatively positions lines around a tall middle placeholder", () => {
    const provider = createDeterministicCanvasGraphicsProvider({
      unitWidth: 8,
    });
    const paragraph = provider.createParagraph({
      id: "tall-placeholder",
      text: "a\uFFFC\nb",
      width: 100,
      baseStyle: {
        fontFamilies: ["Soeditor Test"],
        fontSize: 16,
        heightMultiplier: 1.25,
      },
      placeholders: [
        {
          id: "image",
          offset: 1,
          width: 20,
          height: 32,
          alignment: "middle",
        },
      ],
    });

    expect(paragraph.lines).toEqual([
      expect.objectContaining({ y: 0, height: 32, baseline: 22 }),
      expect.objectContaining({ y: 32, height: 20, baseline: 48 }),
    ]);
    expect(paragraph.height).toBe(52);
    expect(paragraph.placeholderRects()).toEqual([
      expect.objectContaining({ id: "image", y: 0, height: 32 }),
    ]);

    provider.dispose();
  });
});
