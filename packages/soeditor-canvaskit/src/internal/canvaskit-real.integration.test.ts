import { readFile } from "node:fs/promises";
import type { Paragraph } from "canvaskit-wasm";
import { describe, expect, it, vi } from "vitest";

import { GraphicsDisposedError } from "@soeditor/render-kernel";
import { createFontRegistry } from "./font-registry.js";
import { CanvasKitRasterSurface } from "./raster-surface.js";
import { loadCanvasKit } from "./runtime.js";
import {
  TEST_FONT_FAMILY,
  TEST_FONT_ID,
  createSoftwareSurfaceCanvas,
  loadDeterministicTestFont,
  resolveCanvasKitWasmPath,
} from "../testing.js";

describe("real CanvasKit 0.42.0 integration", () => {
  it("keeps missing codepoints observable across repeated native layouts and policy changes", async () => {
    const canvasKit = await loadCanvasKit(resolveCanvasKitWasmPath);
    const registry = createFontRegistry(canvasKit, [
      {
        id: TEST_FONT_ID,
        family: TEST_FONT_FAMILY,
        bytes: await loadDeterministicTestFont(),
      },
    ]);
    try {
      const input = {
        id: "missing",
        text: "A中𠮷",
        width: 300,
        baseStyle: { fontFamilies: [TEST_FONT_FAMILY], fontSize: 16 },
      };
      for (let attempt = 0; attempt < 2; attempt++) {
        expect(() => registry.createParagraph(input)).toThrow(/U\+4E2D/);
        const reported = registry.createParagraph({
          ...input,
          unresolvedCodepointPolicy: "report",
        });
        expect(new Set(reported.unresolvedCodepoints)).toEqual(
          new Set([0x4e2d, 0x20bb7]),
        );
        reported.dispose();
      }
      expect(registry.revision).toBe(1);
    } finally {
      registry.dispose();
    }
  });

  it("uses appended same-style subsets for new and previously missing text, retaining existing paragraphs", async () => {
    const canvasKit = await loadCanvasKit(resolveCanvasKitWasmPath);
    const latin = {
      id: TEST_FONT_ID,
      family: TEST_FONT_FAMILY,
      bytes: await loadDeterministicTestFont(),
    };
    const extra = {
      id: "latin-ext",
      family: TEST_FONT_FAMILY,
      bytes: await readFile(
        new URL(
          import.meta
            .resolve("@fontsource/roboto/files/roboto-latin-ext-400-normal.woff2"),
        ),
      ),
    };
    const registry = createFontRegistry(canvasKit, [latin]);
    const reference = createFontRegistry(canvasKit, [
      latin,
      { ...extra, family: "Extra" },
    ]);
    const input = {
      id: "subset",
      text: "AĐŽ",
      width: 300,
      baseStyle: { fontFamilies: [TEST_FONT_FAMILY], fontSize: 16 },
    };
    try {
      const old = registry.createParagraph({ ...input, text: "A" });
      expect(() => registry.createParagraph(input)).toThrow(
        /unresolved codepoints/,
      );
      expect(registry.appendFonts([extra])).toBe(2);
      expect(old.hitTest(0, 0).offset).toBe(0);
      expect(old.fontRevision).toBe(1);
      for (const text of [input.text, "AĐŽ!", "Đ", "ĐABC"]) {
        const makeInput = (fontFamilies: readonly string[]) => ({
          ...input,
          text,
          baseStyle: { ...input.baseStyle, fontFamilies },
          runs:
            text === "ĐABC"
              ? [
                  {
                    start: 0,
                    end: text.length,
                    style: {
                      fontFamilies,
                      fontSize: 18,
                      wordBreak: "break-all" as const,
                      letterSpacing: -1,
                    },
                  },
                ]
              : [],
        });
        const actual = registry.createParagraph(makeInput([TEST_FONT_FAMILY]));
        const expected = reference.createParagraph(
          makeInput([TEST_FONT_FAMILY, "Extra"]),
        );
        expect(actual.unresolvedCodepoints).toEqual([]);
        expect(actual.lines[0]!.width).toBe(expected.lines[0]!.width);
        actual.dispose();
        expected.dispose();
      }
    } finally {
      registry.dispose();
      reference.dispose();
    }
  });

  it("normalizes an empty paragraph's own metrics into an aligned zero-source insertion line", async () => {
    const canvasKit = await loadCanvasKit(() => resolveCanvasKitWasmPath());
    const registry = createFontRegistry(canvasKit, [
      {
        id: TEST_FONT_ID,
        family: TEST_FONT_FAMILY,
        bytes: await loadDeterministicTestFont(),
        style: { weight: 400 },
      },
    ]);

    const nativeParagraphs: Paragraph[] = [];
    const factory = canvasKit.ParagraphBuilder;
    const make = factory.MakeFromFontCollection.bind(factory);
    const factorySpy = vi
      .spyOn(factory, "MakeFromFontCollection")
      .mockImplementation((...args) => {
        const builder = make(...args);
        const build = builder.build.bind(builder);
        builder.build = () => {
          const paragraph = build();
          nativeParagraphs.push(paragraph);
          return paragraph;
        };
        return builder;
      });
    const expectedOrigins = {
      ltr: { left: 0, right: 90, center: 45, start: 0, end: 90, justify: 0 },
      rtl: { left: 0, right: 90, center: 45, start: 90, end: 0, justify: 90 },
    } as const;
    try {
      for (const heightMultiplier of [1.25, 1.65]) {
        for (const textDirection of ["ltr", "rtl"] as const) {
          for (const textAlign of [
            "left",
            "right",
            "center",
            "start",
            "end",
            "justify",
          ] as const) {
            const paragraph = registry.createParagraph({
              id: `empty-${heightMultiplier}-${textDirection}-${textAlign}`,
              text: "",
              width: 90,
              baseStyle: {
                fontFamilies: [TEST_FONT_FAMILY],
                fontSize: 16,
                fontWeight: 400,
                heightMultiplier,
                halfLeading: true,
              },
              paragraphStyle: { textDirection, textAlign },
            });
            const native = nativeParagraphs.at(-1)!;
            const nativeHeight = native.getHeight();
            const nativeBaseline = native.getAlphabeticBaseline();
            expect(native.getLineMetrics()).toEqual([]);
            expect(native.getLineMetricsAt(0)).toBeNull();
            expect(native.getNumberOfLines()).toBe(0);
            expect(nativeHeight).toBe(heightMultiplier === 1.25 ? 20 : 26);
            expect(paragraph.text).toBe("");
            expect(paragraph.lineMetricResolution).toEqual({ mode: "natural" });
            expect(paragraph.lines).toEqual([
              {
                paragraphId: paragraph.id,
                fontRevision: paragraph.fontRevision,
                lineIndex: 0,
                startOffset: 0,
                endOffset: 0,
                endExcludingWhitespace: 0,
                endIncludingNewline: 0,
                hardBreak: false,
                x: expectedOrigins[textDirection][textAlign],
                y: 0,
                width: 0,
                height: nativeHeight,
                ascent: nativeBaseline,
                descent: nativeHeight - nativeBaseline,
                baseline: nativeBaseline,
              },
            ]);
            expect(Object.isFrozen(paragraph.lines)).toBe(true);
            expect(Object.isFrozen(paragraph.lines[0])).toBe(true);
            expect(paragraph.rangeRects({ start: 0, end: 0 })).toEqual([]);
            expect(paragraph.hitTest(-20, 0).offset).toBe(0);
            expect(paragraph.hitTest(110, nativeHeight).offset).toBe(0);
            expect(
              paragraph.visualCaretNeighbor(0, "downstream", "left"),
            ).toBeNull();
            expect(
              paragraph.visualCaretNeighbor(0, "downstream", "right"),
            ).toBeNull();
            paragraph.dispose();
            expect(native.isDeleted()).toBe(true);
            expect(() => paragraph.lines).toThrow(GraphicsDisposedError);
            expect(() => paragraph.hitTest(0, 0)).toThrow(
              GraphicsDisposedError,
            );
          }
        }
      }
      // Observing the production build proves normalization neither inserts a
      // sentinel character nor creates a second paragraph to obtain metrics.
      expect(nativeParagraphs).toHaveLength(24);
    } finally {
      factorySpy.mockRestore();
      registry.dispose();
    }
  });

  it("builds, lays out, queries, paints, flushes, and disposes one fixed-font paragraph", async () => {
    const wasmPath = resolveCanvasKitWasmPath();
    const canvasKit = await loadCanvasKit(() => wasmPath);
    const registry = createFontRegistry(canvasKit, [
      {
        id: TEST_FONT_ID,
        family: TEST_FONT_FAMILY,
        bytes: await loadDeterministicTestFont(),
        style: { weight: 400 },
      },
    ]);

    const text = "office AV\nA\uFFFCfi";
    const placeholderOffset = text.indexOf("\uFFFC");
    const paragraph = registry.createParagraph({
      id: "real-canvaskit-paragraph",
      text,
      width: 108,
      baseStyle: {
        fontFamilies: [TEST_FONT_FAMILY],
        fontSize: 20,
        fontWeight: 400,
        color: { red: 0.05, green: 0.1, blue: 0.2, alpha: 1 },
      },
      placeholders: [
        {
          id: "inline-fixture",
          offset: placeholderOffset,
          width: 18,
          height: 14,
          alignment: "middle",
        },
      ],
    });
    expect(paragraph.width).toBe(108);
    expect(paragraph.height).toBeCloseTo(46, 4);
    expect(paragraph.unresolvedCodepoints).toEqual([]);
    expect(paragraph.lines).toHaveLength(2);
    expect(paragraph.lines[0]).toMatchObject({
      paragraphId: "real-canvaskit-paragraph",
      fontRevision: 1,
      lineIndex: 0,
      startOffset: 0,
      endOffset: 9,
      endIncludingNewline: 10,
      hardBreak: true,
    });
    expect(paragraph.lines[1]).toMatchObject({
      lineIndex: 1,
      startOffset: 10,
      endOffset: text.length,
      endExcludingWhitespace: text.length,
      endIncludingNewline: text.length,
      hardBreak: true,
    });
    expect(paragraph.lines[0]!.width).toBeCloseTo(79.443_359_375, 4);
    expect(paragraph.lines[1]!.width).toBeCloseTo(42.130_859_375, 4);
    expect(paragraph.lines[0]!.baseline).toBeCloseTo(18.117_187_5, 4);
    expect(paragraph.lines[1]!.baseline).toBeCloseTo(41.117_187_5, 4);
    for (const line of paragraph.lines) {
      expect(line.endOffset).toBeGreaterThanOrEqual(line.startOffset);
      expect(line.endIncludingNewline).toBeGreaterThanOrEqual(line.endOffset);
      expect(line.width).toBeGreaterThanOrEqual(0);
      expect(line.height).toBeGreaterThan(0);
      expect(line.ascent).toBeGreaterThan(0);
      expect(line.descent).toBeGreaterThanOrEqual(0);
      expect(Number.isFinite(line.baseline)).toBe(true);
    }

    expect(paragraph.hitTest(0, 0).offset).toBe(0);
    const endHit = paragraph.hitTest(10_000, 10_000);
    expect(endHit.offset).toBe(text.length);
    expect(["upstream", "downstream"]).toContain(endHit.affinity);
    expect(paragraph.visualCaretNeighbor(0, "downstream", "right")).toEqual({
      offset: 1,
      affinity: "upstream",
    });
    expect(paragraph.visualCaretNeighbor(9, "upstream", "right")).toEqual({
      offset: 10,
      affinity: "downstream",
    });
    expect(paragraph.visualCaretNeighbor(10, "downstream", "left")).toEqual({
      offset: 9,
      affinity: "upstream",
    });

    const rangeRects = paragraph.rangeRects({ start: 0, end: 6 });
    expect(rangeRects.length).toBeGreaterThan(0);
    expect(rangeRects.every((rect) => rect.width > 0 && rect.height > 0)).toBe(
      true,
    );
    const secondLineRects = paragraph.rangeRects({
      start: 10,
      end: text.length,
    });
    expect(secondLineRects).toHaveLength(3);
    expect(secondLineRects.at(-1)?.x).toBeCloseTo(31.046_875, 4);
    expect(secondLineRects.at(-1)?.width).toBeCloseTo(11.083_984_375, 4);

    const placeholderRects = paragraph.placeholderRects();
    expect(placeholderRects).toHaveLength(1);
    expect(placeholderRects[0]).toMatchObject({
      id: "inline-fixture",
      offset: placeholderOffset,
      width: 18,
      height: 14,
      direction: "ltr",
    });
    expect(placeholderRects[0]!.x).toBeCloseTo(13.046_875, 4);
    expect(placeholderRects[0]!.y).toBeCloseTo(27.281_25, 4);

    const { canvas, flushedImages, restoreImageData } =
      createSoftwareSurfaceCanvas();
    const surface = new CanvasKitRasterSurface(canvasKit, canvas, 160, 96);
    paragraph.paint(surface, 4, 8);
    surface.flush();
    expect(flushedImages).toHaveLength(1);
    expect(flushedImages[0]).toMatchObject({ width: 160, height: 96 });
    expect(flushedImages[0]!.data.some((channel) => channel !== 0)).toBe(true);

    paragraph.dispose();
    surface.dispose();
    registry.dispose();
    expect(paragraph.disposed).toBe(true);
    expect(surface.disposed).toBe(true);
    expect(registry.disposed).toBe(true);
    expect(() => paragraph.hitTest(0, 0)).toThrow(GraphicsDisposedError);
    expect(() => surface.flush()).toThrow(GraphicsDisposedError);
    restoreImageData();
  });

  it("uses only explicit line-metric candidates for safe placeholder struts", async () => {
    const canvasKit = await loadCanvasKit(() => resolveCanvasKitWasmPath());
    const registry = createFontRegistry(canvasKit, [
      {
        id: TEST_FONT_ID,
        family: TEST_FONT_FAMILY,
        bytes: await loadDeterministicTestFont(),
        style: { weight: 400 },
      },
    ]);

    const baseStyle = Object.freeze({
      fontFamilies: Object.freeze([TEST_FONT_FAMILY]),
      fontSize: 16,
      fontWeight: 400,
      heightMultiplier: 1.65,
      halfLeading: true,
    });
    const lineMetricStyle = Object.freeze({
      fontFamily: TEST_FONT_FAMILY,
      fontSize: baseStyle.fontSize,
      fontWeight: baseStyle.fontWeight,
      heightMultiplier: baseStyle.heightMultiplier,
      halfLeading: baseStyle.halfLeading,
    });
    const reference = registry.createParagraph({
      id: "strut-reference",
      text: "x",
      width: 240,
      baseStyle,
      lineMetricStyle,
    });
    const referenceLine = reference.lines[0]!;
    const placeholders = [18, 24].map((height, index) => {
      const placeholderDescent = Math.min(
        height / 4,
        referenceLine.descent * 0.75,
      );
      const baselineOffset = height - placeholderDescent;
      expect(baselineOffset).toBeLessThan(referenceLine.ascent);
      const paragraph = registry.createParagraph({
        id: `strut-placeholder-${index.toString()}`,
        text: "\uFFFC",
        width: 240,
        baseStyle,
        lineMetricStyle,
        placeholders: [
          {
            id: `placeholder-${index.toString()}`,
            offset: 0,
            width: 16,
            height,
            alignment: "baseline",
            baseline: "alphabetic",
            baselineOffset,
          },
        ],
      });
      return paragraph;
    });
    const sharedPlaceholderDescent = Math.min(
      18 / 4,
      referenceLine.descent * 0.75,
    );
    const uncompiled = registry.createParagraph({
      id: "uncompiled-placeholder",
      text: "\uFFFC",
      width: 240,
      baseStyle,
      placeholders: [
        {
          id: "uncompiled",
          offset: 0,
          width: 16,
          height: 18,
          alignment: "baseline",
          baseline: "alphabetic",
          baselineOffset: 18 - sharedPlaceholderDescent,
        },
      ],
    });
    expect(uncompiled.lineMetricResolution).toEqual({ mode: "natural" });
    expect(uncompiled.lines[0]!.baseline).not.toBeCloseTo(
      referenceLine.baseline,
      2,
    );
    const multiple = registry.createParagraph({
      id: "strut-multiple-placeholders",
      text: "\uFFFC\uFFFC\uFFFC",
      width: 240,
      baseStyle,
      lineMetricStyle,
      placeholders: [0, 1, 2].map((offset) => ({
        id: `multiple-${offset.toString()}`,
        offset,
        width: 16,
        height: 18,
        alignment: "baseline" as const,
        baseline: "alphabetic" as const,
        baselineOffset: 18 - sharedPlaceholderDescent,
      })),
    });
    const mixed = registry.createParagraph({
      id: "strut-mixed",
      text: "x\uFFFC",
      width: 240,
      baseStyle,
      lineMetricStyle,
      placeholders: [
        {
          id: "mixed-placeholder",
          offset: 1,
          width: 16,
          height: 24,
          alignment: "baseline",
          baseline: "alphabetic",
          baselineOffset: 24 - referenceLine.descent * 0.75,
        },
      ],
    });
    const oversized = registry.createParagraph({
      id: "strut-oversized-placeholder",
      text: "\uFFFC",
      width: 240,
      baseStyle,
      lineMetricStyle,
      placeholders: [
        {
          id: "oversized-placeholder",
          offset: 0,
          width: 16,
          height: 40,
          alignment: "baseline",
          baseline: "alphabetic",
          baselineOffset: 32,
        },
      ],
    });
    const extremeOffsets = [
      { height: 18, baselineOffset: 0 },
      { height: 24, baselineOffset: 24 },
    ].map(({ height, baselineOffset }, index) =>
      registry.createParagraph({
        id: `strut-extreme-${index.toString()}`,
        text: "\uFFFC",
        width: 240,
        baseStyle,
        lineMetricStyle,
        placeholders: [
          {
            id: `extreme-${index.toString()}`,
            offset: 0,
            width: 16,
            height,
            alignment: "baseline",
            baseline: "alphabetic",
            baselineOffset,
          },
        ],
      }),
    );
    const wrappedExtreme = registry.createParagraph({
      id: "strut-wrapped-extreme",
      text: "\uFFFC\uFFFC",
      width: 20,
      baseStyle,
      lineMetricStyle,
      placeholders: [
        {
          id: "wrapped-normal",
          offset: 0,
          width: 16,
          height: 18,
          alignment: "baseline",
          baseline: "alphabetic",
          baselineOffset: 18 - referenceLine.descent * 0.75,
        },
        {
          id: "wrapped-extreme",
          offset: 1,
          width: 16,
          height: 18,
          alignment: "baseline",
          baseline: "alphabetic",
          baselineOffset: 0,
        },
      ],
    });
    const wrappedSafe = registry.createParagraph({
      id: "strut-wrapped-safe",
      text: "\uFFFC\uFFFC",
      width: 20,
      baseStyle,
      lineMetricStyle,
      placeholders: [0, 1].map((offset) => ({
        id: `wrapped-safe-${offset.toString()}`,
        offset,
        width: 16,
        height: 18,
        alignment: "baseline" as const,
        baseline: "alphabetic" as const,
        baselineOffset: 18 - sharedPlaceholderDescent,
      })),
    });

    for (const paragraph of placeholders) {
      const line = paragraph.lines[0]!;
      expect(paragraph.height).toBeCloseTo(reference.height, 4);
      expect(line.baseline).toBeCloseTo(referenceLine.baseline, 4);
      const placeholder = paragraph.placeholderRects()[0]!;
      const placeholderDescent = Math.min(
        placeholder.height / 4,
        referenceLine.descent * 0.75,
      );
      expect(
        placeholder.y + placeholder.height - placeholderDescent,
      ).toBeCloseTo(referenceLine.baseline, 4);
      expect(line.y).toBeGreaterThanOrEqual(0);
      expect(paragraph.lineMetricResolution.mode).toBe("stable-placeholder");
      // The canonical box is SkParagraph's whole-pixel native line.
      expect(line.height).toBeCloseTo(
        Math.round(lineMetricStyle.fontSize * lineMetricStyle.heightMultiplier),
        4,
      );
      paragraph.dispose();
    }
    expect(multiple.height).toBeCloseTo(reference.height, 4);
    expect(multiple.lines).toHaveLength(1);
    expect(multiple.placeholderRects()).toHaveLength(3);
    for (const placeholder of multiple.placeholderRects()) {
      expect(
        placeholder.y + placeholder.height - sharedPlaceholderDescent,
      ).toBeCloseTo(multiple.lines[0]!.baseline, 4);
      expect(placeholder.y).toBeGreaterThanOrEqual(0);
      expect(placeholder.y + placeholder.height).toBeLessThanOrEqual(
        multiple.height + 0.001,
      );
    }
    expect(mixed.height).toBeCloseTo(reference.height, 4);
    expect(mixed.lines[0]!.height).toBeCloseTo(referenceLine.height, 4);
    expect(mixed.lines[0]!.baseline).toBeCloseTo(referenceLine.baseline, 4);
    expect(oversized.height).toBeCloseTo(40, 4);
    expect(oversized.lines[0]!.height).toBeCloseTo(40, 4);
    for (const paragraph of extremeOffsets) {
      const line = paragraph.lines[0]!;
      const placeholder = paragraph.placeholderRects()[0]!;
      expect(paragraph.height).toBeGreaterThan(reference.height);
      expect(line.baseline).not.toBeCloseTo(referenceLine.baseline, 2);
      expect(placeholder.y).toBeGreaterThanOrEqual(-0.5);
      expect(placeholder.y + placeholder.height).toBeLessThanOrEqual(
        paragraph.height + 0.001,
      );
    }
    expect(wrappedExtreme.lines).toHaveLength(2);
    expect(wrappedExtreme.lines[0]!.baseline).not.toBeCloseTo(
      referenceLine.baseline,
      2,
    );
    expect(wrappedExtreme.placeholderRects()).toHaveLength(2);
    for (const placeholder of wrappedExtreme.placeholderRects()) {
      expect(placeholder.y).toBeGreaterThanOrEqual(-0.5);
      expect(placeholder.y + placeholder.height).toBeLessThanOrEqual(
        wrappedExtreme.height + 0.001,
      );
    }
    expect(wrappedSafe.lines).toHaveLength(2);
    expect(wrappedSafe.lines[0]!.baseline).not.toBeCloseTo(
      referenceLine.baseline,
      2,
    );
    expect(wrappedSafe.placeholderRects()).toHaveLength(2);
    for (const placeholder of wrappedSafe.placeholderRects()) {
      expect(placeholder.y).toBeGreaterThanOrEqual(-0.5);
      expect(placeholder.y + placeholder.height).toBeLessThanOrEqual(
        wrappedSafe.height + 0.001,
      );
    }
    mixed.dispose();
    uncompiled.dispose();
    multiple.dispose();
    oversized.dispose();
    extremeOffsets.forEach((paragraph) => paragraph.dispose());
    wrappedExtreme.dispose();
    wrappedSafe.dispose();
    reference.dispose();
    registry.dispose();
  });

  it("canonicalizes a legal caret in a maxLines/ellipsis hidden suffix", async () => {
    const canvasKit = await loadCanvasKit(() => resolveCanvasKitWasmPath());
    const registry = createFontRegistry(canvasKit, [
      {
        id: TEST_FONT_ID,
        family: TEST_FONT_FAMILY,
        bytes: await loadDeterministicTestFont(),
        style: { weight: 400 },
      },
    ]);

    const text = "visible words A😀B followed by a hidden suffix";
    const paragraph = registry.createParagraph({
      id: "real-canvaskit-ellipsis",
      text,
      width: 100,
      baseStyle: {
        fontFamilies: [TEST_FONT_FAMILY],
        fontSize: 20,
        fontWeight: 400,
      },
      paragraphStyle: {
        maxLines: 1,
        ellipsis: "…",
      },
      unresolvedCodepointPolicy: "report",
    });

    expect(paragraph.lines).toHaveLength(1);
    const hiddenEnd = paragraph.visualCaretNeighbor(
      text.length,
      "upstream",
      "left",
    );
    expect(hiddenEnd).not.toBeNull();
    expect(hiddenEnd!.offset).toBeLessThan(text.length);
    expect(
      paragraph.visualCaretNeighbor(text.length, "upstream", "right"),
    ).toBeNull();

    const surrogateInterior = text.indexOf("😀") + 1;
    expect(() =>
      paragraph.visualCaretNeighbor(surrogateInterior, "downstream", "left"),
    ).toThrow(RangeError);

    paragraph.dispose();
    registry.dispose();
  });

  it("knocks out only the original box for a translucent spread shadow", async () => {
    const kit = await loadCanvasKit(resolveCanvasKitWasmPath);
    const harness = createSoftwareSurfaceCanvas();
    const surface = new CanvasKitRasterSurface(kit, harness.canvas, 48, 48);
    try {
      for (const offsetX of [0, 2, -2]) {
        surface.clear({ red: 0, green: 0, blue: 0, alpha: 0 });
        surface.drawBoxShadow({
          clipOut: {
            rect: { x: 12, y: 12, width: 24, height: 24 },
            radii: [0, 0, 0, 0],
          },
          caster: {
            rect: { x: 9, y: 9, width: 30, height: 30 },
            radii: [0, 0, 0, 0],
          },
          color: { red: 0, green: 0, blue: 1, alpha: 0.25 },
          offsetX,
          offsetY: 0,
          blurRadius: 0,
        });
        surface.flush();
        const rgba = harness.flushedImages.at(-1)!.data;
        expect(rgba.filter((a, i) => i % 4 === 3 && a > 0)).toHaveLength(324);
        const at = (24 * 48 + 9 + offsetX) * 4;
        expect([...rgba.slice(at, at + 4)]).toEqual([0, 0, 255, 64]);
        expect(rgba[(24 * 48 + 12) * 4 + 3]).toBe(0);
      }
    } finally {
      surface.dispose();
      harness.restoreImageData();
    }
  });
  it("executes rounded clips, gradient paths, dashed strokes, and box shadows on CanvasKitRasterSurface cleanly", async () => {
    const canvasKit = await loadCanvasKit(() => resolveCanvasKitWasmPath());
    const harness = createSoftwareSurfaceCanvas();
    const surface = new CanvasKitRasterSurface(
      canvasKit,
      harness.canvas,
      120,
      80,
    );
    try {
      expect(surface.backend).toBe("software");
      surface.clear({ red: 1, green: 1, blue: 1, alpha: 1 });
      surface.drawBoxShadow({
        clipOut: {
          rect: { x: 16, y: 16, width: 64, height: 32 },
          radii: [6, 6, 6, 6],
        },
        caster: {
          rect: { x: 14, y: 14, width: 68, height: 36 },
          radii: [8, 8, 8, 8],
        },
        color: { red: 0, green: 0, blue: 0, alpha: 0.35 },
        offsetX: 0,
        offsetY: 4,
        blurRadius: 6,
      });
      surface.drawPath(
        [
          { kind: "move-to", x: 16, y: 16 },
          { kind: "line-to", x: 80, y: 16 },
          { kind: "line-to", x: 80, y: 48 },
          { kind: "line-to", x: 16, y: 48 },
          { kind: "close" },
        ],
        {
          kind: "linear-gradient",
          gradient: {
            x1: 16,
            y1: 16,
            x2: 80,
            y2: 16,
            stops: [
              {
                offset: 0,
                color: { red: 0.9, green: 0.1, blue: 0.1, alpha: 1 },
              },
              {
                offset: 1,
                color: { red: 0.1, green: 0.2, blue: 0.9, alpha: 1 },
              },
            ],
          },
        },
        {
          paint: {
            kind: "solid",
            color: { red: 0.05, green: 0.05, blue: 0.05, alpha: 1 },
          },
          width: 2,
          lineCap: "round",
          lineJoin: "round",
          dash: [6, 4],
        },
      );
      surface.save();
      surface.clipRoundedRect(
        { x: 90, y: 16, width: 20, height: 20 },
        [4, 4, 4, 4],
      );
      surface.fillRect(
        { x: 90, y: 16, width: 20, height: 20 },
        { red: 0.1, green: 0.7, blue: 0.3, alpha: 1 },
      );
      surface.restore();
      surface.flush();
    } finally {
      surface.dispose();
    }
    expect(surface.disposed).toBe(true);
  });
});
