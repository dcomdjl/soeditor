import type { CanvasKit, RectWithDirection } from "canvaskit-wasm";

import type { ParagraphGeometry } from "./paragraph-word-break.js";
import { ParagraphLayoutError, TextIndexMap } from "@soeditor/render-kernel";
import type {
  DirectedTextRect,
  ParagraphHit,
  ParagraphLineFragment,
  ParagraphPlaceholder,
  ParagraphPlaceholderRect,
  VisualCaretDirection,
} from "@soeditor/render-kernel";

/** Stateless geometry used by the artifact's lazily cached caret-stop graph. */
export interface VisualCaretStop extends ParagraphHit {
  readonly lineOrder: number;
  readonly x: number;
}

export function normalizeDirectedRects(
  rects: readonly RectWithDirection[],
  canvasKit: CanvasKit,
): readonly DirectedTextRect[] {
  return Object.freeze(
    rects.map(({ rect, dir }) =>
      Object.freeze({
        x: rect[0]!,
        y: rect[1]!,
        width: rect[2]! - rect[0]!,
        height: rect[3]! - rect[1]!,
        direction:
          dir.value === canvasKit.TextDirection.RTL.value ? "rtl" : "ltr",
      }),
    ),
  );
}

export function normalizePlaceholderRects(
  rects: readonly RectWithDirection[],
  placeholders: readonly ParagraphPlaceholder[],
  canvasKit: CanvasKit,
): readonly ParagraphPlaceholderRect[] {
  if (rects.length !== placeholders.length) {
    throw new ParagraphLayoutError(
      `CanvasKit returned ${rects.length} placeholder rects for ${placeholders.length} placeholders`,
    );
  }
  const normalized = normalizeDirectedRects(rects, canvasKit);
  return Object.freeze(
    normalized.map((rect, index) =>
      Object.freeze({
        ...rect,
        id: placeholders[index]!.id,
        offset: placeholders[index]!.offset,
      }),
    ),
  );
}

export function createVisualCaretStops(
  paragraph: ParagraphGeometry,
  indexMap: TextIndexMap,
  lines: readonly ParagraphLineFragment[],
  placeholders: readonly ParagraphPlaceholderRect[],
  canvasKit: CanvasKit,
  defaultDirection: "ltr" | "rtl",
): readonly VisualCaretStop[] {
  const candidates: VisualCaretStop[] = [];
  const boundaries = indexMap.graphemeBoundaries;
  const hardBreakRanges = new Set(
    lines.flatMap((line) =>
      line.hardBreak && line.endIncludingNewline > line.endOffset
        ? [`${line.endOffset}:${line.endIncludingNewline}`]
        : [],
    ),
  );
  for (let index = 0; index + 1 < boundaries.length; index += 1) {
    const start = boundaries[index]!;
    const end = boundaries[index + 1]!;
    if (hardBreakRanges.has(`${start}:${end}`)) {
      // SkParagraph may expose a zero-width rect for the newline on the
      // preceding line. Editors have no durable caret inside that consumed
      // grapheme: visual movement crosses directly from line end to the next
      // line's downstream start.
      continue;
    }
    const nativeRects = normalizeDirectedRects(
      paragraph.getRectsForRange(
        start,
        end,
        canvasKit.RectHeightStyle.Tight,
        canvasKit.RectWidthStyle.Tight,
      ),
      canvasKit,
    );
    const rects =
      nativeRects.length > 0
        ? nativeRects
        : placeholders.filter(
            (placeholder) => placeholder.offset === start && end === start + 1,
          );
    for (const rect of rects) {
      const lineOrder = lineOrderForRect(lines, rect);
      if (lineOrder === null) {
        continue;
      }
      const leading = rect.direction === "rtl" ? rect.x + rect.width : rect.x;
      const trailing = rect.direction === "rtl" ? rect.x : rect.x + rect.width;
      candidates.push(
        Object.freeze({
          offset: start,
          affinity: "downstream",
          lineOrder,
          x: leading,
        }),
        Object.freeze({
          offset: end,
          affinity: "upstream",
          lineOrder,
          x: trailing,
        }),
      );
    }
  }

  const candidateKeys = new Set(
    candidates.map(
      (candidate) =>
        `${candidate.lineOrder}:${candidate.offset}:${candidate.affinity}`,
    ),
  );
  for (let lineOrder = 0; lineOrder < lines.length; lineOrder += 1) {
    const line = lines[lineOrder]!;
    if (!candidateKeys.has(`${lineOrder}:${line.startOffset}:downstream`)) {
      candidates.push(
        Object.freeze({
          offset: line.startOffset,
          affinity: "downstream",
          lineOrder,
          x: defaultDirection === "rtl" ? line.x + line.width : line.x,
        }),
      );
    }
    if (!candidateKeys.has(`${lineOrder}:${line.endOffset}:upstream`)) {
      candidates.push(
        Object.freeze({
          offset: line.endOffset,
          affinity: "upstream",
          lineOrder,
          x: defaultDirection === "rtl" ? line.x : line.x + line.width,
        }),
      );
    }
  }

  candidates.sort(
    (left, right) =>
      left.lineOrder - right.lineOrder ||
      left.x - right.x ||
      left.offset - right.offset ||
      (left.affinity === "upstream" ? -1 : 1),
  );
  const stops: VisualCaretStop[] = [];
  for (const candidate of candidates) {
    const previous = stops[stops.length - 1];
    if (
      previous !== undefined &&
      previous.lineOrder === candidate.lineOrder &&
      previous.offset === candidate.offset &&
      Math.abs(previous.x - candidate.x) <= 0.001
    ) {
      continue;
    }
    stops.push(candidate);
  }
  return Object.freeze(stops);
}

