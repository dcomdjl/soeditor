import {
  $getNearestNodeFromDOMNode,
  $isElementNode,
  type LexicalEditor,
  type LexicalNode,
} from "lexical";

import { domTextBoundaryNavigation } from "./inline-caret-hit.js";
import {
  getDomInlineCaretOwnerTarget,
  hasDomInlineCaretOwnerTarget,
  registeredDomInlineCaretOwnerAncestor,
  SOEDITOR_INLINE_CARET_PART_ATTRIBUTE,
  type DomInlineCaretOwnerTarget,
} from "./inline-caret-protocol.js";

export interface DomInlineCaretBlankBoundaryCandidate {
  readonly owner: HTMLElement;
  readonly target: DomInlineCaretOwnerTarget;
  readonly boundaryKey: string;
  readonly action: "owner-before" | "owner-after";
}

/**
 * Resolve one no-part press to a frozen structural candidate. This primitive
 * only proves DOM registry identity, live inline topology, and physical
 * owner-side geometry. The policy runtime remains responsible for active
 * product access, press/click currentness, selection mutation, and leases.
 */
export function resolveDomInlineCaretBlankBoundaryCandidate(
  editor: LexicalEditor,
  target: EventTarget | null,
  clientX: number,
  clientY: number,
  editorRoot: HTMLElement | null,
): DomInlineCaretBlankBoundaryCandidate | null {
  if (
    editorRoot === null ||
    !Number.isFinite(clientX) ||
    !Number.isFinite(clientY)
  )
    return null;
  const ownerWindow = editorRoot.ownerDocument.defaultView;
  if (ownerWindow === null) return null;
  const element: HTMLElement | null =
    target instanceof ownerWindow.Element
      ? (target as HTMLElement)
      : target instanceof ownerWindow.Node
        ? target.parentElement
        : null;
  if (
    element === null ||
    element === editorRoot ||
    !editorRoot.contains(element) ||
    // A hit on any caret part belongs to the part gesture path, even when its
    // action resolution failed.
    element.closest(`[${SOEDITOR_INLINE_CARET_PART_ATTRIBUTE}]`) !== null
  ) {
    return null;
  }
  const internalOwner = registeredDomInlineCaretOwnerAncestor(element);
  if (internalOwner === null)
    return resolveBlockBlankBoundary(
      editor,
      element,
      clientX,
      clientY,
      editorRoot,
    );
  const owner = internalOwner;
  const ownerTarget = getDomInlineCaretOwnerTarget(owner);
  if (ownerTarget === null) return null;
  const boundary = resolveDomInlineBoundaryAtElement(
    owner,
    owner,
    clientX,
    "inside",
  );
  if (boundary === null) return null;
  return Object.freeze({
    owner,
    target: ownerTarget,
    boundaryKey: ownerTarget.nodeKey,
    action: boundary === "before" ? "owner-before" : "owner-after",
  });
}

/**
 * A press on the blank remainder of a block-level owner's own line, outside
 * its parts. The owner box spans the line, so native hit testing lands on the
 * owner itself; Canvas resolves the same blank to the line's outer owner
 * edge. Left/right of the line content maps to before/after by direction.
 */
export function resolveDomBlockOwnerBlankBoundary(
  target: EventTarget | null,
  clientX: number,
  clientY: number,
  editorRoot: HTMLElement | null,
): DomInlineCaretBlankBoundaryCandidate | null {
  if (editorRoot === null) return null;
  const view = editorRoot.ownerDocument.defaultView;
  if (
    view === null ||
    !(target instanceof view.HTMLElement) ||
    !editorRoot.contains(target) ||
    !hasDomInlineCaretOwnerTarget(target) ||
    view.getComputedStyle(target).display !== "block"
  )
    return null;
  const ownerTarget = getDomInlineCaretOwnerTarget(target);
  if (ownerTarget === null) return null;
  const range = target.ownerDocument.createRange();
  range.selectNodeContents(target);
  const rects = Array.from(range.getClientRects()).filter(
    (rect) => rect.width > 0 && clientY >= rect.top && clientY <= rect.bottom,
  );
  if (rects.length === 0) return null;
  const boundary = resolveDomInlineBoundaryFromPoint(
    clientX,
    view.getComputedStyle(target).direction === "rtl" ? "rtl" : "ltr",
    {
      left: Math.min(...rects.map((rect) => rect.left)),
      right: Math.max(...rects.map((rect) => rect.right)),
    },
    "outside",
  );
  return boundary === null
    ? null
    : Object.freeze({
        owner: target,
        target: ownerTarget,
        boundaryKey: ownerTarget.nodeKey,
        action: boundary === "before" ? "owner-before" : "owner-after",
      });
}

