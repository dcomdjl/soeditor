import {
  $createNodeSelection,
  $createRangeSelection,
  $getNodeByKey,
  $getSelection,
  $isRangeSelection,
  $setSelection,
  type LexicalEditor,
} from "lexical";
import type {
  BlockLayout,
  CanvasInlineCaretStop,
  ParagraphFormattingContextAddress,
  CanvasNodeBoundaryAnchor,
} from "@soeditor/render-kernel";
import { $applyInlineCaretAction } from "@soeditor/core/surface";

import type { VisualSelection } from "./selection-types.js";
import {
  visualSelectionHints,
  pointSignature,
} from "./visual-selection-hint.js";
import {
  resolvePointWithVisualBoundary,
  resolveInlineCaretEndpoint,
  resolveExplicitNodeBoundary,
} from "./visual-point-resolver.js";
import { readTypingAttributesForPoint } from "./selection-views.js";

/** Command-context counterpart of setNodeSelectionFromKey. */
export function $setNodeSelectionFromKey(nodeKey: string): boolean {
  const node = $getNodeByKey(nodeKey);
  if (node === null || !node.isAttached()) return false;
  const selection = $createNodeSelection();
  selection.add(nodeKey);
  $setSelection(selection);
  return true;
}

export function $setCollapsedSelectionAroundNode(
  nodeKey: string,
  edge: "before" | "after",
): boolean {
  return (
    $applyInlineCaretAction(
      { ownerKey: nodeKey, boundaryKey: nodeKey },
      edge === "before" ? "owner-before" : "owner-after",
    ) !== null
  );
}

/** Commit one explicit whole-owner selection without inferring product type. */
export function setNodeSelectionFromKey(
  editor: LexicalEditor,
  nodeKey: string,
  updateTag?: string,
): boolean {
  let applied = false;
  editor.update(
    () => {
      applied = $setNodeSelectionFromKey(nodeKey);
    },
    {
      discrete: true,
      ...(updateTag === undefined ? {} : { tag: updateTag }),
    },
  );
  return applied;
}

/**
 * Map a block-local UTF-16 offset to a Lexical collapsed range selection.
 */
export function setCollapsedSelectionFromBlockOffset(
  editor: LexicalEditor,
  block: BlockLayout,
  offset: number,
  affinity: "upstream" | "downstream" = "upstream",
  boundary?: CanvasNodeBoundaryAnchor,
  updateTag?: string,
  inlineCaret?: CanvasInlineCaretStop,
  inlineOwnerPointerAction?: CanvasInlineCaretStop["action"],
  formattingContext?: ParagraphFormattingContextAddress,
): void {
  setRangeSelectionFromBlockOffsets(
    editor,
    block,
    offset,
    block,
    offset,
    affinity,
    affinity,
    boundary,
    boundary,
    updateTag,
    inlineCaret,
    inlineCaret,
    inlineOwnerPointerAction,
    inlineOwnerPointerAction,
    formattingContext,
    formattingContext,
  );
}

/**
 * Resolve one block-local visual point to its live Lexical selection point,
 * honoring explicit inline-caret stops and structural node boundaries.
 */
export function $resolveBlockOffsetEndpoint(
  block: BlockLayout,
  offset: number,
  affinity: "upstream" | "downstream",
  boundary?: CanvasNodeBoundaryAnchor,
  inlineCaret?: CanvasInlineCaretStop,
  inlineOwnerPointerAction?: CanvasInlineCaretStop["action"],
  formattingContext?: ParagraphFormattingContextAddress,
): ReturnType<typeof resolvePointWithVisualBoundary> {
  return inlineCaret !== undefined
    ? resolveInlineCaretEndpoint(
        block,
        offset,
        inlineCaret,
        inlineOwnerPointerAction,
      )
    : boundary === undefined
      ? resolvePointWithVisualBoundary(
          block,
          offset,
          affinity,
          formattingContext,
        )
      : resolveExplicitNodeBoundary(block, offset, boundary);
}

/**
 * Map two block-local points (document order optional) to a Lexical RangeSelection.
 */
export function setRangeSelectionFromBlockOffsets(
  editor: LexicalEditor,
  anchorBlock: BlockLayout,
  anchorOffset: number,
  focusBlock: BlockLayout,
  focusOffset: number,
  anchorAffinity: "upstream" | "downstream" = "upstream",
  focusAffinity: "upstream" | "downstream" = "upstream",
  anchorBoundary?: CanvasNodeBoundaryAnchor,
  focusBoundary?: CanvasNodeBoundaryAnchor,
  updateTag?: string,
  anchorInlineCaret?: CanvasInlineCaretStop,
  focusInlineCaret?: CanvasInlineCaretStop,
  anchorInlineOwnerPointerAction?: CanvasInlineCaretStop["action"],
  focusInlineOwnerPointerAction?: CanvasInlineCaretStop["action"],
  anchorFormattingContext?: ParagraphFormattingContextAddress,
  focusFormattingContext?: ParagraphFormattingContextAddress,
): void {
  // discrete: flush so canvas hit-test callers can read selection immediately.
  let applied = false;
  let appliedVisual: VisualSelection | null = null;
  const installVisualHint = (): void => {
    if (!applied || appliedVisual === null) return;
    const visual = appliedVisual;
    const editorState = editor.getEditorState();
    editor.read(editorState, () => {
      const selection = $getSelection();
      if (!$isRangeSelection(selection)) return;
      visualSelectionHints.set(editorState, {
        anchor: pointSignature(selection.anchor),
        focus: pointSignature(selection.focus),
        anchorBlock,
        focusBlock,
        visual,
      });
    });
  };
  editor.update(
    () => {
      const anchor = $resolveBlockOffsetEndpoint(
        anchorBlock,
        anchorOffset,
        anchorAffinity,
        anchorBoundary,
        anchorInlineCaret,
        anchorInlineOwnerPointerAction,
        anchorFormattingContext,
      );
      const focus = $resolveBlockOffsetEndpoint(
        focusBlock,
        focusOffset,
        focusAffinity,
        focusBoundary,
        focusInlineCaret,
        focusInlineOwnerPointerAction,
        focusFormattingContext,
      );
      if (anchor === null || focus === null) {
        return;
      }
      const selection = $createRangeSelection();
      selection.anchor.set(
        anchor.point.key,
        anchor.point.offset,
        anchor.point.type,
      );
      selection.focus.set(
        focus.point.key,
        focus.point.offset,
        focus.point.type,
      );
      const attributes = readTypingAttributesForPoint(focus.point, "upstream");
      if (attributes !== null) {
        selection.setFormat(attributes.format);
        selection.setStyle(attributes.style);
      }
      $setSelection(selection);
      appliedVisual = {
        anchor: anchor.visual,
        focus: focus.visual,
        collapsed: selection.isCollapsed(),
      };
      applied = true;
    },
    {
      discrete: true,
      onUpdate: installVisualHint,
      ...(updateTag === undefined ? {} : { tag: updateTag }),
    },
  );
}
