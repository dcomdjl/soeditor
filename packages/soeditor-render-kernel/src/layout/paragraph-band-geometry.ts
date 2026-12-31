import { translateRect, unionRects } from "../shared/geometry.js";
import type {
  CaretAffinity,
  DirectedTextRect,
  GraphicsRect,
  ParagraphLineMetricResolutionMode,
  ParagraphRange,
  RasterSurface,
  VisualCaretDirection,
} from "../graphics/types.js";
import {
  registerParagraphIntrinsicGeometryView,
  type ParagraphFormattingContextAddress,
  type ParagraphInlineFormattingContext,
  type ParagraphIntrinsicCaret,
  type ParagraphIntrinsicFlowLine,
  type ParagraphIntrinsicHit,
  type ParagraphIntrinsicLayout,
  type ParagraphIntrinsicLine,
  type ParagraphIntrinsicPlaceholderGeometry,
  type ParagraphIntrinsicSelection,
  type ParagraphIntrinsicTextRunGeometry,
  type ParagraphLayoutBand,
  type ParagraphOffsetBias,
  type ParagraphOffsetMap,
} from "./paragraph-intrinsic-layout.js";

/**
 * Composes sequential SkParagraph bands laid out at different widths (e.g.
 * beside a floated exclusion and continuing full-width below it) into one
 * source-preserving `ParagraphIntrinsicLayout`.
 *
 * Every glyph, line break, hit-test, caret, and selection rect comes directly
 * from the underlying SkParagraph artifacts.
 */
export function createBandParagraphGeometry(
  id: string,
  sourceText: string,
  inlineSize: number,
  bands: readonly ParagraphLayoutBand[],
): ParagraphIntrinsicLayout {
  if (bands.length === 0) {
    throw new Error("Band paragraph geometry requires at least one band");
  }
  return new BandParagraphGeometry(id, sourceText, inlineSize, bands);
}

class BandParagraphGeometry implements ParagraphIntrinsicLayout {
  readonly kind = "paragraph" as const;
  readonly id: string;
  readonly sourceText: string;
  readonly paragraphText: string;
  readonly inlineSize: number;
  readonly width: number;
  readonly height: number;
  readonly flowHeight: number;
  readonly nativeOriginY = 0;
  readonly paintBounds: GraphicsRect;
  readonly fontRevision: number;
  readonly lineMetricMode: ParagraphLineMetricResolutionMode;
  readonly lineMetricEligibility:
    "stable-candidate" | "deferred-empty" | "natural-required";
  readonly unresolvedCodepoints: readonly number[];
  readonly offsetMap: ParagraphOffsetMap;
  readonly sourceGraphemeBoundaries: readonly number[];
  readonly lines: readonly ParagraphIntrinsicLine[];
  readonly flowLines: readonly ParagraphIntrinsicFlowLine[];
  readonly textRuns: readonly ParagraphIntrinsicTextRunGeometry[];
  readonly placeholders: readonly ParagraphIntrinsicPlaceholderGeometry[];
  readonly inlineContexts?: readonly ParagraphInlineFormattingContext[];
  readonly bands: readonly ParagraphLayoutBand[];
  readonly #bandLineOffsets: readonly number[];
  readonly #bandParagraphOffsets: readonly number[];
  #disposed = false;

