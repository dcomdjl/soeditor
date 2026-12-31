import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { GraphicsDisposedError, TextIndexMap } from "@soeditor/render-kernel";
import type {
  ParagraphArtifact,
  ParagraphInput,
  TextStyleSpec,
} from "@soeditor/render-kernel";
import type { CanvasKit } from "canvaskit-wasm";
import {
  createFontRegistry,
  type CanvasKitFontRegistry,
} from "./font-registry.js";
import { loadCanvasKit } from "./runtime.js";
import {
  TEST_FONT_FAMILY,
  TEST_CJK_FONT_FAMILY,
  TEST_FONT_ID,
  loadDeterministicTestFont,
  loadDeterministicMixedTextFonts,
  resolveCanvasKitWasmPath,
} from "../testing.js";

const style: TextStyleSpec = { fontFamilies: [TEST_FONT_FAMILY], fontSize: 16 };
const breakAll: TextStyleSpec = { ...style, wordBreak: "break-all" };
let canvasKit: CanvasKit;
let registry: CanvasKitFontRegistry;
let sequence = 0;

function paragraph(
  text: string,
  options: Partial<ParagraphInput> = {},
): ParagraphArtifact {
  return registry.createParagraph({
    id: `word-break-${sequence++}`,
    text,
    width: 115,
    baseStyle: style,
    ...options,
  });
}

