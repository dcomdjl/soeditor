import {
  affinityForHitLine,
  resolveLineForOffset,
  blockForKey,
  hasInlineDecorationCaretRunAtOffset,
  INLINE_VALUE_EDGE_PART_ID,
  resolveInlineDecorationCaretStop,
  resolveInlineCaretActionAtOffset,
  isPresentationInlineCaretAction,
  editableBlocksInLayout,
  gridCellForBlockKey,
  TextIndexMap,
} from "@soeditor/render-kernel";
import type {
  BlockLayout,
  CanvasInlineCaretStop,
  CaretAffinity,
  DocumentLayout,
} from "@soeditor/render-kernel";
import type { BlockOffsetPoint, VisualSelection } from "./selection-types.js";

export type CanvasArrowDirection = "left" | "right" | "up" | "down";
export type CanvasDeleteDirection = "backward" | "forward";
export type CanvasDeleteGranularity = "character" | "word";

export interface VisualNavigationResult {
  readonly anchor: BlockOffsetPoint;
  readonly focus: BlockOffsetPoint;
  /** One-shot semantic transition used only while writing the target selection. */
  readonly anchorInlineCaret?: CanvasInlineCaretStop;
  /** One-shot semantic transition used only while writing the target selection. */
  readonly focusInlineCaret?: CanvasInlineCaretStop;
  readonly focusAffinity: CaretAffinity;
  readonly preferredX: number | null;
}

export interface VisualDeleteRange {
  readonly anchor: BlockOffsetPoint;
  readonly focus: BlockOffsetPoint;
}

/**
 * Resolve one Canvas arrow-key gesture from immutable formal layout geometry.
 * Lexical remains the selection truth; this function only derives its target.
 */
export function navigateVisualSelection(
  layout: DocumentLayout,
  selection: VisualSelection,
  direction: CanvasArrowDirection,
  extend: boolean,
  currentAffinity: CaretAffinity = "downstream",
  preferredX: number | null = null,
): VisualNavigationResult | null {
  if (!extend && !selection.collapsed) {
    const [start, end] = orderedPoints(
      layout,
      selection.anchor,
      selection.focus,
    );
    const horizontalCollapse =
      direction === "left" || direction === "right"
        ? physicalHorizontalRangeCollapse(layout, start, end, direction)
        : null;
    const focus =
      horizontalCollapse?.point ??
      (direction === "left" || direction === "up" ? start : end);
    return {
      anchor: focus,
      focus,
      focusAffinity:
        horizontalCollapse?.affinity ??
        horizontalAffinity(
          blockForPoint(layout, focus),
          focus.offset,
          direction === "left" || direction === "up" ? "left" : "right",
        ),
      preferredX: null,
    };
  }

  const moved =
    direction === "left" || direction === "right"
      ? moveHorizontal(layout, selection.focus, direction, currentAffinity)
      : moveVertical(
          layout,
          selection.focus,
          direction,
          currentAffinity,
          preferredX,
        );
  if (moved === null) {
    return null;
  }
  return {
    anchor: extend ? selection.anchor : moved.point,
    focus: moved.point,
    ...(extend || moved.inlineCaret === undefined
      ? {}
      : { anchorInlineCaret: moved.inlineCaret }),
    ...(moved.inlineCaret === undefined
      ? {}
      : { focusInlineCaret: moved.inlineCaret }),
    focusAffinity: moved.affinity,
    preferredX: moved.preferredX,
  };
}

