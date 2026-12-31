import {
  $getRoot,
  $getSelection,
  $isNodeSelection,
  $isRangeSelection,
  type LexicalNode,
} from "lexical";

import type { AcceptedCanvasFrame } from "./frame.js";
import { readSelectionOffsets } from "./selection/selection-reader.js";
import { visualSelectionHasPresentationCaret } from "./selection/selection-views.js";
import { $rangeSelectionTouchesRestrictedSource } from "./selection/input-selection-domain.js";

/**
 * Resolve a `partial` Canvas editing capability against the accepted frame's
 * canonical Lexical selection. Readonly content elsewhere must not freeze an
 * editable range, while a range touching a readonly subtree fails closed.
 */
export function canEditAtSelection(frame: AcceptedCanvasFrame): boolean {
  const editing = frame.formalLayout.capabilities?.editing ?? "editable";
  if (editing === "readonly") {
    return false;
  }
  const readonlyKeys = frame.formalLayout.readonlyNodeKeys ?? [];
  if (editing === "editable" || readonlyKeys.length === 0) {
    return true;
  }
  const readonly = new Set(readonlyKeys);
  const visual = readSelectionOffsets(
    frame.editorState,
    frame.formalLayout.blocks,
  );
  if (visual !== null && visualSelectionHasPresentationCaret(visual)) {
    return false;
  }

  return frame.editorState.read(() => {
    const selection = $getSelection();
    const touchesReadonlyNode = (start: LexicalNode | null): boolean => {
      let node = start;
      while (node !== null) {
        if (readonly.has(node.getKey())) {
          return true;
        }
        node = node.getParent();
      }
      return false;
    };
    if ($isNodeSelection(selection)) {
      const nodes = selection.getNodes();
      return (
        nodes.length > 0 && nodes.every((node) => !touchesReadonlyNode(node))
      );
    }
    if (!$isRangeSelection(selection)) {
      return (
        selection === null &&
        $getRoot().isEmpty() &&
        !touchesReadonlyNode($getRoot())
      );
    }
    if (
      $rangeSelectionTouchesRestrictedSource(
        selection,
        readonly,
        frame.formalLayout.blocks,
        visual,
      )
    ) {
      return false;
    }
    return true;
  });
}
