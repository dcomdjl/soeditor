import {
  $createRangeSelection,
  $getNodeByKey,
  $getSelection,
  $getNearestNodeFromDOMNode,
  $isTextNode,
  $isRangeSelection,
  $setSelection,
  type BaseSelection,
  type LexicalEditor,
  type LexicalNode,
  type PointType,
} from "lexical";
import { $applyInlineCaretAction } from "@soeditor/core/surface";
import { extendedGraphemeBoundaries } from "@soeditor/render-kernel";
import {
  domTextGraphemeGeometry,
  firstTextDescendant,
} from "./inline-caret-hit.js";

/** Listener-free Home/End materialization from the current real DOM line. */
export function $moveDomInlineContentLineBoundary(
  ownerKey: string,
  content: HTMLElement,
  edge: "start" | "end",
  extend: boolean,
): boolean {
  const selection = $getSelection();
  if (!$isRangeSelection(selection)) return false;
  if ($getNodeByKey(ownerKey)?.getTextContentSize() === 0)
    return (
      $applyInlineCaretAction(
        { ownerKey, boundaryKey: ownerKey },
        "content-first",
      ) !== null
    );
  const native = content.ownerDocument.getSelection();
  if (native?.focusNode === null || native?.focusNode === undefined)
    return false;
  const caretRange = content.ownerDocument.createRange();
  caretRange.setStart(native.focusNode, native.focusOffset);
  caretRange.collapse(true);
  const caretRect = caretRange.getBoundingClientRect();
  if (caretRect.height <= 0) return false;
  const filter = content.ownerDocument.defaultView?.NodeFilter;
  if (filter === undefined) return false;
  const walker = content.ownerDocument.createTreeWalker(
    content,
    filter.SHOW_TEXT,
  );
  let candidate: { text: Text; offset: number; x: number } | null = null;
  let current = walker.nextNode();
  while (current !== null) {
    const text = current as Text;
    const boundaries = extendedGraphemeBoundaries(text.textContent ?? "");
    if (boundaries === null) return false;
    for (let index = 0; index < boundaries.length - 1; index += 1) {
      const start = boundaries[index]!;
      const end = boundaries[index + 1]!;
      const geometry = domTextGraphemeGeometry(text, start, end);
      if (
        geometry === null ||
        geometry.rect.bottom <= caretRect.top ||
        geometry.rect.top >= caretRect.bottom
      )
        continue;
      const forward = geometry.logicalStartX <= geometry.logicalEndX;
      const x = edge === "start" ? geometry.rect.left : geometry.rect.right;
      const offset =
        edge === "start" ? (forward ? start : end) : forward ? end : start;
      if (
        candidate === null ||
        (edge === "start" ? x < candidate.x : x > candidate.x)
      )
        candidate = { text, offset, x };
    }
    current = walker.nextNode();
  }
  if (candidate === null) return false;
  const source = $getNearestNodeFromDOMNode(candidate.text);
  if (!$isTextNode(source)) return false;
  if (!extend) selection.anchor.set(source.getKey(), candidate.offset, "text");
  selection.focus.set(source.getKey(), candidate.offset, "text");
  if (!extend) {
    selection.setFormat(source.getFormat());
    selection.setStyle(source.getStyle());
  }
  return true;
}

/** Resolve a native replacement receipt without changing the real selection. */
export function domInlineInputTargetMatchesSelection(
  editor: LexicalEditor,
  event: InputEvent,
  emptyOwnerForNode: (node: LexicalNode) => string | null,
): boolean {
  const targets = event.getTargetRanges();
  if (targets.length === 0) return event.inputType === "insertText";
  if (targets.length !== 1) return false;
  const target = targets[0]!;
  const document = editor.getRootElement()?.ownerDocument;
  if (document === undefined) return false;
  const range = document.createRange();
  try {
    range.setStart(target.startContainer, target.startOffset);
    range.setEnd(target.endContainer, target.endOffset);
  } catch {
    return false;
  }
  return editor.read(() => {
    const selection = $getSelection();
    if (!$isRangeSelection(selection)) return false;
    const resolved = $createRangeSelection();
    resolved.applyDOMRange(range);
    const canonical = (point: PointType) => {
      const ownerKey = emptyOwnerForNode(point.getNode());
      return ownerKey === null
        ? { key: point.key, offset: point.offset, type: point.type }
        : { key: ownerKey, offset: 0, type: "element" };
    };
    const matches = (left: PointType, right: PointType) => {
      const a = canonical(left);
      const b = canonical(right);
      return a.key === b.key && a.offset === b.offset && a.type === b.type;
    };
    return (
      (matches(selection.anchor, resolved.anchor) &&
        matches(selection.focus, resolved.focus)) ||
      (matches(selection.anchor, resolved.focus) &&
        matches(selection.focus, resolved.anchor))
    );
  });
}

/** Read a detached logical selection snapshot without owning selection state. */
export function readDomInlineCaretSelectionClone(
  editor: LexicalEditor,
): BaseSelection | null {
  return editor.read(() => $getSelection()?.clone() ?? null);
}