/** Home/End query the actual source line, including an inner formatting context. */
export function navigateVisualSelectionToLineBoundary(
  layout: DocumentLayout,
  selection: VisualSelection,
  edge: "start" | "end",
  extend: boolean,
  currentAffinity: CaretAffinity = "downstream",
  scope: "line" | "document" = "line",
): VisualNavigationResult | null {
  const blocks = editableBlocksInLayout(layout);
  const block =
    scope === "document"
      ? edge === "start"
        ? blocks[0]
        : blocks.at(-1)
      : blockForPoint(layout, selection.focus);
  if (block?.paragraph === undefined) return null;
  const resolved =
    scope === "document"
      ? resolveLineForOffset(
          block,
          edge === "start" ? 0 : block.text.length,
          edge === "start" ? "downstream" : "upstream",
        )
      : resolveLineForOffset(
          block,
          selection.focus.offset,
          currentAffinity,
          selection.focus.formattingContext,
        );
  if (resolved === null) return null;
  const line = resolved.line;
  const focus =
    scope === "document"
      ? {
          blockKey: block.key,
          offset: edge === "start" ? 0 : block.text.length,
        }
      : pointForParagraphPosition(
          block,
          edge === "start" ? line.x : line.x + line.width,
          line.y + line.height / 2,
        );
  const offset = focus.offset;
  const lineIndex = (block.visualLines ?? block.lines).indexOf(line);
  const affinity =
    offset === line.startOffset
      ? "downstream"
      : offset === line.displayEnd
        ? "upstream"
        : affinityForHitLine(block, lineIndex, offset);
  const inlineCaret = inlineCaretForNavigationStop(block, offset, affinity);
  return {
    anchor: extend ? selection.anchor : focus,
    focus,
    focusAffinity: affinity,
    preferredX: null,
    ...(!extend && inlineCaret !== undefined
      ? { anchorInlineCaret: inlineCaret }
      : {}),
    ...(inlineCaret !== undefined ? { focusInlineCaret: inlineCaret } : {}),
  };
}

/** Derive the exact formal-layout range consumed by a beforeinput deletion. */
export function deletionRangeForVisualSelection(
  layout: DocumentLayout,
  selection: VisualSelection,
  direction: CanvasDeleteDirection,
  granularity: CanvasDeleteGranularity,
): VisualDeleteRange | null {
  if (!selection.collapsed) {
    return { anchor: selection.anchor, focus: selection.focus };
  }

  let moved =
    granularity === "character"
      ? moveLogical(layout, selection.focus, direction)
      : moveWord(layout, selection.focus, direction);
  if (moved === null) {
    return null;
  }
  moved = expandWholeAtomicBlockDeletion(
    layout,
    selection.focus,
    moved,
    direction,
  );
  return direction === "backward"
    ? { anchor: moved.point, focus: selection.focus }
    : { anchor: selection.focus, focus: moved.point };
}

function expandWholeAtomicBlockDeletion(
  layout: DocumentLayout,
  origin: BlockOffsetPoint,
  moved: MovementResult,
  direction: CanvasDeleteDirection,
): MovementResult {
  if (moved.point.blockKey === origin.blockKey) {
    return moved;
  }
  const block = blockForPoint(layout, moved.point);
  const spansWholeBlock = block?.atomRuns?.some(
    (atom) => atom.start === 0 && atom.end === block.text.length,
  );
  if (block === undefined || spansWholeBlock !== true) {
    return moved;
  }
  const offset = direction === "backward" ? 0 : block.text.length;
  return {
    point: { blockKey: block.key, offset },
    affinity: horizontalAffinity(
      block,
      offset,
      direction === "backward" ? "left" : "right",
    ),
    preferredX: null,
  };
}

interface MovementResult {
  readonly point: BlockOffsetPoint;
  readonly inlineCaret?: CanvasInlineCaretStop;
  readonly affinity: CaretAffinity;
  readonly preferredX: number | null;
}

