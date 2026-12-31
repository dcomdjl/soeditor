import { ListItemNode } from "@lexical/list";
import { HeadingNode, QuoteNode } from "@lexical/rich-text";
import {
  $isElementNode,
  ElementNode,
  ParagraphNode,
  type Klass,
  type LexicalNode,
} from "lexical";

/** The concrete built-in block owners supported by the Ruler protocol. */
export const RULER_BLOCK_NODE_CLASSES: readonly Klass<ElementNode>[] =
  Object.freeze([
    ParagraphNode,
    HeadingNode,
    QuoteNode,
    ListItemNode,
  ] as unknown as readonly Klass<ElementNode>[]);

const RULER_BLOCK_TYPES: ReadonlySet<string> = new Set(
  RULER_BLOCK_NODE_CLASSES.map((node) => node.getType()),
);

export function $isRulerBlockTarget(
  node: LexicalNode | null | undefined,
): node is ElementNode {
  return (
    $isElementNode(node) &&
    !node.isInline() &&
    RULER_BLOCK_TYPES.has(node.getType())
  );
}

export function $getRulerBlockDirection(node: ElementNode): "ltr" | "rtl" {
  let current: LexicalNode | null = node;
  while (current !== null) {
    if ($isElementNode(current)) {
      const direction = current.getDirection();
      if (direction !== null) {
        return direction;
      }
    }
    current = current.getParent();
  }
  return "ltr";
}