  constructor(
    id: string,
    sourceText: string,
    inlineSize: number,
    bands: readonly ParagraphLayoutBand[],
  ) {
    this.id = id;
    this.sourceText = sourceText;
    this.inlineSize = inlineSize;
    this.bands = Object.freeze([...bands]);
    const first = bands[0]!;
    this.fontRevision = first.paragraph.fontRevision;
    this.lineMetricMode = bands.every(
      (b) => b.paragraph.lineMetricMode === "stable-primary",
    )
      ? "stable-primary"
      : "natural";
    this.lineMetricEligibility = first.paragraph.lineMetricEligibility;

    const lines: ParagraphIntrinsicLine[] = [];
    const flowLines: ParagraphIntrinsicFlowLine[] = [];
    const textRuns: ParagraphIntrinsicTextRunGeometry[] = [];
    const placeholders: ParagraphIntrinsicPlaceholderGeometry[] = [];
    const inlineContexts: ParagraphInlineFormattingContext[] = [];
    const bandLineOffsets: number[] = [];
    const bandParagraphOffsets: number[] = [];
    const paragraphParts: string[] = [];
    const unresolved = new Set<number>();
    const graphemes = new Set<number>([0, sourceText.length]);

    let paragraphOffset = 0;
    let maxRight = 0;
    let maxFlowBottom = 0;
    let maxNativeBottom = 0;
    let paintBounds: GraphicsRect | null = null;

    for (const band of this.bands) {
      const p = band.paragraph;
      const bandNativeY = band.y + p.nativeOriginY;
      bandLineOffsets.push(lines.length);
      bandParagraphOffsets.push(paragraphOffset);
      paragraphParts.push(p.paragraphText);

      for (const cp of p.unresolvedCodepoints) unresolved.add(cp);
      for (const g of p.sourceGraphemeBoundaries ?? []) {
        graphemes.add(band.start + g);
      }

      const baseLineIndex = lines.length;
      for (const line of p.lines) {
        lines.push(
          Object.freeze({
            ...line,
            lineIndex: baseLineIndex + line.lineIndex,
            paragraphStart: paragraphOffset + line.paragraphStart,
            paragraphEnd: paragraphOffset + line.paragraphEnd,
            sourceStart: band.start + line.sourceStart,
            sourceEnd: band.start + line.sourceEnd,
            sourceEndExcludingWhitespace:
              band.start + line.sourceEndExcludingWhitespace,
            sourceEndIncludingNewline:
              band.start + line.sourceEndIncludingNewline,
            rect: translateRect(line.rect, band.x, bandNativeY),
            baseline: line.baseline + bandNativeY,
          }),
        );
      }

      for (const flowLine of p.flowLines) {
        flowLines.push(
          Object.freeze({
            lineIndex: baseLineIndex + flowLine.lineIndex,
            rect: translateRect(flowLine.rect, band.x, band.y),
          }),
        );
      }

      for (const run of p.textRuns) {
        textRuns.push(
          Object.freeze({
            ...run,
            start: band.start + run.start,
            end: band.start + run.end,
            paragraphStart: paragraphOffset + run.paragraphStart,
            paragraphEnd: paragraphOffset + run.paragraphEnd,
            rects: Object.freeze(
              run.rects.map((r) =>
                translateDirectedRect(r, band.x, bandNativeY),
              ),
            ),
          }),
        );
      }

      for (const ph of p.placeholders) {
        placeholders.push(
          Object.freeze({
            ...ph,
            start: band.start + ph.start,
            end: band.start + ph.end,
            paragraphOffset: paragraphOffset + ph.paragraphOffset,
            rect: translateDirectedRect(ph.rect, band.x, bandNativeY),
          }),
        );
      }

      for (const ctx of p.inlineContexts ?? []) {
        inlineContexts.push(
          Object.freeze({
            ...ctx,
            start: band.start + ctx.start,
            end: band.start + ctx.end,
            rect: translateRect(ctx.rect, band.x, bandNativeY),
            paragraphOrigin: Object.freeze({
              x: ctx.paragraphOrigin.x + band.x,
              y: ctx.paragraphOrigin.y + bandNativeY,
            }),
          }),
        );
      }

      maxRight = Math.max(maxRight, band.x + p.width);
      maxFlowBottom = Math.max(maxFlowBottom, band.y + p.flowHeight);
      maxNativeBottom = Math.max(maxNativeBottom, bandNativeY + p.height);
      const translatedPaint = translateRect(p.paintBounds, band.x, bandNativeY);
      paintBounds =
        paintBounds === null
          ? translatedPaint
          : unionRects(paintBounds, translatedPaint);

      paragraphOffset += p.paragraphText.length;
    }

    this.paragraphText = paragraphParts.join("");
    this.width = maxRight;
    this.flowHeight = maxFlowBottom;
    this.height = Math.max(maxFlowBottom, maxNativeBottom);
    this.paintBounds =
      paintBounds ??
      Object.freeze({ x: 0, y: 0, width: maxRight, height: this.height });
    this.unresolvedCodepoints = Object.freeze([...unresolved]);
    this.sourceGraphemeBoundaries = Object.freeze(
      [...graphemes].sort((a, b) => a - b),
    );
    this.lines = Object.freeze(lines);
    this.flowLines = Object.freeze(flowLines);
    this.textRuns = Object.freeze(textRuns);
    this.placeholders = Object.freeze(placeholders);
    if (inlineContexts.length > 0) {
      this.inlineContexts = Object.freeze(inlineContexts);
    }
    this.#bandLineOffsets = Object.freeze(bandLineOffsets);
    this.#bandParagraphOffsets = Object.freeze(bandParagraphOffsets);

    const totalParagraphLength = paragraphOffset;
    const selfBands = this.bands;
    const selfParagraphOffsets = this.#bandParagraphOffsets;
    this.offsetMap = Object.freeze({
      sourceLength: sourceText.length,
      paragraphLength: totalParagraphLength,
      sourceToParagraph(
        offset: number,
        bias: ParagraphOffsetBias = "strict",
      ): number {
        const clamped = Math.max(0, Math.min(sourceText.length, offset));
        for (let i = 0; i < selfBands.length; i += 1) {
          const band = selfBands[i]!;
          if (clamped < band.end || i === selfBands.length - 1) {
            return (
              selfParagraphOffsets[i]! +
              band.paragraph.offsetMap.sourceToParagraph(
                clamped - band.start,
                bias,
              )
            );
          }
        }
        return totalParagraphLength;
      },
      paragraphToSource(offset: number): number {
        const clamped = Math.max(0, Math.min(totalParagraphLength, offset));
        for (let i = 0; i < selfBands.length; i += 1) {
          const band = selfBands[i]!;
          const pStart = selfParagraphOffsets[i]!;
          const pEnd = pStart + band.paragraph.paragraphText.length;
          if (clamped < pEnd || i === selfBands.length - 1) {
            return (
              band.start +
              band.paragraph.offsetMap.paragraphToSource(clamped - pStart)
            );
          }
        }
        return sourceText.length;
      },
    });

    registerParagraphIntrinsicGeometryView(this, first.paragraph);
  }

