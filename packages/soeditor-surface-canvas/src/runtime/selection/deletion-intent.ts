import {
  $getNodeByKey,
  $getSelection,
  $isElementNode,
  $isNodeSelection,
  $isRangeSelection,
  $isRootOrShadowRoot,
  type EditorState,
  type NodeKey,
} from "lexical";

import {
  blockForKey,
  editableBlocksInLayout,
  equalGridCellPaths,
  gridCellPathForBlockKey,
  resolveInlineShellDeletion,
} from "@soeditor/render-kernel";
import type { DocumentLayout } from "@soeditor/render-kernel";
import { $resolveInlineCaretActionPoint } from "@soeditor/core/surface";
import {
  deletionRangeForVisualSelection,
  type CanvasDeleteDirection,
  type CanvasDeleteGranularity,
} from "./navigation.js";
import {
  readSelectionOffsets,
  wholeOwnerSelectionKeys,
} from "./selection-reader.js";
import type { BlockOffsetPoint } from "./selection-types.js";
import { selectionAllowsGridRangeMutation } from "./selection-views.js";
import { isNodeOrDescendantOf, resolvePoint } from "./visual-point-resolver.js";

export type CanvasDeletePoint = NonNullable<ReturnType<typeof resolvePoint>>;

/**
 * Product-neutral mutation intent derived from one accepted EditorState and
 * its disposable Canvas layout.
 *
 * Collapsed deletion across two live Lexical block owners remains semantic so
 * Lexical can apply its canonical block merge and caret rules. Canvas only
 * materializes an exact range where text/atom measurement actually belongs to
 * the accepted visual layout.
 */
export type CanvasDeletionIntent =
  | {
      readonly kind: "structural";
      readonly direction: CanvasDeleteDirection;
      readonly granularity: CanvasDeleteGranularity;
    }
  | {
      readonly kind: "range";
      readonly format: number;
      readonly style: string;
      readonly anchor: CanvasDeletePoint;
      readonly focus: CanvasDeletePoint;
    }
  | {
      readonly kind: "nodes";
      readonly nodes: readonly {
        readonly key: NodeKey;
        readonly type: string;
      }[];
    }
  /** Move the collapsed caret across source-free shell text; delete nothing. */
  | { readonly kind: "caret"; readonly point: CanvasDeletePoint }
  | { readonly kind: "blocked" };

export function readCanvasDeletionIntent(
  editorState: EditorState,
  layout: DocumentLayout,
  direction: CanvasDeleteDirection,
  granularity: CanvasDeleteGranularity,
): CanvasDeletionIntent | null {
  const nodeIntent = editorState.read<CanvasDeletionIntent | null>(() => {
    const selection = $getSelection();
    if (!$isNodeSelection(selection)) {
      return null;
    }
    const nodes = selection.getNodes();
    const atomicKeys = new Set(
      editableBlocksInLayout(layout).flatMap((block) =>
        (block.atomRuns ?? [])
          .filter((atom) => !atom.sourceFree)
          .map((atom) => atom.key),
      ),
    );
    const wholeOwnerKeys = wholeOwnerSelectionKeys(layout.blocks);
    if (
      nodes.length === 0 ||
      nodes.some(
        (node) =>
          !atomicKeys.has(node.getKey()) && !wholeOwnerKeys.has(node.getKey()),
      )
    ) {
      return null;
    }
    return {
      kind: "nodes",
      nodes: nodes.map((node) => ({
        key: node.getKey(),
        type: node.getType(),
      })),
    };
  });
  if (nodeIntent !== null) {
    return nodeIntent;
  }

  const visualSelection = readSelectionOffsets(editorState, layout.blocks);
  if (visualSelection === null) {
    return null;
  }
  if (visualSelection.collapsed && granularity === "character") {
    const shellIntent = readInlineShellDeletionIntent(
      editorState,
      layout,
      visualSelection.focus,
      direction,
    );
    if (shellIntent !== null) return shellIntent;
  }
  const range = deletionRangeForVisualSelection(
    layout,
    visualSelection,
    direction,
    granularity,
  );
  if (range === null) {
    return null;
  }
  const anchorGridPath = gridCellPathForBlockKey(layout, range.anchor.blockKey);
  const focusGridPath = gridCellPathForBlockKey(layout, range.focus.blockKey);
  if (
    !equalGridCellPaths(anchorGridPath, focusGridPath) &&
    (visualSelection.collapsed ||
      !selectionAllowsGridRangeMutation(
        editorState,
        layout.blocks,
        visualSelection,
      ))
  ) {
    // Grid topology cannot be inferred from character geometry. Let its
    // structural owner handle the command and consume the generic fallback.
    return { kind: "blocked" };
  }

  return editorState.read<CanvasDeletionIntent | null>(() => {
    const acceptedSelection = $getSelection();
    if (!$isRangeSelection(acceptedSelection)) {
      return null;
    }
    // An explicit range already names its live source endpoints. Re-mapping
    // those through decoration geometry can move them outside an inline owner.
    if (!acceptedSelection.isCollapsed()) {
      return {
        kind: "range",
        format: acceptedSelection.format,
        style: acceptedSelection.style,
        anchor: {
          key: acceptedSelection.anchor.key,
          offset: acceptedSelection.anchor.offset,
          type: acceptedSelection.anchor.type,
        },
        focus: {
          key: acceptedSelection.focus.key,
          offset: acceptedSelection.focus.offset,
          type: acceptedSelection.focus.type,
        },
      };
    }
    const anchorBlock = blockForKey(layout, range.anchor.blockKey);
    const focusBlock = blockForKey(layout, range.focus.blockKey);
    if (anchorBlock === undefined || focusBlock === undefined) {
      return null;
    }
    // A stationary TextPoint remains the real Lexical insertion point.
    // A source gap can give two different TextPoints the same visual offset;
    // resolving both through a default affinity would cross invisible source.
    // Structural ElementPoints still need the established Canvas boundary
    // mapping so, for example, deleting a block separator can join its blocks.
    const insertionPoint: CanvasDeletePoint = {
      key: acceptedSelection.focus.key,
      offset: acceptedSelection.focus.offset,
      type: acceptedSelection.focus.type,
    };
    const anchor =
      acceptedSelection.isCollapsed() &&
      acceptedSelection.focus.type === "text" &&
      range.anchor === visualSelection.focus
        ? insertionPoint
        : resolvePoint(
            anchorBlock,
            range.anchor.offset,
            // The start of a deletion belongs to the source being removed,
            // not to a source-free prefix ending at the same visual offset.
            "downstream",
            range.anchor.formattingContext,
          );
    const focus =
      acceptedSelection.isCollapsed() &&
      acceptedSelection.focus.type === "text" &&
      range.focus === visualSelection.focus
        ? insertionPoint
        : resolvePoint(
            focusBlock,
            range.focus.offset,
            "upstream",
            range.focus.formattingContext,
          );
    if (anchor === null || focus === null) {
      return null;
    }
    if (
      acceptedSelection.isCollapsed() &&
      nearestLiveBlockOwnerKey(acceptedSelection.focus) !== null &&
      crossesLiveBlockBoundary(anchor, focus)
    ) {
      return { kind: "structural", direction, granularity };
    }
    return {
      kind: "range",
      format: acceptedSelection.format,
      style: acceptedSelection.style,
      anchor,
      focus,
    };
  });
}

