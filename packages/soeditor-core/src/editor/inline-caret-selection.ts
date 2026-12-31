import {
  $addUpdateTag,
  $caretFromPoint,
  $createRangeSelection,
  $getNodeByKey,
  $getSelection,
  $isElementNode,
  $isExtendableTextPointCaret,
  $isRangeSelection,
  $isRootOrShadowRoot,
  $isTextNode,
  $setSelection,
  type LexicalNode,
  type RangeSelection,
} from "lexical";

/** Marks an explicit structural caret intent for a Surface's native mirror. */
export const INLINE_CARET_BOUNDARY_UPDATE_TAG =
  "soeditor:inline-caret-boundary";

/**
 * Lexical-only materialization actions understood by the Core selection bridge.
 *
 * Surface-neutral policy semantics live outside Core. Surface runtimes prove a
 * policy/hit first, then pass one of these concrete non-preserve actions into
 * the live Lexical topology resolver.
 */
export type InlineCaretSelectionAction =
  | "owner-before"
  | "owner-after"
  | "content-first"
  | "content-last"
  | "presentation-before"
  | "presentation-after";

export interface InlineCaretSelectionPoint {
  readonly key: string;
  readonly offset: number;
  readonly type: "text" | "element";
}

export interface InlineCaretSelectionTarget {
  /** Inline projection owner whose real children back content-first/last. */
  readonly ownerKey: string;
  /** Live node whose structural before/after edge anchors owner/presentation. */
  readonly boundaryKey: string;
}

/**
 * Read the node touching a logical edge. Text edges can leave nested inline
 * wrappers, but an element point addresses only its own children. Lexical's
 * $getAdjacentNode can cross a block boundary and only climbs one wrapper.
 */
export function $getAdjacentInlineCaretNode(
  point: InlineCaretSelectionPoint,
  edge: "before" | "after",
): LexicalNode | null {
  let caret = $caretFromPoint(point, edge === "before" ? "previous" : "next");
  if ($isExtendableTextPointCaret(caret)) return null;
  let adjacent = caret.getNodeAtCaret();
  while (point.type === "text" && adjacent === null) {
    const parent = caret.getParentCaret("shadowRoot");
    if (parent === null || !parent.origin.isInline()) return null;
    caret = parent;
    adjacent = caret.getNodeAtCaret();
  }
  return adjacent;
}

/**
 * Resolve one caret action against the live Lexical topology without mutating
 * selection. Callers may therefore complete every Surface/currentness check
 * before performing a single commit.
 */
export function $resolveInlineCaretActionPoint(
  target: InlineCaretSelectionTarget,
  action: InlineCaretSelectionAction,
): InlineCaretSelectionPoint | null {
  const owner = $getNodeByKey(target.ownerKey);
  // Source ownership and surrounding structural points do not depend on a
  // Surface's inline/block projection. Atomic owners also have parent edges,
  // while only ElementNodes can supply a real editable content position.
  if (owner === null || !owner.isAttached()) return null;

  if (action === "content-first" || action === "content-last") {
    if (!$isElementNode(owner)) return null;
    const descendant =
      action === "content-first"
        ? owner.getFirstDescendant()
        : owner.getLastDescendant();
    if (descendant === null) return null;
    if ($isTextNode(descendant)) {
      if (owner.getTextContentSize() === 0) {
        return Object.freeze({
          key: owner.getKey(),
          offset: 0,
          type: "element" as const,
        });
      }
      return Object.freeze({
        key: descendant.getKey(),
        offset:
          action === "content-first" ? 0 : descendant.getTextContentSize(),
        type: "text" as const,
      });
    }
    const parent = descendant.getParent();
    if (!$isElementNode(parent)) return null;
    const index = descendant.getIndexWithinParent();
    return Object.freeze({
      key: parent.getKey(),
      offset: action === "content-first" ? index : index + 1,
      type: "element" as const,
    });
  }

  const boundary = $getNodeByKey(target.boundaryKey);
  if (
    boundary === null ||
    !boundary.isAttached() ||
    !isOwnerOrAttachedAncestor(owner, boundary)
  ) {
    return null;
  }
  const parent = boundary.getParent();
  if (!$isElementNode(parent)) return null;
  const index = boundary.getIndexWithinParent();
  return Object.freeze({
    key: parent.getKey(),
    offset:
      action === "owner-before" || action === "presentation-before"
        ? index
        : index + 1,
    type: "element" as const,
  });
}

/**
 * Apply one already-resolved inline caret action to the live Lexical tree.
 *
 * This is the only cross-Surface semantic executor for source-free inline
 * decoration carets. Surface runtimes must validate their own authority and
 * owner identity before calling it; this function only resolves the live
 * Lexical owner/content/parent topology and writes the canonical selection.
 */
export function $applyInlineCaretAction(
  target: InlineCaretSelectionTarget,
  action: InlineCaretSelectionAction,
): RangeSelection | null {
  const point = $resolveInlineCaretActionPoint(target, action);
  if (point === null) return null;
  if (action === "owner-before" || action === "owner-after") {
    $addUpdateTag(INLINE_CARET_BOUNDARY_UPDATE_TAG);
  }
  const current = $getSelection();
  if (
    $isRangeSelection(current) &&
    current.isCollapsed() &&
    current.anchor.key === point.key &&
    current.anchor.offset === point.offset &&
    current.anchor.type === point.type
  ) {
    return current;
  }
  const selection = $isRangeSelection(current)
    ? current
    : $createRangeSelection();
  selection.anchor.set(point.key, point.offset, point.type);
  selection.focus.set(point.key, point.offset, point.type);
  $setSelection(selection);
  return selection;
}

function isOwnerOrAttachedAncestor(
  owner: LexicalNode,
  candidate: LexicalNode,
): boolean {
  let current: LexicalNode | null = owner;
  while (current !== null) {
    if (!current.is(owner) && $isRootOrShadowRoot(current)) return false;
    if (current.getKey() === candidate.getKey()) return true;
    current = current.getParent();
  }
  return false;
}
