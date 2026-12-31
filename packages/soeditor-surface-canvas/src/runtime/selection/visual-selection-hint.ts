import { $createRangeSelection, type EditorState } from "lexical";
import { isPresentationInlineCaretAction } from "@soeditor/render-kernel";
import type { BlockLayout } from "@soeditor/render-kernel";

import type { BlockOffsetPoint, VisualSelection } from "./selection-types.js";
import { inlineCaretRunForAddress } from "./visual-point-resolver.js";

interface SelectionPointSignature {
  readonly key: string;
  readonly offset: number;
  readonly type: "text" | "element";
}

interface VisualSelectionHint {
  readonly anchor: SelectionPointSignature;
  readonly focus: SelectionPointSignature;
  readonly anchorBlock?: BlockLayout;
  readonly focusBlock?: BlockLayout;
  readonly visual: VisualSelection;
}

// A structural Lexical boundary may represent two adjacent Canvas positions
// (for example root:1 is both "after paragraph A" and "before atom HR"). The
// hint is bound to the exact committed EditorState and exact Lexical points.
// Surface-authored hits additionally bind the exact formal-layout block
// objects, so a same-EditorState adapter/layout rebuild cannot reuse stale
// presentation geometry.
export const visualSelectionHints = new WeakMap<
  EditorState,
  VisualSelectionHint
>();

/**
 * Forget the visual interpretation of one committed selection, so readers
 * fall back to its canonical Lexical points (for example releasing a
 * source-free presentation caret onto its owner boundary).
 */
export function releaseVisualSelectionHint(editorState: EditorState): void {
  visualSelectionHints.delete(editorState);
}

export function pointSignature(
  point: RangeSelectionPoint,
): SelectionPointSignature {
  return { key: point.key, offset: point.offset, type: point.type };
}

type RangeSelectionPoint = ReturnType<typeof $createRangeSelection>["anchor"];

export function matchesPointSignature(
  point: RangeSelectionPoint,
  signature: SelectionPointSignature,
): boolean {
  return (
    point.key === signature.key &&
    point.offset === signature.offset &&
    point.type === signature.type
  );
}

export function visualPointExists(
  blocks: readonly BlockLayout[],
  point: BlockOffsetPoint,
): boolean {
  const block = blocks.find((candidate) => candidate.key === point.blockKey);
  if (
    block === undefined ||
    point.offset < 0 ||
    point.offset > block.text.length
  ) {
    return false;
  }
  const presentation = point.presentationCaret;
  if (point.formattingContext !== undefined) {
    const context = block.inlineFormattingRuns?.find(
      (run) => run.key === point.formattingContext!.key,
    );
    if (
      context === undefined ||
      point.offset < context.start ||
      point.offset > context.end ||
      (point.formattingContext.edge !== undefined &&
        point.offset !==
          (point.formattingContext.edge === "before"
            ? context.start
            : context.end))
    )
      return false;
  }
  if (presentation === undefined) {
    return true;
  }
  const run = inlineCaretRunForAddress(block, presentation);
  return (
    run !== null &&
    isPresentationInlineCaretAction(presentation.action) &&
    point.offset === run.start + presentation.localOffset
  );
}
