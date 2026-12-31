import type { LayoutRect } from "../shared/geometry.js";
import type { BlockLayout, BlockLine, CaretAffinity } from "./types.js";
import type {
  ParagraphIntrinsicCaret,
  ParagraphIntrinsicLayout,
  ParagraphFormattingContextAddress,
} from "./paragraph-intrinsic-layout.js";

/** One native caret query together with its owning structural visual line. */
export interface BlockCaretOccurrence extends ParagraphIntrinsicCaret {
  readonly blockKey: string;
  /** Identity retained from the current immutable BlockLayout. */
  readonly line: BlockLine;
  /** Flow-local native geometry; the structural line never replaces it. */
  readonly rect: LayoutRect;
}

export function caretOccurrenceForOffset(
  block: BlockLayout,
  offset: number,
  affinity: CaretAffinity = "downstream",
  formattingContext?: ParagraphFormattingContextAddress,
): BlockCaretOccurrence | null {
  if (block.paragraph === undefined || block.paragraphOrigin === undefined) {
    return null;
  }
  const caret = block.paragraph.caretRect(offset, affinity, formattingContext);
  const line = (block.visualLines ?? block.lines)[caret.lineIndex];
  if (line === undefined || !paragraphOwnsLine(block.paragraph, line)) {
    return null;
  }
  return Object.freeze({
    ...caret,
    blockKey: block.key,
    line,
    rect: Object.freeze({
      x: block.paragraphOrigin.x + caret.rect.x,
      y: block.paragraphOrigin.y + caret.rect.y,
      width: 1,
      height: caret.rect.height,
    }),
  });
}

/**
 * Resolve which visual line owns a block-local offset.
 * Soft-wrap seams use affinity; hard-`\n` residual offsets belong to the next line.
 */
export function resolveLineForOffset(
  block: BlockLayout,
  offset: number,
  affinity: CaretAffinity = "downstream",
  formattingContext?: ParagraphFormattingContextAddress,
): { readonly line: BlockLine; readonly offset: number } | null {
  if (block.lines.length === 0 || block.paragraph === undefined) {
    return null;
  }
  const clamped = Math.max(0, Math.min(offset, block.text.length));
  const caret = block.paragraph.caretRect(clamped, affinity, formattingContext);
  return {
    line:
      (block.visualLines ?? block.lines)[caret.lineIndex] ??
      block.lines.at(-1)!,
    offset: caret.sourceOffset,
  };
}

/** Caret rect from block-local offset (default downstream affinity). */
export function caretRectForOffset(
  block: BlockLayout,
  offset: number,
  lineHeight: number,
  affinity: CaretAffinity = "downstream",
  formattingContext?: ParagraphFormattingContextAddress,
): LayoutRect {
  if (block.paragraph === undefined || block.paragraphOrigin === undefined) {
    return Object.freeze({ x: 0, y: 0, width: 1, height: lineHeight });
  }
  const caret = block.paragraph.caretRect(offset, affinity, formattingContext);
  return Object.freeze({
    x: block.paragraphOrigin.x + caret.rect.x,
    y: block.paragraphOrigin.y + caret.rect.y,
    width: 1,
    height: caret.rect.height,
  });
}

/**
 * Affinity implied by which visual line was hit.
 * Soft-wrap start of a continuation line → downstream; end of a wrapping line → upstream.
 */
export function affinityForHitLine(
  block: BlockLayout,
  lineIndex: number,
  offset: number,
): CaretAffinity {
  const lines = block.visualLines ?? block.lines;
  const line = lines[lineIndex];
  if (line === undefined) {
    return "downstream";
  }
  const prev = lines[lineIndex - 1];
  if (
    prev !== undefined &&
    offset === line.startOffset &&
    prev.displayEnd === line.startOffset
  ) {
    return "downstream";
  }
  const next = lines[lineIndex + 1];
  if (
    next !== undefined &&
    offset === line.displayEnd &&
    next.startOffset === line.displayEnd
  ) {
    return "upstream";
  }
  return "downstream";
}

/** Validate the exact native paragraph behind a retained visual line. */
export function paragraphOwnsLine(
  paragraph: ParagraphIntrinsicLayout,
  line: BlockLine,
): boolean {
  if (paragraph.disposed) return false;
  if (
    paragraph.id === line.paragraphId &&
    paragraph.fontRevision === line.fontRevision
  )
    return true;
  return (
    paragraph.inlineContexts?.some((context) =>
      paragraphOwnsLine(context.paragraph, line),
    ) === true
  );
}