function physicalHorizontalRangeCollapse(
  layout: DocumentLayout,
  start: BlockOffsetPoint,
  end: BlockOffsetPoint,
  direction: "left" | "right",
): Readonly<{
  readonly point: BlockOffsetPoint;
  readonly affinity: CaretAffinity;
}> | null {
  if (start.blockKey !== end.blockKey) return null;
  const block = blockForPoint(layout, start);
  if (block?.paragraph === undefined) return null;
  const startCaret = block.paragraph.caretRect(
    start.offset,
    "downstream",
    start.formattingContext,
  );
  const endCaret = block.paragraph.caretRect(
    end.offset,
    "upstream",
    end.formattingContext,
  );
  if (startCaret.lineIndex !== endCaret.lineIndex) return null;
  const startX = startCaret.rect.x;
  const endX = endCaret.rect.x;
  if (!Number.isFinite(startX) || !Number.isFinite(endX)) return null;
  const chooseStart = direction === "left" ? startX <= endX : startX >= endX;
  return chooseStart
    ? Object.freeze({ point: start, affinity: "downstream" as const })
    : Object.freeze({ point: end, affinity: "upstream" as const });
}

function moveHorizontal(
  layout: DocumentLayout,
  point: BlockOffsetPoint,
  direction: "left" | "right",
  currentAffinity: CaretAffinity,
): MovementResult | null {
  const blocks = editableBlocksInLayout(layout);
  const blockIndex = blocks.findIndex((block) => block.key === point.blockKey);
  if (blockIndex < 0) {
    return null;
  }
  const block = blocks[blockIndex]!;
  if (
    block.paragraph === undefined ||
    block.paragraphResource?.artifact.visualCaretNeighbor === undefined
  ) {
    // Physical arrow movement cannot be reconstructed from logical UTF-16
    // order. Non-production providers without visual bidi geometry fail closed.
    return null;
  }
  let sourceOffset = point.offset;
  let affinity = currentAffinity;
  let formattingContext = point.formattingContext;
  const visited = new Set<string>();
  for (
    let step = 0;
    step <= block.paragraph.paragraphText.length + 1;
    step += 1
  ) {
    const visitKey = JSON.stringify([
      sourceOffset,
      affinity,
      formattingContext,
    ]);
    if (visited.has(visitKey)) {
      return null;
    }
    visited.add(visitKey);
    const neighbor = block.paragraph.visualCaretNeighbor(
      sourceOffset,
      affinity,
      direction,
      formattingContext,
    );
    if (neighbor === null) {
      const logicalDirection = logicalDirectionAtVisualEdge(
        block,
        point.offset,
        currentAffinity,
        direction,
      );
      return moveLogicalAcrossBlock(
        blocks,
        blockIndex,
        point,
        logicalDirection,
        currentAffinity,
      );
    }
    sourceOffset = neighbor.sourceOffset;
    affinity = neighbor.affinity;
    formattingContext = neighbor.formattingContext;
    if (
      (sourceOffset !== point.offset ||
        affinity !== currentAffinity ||
        formattingContext?.key !== point.formattingContext?.key ||
        formattingContext?.edge !== point.formattingContext?.edge) &&
      isNavigableVisualCaretStop(block, sourceOffset, affinity, true) &&
      !isInsideAtomicRun(block, sourceOffset)
    ) {
      const outerStop = inlineCaretForNavigationStop(
        block,
        sourceOffset,
        affinity,
        true,
      );
      const edgeAction =
        outerStop?.action ??
        (formattingContext?.edge === "after"
          ? "owner-after"
          : formattingContext?.edge === "before"
            ? "owner-before"
            : undefined);
      const flowSide =
        edgeAction === undefined
          ? null
          : surroundingTextSideAtOwnerEdge(block, sourceOffset, edgeAction);
      if (flowSide !== null) {
        // Crossing surrounding text onto an owner edge rests in that text,
        // exactly like a native caret beside an inline element. The owner
        // edge stays reachable through the shared owner Arrow reducer.
        return {
          point: { blockKey: block.key, offset: sourceOffset },
          affinity: flowSide,
          preferredX: null,
        };
      }
      const inlineCaret = outerStop;
      const presentationCaret =
        inlineCaret !== undefined &&
        isPresentationInlineCaretAction(inlineCaret.action)
          ? inlineCaret
          : undefined;
      return {
        point: {
          blockKey: block.key,
          offset: sourceOffset,
          ...(presentationCaret === undefined ? {} : { presentationCaret }),
          ...(formattingContext === undefined ? {} : { formattingContext }),
        },
        ...(inlineCaret === undefined ? {} : { inlineCaret }),
        affinity:
          inlineCaret === undefined
            ? textSideAffinityAtAtomSeam(block, sourceOffset, affinity)
            : contentEdgeAffinity(inlineCaret.action, affinity),
        preferredX: null,
      };
    }
  }
  return null;
}