/** Restore the frozen pre-gesture Lexical selection if its source still exists. */
export function restoreDomInlineCaretSelection(
  editor: LexicalEditor,
  selection: BaseSelection | null,
): boolean {
  let restored = false;
  editor.update(
    () => {
      const current = $getSelection();
      if (domInlineCaretSelectionSignaturesEqual(current, selection)) {
        restored = true;
        return;
      }
      if (
        selection !== null &&
        (!$isRangeSelection(selection) ||
          $getNodeByKey(selection.anchor.key) === null ||
          $getNodeByKey(selection.focus.key) === null)
      ) {
        return;
      }
      $setSelection(selection?.clone() ?? null);
      restored = true;
    },
    { discrete: true },
  );
  return restored;
}

/**
 * Materialize a browser-native mirror at one read-only presentation text
 * offset. The DOM Surface runtime suppresses its selectionchange from becoming
 * Lexical truth; this range only gives the engine a matching visual/native
 * anchor while the paint-only indicator guarantees caret visibility.
 */
export function syncDomInlinePresentationNativeCaret(
  part: HTMLElement,
  caretOffset: number,
): boolean {
  if (!Number.isSafeInteger(caretOffset) || caretOffset < 0) return false;
  const text = firstTextDescendant(part);
  const length = text?.textContent?.length ?? 0;
  if (text === null || caretOffset > length) return false;
  const nativeSelection = part.ownerDocument.getSelection();
  if (nativeSelection === null) return false;
  const range = part.ownerDocument.createRange();
  try {
    range.setStart(text, caretOffset);
  } catch {
    return false;
  }
  range.collapse(true);
  nativeSelection.removeAllRanges();
  nativeSelection.addRange(range);
  return true;
}

/** Materialize the browser-native range for one structural owner boundary. */
export function syncDomInlineCaretNativeBoundary(
  owner: HTMLElement,
  action: "owner-before" | "owner-after",
): boolean {
  const nativeSelection = owner.ownerDocument.getSelection();
  if (nativeSelection === null) return false;
  const range = owner.ownerDocument.createRange();
  if (action === "owner-before") {
    range.setStartBefore(owner);
  } else {
    range.setStartAfter(owner);
  }
  range.collapse(true);
  nativeSelection.removeAllRanges();
  nativeSelection.addRange(range);
  return true;
}

/**
 * Leaves an owner's structural edge by one grapheme into the adjacent text.
 *
 * Firefox treats `(parent, ownerIndex)` and the edge of the neighbouring text
 * as two caret stops around an inline-block owner, so native ArrowLeft/Right
 * from the structural edge first lands on the equivalent text edge (and a
 * selectionchange at that intermediate point is already observed by Lexical).
 * Chromium and the Canvas Surface step straight past it. Writing the final
 * native point in one step gives every engine the same stop sequence.
 *
 * Returns false (nothing written) when the neighbour does not end in non-empty text, so
 * the caller leaves the key to the engine.
 */
export function stepDomInlineCaretPastAdjacentText(
  owner: HTMLElement,
  action: "owner-before" | "owner-after",
  key: string,
): boolean {
  // A block owner puts its neighbours on their own lines, where the text edge
  // next to it is a genuine, distinct stop.
  const view = owner.ownerDocument.defaultView;
  if (
    view === null ||
    !view.getComputedStyle(owner).display.startsWith("inline")
  )
    return false;
  const leavingBefore = action === "owner-before" && key === "ArrowLeft";
  const leavingAfter = action === "owner-after" && key === "ArrowRight";
  const neighbour = leavingBefore
    ? owner.previousSibling
    : leavingAfter
      ? owner.nextSibling
      : null;
  const text =
    neighbour === null ? null : edgeTextDescendant(neighbour, leavingBefore);
  if (text === null) return false;
  const boundaries = extendedGraphemeBoundaries(text.data);
  if (boundaries === null || boundaries.length < 2) return false;
  const nativeSelection = owner.ownerDocument.getSelection();
  if (nativeSelection === null) return false;
  const offset = boundaries[leavingBefore ? boundaries.length - 2 : 1]!;
  nativeSelection.collapse(text, offset);
  return true;
}

/** Text node at the near/far edge of a sibling, which Lexical wraps in spans. */
function edgeTextDescendant(node: Node, last: boolean): Text | null {
  let current: Node | null = node;
  while (current !== null && current.nodeType !== 3) {
    current = last ? current.lastChild : current.firstChild;
  }
  return current === null ? null : (current as Text);
}

export function domInlineCaretNativeBoundaryMatches(
  owner: HTMLElement,
  action: "owner-before" | "owner-after",
): boolean {
  const selection = owner.ownerDocument.getSelection();
  if (selection === null || !selection.isCollapsed) return false;
  const parent = owner.parentNode;
  if (parent === null || selection.anchorNode !== parent) return false;
  const childCount = parent.childNodes.length;
  let ownerIndex = 0;
  while (ownerIndex < childCount && parent.childNodes[ownerIndex] !== owner) {
    ownerIndex += 1;
  }
  if (ownerIndex === childCount) return false;
  return (
    selection.anchorOffset === ownerIndex + (action === "owner-after" ? 1 : 0)
  );
}

export function domInlineCaretSelectionSignaturesEqual(
  left: BaseSelection | null,
  right: BaseSelection | null,
): boolean {
  if (left === right) return true;
  if (left === null || right === null) return false;
  if ($isRangeSelection(left) && $isRangeSelection(right)) {
    return (
      left.anchor.key === right.anchor.key &&
      left.anchor.offset === right.anchor.offset &&
      left.anchor.type === right.anchor.type &&
      left.focus.key === right.focus.key &&
      left.focus.offset === right.focus.offset &&
      left.focus.type === right.focus.type
    );
  }
  return left.is(right);
}
