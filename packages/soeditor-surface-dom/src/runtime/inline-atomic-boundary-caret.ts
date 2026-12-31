import {
  $createRangeSelection,
  $getNearestNodeFromDOMNode,
  $getNodeByKey,
  $getSelection,
  $isDecoratorNode,
  $isElementNode,
  $isRangeSelection,
  $setSelection,
  type LexicalEditor,
  type LexicalNode,
  type NodeKey,
} from "lexical";

import {
  resolveDomInlineBoundaryAtElement,
  type DomInlineBoundary,
} from "./inline-caret-blank-boundary.js";

interface InlineAtomicBoundaryCandidate {
  readonly blockKey: NodeKey;
  readonly atomKey: NodeKey;
}

interface BoundaryGesture extends InlineAtomicBoundaryCandidate {
  readonly boundary: DomInlineBoundary;
  readonly selectionSignature: string;
  readonly target: HTMLElement;
}

interface SelectionState {
  readonly insideBlock: boolean;
  readonly signature: string;
}

/**
 * Installs the DOM-only fallback for a browser gap around a sole inline atom.
 *
 * Lexical owns the resulting structural RangeSelection. Core only supplies a
 * root-scoped bridge for layouts where the browser cannot derive a native
 * caret candidate beside `contenteditable=false` plus its managed line break.
 * The listener observes `click`, after native selection and drag handling, and
 * never prevents the event or handles the atom/interactive descendant itself.
 */
export function attachDomInlineAtomicBoundaryCaret(
  editor: LexicalEditor,
  root: HTMLElement,
): { dispose(): void } {
  let disposed = false;
  let gesture: BoundaryGesture | null = null;

  const clearGesture = (): void => {
    gesture = null;
  };

  const onMouseDown = (event: MouseEvent): void => {
    gesture = null;
    const resolved = resolveGestureCandidate(editor, root, event);
    if (resolved === null) {
      return;
    }
    gesture = Object.freeze({
      ...resolved.candidate,
      boundary: resolved.boundary,
      selectionSignature: readSelectionState(
        editor,
        resolved.candidate.blockKey,
      ).signature,
      target: resolved.target,
    });
  };

  const onClick = (event: MouseEvent): void => {
    const activeGesture = gesture;
    gesture = null;
    if (activeGesture === null) {
      return;
    }
    const resolved = resolveGestureCandidate(editor, root, event);
    if (
      resolved === null ||
      resolved.target !== activeGesture.target ||
      resolved.candidate.blockKey !== activeGesture.blockKey ||
      resolved.candidate.atomKey !== activeGesture.atomKey ||
      resolved.boundary !== activeGesture.boundary
    ) {
      return;
    }
    const current = readSelectionState(editor, activeGesture.blockKey);
    if (
      current.insideBlock ||
      current.signature !== activeGesture.selectionSignature
    ) {
      return;
    }

    editor.update(
      () => {
        const block = $getNodeByKey(activeGesture.blockKey);
        if (
          !$isElementNode(block) ||
          block.isInline() ||
          block.getChildrenSize() !== 1
        ) {
          return;
        }
        const atomNode = block.getFirstChild();
        if (
          !$isDecoratorNode(atomNode) ||
          !atomNode.isInline() ||
          atomNode.getKey() !== activeGesture.atomKey
        ) {
          return;
        }
        const offset =
          activeGesture.boundary === "before" ? 0 : block.getChildrenSize();
        const current = $getSelection();
        if (
          $isRangeSelection(current) &&
          current.isCollapsed() &&
          current.anchor.key === activeGesture.blockKey &&
          current.anchor.offset === offset &&
          current.anchor.type === "element"
        ) {
          return;
        }
        const selection = $createRangeSelection();
        selection.anchor.set(activeGesture.blockKey, offset, "element");
        selection.focus.set(activeGesture.blockKey, offset, "element");
        $setSelection(selection);
      },
      { discrete: true },
    );
  };

  root.addEventListener("mousedown", onMouseDown, true);
  root.addEventListener("click", onClick, true);
  root.addEventListener("dragstart", clearGesture, true);
  root.addEventListener("pointercancel", clearGesture, true);

  return {
    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      gesture = null;
      root.removeEventListener("mousedown", onMouseDown, true);
      root.removeEventListener("click", onClick, true);
      root.removeEventListener("dragstart", clearGesture, true);
      root.removeEventListener("pointercancel", clearGesture, true);
    },
  };
}

