import {
  $getNearestNodeFromDOMNode,
  $getSelection,
  $isElementNode,
  $isRangeSelection,
  $isTextNode,
  type LexicalEditor,
} from "lexical";
import { $selectWordAtPoint } from "../editing/selection.js";
import type { WordSelectionPoint } from "../editing/commands.js";
import type {
  WordAffinity,
  WordBoundaryOptions,
} from "../model/word-boundary.js";

interface ResolvedDomCaret {
  readonly node: Node;
  readonly offset: number;
  readonly affinity: WordAffinity;
}

function isInsideNonEditableSubtree(root: HTMLElement, target: Node): boolean {
  let current: Node | null =
    target.nodeType === Node.ELEMENT_NODE ? target : target.parentNode;
  while (current !== null && current !== root) {
    if (current instanceof HTMLElement) {
      if (
        current.getAttribute("contenteditable") === "false" ||
        current.hasAttribute("data-lexical-decorator")
      ) {
        return true;
      }
    }
    current = current.parentNode;
  }
  return false;
}

function computeDomTextAffinity(
  doc: Document,
  textNode: Text,
  offset: number,
  clientX: number,
): WordAffinity {
  const length = textNode.data.length;
  if (length === 0 || offset <= 0) {
    return "downstream";
  }
  if (offset >= length) {
    return "upstream";
  }
  try {
    const range = doc.createRange();
    range.setStart(textNode, offset);
    range.setEnd(textNode, offset);
    const rect = range.getBoundingClientRect();
    if (rect.height > 0 || rect.width > 0 || rect.left !== 0) {
      return clientX < rect.left ? "upstream" : "downstream";
    }
  } catch {
    // Environments without full layout geometry (e.g. happy-dom) fall back.
  }
  return "downstream";
}

function resolveDomCaretAtEvent(
  root: HTMLElement,
  event: MouseEvent,
): ResolvedDomCaret | null {
  const doc = root.ownerDocument;
  if (typeof doc.caretPositionFromPoint === "function") {
    const position = doc.caretPositionFromPoint(event.clientX, event.clientY);
    if (position?.offsetNode !== null && position?.offsetNode !== undefined) {
      const node = position.offsetNode;
      if (root.contains(node)) {
        const affinity =
          node.nodeType === Node.TEXT_NODE
            ? computeDomTextAffinity(
                doc,
                node as Text,
                position.offset,
                event.clientX,
              )
            : "downstream";
        return { node, offset: position.offset, affinity };
      }
    }
  }
  if (typeof doc.caretRangeFromPoint === "function") {
    const range = doc.caretRangeFromPoint(event.clientX, event.clientY);
    if (range !== null && root.contains(range.startContainer)) {
      const node = range.startContainer;
      const affinity =
        node.nodeType === Node.TEXT_NODE
          ? computeDomTextAffinity(
              doc,
              node as Text,
              range.startOffset,
              event.clientX,
            )
          : "downstream";
      return { node, offset: range.startOffset, affinity };
    }
  }
  return null;
}

function $resolveDomPointToLexicalPoint(
  caret: ResolvedDomCaret,
): WordSelectionPoint | null {
  const lexicalNode = $getNearestNodeFromDOMNode(caret.node);
  if (lexicalNode === null) {
    return null;
  }
  if ($isTextNode(lexicalNode)) {
    return {
      key: lexicalNode.getKey(),
      offset: Math.max(
        0,
        Math.min(caret.offset, lexicalNode.getTextContentSize()),
      ),
      type: "text",
    };
  }
  if ($isElementNode(lexicalNode)) {
    return {
      key: lexicalNode.getKey(),
      offset: Math.max(
        0,
        Math.min(caret.offset, lexicalNode.getChildrenSize()),
      ),
      type: "element",
    };
  }
  return null;
}

/**
 * Register the DOM Surface double-click word selection handler.
 * Uses the exact same Google Docs word-boundary model as Canvas so DOM and
 * Canvas surfaces deliver identical double-click selection across browsers.
 */
export function registerDomWordSelection(
  editor: LexicalEditor,
  options: WordBoundaryOptions,
): () => void {
  const handleDoubleClick = (root: HTMLElement, event: MouseEvent): void => {
    if (event.defaultPrevented || event.button !== 0) {
      return;
    }
    const target = event.target;
    if (!(target instanceof Node) || !root.contains(target)) {
      return;
    }
    if (isInsideNonEditableSubtree(root, target)) {
      return;
    }

    const domCaret = resolveDomCaretAtEvent(root, event);
    if (domCaret !== null && isInsideNonEditableSubtree(root, domCaret.node)) {
      return;
    }

    let handled = false;
    editor.update(
      () => {
        let point: WordSelectionPoint | null =
          domCaret === null ? null : $resolveDomPointToLexicalPoint(domCaret);
        let affinity: WordAffinity = domCaret?.affinity ?? "downstream";

        if (point === null) {
          const selection = $getSelection();
          if ($isRangeSelection(selection)) {
            point = {
              key: selection.anchor.key,
              offset: selection.anchor.offset,
              type: selection.anchor.type,
            };
          }
        }
        if (point === null) {
          return;
        }

        const effectiveLocale =
          options.locale ?? (root.lang.length > 0 ? root.lang : undefined);
        handled = $selectWordAtPoint(point, affinity, {
          ...(effectiveLocale === undefined ? {} : { locale: effectiveLocale }),
          ...(options.selectTrailingWhitespace === undefined
            ? {}
            : { selectTrailingWhitespace: options.selectTrailingWhitespace }),
        });
      },
      { discrete: true },
    );

    if (handled) {
      event.preventDefault();
    }
  };

  let activeCleanup: (() => void) | null = null;
  const unregisterRoot = editor.registerRootListener((rootElement) => {
    activeCleanup?.();
    activeCleanup = null;
    if (rootElement === null) {
      return;
    }
    const listener = (event: MouseEvent): void => {
      handleDoubleClick(rootElement, event);
    };
    rootElement.addEventListener("dblclick", listener);
    activeCleanup = () => {
      rootElement.removeEventListener("dblclick", listener);
    };
  });

  return () => {
    unregisterRoot();
    activeCleanup?.();
    activeCleanup = null;
  };
}
