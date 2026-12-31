import {
  $create,
  $createParagraphNode,
  $getDocument,
  $isParagraphNode,
  ElementNode,
  type EditorConfig,
  type LexicalNode,
  type NodeKey,
  type SerializedElementNode,
} from "lexical";

import { SOEDITOR_PAGE_DOM_CLASS_NAMES } from "./dom.js";

export type SerializedPageRegionNode = SerializedElementNode;

/** One slot-owned rich-text root for a page header or footer. */
export class PageRegionNode extends ElementNode {
  $config() {
    return this.config("page-region", { extends: ElementNode });
  }

  static getType(): string {
    return "page-region";
  }

  static clone(node: PageRegionNode): PageRegionNode {
    return new PageRegionNode(node.getKey());
  }

  static importJSON(serializedNode: SerializedPageRegionNode): PageRegionNode {
    return $create(PageRegionNode).updateFromJSON(serializedNode);
  }

  constructor(key?: NodeKey) {
    super(key);
  }

  createDOM(_config: EditorConfig): HTMLElement {
    const element = $getDocument().createElement("div");
    element.className = SOEDITOR_PAGE_DOM_CLASS_NAMES.region;
    return element;
  }

  updateDOM(): false {
    return false;
  }

  isInline(): false {
    return false;
  }

  canBeEmpty(): true {
    return true;
  }
}

export function $createPageRegionNode(): PageRegionNode {
  return $create(PageRegionNode).append($createParagraphNode());
}

export function $isPageRegionNode(
  node: LexicalNode | null | undefined,
): node is PageRegionNode {
  return node instanceof PageRegionNode;
}

/** The canonical empty paragraph supplies a caret but consumes no extra reserve. */
export function $isPageRegionEmpty(region: ElementNode): boolean {
  const first = region.getFirstChild();
  return (
    region.getChildrenSize() === 1 &&
    $isParagraphNode(first) &&
    first.getChildrenSize() === 0
  );
}
