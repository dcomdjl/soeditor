import {
  $isTableCellNode,
  $isTableNode,
  type TableCellNode,
} from "@lexical/table";
import type { LexicalNode, NodeKey } from "lexical";

/** Plain-object guard for command payload entry validation. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Stable NodeKey guard shared by Table-owned command protocols. */
export function isNodeKey(value: unknown): value is NodeKey {
  return typeof value === "string" && value.length > 0;
}

/** Minimal target shape shared by Table mutation commands. */
export function isTableTargetPayload(
  value: unknown,
): value is { tableKey: NodeKey } {
  return (
    value !== null &&
    typeof value === "object" &&
    "tableKey" in value &&
    isNodeKey(value.tableKey)
  );
}

/**
 * Resolve the nearest owning TableCell without crossing a nested TableNode
 * boundary. This is the canonical source lookup used by editing and controls.
 */
export function findNearestTableCell(node: LexicalNode): TableCellNode | null {
  for (let current: LexicalNode | null = node; current !== null;) {
    if ($isTableCellNode(current)) {
      return current;
    }
    if ($isTableNode(current)) {
      return null;
    }
    current = current.getParent();
  }
  return null;
}