function moveVertical(
  layout: DocumentLayout,
  point: BlockOffsetPoint,
  direction: "up" | "down",
  currentAffinity: CaretAffinity,
  preferredX: number | null,
): MovementResult | null {
  const block = blockForPoint(layout, point);
  if (block === undefined) {
    return null;
  }
  const resolved = resolveLineForOffset(
    block,
    point.offset,
    currentAffinity,
    point.formattingContext,
  );
  if (resolved === null) {
    return null;
  }
  const entries = editableBlocksInLayout(layout).flatMap((candidate) =>
    (candidate.visualLines ?? candidate.lines).map((line, lineIndex) => ({
      block: candidate,
      line,
      lineIndex,
    })),
  );
  const currentIndex = entries.findIndex(
    (entry) => entry.block.key === block.key && entry.line === resolved.line,
  );
  if (currentIndex < 0) {
    return null;
  }
  const currentX =
    block.paragraph === undefined || block.paragraphOrigin === undefined
      ? resolved.line.x
      : block.paragraphOrigin.x +
        block.paragraph.caretRect(
          point.offset,
          currentAffinity,
          point.formattingContext,
        ).rect.x;
  const desiredX = preferredX ?? currentX;
  const currentCell = gridCellForBlockKey(layout, block.key);
  const target =
    currentCell === null
      ? entries.some((entry) => entry.block.visualLines !== undefined)
        ? nearestVerticalVisualEntry(
            entries,
            currentIndex,
            resolved.line,
            desiredX,
            direction,
          )
        : entries[currentIndex + (direction === "up" ? -1 : 1)]
      : nearestVerticalGridEntry(
          entries,
          currentIndex,
          resolved.line,
          desiredX,
          direction,
        );
  if (target === undefined) {
    return {
      point,
      affinity: currentAffinity,
      preferredX: desiredX,
    };
  }
  const targetPoint = pointForParagraphPosition(
    target.block,
    desiredX,
    target.line.y + target.line.height / 2,
  );
  const offset = targetPoint.offset;
  const affinity = affinityForHitLine(target.block, target.lineIndex, offset);
  const inlineCaret = inlineCaretForNavigationStop(
    target.block,
    offset,
    affinity,
  );
  const presentationCaret =
    inlineCaret !== undefined &&
    isPresentationInlineCaretAction(inlineCaret.action)
      ? inlineCaret
      : undefined;
  return {
    point: {
      ...targetPoint,
      ...(presentationCaret === undefined ? {} : { presentationCaret }),
    },
    ...(inlineCaret === undefined ? {} : { inlineCaret }),
    affinity,
    preferredX: desiredX,
  };
}

function moveWord(
  layout: DocumentLayout,
  point: BlockOffsetPoint,
  direction: CanvasDeleteDirection,
): MovementResult | null {
  const blocks = editableBlocksInLayout(layout);
  const blockIndex = blocks.findIndex((block) => block.key === point.blockKey);
  if (blockIndex < 0) {
    return null;
  }
  const block = blocks[blockIndex]!;
  const stops = blockCaretStops(block);
  const offset = wordBoundary(
    block.text,
    stops,
    point.offset,
    direction,
    layout.textStyle.locale,
  );
  if (offset !== point.offset) {
    return {
      point: { blockKey: block.key, offset },
      affinity: horizontalAffinity(
        block,
        offset,
        direction === "backward" ? "left" : "right",
      ),
      preferredX: null,
    };
  }
  return moveLogical(layout, point, direction);
}