function readInlineAtomicBoundaryCandidate(
  editor: LexicalEditor,
  target: HTMLElement,
): InlineAtomicBoundaryCandidate | null {
  return editor.read(() => {
    const block = $getNearestNodeFromDOMNode(target);
    if (
      !$isElementNode(block) ||
      block.isInline() ||
      block.getChildrenSize() !== 1
    ) {
      return null;
    }
    const atom = block.getFirstChild();
    if (!$isDecoratorNode(atom) || !atom.isInline()) {
      return null;
    }
    return Object.freeze({
      blockKey: block.getKey(),
      atomKey: atom.getKey(),
    });
  });
}

function resolveGestureCandidate(
  editor: LexicalEditor,
  root: HTMLElement,
  event: MouseEvent,
): Readonly<{
  readonly boundary: DomInlineBoundary;
  readonly candidate: InlineAtomicBoundaryCandidate;
  readonly target: HTMLElement;
}> | null {
  if (
    event.defaultPrevented ||
    !editor.isEditable() ||
    editor.isComposing() ||
    event.button !== 0 ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey
  ) {
    return null;
  }
  const target = event.target;
  const ownerWindow = root.ownerDocument.defaultView;
  if (
    ownerWindow === null ||
    !(target instanceof ownerWindow.HTMLElement) ||
    target === root ||
    !root.contains(target) ||
    !target.isContentEditable ||
    !hasDirectManagedLineBreak(target)
  ) {
    return null;
  }
  const candidate = readInlineAtomicBoundaryCandidate(editor, target);
  if (
    candidate === null ||
    editor.getElementByKey(candidate.blockKey) !== target
  ) {
    return null;
  }
  const atom = editor.getElementByKey(candidate.atomKey);
  if (atom === null || atom === target || !target.contains(atom)) {
    return null;
  }
  const boundary = resolveDomInlineBoundaryAtElement(
    atom,
    target,
    event.clientX,
    "outside",
  );
  return boundary === null
    ? null
    : Object.freeze({ boundary, candidate, target });
}

function readSelectionState(
  editor: LexicalEditor,
  blockKey: NodeKey,
): SelectionState {
  return editor.read(() => {
    const selection = $getSelection();
    if (selection === null) {
      return Object.freeze({ insideBlock: false, signature: "null" });
    }
    if ($isRangeSelection(selection)) {
      const anchor = selection.anchor;
      const focus = selection.focus;
      return Object.freeze({
        insideBlock:
          nodeIsWithinBlock(anchor.getNode(), blockKey) ||
          nodeIsWithinBlock(focus.getNode(), blockKey),
        signature: [
          "range",
          anchor.key,
          anchor.offset,
          anchor.type,
          focus.key,
          focus.offset,
          focus.type,
        ].join(":"),
      });
    }
    const nodes = selection.getNodes();
    return Object.freeze({
      insideBlock: nodes.some((node) => nodeIsWithinBlock(node, blockKey)),
      signature: `nodes:${nodes.map((node) => node.getKey()).join(",")}`,
    });
  });
}

function nodeIsWithinBlock(node: LexicalNode, blockKey: NodeKey): boolean {
  let current: typeof node | null = node;
  while (current !== null) {
    if (current.getKey() === blockKey) {
      return true;
    }
    current = current.getParent();
  }
  return false;
}

function hasDirectManagedLineBreak(element: HTMLElement): boolean {
  for (const child of element.children) {
    if (
      child.tagName === "BR" &&
      child.hasAttribute("data-lexical-managed-linebreak")
    ) {
      return true;
    }
  }
  return false;
}
