import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { CanvasKit, Paragraph } from "canvaskit-wasm";
import type {
  FontAssetInput,
  ParagraphInput,
  VectorGlyphRun,
  VectorSurface,
} from "@soeditor/render-kernel";
import {
  TEST_CJK_FONT_FAMILY,
  TEST_FONT_FAMILY,
  createSoftwareSurfaceCanvas,
  loadDeterministicMixedTextFonts,
  resolveCanvasKitWasmPath,
} from "../testing.js";
import {
  createFontRegistry,
  type CanvasKitFontRegistry,
} from "./font-registry.js";
import { loadCanvasKit } from "./runtime.js";
import { CanvasKitRasterSurface } from "./raster-surface.js";

const baseStyle = {
  fontFamilies: [TEST_FONT_FAMILY, TEST_CJK_FONT_FAMILY],
  fontSize: 20,
};
let ck: CanvasKit;
let assets: readonly FontAssetInput[];
let registry: CanvasKitFontRegistry;

beforeAll(async () => {
  ck = await loadCanvasKit(resolveCanvasKitWasmPath);
  assets = await loadDeterministicMixedTextFonts();
  registry = createFontRegistry(ck, assets);
});
afterAll(() => registry.dispose());

function paint(
  text: string,
  options: Partial<ParagraphInput> = {},
  domain = registry,
) {
  const artifact = domain.createParagraph({
    id: "vector",
    text,
    width: 500,
    baseStyle,
    ...options,
  });
  const runs: VectorGlyphRun[] = [];
  try {
    artifact.paint(
      {
        drawGlyphRun(run) {
          runs.push(run);
        },
      } as VectorSurface,
      13,
      37,
    );
    return runs;
  } finally {
    artifact.dispose();
  }
}

