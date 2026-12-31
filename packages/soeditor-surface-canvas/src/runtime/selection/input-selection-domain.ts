import { $getNodeByKey, type LexicalNode, type RangeSelection } from "lexical";

import type { BlockLayout } from "@soeditor/render-kernel";
import type { VisualSelection } from "./selection-types.js";
import { resolveInputSelectionPoints } from "./selection-views.js";

/**
 * Whether an accepted RangeSelection mutates a restricted source subtree.
 *
 * Lexical's `RangeSelection.getNodes()` includes a child adjacent to a
 * collapsed ElementPoint. That is useful for document traversal, but it does
 * not make the adjacent child the owner of an insertion. Canvas input must use
 * the accepted visual round-trip to distinguish a paragraph's surrounding
 * flow boundary from content inside an atomic/readonly child.
 *
 * Must run inside an active Lexical read/update context.
 */
export function $rangeSelectionTouchesRestrictedSource(
  selection: RangeSelection,
  restrictedKeys: ReadonlySet<string>,
  blocks: readonly BlockLayout[],
  visual: VisualSelection | null,
): boolean {
  if (restrictedKeys.size === 0) return false;

  const touchesRestrictedNode = (start: LexicalNode | null): boolean => {
    let node = start;
    while (node !== null) {
      if (restrictedKeys.has(node.getKey())) return true;
      node = node.getParent();
    }
    return false;
  };

  if (selection.isCollapsed() && visual?.collapsed === true) {
    const resolved = resolveInputSelectionPoints(
      blocks,
      visual,
      selection.anchor,
      selection.focus,
    );
    if (
      resolved === null ||
      resolved.anchor.key !== resolved.focus.key ||
      resolved.anchor.offset !== resolved.focus.offset ||
      resolved.anchor.type !== resolved.focus.type
    ) {
      return true;
    }

    // A root-level atomic block can share the same ElementPoint with an
    // adjacent editable block. Preserve the accepted visual owner so a hit on
    // the atom itself remains restricted, while a paragraph-internal point
    // before/after an inline atom belongs to the surrounding paragraph flow.
    return (
      restrictedKeys.has(visual.focus.blockKey) ||
      touchesRestrictedNode($getNodeByKey(resolved.focus.key))
    );
  }

  return (
    selection.getNodes().some(touchesRestrictedNode) ||
    touchesRestrictedNode(selection.anchor.getNode()) ||
    touchesRestrictedNode(selection.focus.getNode())
  );
}
