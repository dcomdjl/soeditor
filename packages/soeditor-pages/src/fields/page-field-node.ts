import {
  $applyNodeReplacement,
  $getDocument,
  DecoratorNode,
  type EditorConfig,
  type LexicalNode,
  type LexicalUpdateJSON,
  type NodeKey,
  type SerializedLexicalNode,
  type Spread,
} from "lexical";

import { applyPageFieldToDOM } from "./page-field-dom.js";
import {
  normalizePageFieldInput,
  pageFieldDefinitionsEqual,
  pageFieldExpressionText,
  parsePageFieldDefinition,
  type PageFieldAlignment,
  type PageFieldDefinition,
  type PageFieldInput,
  type PageFieldKind,
  type PageFieldNumberFormat,
} from "./page-field-model.js";

export {
  PAGE_FIELD_ALIGNMENT_DOM_ATTRIBUTE,
  PAGE_FIELD_DOM_ATTRIBUTE,
  PAGE_FIELD_NUMBER_FORMAT_DOM_ATTRIBUTE,
  PAGE_FIELD_RESERVED_DIGITS_DOM_ATTRIBUTE,
  SOEDITOR_PAGE_FIELD_DOM_CLASS_NAME,
} from "./page-field-dom.js";
export {
  DEFAULT_PAGE_FIELD_ALIGNMENT,
  DEFAULT_PAGE_FIELD_NUMBER_FORMAT,
  DEFAULT_PAGE_FIELD_RESERVED_DIGITS,
  normalizePageFieldInput,
  pageFieldExpressionText,
} from "./page-field-model.js";
export type {
  PageFieldAlignment,
  PageFieldDefinition,
  PageFieldInput,
  PageFieldKind,
  PageFieldNumberFormat,
} from "./page-field-model.js";

export type SerializedPageFieldNode = Spread<
  PageFieldDefinition,
  SerializedLexicalNode
>;

/**
 * Persisted page-field expression. Its evaluated page-local text belongs to
 * PagesComposeArtifact and is never written back into Lexical state.
 */
export class PageFieldNode extends DecoratorNode<null> {
  __definition: PageFieldDefinition;

  static getType(): string {
    return "page-field";
  }

  static clone(node: PageFieldNode): PageFieldNode {
    return new PageFieldNode(node.__definition, node.getKey());
  }

  static importJSON(
    serializedNode: SerializedLexicalNode & Record<string, unknown>,
  ): PageFieldNode {
    const definition = parsePageFieldDefinition(serializedNode);
    return $applyNodeReplacement(new PageFieldNode(definition)).updateFromJSON({
      ...serializedNode,
      ...definition,
    } as LexicalUpdateJSON<SerializedPageFieldNode>);
  }

  constructor(input: PageFieldInput = { kind: "page-number" }, key?: NodeKey) {
    super(key);
    this.__definition = normalizePageFieldInput(input);
  }

  afterCloneFrom(previous: this): void {
    super.afterCloneFrom(previous);
    this.__definition = previous.__definition;
  }

  createDOM(_config: EditorConfig): HTMLElement {
    const element = $getDocument().createElement("span");
    applyPageFieldToDOM(element, this.getDefinition());
    return element;
  }

  updateDOM(previous: PageFieldNode, dom: HTMLElement): false {
    if (!pageFieldDefinitionsEqual(previous.__definition, this.__definition)) {
      applyPageFieldToDOM(dom, this.getDefinition());
    }
    return false;
  }

  exportJSON(): SerializedPageFieldNode {
    return {
      ...super.exportJSON(),
      ...this.getDefinition(),
    };
  }

  updateFromJSON(
    serializedNode: LexicalUpdateJSON<SerializedPageFieldNode>,
  ): this {
    const definition = parsePageFieldDefinition(serializedNode);
    const writable = super.updateFromJSON(serializedNode).getWritable();
    writable.__definition = definition;
    return writable;
  }

  getTextContent(): string {
    return pageFieldExpressionText(this.getKind());
  }

  getKind(): PageFieldKind {
    return this.getLatest().__definition.kind;
  }

  getReservedDigits(): number {
    return this.getLatest().__definition.reservedDigits;
  }

  getAlignment(): PageFieldAlignment {
    return this.getLatest().__definition.alignment;
  }

  getNumberFormat(): PageFieldNumberFormat {
    return this.getLatest().__definition.numberFormat;
  }

  getDefinition(): PageFieldDefinition {
    return this.getLatest().__definition;
  }

  setDefinition(input: PageFieldInput): this {
    const writable = this.getWritable();
    writable.__definition = normalizePageFieldInput(input);
    return writable;
  }
}

export function $createPageFieldNode(input: PageFieldInput): PageFieldNode {
  return $applyNodeReplacement(new PageFieldNode(input));
}

export function $isPageFieldNode(
  node: LexicalNode | null | undefined,
): node is PageFieldNode {
  return node instanceof PageFieldNode;
}
