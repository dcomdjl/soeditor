import { $isTableRowNode } from "@lexical/table";
import { $isElementNode, type LexicalNode } from "lexical";
import { $getTableRowProperties } from "../document/row-properties.js";

/** Durable ancestor visibility, independent of authoring mode. */
export function $isVisibleInTableRows(node: LexicalNode): boolean {
  for (
    let current: LexicalNode | null = node;
    current !== null;
    current = current.getParent()
  ) {
    if ($isTableRowNode(current) && !$getTableRowProperties(current).visible)
      return false;
  }
  return true;
}

/** Destructive outer-cell operations must preserve concealed nested content. */
export function $hasHiddenTableRowDescendant(node: LexicalNode): boolean {
  return (
    $isElementNode(node) &&
    node
      .getChildren()
      .some(
        (child) =>
          ($isTableRowNode(child) && !$getTableRowProperties(child).visible) ||
          $hasHiddenTableRowDescendant(child),
      )
  );
}
