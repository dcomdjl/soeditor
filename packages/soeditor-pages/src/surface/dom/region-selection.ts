import {
  $createRangeSelection,
  $setSelection,
  $isTextNode,
  type ElementNode,
} from "lexical";

/** Native caret geometry is used only by DOM Surface; it never feeds Canvas layout. */
export function $selectDOMPageRegionAtPoint(
  region: ElementNode,
  element: HTMLElement,
  point: Readonly<{ x: number; y: number }>,
): void {
  const document = element.ownerDocument as Document & {
    caretPositionFromPoint?: (
      x: number,
      y: number,
    ) => { offsetNode: Node; offset: number } | null;
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };
  const editable = element.getAttribute("contenteditable");
  // Native engines skip contenteditable=false text. Lift only this target
  // while resolving the synchronous gesture, then let activation sync own it.
  element.removeAttribute("contenteditable");
  try {
    const rect = element.getBoundingClientRect();
    const x = Math.max(rect.left, Math.min(point.x, rect.right - 1));
    const y = Math.max(rect.top, Math.min(point.y, rect.bottom - 1));
    const position = document.caretPositionFromPoint?.(x, y);
    const range =
      position == null
        ? document.caretRangeFromPoint?.(x, y)
        : document.createRange();
    if (position != null && range != null) {
      range.setStart(position.offsetNode, position.offset);
      range.collapse(true);
    }
    if (range != null && element.contains(range.startContainer)) {
      const selection = $createRangeSelection();
      selection.applyDOMRange(range);
      const node = selection.anchor.getNode();
      if (node.is(region) || region.isParentOf(node)) {
        if ($isTextNode(node)) {
          selection.setFormat(node.getFormat());
          selection.setStyle(node.getStyle());
        }
        $setSelection(selection);
        return;
      }
    }
    // Empty regions and source-free controls have no native text position.
    region.selectStart();
  } finally {
    if (editable === null) element.removeAttribute("contenteditable");
    else element.setAttribute("contenteditable", editable);
  }
}