beforeAll(async () => {
  canvasKit = await loadCanvasKit(() => resolveCanvasKitWasmPath());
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
afterAll(() => {
  registry.dispose();
});

describe("real CanvasKit word-break projection", () => {
  it.each(["12345678", "abcdefgh"])(
    "fills the first line with %s without changing public text or offsets",
    (value) => {
      const text = `AAAAA ${value}`;
      const normal = paragraph(text);
      const wrapped = paragraph(text, {
        runs: [{ start: 6, end: text.length, style: breakAll }],
      });
      expect(normal.lines[0]!.endOffset).toBe(6);
      expect(wrapped.text).toBe(text);
      expect(wrapped.lines[0]!.endOffset).toBeGreaterThan(6);
      expect(wrapped.lines[0]!.endOffset).toBeLessThan(text.length);
      expect(wrapped.lines.at(-1)!.endOffset).toBe(text.length);
      expect(wrapped.rangeRects({ start: 6, end: text.length })).toHaveLength(
        2,
      );
      normal.dispose();
      wrapped.dispose();
    },
  );

  it.each([
    ["-12.345678", ["-12.", "345", "678"]],
    ["12,345678", ["12,", "345", "678"]],
  ] as const)(
    "keeps numeric separators on the preceding line for %s",
    (text, expected) => {
      const wrapped = paragraph(text, { width: 30, baseStyle: breakAll });
      expect(
        wrapped.lines.map((line) =>
          text.slice(line.startOffset, line.endOffset),
        ),
      ).toEqual(expected);
      wrapped.dispose();
    },
  );

  it("maps both affinities at a soft line boundary to the same source offset", () => {
    const wrapped = paragraph("AAAAA 12345678", {
      runs: [{ start: 6, end: 14, style: breakAll }],
    });
    const first = wrapped.lines[0]!;
    const second = wrapped.lines[1]!;
    const boundary = first.endOffset;
    expect(boundary).toBe(second.startOffset);
    expect(
      wrapped.hitTest(first.x + first.width + 5, first.y + first.height / 2),
    ).toEqual({ offset: boundary, affinity: "upstream" });
    expect(wrapped.hitTest(second.x, second.y + second.height / 2)).toEqual({
      offset: boundary,
      affinity: "downstream",
    });
    expect(wrapped.visualCaretNeighbor(boundary, "upstream", "right")).toEqual({
      offset: boundary,
      affinity: "downstream",
    });
    expect(wrapped.visualCaretNeighbor(boundary, "downstream", "left")).toEqual(
      { offset: boundary, affinity: "upstream" },
    );
    expect(
      wrapped.rangeRects({ start: boundary - 1, end: boundary }),
    ).toHaveLength(1);
    expect(
      wrapped.rangeRects({ start: boundary, end: boundary + 1 }),
    ).toHaveLength(1);
    wrapped.dispose();
  });

  it("retains native shaping width for unwrapped English ligatures", () => {
    const normal = paragraph("office", { width: 300 });
    const wrapped = paragraph("office", { width: 300, baseStyle: breakAll });
    expect(wrapped.lines[0]!.width).toBe(normal.lines[0]!.width);
    expect(wrapped.intrinsicWidths.max).toBeCloseTo(
      normal.intrinsicWidths.max,
      5,
    );
    expect(wrapped.rangeRects({ start: 1, end: 4 })).toEqual(
      normal.rangeRects({ start: 1, end: 4 }),
    );
    normal.dispose();
    wrapped.dispose();
  });

  it.each([
    "[-12.34] AB\nCD",
    "Ae\u0301B👨‍👩‍👧‍👦CD🇨🇳EF",
    "AB אבגד CD12345",
    "金额 AB12345 元",
  ])("keeps legal source geometry for %s", (text) => {
    const wrapped = paragraph(text, {
      width: 55,
      baseStyle: breakAll,
      unresolvedCodepointPolicy: "report",
    });
    const indexMap = new TextIndexMap(text);
    expect(wrapped.text).toBe(text);
    for (const line of wrapped.lines) {
      expect(indexMap.isGraphemeBoundary(line.startOffset)).toBe(true);
      expect(indexMap.isGraphemeBoundary(line.endOffset)).toBe(true);
      expect(indexMap.isGraphemeBoundary(line.endIncludingNewline)).toBe(true);
      for (let x = 0; x <= 55; x += 5) {
        expect(
          indexMap.isGraphemeBoundary(
            wrapped.hitTest(x, line.y + line.height / 2).offset,
          ),
        ).toBe(true);
      }
    }
    for (const offset of indexMap.graphemeBoundaries) {
      for (const affinity of ["upstream", "downstream"] as const) {
        for (const direction of ["left", "right"] as const) {
          const neighbor = wrapped.visualCaretNeighbor(
            offset,
            affinity,
            direction,
          );
          if (neighbor !== null)
            expect(indexMap.isGraphemeBoundary(neighbor.offset)).toBe(true);
        }
      }
    }
    if (text.includes("\n")) {
      const hardLine = wrapped.lines.find(
        (line) => line.endIncludingNewline > line.endOffset,
      )!;
      expect(hardLine.hardBreak).toBe(true);
      expect(hardLine.endIncludingNewline).toBe(text.indexOf("\n") + 1);
    }
    wrapped.dispose();
  });

  it("retains unwrapped source range geometry around combining and emoji graphemes", () => {
    const text = "1234 Ae\u0301B👨‍👩‍👧‍👦CD🇨🇳EF";
    const normal = paragraph(text, {
      width: 1000,
      unresolvedCodepointPolicy: "report",
    });
    const wrapped = paragraph(text, {
      width: 1000,
      baseStyle: breakAll,
      unresolvedCodepointPolicy: "report",
    });
    const boundaries = new TextIndexMap(text).graphemeBoundaries;
    for (let i = 0; i + 1 < boundaries.length; i += 1) {
      const range = { start: boundaries[i]!, end: boundaries[i + 1]! };
      expect(wrapped.rangeRects(range)).toEqual(normal.rangeRects(range));
    }
    normal.dispose();
    wrapped.dispose();
  });

  it("preserves placeholder ownership and geometry after projected offsets", () => {
    const text = "12345678\uFFFCABCDEF";
    const wrapped = paragraph(text, {
      width: 80,
      baseStyle: breakAll,
      placeholders: [
        {
          id: "atom",
          offset: 8,
          width: 20,
          height: 20,
          alignment: "baseline",
          baselineOffset: 15,
        },
      ],
    });
    expect(wrapped.placeholderRects()).toHaveLength(1);
    expect(wrapped.placeholderRects()[0]).toMatchObject({
      id: "atom",
      offset: 8,
      width: 20,
      height: 20,
    });
    expect(wrapped.lines.at(-1)!.endOffset).toBe(text.length);
    const atom = wrapped.placeholderRects()[0]!;
    expect(wrapped.hitTest(atom.x + 1, atom.y + atom.height / 2).offset).toBe(
      8,
    );
    expect(
      wrapped.hitTest(atom.x + atom.width - 1, atom.y + atom.height / 2).offset,
    ).toBe(9);
    wrapped.dispose();
  });

  it.each(["ab", "A", "e\u0301e\u0301", "12", "1"])(
    "fits %s at its advertised maximum intrinsic width",
    (value) => {
      const text = `P[${value}]uS`;
      const options = {
        runs: [{ start: 2, end: 2 + value.length, style: breakAll }],
      };
      const probe = paragraph(text, { ...options, width: 480 });
      const width = probe.intrinsicWidths.max;
      const fitted = paragraph(text, { ...options, width });
      expect(fitted.lines).toHaveLength(1);
      expect(fitted.lines[0]!.endOffset).toBe(text.length);
      probe.dispose();
      fitted.dispose();
    },
  );
  it.each([2, -1])(
    "preserves shaping and range geometry with letterSpacing=%s",
    (letterSpacing) => {
      for (const text of [
        "office",
        "AVATAR",
        "1234.567",
        "中AB😀CD e\u0301X",
      ]) {
        const options = {
          width: 1000,
          baseStyle: { ...style, letterSpacing, wordSpacing: 3 },
          unresolvedCodepointPolicy: "report" as const,
        };
        const normal = paragraph(text, options);
        const wrapped = paragraph(text, {
          ...options,
          baseStyle: { ...options.baseStyle, wordBreak: "break-all" },
        });
        expect(wrapped.lines[0]!.width).toBe(normal.lines[0]!.width);
        const boundaries = new TextIndexMap(text).graphemeBoundaries;
        for (let i = 0; i + 1 < boundaries.length; i += 1) {
          const range = { start: boundaries[i]!, end: boundaries[i + 1]! };
          expect(wrapped.rangeRects(range)).toEqual(normal.rangeRects(range));
        }
        normal.dispose();
        wrapped.dispose();
      }
    },
  );

  it.each([2, -1])(
    "keeps fallback font metrics and kerning with letterSpacing=%s",
    (letterSpacing) => {
      const text = "AVATAR office 中AB";
      const baseStyle = {
        ...style,
        fontFamilies: [TEST_CJK_FONT_FAMILY, TEST_FONT_FAMILY],
        letterSpacing,
      };
      const normal = paragraph(text, { width: 1000, baseStyle });
      const wrapped = paragraph(text, {
        width: 1000,
        baseStyle: { ...baseStyle, wordBreak: "break-all" },
      });
      expect(
        wrapped.lines.map(({ paragraphId: _id, ...line }) => line),
      ).toEqual(normal.lines.map(({ paragraphId: _id, ...line }) => line));
      for (let start = 0; start < text.length; start += 1) {
        expect(wrapped.rangeRects({ start, end: start + 1 })).toEqual(
          normal.rangeRects({ start, end: start + 1 }),
        );
      }
      normal.dispose();
      wrapped.dispose();
    },
  );
  it("preserves different letter spacing across styled run boundaries", () => {
    const text = "ABofficeCD";
    const runs = [
      {
        start: 2,
        end: 8,
        style: { ...style, fontSize: 20, letterSpacing: -1 },
      },
    ];
    const normal = paragraph(text, {
      width: 1000,
      baseStyle: { ...style, letterSpacing: 2 },
      runs,
    });
    const wrapped = paragraph(text, {
      width: 1000,
      baseStyle: { ...breakAll, letterSpacing: 2 },
      runs: runs.map((run) => ({
        ...run,
        style: { ...run.style, wordBreak: "break-all" },
      })),
    });
    expect(wrapped.lines[0]!.width).toBe(normal.lines[0]!.width);
    for (let start = 0; start < text.length; start += 1) {
      expect(wrapped.rangeRects({ start, end: start + 1 })).toEqual(
        normal.rangeRects({ start, end: start + 1 }),
      );
    }
    normal.dispose();
    wrapped.dispose();
  });

  it("keeps the full source cluster map when the final paragraph is ellipsized", () => {
    const text = "office ABCDEF 1234567890";
    const wrapped = paragraph(text, {
      width: 55,
      baseStyle: { ...breakAll, letterSpacing: -1 },
      paragraphStyle: { maxLines: 1, ellipsis: "…" },
    });
    expect(wrapped.text).toBe(text);
    expect(wrapped.lines).toHaveLength(1);
    expect(
      wrapped.visualCaretNeighbor(text.length, "upstream", "left")!.offset,
    ).toBeLessThan(text.length);
    wrapped.dispose();
  });

  it.each([0, -1])(
    "releases native paragraphs and temporary typefaces exactly once with spacing %s",
    (letterSpacing) => {
      const factory = canvasKit.ParagraphBuilder;
      const original = factory.MakeFromFontCollection.bind(factory);
      const deletes: ReturnType<typeof vi.spyOn>[] = [];
      const builderDeletes: ReturnType<typeof vi.spyOn>[] = [];
      const typefaceDeletes: ReturnType<typeof vi.spyOn>[] = [];
      const spy = vi
        .spyOn(factory, "MakeFromFontCollection")
        .mockImplementation((...args) => {
          const builder = original(...args);
          builderDeletes.push(vi.spyOn(builder, "delete"));
          const build = builder.build.bind(builder);
          builder.build = () => {
            const native = build();
            deletes.push(vi.spyOn(native, "delete"));
            const getShapedLines = native.getShapedLines.bind(native);
            native.getShapedLines = () => {
              const lines = getShapedLines();
              for (const line of lines)
                for (const run of line.runs) {
                  if (run.typeface !== null)
                    typefaceDeletes.push(vi.spyOn(run.typeface, "delete"));
                }
              return lines;
            };
            return native;
          };
          return builder;
        });
      try {
        const wrapped = paragraph("12345678", {
          baseStyle: { ...breakAll, letterSpacing },
        });
        wrapped.dispose();
        wrapped.dispose();
        expect(deletes).toHaveLength(letterSpacing === 0 ? 1 : 2);
        for (const dispose of [
          ...deletes,
          ...builderDeletes,
          ...typefaceDeletes,
        ])
          expect(dispose).toHaveBeenCalledTimes(1);
        if (letterSpacing !== 0)
          expect(typefaceDeletes.length).toBeGreaterThan(0);
        expect(() => wrapped.hitTest(0, 0)).toThrow(GraphicsDisposedError);
      } finally {
        spy.mockRestore();
      }
    },
  );
  it("releases the cluster probe and final builder when final construction fails", () => {
    const factory = canvasKit.ParagraphBuilder;
    const original = factory.MakeFromFontCollection.bind(factory);
    const builderDeletes: ReturnType<typeof vi.spyOn>[] = [];
    let probeDelete: ReturnType<typeof vi.spyOn> | undefined;
    const spy = vi
      .spyOn(factory, "MakeFromFontCollection")
      .mockImplementation((...args) => {
        const builder = original(...args);
        builderDeletes.push(vi.spyOn(builder, "delete"));
        const build = builder.build.bind(builder);
        builder.build =
          builderDeletes.length === 1
            ? () => {
                const native = build();
                probeDelete = vi.spyOn(native, "delete");
                return native;
              }
            : () => {
                throw new Error("test final construction failure");
              };
        return builder;
      });
    try {
      expect(() =>
        paragraph("office", { baseStyle: { ...breakAll, letterSpacing: -1 } }),
      ).toThrow("failed to build");
      expect(probeDelete).toHaveBeenCalledTimes(1);
      expect(builderDeletes).toHaveLength(2);
      for (const dispose of builderDeletes)
        expect(dispose).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
  });
});

describe("real CanvasKit browser ASCII line-break alignment", () => {
  // Lays out `text` at the width of its first `fit` characters, so the first
  // line ends at that offset only when the browser allows a break there.
  function wrapAfter(text: string, fit: number): string[] {
    const probe = paragraph(text.slice(0, fit), { width: 10_000 });
    const width = probe.intrinsicWidths.max + 0.25;
    probe.dispose();
    const wrapped = paragraph(text, { width });
    expect(wrapped.text).toBe(text);
    const lines = wrapped.lines.map((line) =>
      text.slice(line.startOffset, line.endOffset),
    );
    wrapped.dispose();
    return lines;
  }

  it.each([
    // UAX #14 allows `/|L`; browsers keep the slash pair together.
    ["AAAAA 10/L123", 9, ["AAAAA ", "10/L123"]],
    ["AAAAA a/b", 8, ["AAAAA ", "a/b"]],
    // Browsers break after `-` before an alphanumeric-led digit run only.
    ["AAAAA ABCD-1234", 11, ["AAAAA ABCD-", "1234"]],
    ["AAAAA -1234", 7, ["AAAAA ", "-1234"]],
    // Browsers break before `(` after punctuation, UAX #14 does not.
    ["AAAAA x,(y)", 8, ["AAAAA x,", "(y)"]],
    // Browsers break after every space, even before closing punctuation.
    ["AAAAA .50", 7, ["AAAAA ", ".50"]],
    ["AAAAA )b", 7, ["AAAAA ", ")b"]],
  ] as const)("wraps %j like browsers", (text, fit, expected) => {
    expect(wrapAfter(text, fit)).toEqual(expected);
  });
});
