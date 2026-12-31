import {
  INLINE_VALUE_EDGE_PART_ID,
  resolveInlineCaretActionAtOffset,
} from "../shared/inline-caret.js";
import {
  isInlineCaretGraphemeBoundary,
  isInlineCaretSpanGraphemeAligned,
} from "../shared/inline-caret-stops.js";
import { TextIndexMap } from "../graphics/text-index-map.js";
import type {
  BlockInlineDecorationCaretRun,
  BlockLayout,
  CanvasInlineCaretStop,
  CaretAffinity,
} from "./types.js";

const blockTextIndexMaps = new WeakMap<
  BlockLayout,
  Readonly<{ readonly text: string; readonly map: TextIndexMap }>
>();

export interface InlineDecorationCaretResolution {
  readonly run: BlockInlineDecorationCaretRun;
  readonly stop: CanvasInlineCaretStop;
}

/**
 * Resolve one shaped paragraph hit into an exact Canvas-local inline caret
 * stop. Affinity decides only which side owns a shared seam; the product
 * action is then resolved exclusively from the selected part-local offset.
 */
export function resolveInlineDecorationCaretStop(
  block: BlockLayout,
  offset: number,
  affinity: CaretAffinity,
): InlineDecorationCaretResolution | null {
  const run = resolveInlineDecorationCaretRun(block, offset, affinity);
  if (run === null) return null;
  const textLength = run.end - run.start;
  const localOffset = offset - run.start;
  let action = resolveInlineCaretActionAtOffset(
    run.caret,
    textLength,
    localOffset,
  );
  if (action === null) return null;
  if (
    (action === "content-first" || action === "content-last") &&
    block.inlineContentCaretRuns?.some(
      (content) => content.key === run.ownerKey,
    ) !== true
  ) {
    action = "preserve";
  }
  return Object.freeze({
    run,
    stop: Object.freeze({
      ownerKey: run.ownerKey,
      boundaryKey: run.boundaryKey,
      partId: run.partId,
      textLength,
      localOffset,
      affinity,
      action,
    }),
  });
}

/**
 * Core affinity contract:
 * - downstream owns the grapheme/part beginning at this offset;
 * - upstream owns the grapheme/part ending at this offset.
 *
 * This is also the contract used by SkParagraph visual caret navigation.
 */
export function resolveInlineDecorationCaretRun(
  block: BlockLayout,
  offset: number,
  affinity: CaretAffinity,
): BlockInlineDecorationCaretRun | null {
  const run = inlineDecorationCaretRunAtOffset(block, offset, affinity);
  if (run === null) return null;
  const boundaries =
    block.paragraph?.sourceGraphemeBoundaries ??
    textIndexMapForBlock(block).graphemeBoundaries;
  if (
    !isInlineCaretGraphemeBoundary(block.text, offset, boundaries) ||
    !isInlineCaretSpanGraphemeAligned(
      block.text,
      run.start,
      run.end,
      boundaries,
    )
  ) {
    return null;
  }
  return run;
}

export function hasInlineDecorationCaretRunAtOffset(
  block: BlockLayout,
  offset: number,
  affinity: CaretAffinity,
): boolean {
  return inlineDecorationCaretRunAtOffset(block, offset, affinity) !== null;
}

function inlineDecorationCaretRunAtOffset(
  block: BlockLayout,
  offset: number,
  affinity: CaretAffinity,
): BlockInlineDecorationCaretRun | null {
  if (
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    offset > block.text.length
  ) {
    return null;
  }
  // The value part only owns its two edges: its interior stays ordinary text
  // so pointer and keyboard resolution there never see a decoration policy.
  const run =
    affinity === "downstream"
      ? block.inlineDecorationCaretRuns?.find(
          (candidate) =>
            offset >= candidate.start &&
            offset < candidate.end &&
            (candidate.partId !== INLINE_VALUE_EDGE_PART_ID ||
              offset === candidate.start),
        )
      : block.inlineDecorationCaretRuns?.find(
          (candidate) =>
            offset > candidate.start &&
            offset <= candidate.end &&
            (candidate.partId !== INLINE_VALUE_EDGE_PART_ID ||
              offset === candidate.end),
        );
  return run ?? null;
}

function textIndexMapForBlock(block: BlockLayout): TextIndexMap {
  const cached = blockTextIndexMaps.get(block);
  if (cached !== undefined && cached.text === block.text) {
    return cached.map;
  }
  const map = new TextIndexMap(block.text);
  blockTextIndexMaps.set(block, Object.freeze({ text: block.text, map }));
  return map;
}