function wordBoundary(
  text: string,
  stops: readonly number[],
  offset: number,
  direction: CanvasDeleteDirection,
  locale: string | undefined,
): number {
  const clamped = Math.max(0, Math.min(offset, text.length));
  const segments = [
    ...new Intl.Segmenter(locale, { granularity: "word" }).segment(text),
  ].map((segment) => ({
    start: segment.index,
    end: segment.index + segment.segment.length,
    isWordLike: segment.isWordLike === true,
    isWhitespace: /^\s+$/u.test(segment.segment),
  }));
  if (direction === "backward") {
    let index = -1;
    for (let candidate = segments.length - 1; candidate >= 0; candidate -= 1) {
      const segment = segments[candidate]!;
      if (segment.start < clamped && segment.end >= clamped) {
        index = candidate;
        break;
      }
    }
    if (index < 0) {
      return clamped;
    }
    let target = segments[index]!.start;
    if (segments[index]!.isWhitespace) {
      while (index >= 0 && segments[index]!.isWhitespace) {
        target = segments[index]!.start;
        index -= 1;
      }
      if (index >= 0 && segments[index]!.isWordLike) {
        target = segments[index]!.start;
      }
    }
    return lastValue(stops.filter((stop) => stop <= target)) ?? clamped;
  }

  let index = segments.findIndex(
    (segment) => segment.start <= clamped && segment.end > clamped,
  );
  if (index < 0) {
    return clamped;
  }
  let target = segments[index]!.end;
  if (segments[index]!.isWhitespace) {
    while (index < segments.length && segments[index]!.isWhitespace) {
      target = segments[index]!.end;
      index += 1;
    }
    if (index < segments.length && segments[index]!.isWordLike) {
      target = segments[index]!.end;
    }
  }
  return stops.find((stop) => stop >= target) ?? clamped;
}

function moveLogical(
  layout: DocumentLayout,
  point: BlockOffsetPoint,
  direction: CanvasDeleteDirection,
): MovementResult | null {
  const blocks = editableBlocksInLayout(layout);
  const blockIndex = blocks.findIndex((block) => block.key === point.blockKey);
  if (blockIndex < 0) {
    return null;
  }
  const block = blocks[blockIndex]!;
  const stops = blockCaretStops(block);
  const candidate =
    direction === "backward"
      ? lastValue(stops.filter((stop) => stop < point.offset))
      : stops.find((stop) => stop > point.offset);
  if (candidate !== undefined) {
    return {
      point: { blockKey: block.key, offset: candidate },
      affinity: "downstream",
      preferredX: null,
    };
  }
  return moveLogicalAcrossBlock(
    blocks,
    blockIndex,
    point,
    direction,
    "downstream",
  );
}

function moveLogicalAcrossBlock(
  blocks: readonly BlockLayout[],
  blockIndex: number,
  point: BlockOffsetPoint,
  direction: CanvasDeleteDirection,
  currentAffinity: CaretAffinity,
): MovementResult {
  const adjacent =
    direction === "backward" ? blocks[blockIndex - 1] : blocks[blockIndex + 1];
  if (adjacent === undefined) {
    return {
      point,
      affinity: currentAffinity,
      preferredX: null,
    };
  }
  const adjacentStops = blockCaretStops(adjacent);
  const offset =
    direction === "backward"
      ? (adjacentStops[adjacentStops.length - 1] ?? adjacent.text.length)
      : (adjacentStops[0] ?? 0);
  return {
    point: { blockKey: adjacent.key, offset },
    affinity: "downstream",
    preferredX: null,
  };
}

function logicalDirectionAtVisualEdge(
  block: BlockLayout,
  offset: number,
  affinity: CaretAffinity,
  direction: "left" | "right",
): CanvasDeleteDirection {
  const caretDirection = block.paragraph?.caretRect(offset, affinity).direction;
  return (direction === "left") === (caretDirection === "ltr")
    ? "backward"
    : "forward";
}

