import {
  $create,
  $getDocument,
  LineBreakNode,
  type LexicalNode,
  type NodeKey,
  type SerializedLexicalNode,
} from "lexical";

export const PAGE_BREAK_DOM_ATTRIBUTE = "data-soeditor-page-break";
export const SOEDITOR_PAGE_BREAK_DOM_CLASS_NAME = "soeditor-page-break";

export type SerializedPageBreakNode = SerializedLexicalNode;

/**
 * Inline, persistent hard page boundary.
 *
 * Extending LineBreakNode keeps Canvas SkParagraph hard-line-break semantics
 * zero-height at the end of a full line (no phantom blank pages), while DOM
 * renders a clean non-editable divider badge instead of a raw `<br>`.
 */
export class PageBreakNode extends LineBreakNode {
  static getType(): string {
    return "page-break";
  }

  static clone(node: PageBreakNode): PageBreakNode {
    return new PageBreakNode(node.getKey());
  }

  static importJSON(serializedNode: SerializedPageBreakNode): PageBreakNode {
    return $createPageBreakNode().updateFromJSON(serializedNode);
  }

  constructor(key?: NodeKey) {
    super(key);
  }

  createDOM(): HTMLElement {
    const element = $getDocument().createElement("span");
    element.className = SOEDITOR_PAGE_BREAK_DOM_CLASS_NAME;
    element.setAttribute(PAGE_BREAK_DOM_ATTRIBUTE, "");
    element.setAttribute("contenteditable", "false");
    element.setAttribute("role", "separator");
    element.setAttribute("aria-label", "Page break");
    element.title = "Page break";
    return element;
  }

  updateDOM(): false {
    return false;
  }
}

export function $createPageBreakNode(): PageBreakNode {
  return $create(PageBreakNode);
}

export function $isPageBreakNode(
  node: LexicalNode | null | undefined,
): node is PageBreakNode {
  return node instanceof PageBreakNode;
}