export type DomInlineBoundary = "before" | "after";

/**
 * Shared resolver for both DOM fixes of one engine gap (no native caret beside
 * a sole contenteditable=false inline run). `outside` resolves presses beyond
 * the box edges (sole inline atom); `inside` splits the box at its midpoint
 * (registered owner gap). Physical side maps to before/after by direction.
 */
export function resolveDomInlineBoundaryFromPoint(
  clientX: number,
  direction: "ltr" | "rtl",
  bounds: Readonly<{ left: number; right: number }>,
  region: "outside" | "inside",
): DomInlineBoundary | null {
  if (!Number.isFinite(clientX) || !validHorizontalBounds(bounds)) return null;
  let physicalSide: "left" | "right";
  if (region === "outside") {
    if (clientX < bounds.left) physicalSide = "left";
    else if (clientX > bounds.right) physicalSide = "right";
    else return null;
  } else {
    if (clientX < bounds.left || clientX > bounds.right) return null;
    physicalSide =
      clientX < bounds.left + (bounds.right - bounds.left) / 2
        ? "left"
        : "right";
  }
  return (physicalSide === "left") === (direction === "rtl")
    ? "after"
    : "before";
}

/** Resolve against `box`'s live rect and `directionSource`'s direction. */
export function resolveDomInlineBoundaryAtElement(
  box: HTMLElement,
  directionSource: HTMLElement,
  clientX: number,
  region: "outside" | "inside",
): DomInlineBoundary | null {
  const bounds = box.getBoundingClientRect();
  if (!validHorizontalBounds(bounds)) return null;
  const direction =
    directionSource.ownerDocument.defaultView?.getComputedStyle(directionSource)
      .direction === "rtl"
      ? "rtl"
      : "ltr";
  return resolveDomInlineBoundaryFromPoint(clientX, direction, bounds, region);
}

function validHorizontalBounds(
  bounds: Readonly<{ left: number; right: number }>,
): boolean {
  return (
    Number.isFinite(bounds.left) &&
    Number.isFinite(bounds.right) &&
    bounds.right > bounds.left
  );
}

function resolveBlockBlankBoundary(
  editor: LexicalEditor,
  element: HTMLElement,
  clientX: number,
  clientY: number,
  editorRoot: HTMLElement,
): DomInlineCaretBlankBoundaryCandidate | null {
  return editor.read(() => {
    let block = $getNearestNodeFromDOMNode(element);
    while (block !== null && block.isInline()) block = block.getParent();
    if (!$isElementNode(block)) return null;
    const blockElement = editor.getElementByKey(block.getKey());
    if (blockElement === null || !editorRoot.contains(blockElement))
      return null;
    const range = blockElement.ownerDocument.createRange();
    range.selectNodeContents(blockElement);
    const rects = Array.from(range.getClientRects()).filter(
      (rect) =>
        rect.width > 0 &&
        rect.height > 0 &&
        clientY >= rect.top &&
        clientY <= rect.bottom,
    );
    if (rects.length === 0) return null;
    const left = Math.min(...rects.map((rect) => rect.left));
    const right = Math.max(...rects.map((rect) => rect.right));
    if (clientX >= left && clientX <= right) return null;
    const side = clientX < left ? "left" : "right";
    const owners: HTMLElement[] = [];
    const collect = (node: LexicalNode): void => {
      if (!node.isInline()) return;
      const dom = editor.getElementByKey(node.getKey());
      if (dom !== null && hasDomInlineCaretOwnerTarget(dom)) owners.push(dom);
      else if ($isElementNode(node)) node.getChildren().forEach(collect);
    };
    block.getChildren().forEach(collect);
    for (const owner of owners) {
      for (const first of [true, false]) {
        const boundary = domTextBoundaryNavigation(owner, first);
        if (
          boundary === null ||
          boundary.direction !== side ||
          clientY < boundary.top ||
          clientY > boundary.bottom ||
          (side === "left"
            ? boundary.glyphRect.left !== left
            : boundary.glyphRect.right !== right)
        )
          continue;
        const target = getDomInlineCaretOwnerTarget(owner)!;
        return Object.freeze({
          owner,
          target,
          boundaryKey: target.nodeKey,
          action: first ? "owner-before" : "owner-after",
        });
      }
    }
    return null;
  });
}