function blockCaretStops(block: BlockLayout): readonly number[] {
  const stops = new Set(
    (
      block.paragraph?.sourceGraphemeBoundaries ??
      new TextIndexMap(block.text).graphemeBoundaries
    ).filter(
      (offset) =>
        isSourceBackedCaretStop(block, offset) &&
        !isInsideAtomicRun(block, offset),
    ),
  );
  if (stops.size === 0) {
    stops.add(0);
    stops.add(block.text.length);
  }
  return [...stops].sort((left, right) => left - right);
}

function isNavigableVisualCaretStop(
  block: BlockLayout,
  offset: number,
  affinity: CaretAffinity,
  contentEdges = false,
): boolean {
  if (navigationDecorationStop(block, offset, affinity, contentEdges) !== null)
    return true;
  if (hasInlineDecorationCaretRunAtOffset(block, offset, affinity)) {
    return false;
  }
  return isSourceBackedCaretStop(block, offset);
}

function inlineCaretForNavigationStop(
  block: BlockLayout,
  offset: number,
  affinity: CaretAffinity,
  contentEdges = false,
): CanvasInlineCaretStop | undefined {
  return (
    navigationDecorationStop(block, offset, affinity, contentEdges) ?? undefined
  );
}

/**
 * Non-preserve decoration stop at one caret occurrence. Horizontal movement
 * (`contentEdges`) also stops on a shell edge that means content-first/last
 * even when the owner publishes no content caret run: crossing that seam is
 * the real content edge, which Lexical topology resolves (DOM semantics).
 */
function navigationDecorationStop(
  block: BlockLayout,
  offset: number,
  affinity: CaretAffinity,
  contentEdges: boolean,
): CanvasInlineCaretStop | null {
  const resolved = resolveInlineDecorationCaretStop(block, offset, affinity);
  if (resolved === null) return null;
  if (contentEdges) {
    const seam = contentSeamStop(block, offset, resolved);
    if (seam !== null) return seam;
  }
  if (resolved.stop.action !== "preserve") return resolved.stop;
  if (!contentEdges) return null;
  const action = resolveInlineCaretActionAtOffset(
    resolved.run.caret,
    resolved.stop.textLength,
    resolved.stop.localOffset,
  );
  return action === "content-first" || action === "content-last"
    ? Object.freeze({ ...resolved.stop, action })
    : null;
}

/**
 * A content-first/last stop belongs to the value side of its seam: content-first
 * is the grapheme beginning at the offset (downstream), content-last the one
 * ending there (upstream). Other stops keep the visual neighbor's affinity.
 */
function contentEdgeAffinity(
  action: CanvasInlineCaretStop["action"],
  affinity: CaretAffinity,
): CaretAffinity {
  if (action === "content-first") return "downstream";
  if (action === "content-last") return "upstream";
  return affinity;
}

/** The owner's value: the adapter content decoration or the value edge part. */
function isValuePart(partId: string): boolean {
  return partId === "content" || partId === INLINE_VALUE_EDGE_PART_ID;
}

/**
 * The seam between a decoration and its owner's value belongs to the value
 * when horizontal movement crosses into it: the content part is addressed at
 * its own edge, so the stop is current under the part policy.
 */
function contentSeamStop(
  block: BlockLayout,
  offset: number,
  resolved: NonNullable<ReturnType<typeof resolveInlineDecorationCaretStop>>,
): CanvasInlineCaretStop | null {
  const { run, stop } = resolved;
  if (isValuePart(run.partId)) return null;
  const inside =
    stop.action === "owner-before" && run.end === offset
      ? resolveInlineDecorationCaretStop(block, offset, "downstream")
      : stop.action === "owner-after" && run.start === offset
        ? resolveInlineDecorationCaretStop(block, offset, "upstream")
        : null;
  if (inside === null) return null;
  return isValuePart(inside.run.partId) &&
    (inside.stop.action === "content-first" ||
      inside.stop.action === "content-last")
    ? inside.stop
    : null;
}

