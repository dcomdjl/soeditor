import type { LayoutRect } from "../shared/geometry.js";
import type { BlockLayout } from "../layout/types.js";

/**
 * Pure selection geometry shared by display-list compilation and geometry
 * tests. Horizontal bounds come from SkParagraph; shaped line boxes own the
 * vertical extent. Structural breaks receive a visible virtual-space marker.
 */
export function selectionHighlightRects(
  block: BlockLayout,
  start: number,
  end: number,
  includesBlockBreak = false,
): LayoutRect[] {
  const lo = Math.min(start, end);
  const hi = Math.max(start, end);
  const rects: LayoutRect[] = [];
  if (lo < hi) {
    rects.push(...paragraphRangeRects(block, lo, hi));
    for (const line of block.visualLines ?? block.lines) {
      if (
        line.endOffset > line.displayEnd &&
        lo <= line.displayEnd &&
        hi >= line.endOffset
      ) {
        rects.push(breakHighlightRect(line));
      }
    }
  }
  if (includesBlockBreak) {
    const lastLine = block.lines[block.lines.length - 1];
    if (lastLine !== undefined) {
      rects.push(breakHighlightRect(lastLine));
    }
  }
  return rects;
}

/**
 * Tight SkParagraph range geometry for inline product chrome.
 *
 * Selection owns full shaped line boxes so empty leading remains selectable;
 * CSS inline backgrounds instead follow the font-owned range box. Keeping the
 * two paths separate prevents product chrome from inheriting selection-only
 * vertical expansion.
 */
export function textRangeChromeRects(
  block: BlockLayout,
  start: number,
  end: number,
): LayoutRect[] {
  const lo = Math.min(start, end);
  const hi = Math.max(start, end);
  return lo < hi
    ? unifyRectHeightsPerLine(block, paragraphTightRangeRects(block, lo, hi))
    : [];
}

/**
 * SkParagraph returns one tight box per shaped run, and each run's height
 * follows its own (possibly fallback) font metrics. CSS inline backgrounds
 * keep one height per line, so mixed CJK/Latin ranges would otherwise paint a
 * ragged chrome edge. Rects sharing a visual line are stretched to the union
 * of their vertical extents; a line with a single rect is untouched.
 */
export function unifyRectHeightsPerLine(
  block: BlockLayout,
  rects: readonly LayoutRect[],
): LayoutRect[] {
  const lineOf = rects.map((rect) =>
    lineWithGreatestVerticalOverlap(block, rect),
  );
  const extents = new Map<unknown, { top: number; bottom: number }>();
  rects.forEach((rect, index) => {
    const line = lineOf[index];
    if (line === undefined) return;
    const extent = extents.get(line);
    const bottom = rect.y + rect.height;
    if (extent === undefined) extents.set(line, { top: rect.y, bottom });
    else {
      extent.top = Math.min(extent.top, rect.y);
      extent.bottom = Math.max(extent.bottom, bottom);
    }
  });
  return rects.map((rect, index) => {
    const line = lineOf[index];
    const extent = line === undefined ? undefined : extents.get(line);
    if (
      extent === undefined ||
      (extent.top === rect.y && extent.bottom === rect.y + rect.height)
    ) {
      return rect;
    }
    return Object.freeze({
      x: rect.x,
      y: extent.top,
      width: rect.width,
      height: extent.bottom - extent.top,
    });
  });
}

function breakHighlightRect(line: BlockLayout["lines"][number]): LayoutRect {
  return Object.freeze({
    x: line.x + line.width,
    y: line.y,
    width: Math.max(1, line.height * 0.35),
    height: line.height,
  });
}

function paragraphRangeRects(
  block: BlockLayout,
  start: number,
  end: number,
): LayoutRect[] {
  if (
    block.paragraph?.selectionLineRects !== undefined &&
    block.paragraphOrigin !== undefined
  ) {
    const origin = block.paragraphOrigin;
    return block.paragraph.selectionLineRects({ start, end }).map((rect) =>
      Object.freeze({
        x: origin.x + rect.x,
        y: origin.y + rect.y,
        width: rect.width,
        height: rect.height,
      }),
    );
  }
  return paragraphTightRangeRects(block, start, end).flatMap((rect) => {
    const line = lineWithGreatestVerticalOverlap(block, rect);
    return line === undefined
      ? []
      : [
          Object.freeze({
            x: rect.x,
            y: line.nativeRect.y,
            width: rect.width,
            height: line.nativeRect.height,
          }),
        ];
  });
}

function paragraphTightRangeRects(
  block: BlockLayout,
  start: number,
  end: number,
): LayoutRect[] {
  const paragraph = block.paragraph;
  const origin = block.paragraphOrigin;
  if (paragraph === undefined || origin === undefined || start >= end) {
    return [];
  }
  return paragraph.selectionRects({ start, end }).rects.map((rect) =>
    Object.freeze({
      x: origin.x + rect.x,
      y: origin.y + rect.y,
      width: rect.width,
      height: rect.height,
    }),
  );
}

function lineWithGreatestVerticalOverlap(
  block: BlockLayout,
  rect: LayoutRect,
): BlockLayout["lines"][number] | undefined {
  let bestLine: BlockLayout["lines"][number] | undefined;
  let bestOverlap = 0;
  for (const line of block.visualLines ?? block.lines) {
    const overlap =
      Math.min(
        rect.y + rect.height,
        line.nativeRect.y + line.nativeRect.height,
      ) - Math.max(rect.y, line.nativeRect.y);
    const horizontalOverlap =
      Math.min(rect.x + rect.width, line.nativeRect.x + line.nativeRect.width) -
      Math.max(rect.x, line.nativeRect.x);
    if (
      horizontalOverlap >= 0 &&
      (overlap > bestOverlap ||
        (overlap === bestOverlap &&
          overlap > 0 &&
          line.nativeRect.height < (bestLine?.nativeRect.height ?? Infinity)))
    ) {
      bestLine = line;
      bestOverlap = overlap;
    }
  }
  return bestLine;
}
