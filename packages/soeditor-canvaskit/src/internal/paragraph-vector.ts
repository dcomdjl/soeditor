import type { Paragraph } from "canvaskit-wasm";
import {
  ParagraphLayoutError,
  type ParagraphInput,
  type TextStyleSpec,
  type VectorGlyphRun,
} from "@soeditor/render-kernel";
import type { CanvasKitFontRegistry } from "./font-registry.js";
import {
  type ParagraphBreakProjection,
  sourceStyleAt,
  utf8ToUtf16Offsets,
} from "./paragraph-word-break.js";

/**
 * Read the paragraph already used for layout. SkParagraph returns byte offsets
 * in its private text, and positions relative to the paragraph paint origin.
 * Finish checking every cluster and release every native face before calling
 * the sink, which can itself fail or dispose the paragraph.
 */
export function vectorGlyphRuns(
  paragraph: Paragraph,
  input: ParagraphInput,
  projection: ParagraphBreakProjection | null,
  registry: CanvasKitFontRegistry,
  x: number,
  y: number,
): readonly VectorGlyphRun[] {
  if (paragraph.didExceedMaxLines())
    throw new ParagraphLayoutError("VECTOR_TRUNCATED_TEXT");
  const offsets = utf8ToUtf16Offsets(projection?.text ?? input.text);
  const sourceOffset = (offset: number) => {
    const native = offsets.get(offset);
    if (native === undefined)
      throw new ParagraphLayoutError("VECTOR_INVALID_OFFSET");
    return projection === null ? native : projection.toSource(native);
  };
  const result: VectorGlyphRun[] = [];
  const lines = paragraph.getShapedLines();
  try {
    let previousEnd = 0;
    // Trailing spaces, hard breaks and placeholders may have no glyph run.
    // No other missing, reordered or overlapping source is safe to extract.
    const checkGap = (start: number) => {
      if (
        start < previousEnd ||
        (start > previousEnd &&
          !/^[\s\uFFFC]+$/u.test(input.text.slice(previousEnd, start)))
      )
        throw new ParagraphLayoutError("VECTOR_AMBIGUOUS_CLUSTER");
    };
    for (const line of lines) {
      for (const run of line.runs) {
        if (!run.typeface)
          throw new ParagraphLayoutError("VECTOR_FONT_UNAVAILABLE");
        let font: VectorGlyphRun["font"] | undefined;
        let style: TextStyleSpec | undefined;
        let glyphs: VectorGlyphRun["glyphs"][number][] = [];
        const flush = () => {
          if (style === undefined) return;
          font ??= registry.resolveVectorFont(run.typeface);
          const left = glyphs[0]!.x;
          const last = glyphs[glyphs.length - 1]!;
          const right = last.x + last.advance;
          result.push({
            font,
            fontSize: run.size,
            style,
            bounds: {
              x: Math.min(left, right),
              y: y + line.top,
              width: Math.abs(right - left),
              height: line.bottom - line.top,
            },
            glyphs,
          });
          glyphs = [];
        };
        for (let i = 0; i < run.glyphs.length;) {
          // A ligature can swallow private break markers. In that case only
          // the first glyph carries ink and the rest are zero-advance spaces
          // with the exact same cluster offset.
          let next = i + 1;
          while (
            next < run.glyphs.length &&
            run.offsets[next] === run.offsets[i]
          ) {
            if (
              run.glyphs[next] === 0 ||
              run.positions[2 * next] !== run.positions[2 * next + 2] ||
              run.glyphs[next] !== run.typeface.getGlyphIDs(" ")[0]
            )
              throw new ParagraphLayoutError("VECTOR_AMBIGUOUS_CLUSTER");
            next++;
          }
          const start = sourceOffset(run.offsets[i]!);
          const end = sourceOffset(run.offsets[next]!);
          if (run.offsets[next]! <= run.offsets[i]!)
            throw new ParagraphLayoutError("VECTOR_AMBIGUOUS_CLUSTER");
          checkGap(start);
          previousEnd = end;
          const index = i;
          i = next;
          if (start === end) continue;
          const text = input.text.slice(start, end);
          if (text === "\uFFFC" || text === "\n" || text === "\r") continue;
          // SkParagraph can report GID 0 for a tab even with full font
          // coverage. Use a blank outline and keep its native advance and text.
          const nativeId = run.glyphs[index]!;
          const id =
            nativeId === 0 && text === "\t"
              ? (run.typeface.getGlyphIDs(" ")[0] ?? 0)
              : nativeId;
          if (id === 0) throw new ParagraphLayoutError("VECTOR_MISSING_GLYPH");
          const sourceStyle = sourceStyleAt(input, start);
          if (sourceStyle.fontVariations?.length)
            throw new ParagraphLayoutError("VECTOR_UNSUPPORTED_FONT_VARIATION");
          if (style !== sourceStyle) {
            flush();
            style = sourceStyle;
          }
          const left = run.positions[index * 2]!;
          glyphs.push({
            id,
            text,
            x: x + left,
            y: y + run.positions[index * 2 + 1]!,
            advance: run.positions[next * 2]! - left,
          });
        }
        flush();
      }
    }
    checkGap(input.text.length);
    return result;
  } finally {
    for (const line of lines)
      for (const run of line.runs) run.typeface?.delete();
  }
}