function pointForParagraphPosition(
  block: BlockLayout,
  x: number,
  y: number,
): BlockOffsetPoint {
  if (block.paragraph === undefined || block.paragraphOrigin === undefined) {
    return { blockKey: block.key, offset: 0 };
  }
  const hit = block.paragraph.hitTest(
    x - block.paragraphOrigin.x,
    y - block.paragraphOrigin.y,
  );
  return {
    blockKey: block.key,
    offset: hit.sourceOffset,
    ...(hit.formattingContext === undefined
      ? {}
      : { formattingContext: hit.formattingContext }),
  };
}

/**
 * A horizontal stop on an atom/text seam rests in the adjacent text, like a
 * native caret beside a non-editable inline object: the atom edge itself is
 * reached only through object selection.
 */
function textSideAffinityAtAtomSeam(
  block: BlockLayout,
  offset: number,
  affinity: CaretAffinity,
): CaretAffinity {
  const atoms = block.atomRuns ?? [];
  const towardAtom =
    affinity === "upstream"
      ? atoms.some((atom) => atom.end === offset)
      : atoms.some((atom) => atom.start === offset);
  if (!towardAtom) return affinity;
  const textAway = block.textNodeRanges.some((range) =>
    affinity === "upstream"
      ? range.start === offset && range.end > offset
      : range.end === offset && range.start < offset,
  );
  return textAway
    ? affinity === "upstream"
      ? "downstream"
      : "upstream"
    : affinity;
}

/**
 * Text-side affinity when an owner's outer decoration edge coincides with a
 * surrounding source text edge in the same paragraph; otherwise null.
 */
function surroundingTextSideAtOwnerEdge(
  block: BlockLayout,
  offset: number,
  action: CanvasInlineCaretStop["action"],
): CaretAffinity | null {
  if (action === "owner-after") {
    return block.textNodeRanges.some(
      (range) => range.start === offset && range.end > offset,
    )
      ? "downstream"
      : null;
  }
  if (action === "owner-before") {
    return block.textNodeRanges.some(
      (range) => range.end === offset && range.start < offset,
    )
      ? "upstream"
      : null;
  }
  return null;
}

function isInsideAtomicRun(block: BlockLayout, offset: number): boolean {
  return (
    block.atomRuns?.some((atom) => offset > atom.start && offset < atom.end) ===
    true
  );
}

/**
 * Visual decorations occupy layout text but map to one zero-length source
 * anchor. Every fragment or repeated occurrence sharing that anchor collapses
 * to its one outer stop; otherwise Arrow/Delete can traverse several visual
 * offsets that all resolve back to the same Lexical point.
 */
function isSourceBackedCaretStop(block: BlockLayout, offset: number): boolean {
  const sourceRanges = block.sourceRanges;
  if (sourceRanges === undefined || sourceRanges.length === 0) {
    return true;
  }
  return sourceRanges.some((range) => {
    if (range.mapping === "anchor") {
      return false;
    }
    if (range.mapping === "node-boundary") {
      return offset === canonicalNodeBoundaryStop(block, range);
    }
    return offset >= range.start && offset <= range.end;
  });
}

function canonicalNodeBoundaryStop(
  block: BlockLayout,
  range: NonNullable<BlockLayout["sourceRanges"]>[number],
): number {
  const edge = range.boundaryEdge;
  if (edge === undefined) {
    return range.start;
  }
  const offsets = (block.sourceRanges ?? [])
    .filter(
      (candidate) =>
        candidate.mapping === "node-boundary" &&
        candidate.key === range.key &&
        candidate.boundaryEdge === edge,
    )
    .map((candidate) => (edge === "before" ? candidate.start : candidate.end));
  if (offsets.length === 0) {
    return edge === "before" ? range.start : range.end;
  }
  return edge === "before" ? Math.min(...offsets) : Math.max(...offsets);
}