/**
 * A collapsed character deletion at a shell part edge would consume only
 * source-free presentation text. Resolve it through the shared shell rule:
 * enter the owner content edge from the surrounding flow, or stay inside the
 * owner instead of escaping it from its content edge.
 */
function readInlineShellDeletionIntent(
  editorState: EditorState,
  layout: DocumentLayout,
  focus: BlockOffsetPoint,
  direction: CanvasDeleteDirection,
): CanvasDeletionIntent | null {
  const block = blockForKey(layout, focus.blockKey);
  for (const run of block?.inlineDecorationCaretRuns ?? []) {
    if (
      run.end <= run.start ||
      (direction === "backward" ? run.end : run.start) !== focus.offset
    ) {
      continue;
    }
    const outcome = resolveInlineShellDeletion(run.caret, direction);
    if (outcome === null) continue;
    const intent = editorState.read<CanvasDeletionIntent | null>(() => {
      const selection = $getSelection();
      const owner = $getNodeByKey(run.ownerKey);
      if (
        !$isRangeSelection(selection) ||
        !selection.isCollapsed() ||
        owner === null
      ) {
        return null;
      }
      const insideOwner = isNodeOrDescendantOf(
        selection.focus.getNode(),
        owner,
      );
      if (outcome === "keep") {
        return insideOwner ? { kind: "blocked" } : null;
      }
      if (insideOwner) return null;
      const point = $resolveInlineCaretActionPoint(
        { ownerKey: run.ownerKey, boundaryKey: run.boundaryKey },
        outcome,
      );
      return point === null ? null : { kind: "caret", point };
    });
    if (intent !== null) return intent;
  }
  return null;
}

function crossesLiveBlockBoundary(
  anchor: CanvasDeletePoint,
  focus: CanvasDeletePoint,
): boolean {
  const anchorOwner = nearestLiveBlockOwnerKey(anchor);
  const focusOwner = nearestLiveBlockOwnerKey(focus);
  return (
    anchorOwner !== null && focusOwner !== null && anchorOwner !== focusOwner
  );
}

function nearestLiveBlockOwnerKey(point: CanvasDeletePoint): NodeKey | null {
  let node = $getNodeByKey(point.key);
  while (node !== null) {
    if (
      $isElementNode(node) &&
      !node.isInline() &&
      !$isRootOrShadowRoot(node)
    ) {
      return node.getKey();
    }
    node = node.getParent();
  }
  return null;
}