describe("SkParagraph vector glyphs", () => {
  it("preserves glyph clusters, original source text, exact font assets and the paint origin", () => {
    const text = "中文A/B-23 office e\u0301 é";
    const runs = paint(text);
    const glyphs = runs.flatMap((run) => run.glyphs);
    expect(glyphs.map((g) => g.text).join("")).toBe(text);
    expect(glyphs.find((g) => g.text === "ffi")?.advance).toBeGreaterThan(0);
    expect(glyphs.find((g) => g.text === "e\u0301")?.id).toBe(
      glyphs.find((g) => g.text === "é")!.id,
    );
    expect(glyphs[0]!.x).toBe(13);
    expect(glyphs[0]!.y).toBeGreaterThan(37);
    expect(new Set(runs.map((r) => r.font.id))).toEqual(
      new Set([
        "noto-sans-sc-chinese-simplified-400-normal",
        "roboto-latin-400-normal",
      ]),
    );
    for (const run of runs) {
      expect(run.bounds.x).toBe(run.glyphs[0]!.x);
      expect(run.bounds.y).toBeLessThan(run.glyphs[0]!.y);
      expect(run.bounds.y + run.bounds.height).toBeGreaterThan(
        run.glyphs[0]!.y,
      );
      expect(run.bounds.width).toBeCloseTo(
        run.glyphs.reduce((width, g) => width + g.advance, 0),
      );
      const original = assets.find((asset) => asset.id === run.font.id)!;
      const copy = run.font.readBytes();
      expect(Buffer.from(copy).equals(new Uint8Array(original.bytes))).toBe(
        true,
      );
      copy[0] = 0;
      expect(run.font.readBytes()[0]).not.toBe(0);
    }
  });

  it("retains actual tab and zero-width source characters without exposing synthetic breaks", () => {
    const text = "前\t后 A\u200b/B";
    const glyphs = paint(text).flatMap((run) => run.glyphs);
    expect(glyphs.map((glyph) => glyph.text).join("")).toBe(text);
    const tab = glyphs.findIndex((glyph) => glyph.text === "\t");
    expect(glyphs[tab]!.id).toBeGreaterThan(0);
    expect(glyphs[tab]!.x + glyphs[tab]!.advance).toBeCloseTo(
      glyphs[tab + 1]!.x,
    );
  });

  it("keeps only real text around placeholders, explicit newlines, wrapped and projected breaks", () => {
    const text = "A\uFFFCB\n\n中文10/L";
    const glyphs = paint(text, {
      width: 52,
      placeholders: [{ id: "field", offset: 1, width: 20, height: 10 }],
    }).flatMap((r) => r.glyphs);
    expect(glyphs.map((g) => g.text).join("")).toBe("AB中文10/L");
    expect(glyphs[1]!.x - glyphs[0]!.x - glyphs[0]!.advance).toBeCloseTo(20);
    expect(new Set(glyphs.map((g) => g.y)).size).toBeGreaterThanOrEqual(3);
    const office = paint("office", {
      baseStyle: { ...baseStyle, wordBreak: "break-all" },
    }).flatMap((r) => r.glyphs);
    expect(office.map((g) => g.text)).toEqual(["o", "ffi", "c", "e"]);
    expect(
      paint("A\u200b/\u2060B")
        .flatMap((r) => r.glyphs)
        .map((g) => g.text)
        .join(""),
    ).toBe("A\u200b/\u2060B");
  });

  it("distinguishes selected weight and slant, retaining original paint styles", () => {
    const style = {
      ...baseStyle,
      color: { red: 1, green: 0, blue: 0, alpha: 1 },
      decorations: ["underline"] as const,
      fontSize: 24,
      fontWeight: 700,
      fontSlant: "italic" as const,
    };
    const runs = paint("ABC中", {
      runs: [
        { start: 1, end: 2, style },
        { start: 3, end: 4, style: { ...baseStyle, fontWeight: 700 } },
      ],
    });
    const run = runs.find((r) => r.glyphs[0]?.text === "B")!;
    expect(run.style).toEqual(style);
    expect(run.font.id).toBe("roboto-latin-700-italic");
    expect(run.fontSize).toBe(24);
    expect(runs.at(-1)!.font.id).toBe(
      "noto-sans-sc-chinese-simplified-700-normal",
    );
  });

  it("uses the actual same-family unicode subset", async () => {
    const domain = createFontRegistry(ck, [assets[0]!]);
    try {
      const bytes = await readFile(
        new URL(
          import.meta
            .resolve("@fontsource/roboto/files/roboto-latin-ext-400-normal.woff2"),
        ),
      );
      domain.appendFonts([{ id: "extended", family: TEST_FONT_FAMILY, bytes }]);
      const runs = paint(
        "AĐ",
        { baseStyle: { ...baseStyle, fontFamilies: [TEST_FONT_FAMILY] } },
        domain,
      );
      expect(runs.map((r) => r.font.id)).toEqual([assets[0]!.id, "extended"]);
    } finally {
      domain.dispose();
    }
  });

  it("keeps old raster paint valid but refuses stale vector font identity after append", () => {
    const domain = createFontRegistry(ck, [assets[0]!]);
    const harness = createSoftwareSurfaceCanvas();
    const raster = new CanvasKitRasterSurface(ck, harness.canvas, 160, 96);
    try {
      const paragraph = domain.createParagraph({
        id: "stale",
        text: "abc",
        width: 100,
        baseStyle: { fontFamilies: [TEST_FONT_FAMILY], fontSize: 20 },
      });
      domain.appendFonts([assets[1]!]);
      const drawGlyphRun = vi.fn();
      expect(() =>
        paragraph.paint({ drawGlyphRun } as unknown as VectorSurface, 0, 0),
      ).toThrow("VECTOR_STALE_FONT_REVISION");
      expect(drawGlyphRun).not.toHaveBeenCalled();
      paragraph.paint(raster, 0, 0);
      raster.flush();
      expect(harness.flushedImages).toHaveLength(1);
    } finally {
      raster.dispose();
      domain.dispose();
      harness.restoreImageData();
    }
  });

  it("uses positioned RTL-aligned text but refuses ambiguous visual-order clusters", () => {
    const runs = paint("ABC", { paragraphStyle: { textDirection: "rtl" } });
    expect(runs[0]!.bounds.x).toBeGreaterThan(450);
    expect(
      runs
        .flatMap((run) => run.glyphs)
        .map((g) => g.text)
        .join(""),
    ).toBe("ABC");
    expect(() => paint("A\u202EABC\u202CB")).toThrow(
      "VECTOR_AMBIGUOUS_CLUSTER",
    );
  });

  it("rejects overlapping style-split ligatures, truncated text and missing glyphs", () => {
    expect(() =>
      paint("office", {
        runs: [
          {
            start: 0,
            end: 2,
            style: {
              ...baseStyle,
              color: { red: 1, green: 0, blue: 0, alpha: 1 },
            },
          },
        ],
      }),
    ).toThrow("VECTOR_AMBIGUOUS_CLUSTER");
    expect(() =>
      paint("ABC 中文 123", {
        width: 48,
        paragraphStyle: { maxLines: 1, ellipsis: "…" },
      }),
    ).toThrow("VECTOR_TRUNCATED_TEXT");
    expect(() => paint("A𠮷", { unresolvedCodepointPolicy: "report" })).toThrow(
      "VECTOR_MISSING_GLYPH",
    );
  });

  it("releases every temporary native face even on vector output failure", () => {
    const prototype = (
      ck as CanvasKit & { Paragraph: { prototype: Paragraph } }
    ).Paragraph.prototype;
    const getLines = prototype.getShapedLines;
    const deletes: ReturnType<typeof vi.spyOn>[] = [];
    const spy = vi
      .spyOn(prototype, "getShapedLines")
      .mockImplementation(function (this: Paragraph) {
        const lines = getLines.call(this);
        for (const line of lines)
          for (const run of line.runs)
            deletes.push(vi.spyOn(run.typeface, "delete"));
        return lines;
      });
    try {
      expect(() =>
        paint("A中𠮷B", { unresolvedCodepointPolicy: "report" }),
      ).toThrow("VECTOR_MISSING_GLYPH");
      expect(deletes.length).toBeGreaterThan(1);
      for (const deleted of deletes) expect(deleted).toHaveBeenCalledOnce();
    } finally {
      spy.mockRestore();
    }
  });
});