function horizontalAffinity(
  block: BlockLayout | undefined,
  offset: number,
  direction: "left" | "right",
): CaretAffinity {
  if (block === undefined) {
    return "downstream";
  }
  const lines = block.visualLines ?? block.lines;
  for (let index = 0; index < lines.length - 1; index += 1) {
    const line = lines[index]!;
    const next = lines[index + 1]!;
    if (offset === line.displayEnd && next.startOffset === line.displayEnd) {
      return direction === "right" ? "upstream" : "downstream";
    }
  }
  return "downstream";
}

function orderedPoints(
  layout: DocumentLayout,
  left: BlockOffsetPoint,
  right: BlockOffsetPoint,
): readonly [BlockOffsetPoint, BlockOffsetPoint] {
  const blocks = editableBlocksInLayout(layout);
  const leftIndex = blocks.findIndex((block) => block.key === left.blockKey);
  const rightIndex = blocks.findIndex((block) => block.key === right.blockKey);
  return leftIndex < rightIndex ||
    (leftIndex === rightIndex && left.offset <= right.offset)
    ? [left, right]
    : [right, left];
}

function nearestVerticalVisualEntry(
  entries: readonly {
    readonly block: BlockLayout;
    readonly line: BlockLayout["lines"][number];
    readonly lineIndex: number;
  }[],
  currentIndex: number,
  currentLine: BlockLayout["lines"][number],
  desiredX: number,
  direction: "up" | "down",
) {
  const candidates = entries.filter(
    (entry, index) =>
      index !== currentIndex &&
      (direction === "up"
        ? entry.line.baseline < currentLine.baseline - 0.001
        : entry.line.baseline > currentLine.baseline + 0.001),
  );
  const horizontalDistance = (line: BlockLayout["lines"][number]) =>
    Math.max(line.x - desiredX, desiredX - line.x - line.width, 0);
  return candidates.sort((left, right) => {
    // Separate inline formatting contexts may share a baseline. Arrow Up/Down
    // changes the visual row first, then retains the user's horizontal intent.
    const vertical =
      Math.abs(left.line.baseline - currentLine.baseline) -
      Math.abs(right.line.baseline - currentLine.baseline);
    return Math.abs(vertical) > 0.001
      ? vertical
      : horizontalDistance(left.line) - horizontalDistance(right.line);
  })[0];
}

function nearestVerticalGridEntry(
  entries: readonly {
    readonly block: BlockLayout;
    readonly line: BlockLayout["lines"][number];
    readonly lineIndex: number;
  }[],
  currentIndex: number,
  currentLine: BlockLayout["lines"][number],
  desiredX: number,
  direction: "up" | "down",
) {
  const currentCenter = currentLine.y + currentLine.height / 2;
  const candidates = entries.filter((entry, index) => {
    if (index === currentIndex) {
      return false;
    }
    const center = entry.line.y + entry.line.height / 2;
    return direction === "up"
      ? center < currentCenter - 0.001
      : center > currentCenter + 0.001;
  });
  if (candidates.length === 0) {
    return undefined;
  }
  const horizontalDistance = (line: BlockLayout["lines"][number]): number => {
    const left = line.x;
    const right = line.x + line.width;
    return desiredX < left
      ? left - desiredX
      : desiredX > right
        ? desiredX - right
        : 0;
  };
  const minimumHorizontal = Math.min(
    ...candidates.map((entry) => horizontalDistance(entry.line)),
  );
  return candidates
    .filter(
      (entry) => horizontalDistance(entry.line) <= minimumHorizontal + 0.001,
    )
    .sort((left, right) => {
      const leftCenter = left.line.y + left.line.height / 2;
      const rightCenter = right.line.y + right.line.height / 2;
      const vertical =
        Math.abs(leftCenter - currentCenter) -
        Math.abs(rightCenter - currentCenter);
      return vertical || left.line.x - right.line.x;
    })[0];
}

function blockForPoint(
  layout: DocumentLayout,
  point: BlockOffsetPoint,
): BlockLayout | undefined {
  return blockForKey(layout, point.blockKey);
}

function lastValue<T>(values: readonly T[]): T | undefined {
  return values[values.length - 1];
}