  get disposed(): boolean {
    return this.#disposed || this.bands.some((band) => band.paragraph.disposed);
  }

  #bandIndexForOffset(sourceOffset: number, affinity: CaretAffinity): number {
    const clamped = Math.max(0, Math.min(this.sourceText.length, sourceOffset));
    for (let i = 0; i < this.bands.length; i += 1) {
      const band = this.bands[i]!;
      if (clamped < band.end) return i;
      if (
        clamped === band.end &&
        (affinity === "upstream" || i === this.bands.length - 1)
      ) {
        return i;
      }
    }
    return this.bands.length - 1;
  }

  #bandIndexForY(y: number): number {
    for (let i = 0; i < this.bands.length; i += 1) {
      const band = this.bands[i]!;
      if (
        y < band.y + band.paragraph.flowHeight ||
        i === this.bands.length - 1
      ) {
        return i;
      }
    }
    return this.bands.length - 1;
  }

  hitTest(x: number, y: number): ParagraphIntrinsicHit {
    const index = this.#bandIndexForY(y);
    const band = this.bands[index]!;
    const bandNativeY = band.y + band.paragraph.nativeOriginY;
    const hit = band.paragraph.hitTest(x - band.x, y - bandNativeY);
    return Object.freeze({
      sourceOffset: band.start + hit.sourceOffset,
      paragraphOffset: this.#bandParagraphOffsets[index]! + hit.paragraphOffset,
      affinity: hit.affinity,
      ...(hit.formattingContext === undefined
        ? {}
        : { formattingContext: hit.formattingContext }),
    });
  }

  visualCaretNeighbor(
    sourceOffset: number,
    affinity: CaretAffinity,
    direction: VisualCaretDirection,
    formattingContext?: ParagraphFormattingContextAddress,
  ): ParagraphIntrinsicHit | null {
    const index = this.#bandIndexForOffset(sourceOffset, affinity);
    const band = this.bands[index]!;
    const localOffset = Math.max(
      0,
      Math.min(band.end - band.start, sourceOffset - band.start),
    );
    const neighbor = band.paragraph.visualCaretNeighbor(
      localOffset,
      affinity,
      direction,
      formattingContext,
    );
    if (neighbor !== null) {
      return Object.freeze({
        sourceOffset: band.start + neighbor.sourceOffset,
        paragraphOffset:
          this.#bandParagraphOffsets[index]! + neighbor.paragraphOffset,
        affinity: neighbor.affinity,
        ...(neighbor.formattingContext === undefined
          ? {}
          : { formattingContext: neighbor.formattingContext }),
      });
    }
    // Cross the soft-wrap seam between bands seamlessly.
    if (direction === "right" && index + 1 < this.bands.length) {
      const nextIndex = index + 1;
      const nextBand = this.bands[nextIndex]!;
      const crossed = nextBand.paragraph.visualCaretNeighbor(
        0,
        "downstream",
        "right",
      );
      if (crossed !== null) {
        return Object.freeze({
          sourceOffset: nextBand.start + crossed.sourceOffset,
          paragraphOffset:
            this.#bandParagraphOffsets[nextIndex]! + crossed.paragraphOffset,
          affinity: crossed.affinity,
          ...(crossed.formattingContext === undefined
            ? {}
            : { formattingContext: crossed.formattingContext }),
        });
      }
      return Object.freeze({
        sourceOffset: nextBand.start,
        paragraphOffset: this.#bandParagraphOffsets[nextIndex]!,
        affinity: "downstream",
      });
    }
    if (direction === "left" && index > 0) {
      const prevIndex = index - 1;
      const prevBand = this.bands[prevIndex]!;
      const prevLen = prevBand.end - prevBand.start;
      const crossed = prevBand.paragraph.visualCaretNeighbor(
        prevLen,
        "upstream",
        "left",
      );
      if (crossed !== null) {
        return Object.freeze({
          sourceOffset: prevBand.start + crossed.sourceOffset,
          paragraphOffset:
            this.#bandParagraphOffsets[prevIndex]! + crossed.paragraphOffset,
          affinity: crossed.affinity,
          ...(crossed.formattingContext === undefined
            ? {}
            : { formattingContext: crossed.formattingContext }),
        });
      }
      return Object.freeze({
        sourceOffset: prevBand.end,
        paragraphOffset:
          this.#bandParagraphOffsets[prevIndex]! +
          prevBand.paragraph.paragraphText.length,
        affinity: "upstream",
      });
    }
    return null;
  }

  caretRect(
    sourceOffset: number,
    affinity: CaretAffinity,
    formattingContext?: ParagraphFormattingContextAddress,
  ): ParagraphIntrinsicCaret {
    const index = this.#bandIndexForOffset(sourceOffset, affinity);
    const band = this.bands[index]!;
    const bandNativeY = band.y + band.paragraph.nativeOriginY;
    const localOffset = Math.max(
      0,
      Math.min(band.end - band.start, sourceOffset - band.start),
    );
    const caret = band.paragraph.caretRect(
      localOffset,
      affinity,
      formattingContext,
    );
    return Object.freeze({
      sourceOffset: band.start + caret.sourceOffset,
      paragraphOffset:
        this.#bandParagraphOffsets[index]! + caret.paragraphOffset,
      affinity: caret.affinity,
      lineIndex: this.#bandLineOffsets[index]! + caret.lineIndex,
      direction: caret.direction,
      rect: translateRect(caret.rect, band.x, bandNativeY),
      ...(caret.formattingContext === undefined
        ? {}
        : { formattingContext: caret.formattingContext }),
    });
  }

  selectionRects(sourceRange: ParagraphRange): ParagraphIntrinsicSelection {
    const start = Math.max(
      0,
      Math.min(this.sourceText.length, sourceRange.start),
    );
    const end = Math.max(
      start,
      Math.min(this.sourceText.length, sourceRange.end),
    );
    const rects: DirectedTextRect[] = [];
    for (const band of this.bands) {
      const localStart = Math.max(start, band.start) - band.start;
      const localEnd = Math.min(end, band.end) - band.start;
      if (localEnd <= localStart) continue;
      const bandNativeY = band.y + band.paragraph.nativeOriginY;
      const selection = band.paragraph.selectionRects({
        start: localStart,
        end: localEnd,
      });
      for (const r of selection.rects) {
        rects.push(translateDirectedRect(r, band.x, bandNativeY));
      }
    }
    return Object.freeze({
      sourceRange: Object.freeze({ start, end }),
      paragraphRange: Object.freeze({
        start: this.offsetMap.sourceToParagraph(start, "floor"),
        end: this.offsetMap.sourceToParagraph(end, "ceil"),
      }),
      rects: Object.freeze(rects),
    });
  }

  selectionLineRects(sourceRange: ParagraphRange): readonly DirectedTextRect[] {
    const start = Math.max(
      0,
      Math.min(this.sourceText.length, sourceRange.start),
    );
    const end = Math.max(
      start,
      Math.min(this.sourceText.length, sourceRange.end),
    );
    const rects: DirectedTextRect[] = [];
    for (const band of this.bands) {
      const localStart = Math.max(start, band.start) - band.start;
      const localEnd = Math.min(end, band.end) - band.start;
      if (localEnd <= localStart) continue;
      const bandNativeY = band.y + band.paragraph.nativeOriginY;
      const bandRects =
        band.paragraph.selectionLineRects?.({
          start: localStart,
          end: localEnd,
        }) ??
        band.paragraph.selectionRects({ start: localStart, end: localEnd })
          .rects;
      for (const r of bandRects) {
        rects.push(translateDirectedRect(r, band.x, bandNativeY));
      }
    }
    return Object.freeze(rects);
  }

  paint(surface: RasterSurface, x: number, y: number): void {
    for (const band of this.bands) {
      band.paragraph.paint(
        surface,
        x + band.x,
        y + band.y + band.paragraph.nativeOriginY,
      );
    }
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    for (const band of this.bands) {
      band.paragraph.dispose();
    }
  }

  [Symbol.dispose](): void {
    this.dispose();
  }
}

function translateDirectedRect(
  rect: DirectedTextRect,
  dx: number,
  dy: number,
): DirectedTextRect {
  return Object.freeze({
    x: rect.x + dx,
    y: rect.y + dy,
    width: rect.width,
    height: rect.height,
    direction: rect.direction,
  });
}