export function resolveVisualCaretNeighbor(
  stops: readonly VisualCaretStop[],
  offset: number,
  affinity: ParagraphHit["affinity"],
  direction: VisualCaretDirection,
  defaultDirection: "ltr" | "rtl",
): ParagraphHit | null {
  if (stops.length === 0) {
    return null;
  }

  const matching = stops.filter((stop) => stop.offset === offset);
  const current =
    matching.find((stop) => stop.affinity === affinity) ??
    matching[0] ??
    closestVisualCaretStop(stops, offset, affinity);

  const lineStops = stops.filter(
    (stop) => stop.lineOrder === current.lineOrder,
  );
  const currentIndex = lineStops.indexOf(current);
  const adjacentIndex = currentIndex + (direction === "left" ? -1 : 1);
  const adjacent = lineStops[adjacentIndex];
  if (adjacent !== undefined) {
    return caretHit(adjacent);
  }

  const nextLineOrder =
    direction === "left"
      ? defaultDirection === "ltr"
        ? current.lineOrder - 1
        : current.lineOrder + 1
      : defaultDirection === "ltr"
        ? current.lineOrder + 1
        : current.lineOrder - 1;
  const nextLineStops = stops.filter(
    (stop) => stop.lineOrder === nextLineOrder,
  );
  if (nextLineStops.length === 0) {
    return null;
  }
  const next =
    direction === "left"
      ? nextLineStops[nextLineStops.length - 1]!
      : nextLineStops[0]!;
  return caretHit(next);
}

/**
 * A valid Lexical selection can point into source text hidden by
 * maxLines/ellipsis. CanvasKit intentionally exposes no geometry for that
 * suffix, so canonicalize it to the nearest painted caret stop instead of
 * turning an ordinary arrow key into a terminal Surface failure.
 */
function closestVisualCaretStop(
  stops: readonly VisualCaretStop[],
  offset: number,
  affinity: ParagraphHit["affinity"],
): VisualCaretStop {
  let closest = stops[0]!;
  let closestDistance = Math.abs(closest.offset - offset);
  for (let index = 1; index < stops.length; index += 1) {
    const candidate = stops[index]!;
    const distance = Math.abs(candidate.offset - offset);
    if (
      distance < closestDistance ||
      (distance === closestDistance &&
        candidate.affinity === affinity &&
        closest.affinity !== affinity)
    ) {
      closest = candidate;
      closestDistance = distance;
    }
  }
  return closest;
}

function lineOrderForRect(
  lines: readonly ParagraphLineFragment[],
  rect: DirectedTextRect,
): number | null {
  if (
    !Number.isFinite(rect.x) ||
    !Number.isFinite(rect.y) ||
    !Number.isFinite(rect.width) ||
    !Number.isFinite(rect.height)
  ) {
    throw new ParagraphLayoutError(
      "CanvasKit returned non-finite visual caret geometry",
    );
  }
  let bestOrder: number | null = null;
  let bestOverlap = -1;
  for (let lineOrder = 0; lineOrder < lines.length; lineOrder += 1) {
    const line = lines[lineOrder]!;
    const overlap =
      Math.min(rect.y + rect.height, line.y + line.height) -
      Math.max(rect.y, line.y);
    if (overlap > bestOverlap) {
      bestOverlap = overlap;
      bestOrder = lineOrder;
    }
  }
  return bestOrder;
}

function caretHit(stop: VisualCaretStop): ParagraphHit {
  return Object.freeze({
    offset: stop.offset,
    affinity: stop.affinity,
  });
}
