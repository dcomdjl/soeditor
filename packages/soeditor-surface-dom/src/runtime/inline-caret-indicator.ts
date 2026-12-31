import {
  domInlineCaretOccurrencesAtLocalOffset,
  type DomInlineCaretAffinity,
} from "./inline-caret-hit.js";

/** Position the paint-only DOM caret mirror beside one registered inline owner. */
export function positionDomInlineCaretBoundaryIndicator(
  indicator: HTMLElement,
  owner: HTMLElement,
  action: "owner-before" | "owner-after",
): void {
  const rect = owner.getBoundingClientRect();
  const ownerWindow = owner.ownerDocument.defaultView;
  const rtl = ownerWindow?.getComputedStyle(owner).direction === "rtl";
  const leadingLeft = rtl ? rect.right : rect.left;
  const trailingLeft = rtl ? rect.left : rect.right;
  indicator.style.left = `${
    action === "owner-before" ? leadingLeft : trailingLeft
  }px`;
  indicator.style.top = `${rect.top}px`;
  indicator.style.height = `${rect.height}px`;
  indicator.style.backgroundColor =
    ownerWindow?.getComputedStyle(owner).color ?? "currentColor";
}

/**
 * Position the DOM Surface-owned caret mirror at one grapheme boundary inside
 * read-only presentation text. The DOM Range supplies browser shaping/bidi/
 * wrap geometry; Lexical remains anchored at the owning node boundary.
 */
export function positionDomInlinePresentationCaretIndicator(
  indicator: HTMLElement,
  part: HTMLElement,
  caretOffset: number,
  affinity: DomInlineCaretAffinity,
): boolean {
  const occurrence = domInlineCaretOccurrencesAtLocalOffset(
    part,
    caretOffset,
  ).find((candidate) => candidate.affinity === affinity);
  const x = occurrence?.x;
  const top = occurrence?.top;
  const height =
    occurrence === undefined ? undefined : occurrence.bottom - occurrence.top;
  if (
    x === undefined ||
    top === undefined ||
    height === undefined ||
    !Number.isFinite(x) ||
    !Number.isFinite(top) ||
    !Number.isFinite(height) ||
    height <= 0
  ) {
    return false;
  }
  indicator.style.left = `${x}px`;
  indicator.style.top = `${top}px`;
  indicator.style.height = `${height}px`;
  indicator.style.backgroundColor =
    part.ownerDocument.defaultView?.getComputedStyle(part).color ??
    "currentColor";
  return true;
}
