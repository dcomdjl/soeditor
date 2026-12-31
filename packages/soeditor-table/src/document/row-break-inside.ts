import type { TableRowNode } from "@lexical/table";
import { $getState, $setState, createState } from "lexical";

export type TableRowBreakInside = "auto" | "avoid";

const tableRowBreakInsideState = createState("soeditorTableRowBreakInside", {
  parse: (value: unknown): TableRowBreakInside => {
    if (value === undefined) return "auto";
    if (value === "auto" || value === "avoid") return value;
    throw new TypeError('Table row breakInside must be "auto" or "avoid"');
  },
});

/** Read the row's durable pagination preference; old documents default to auto. */
export function $getTableRowBreakInside(
  row: TableRowNode,
): TableRowBreakInside {
  return $getState(row, tableRowBreakInsideState);
}

/**
 * Store pagination policy on the official row, preserving Lexical JSON,
 * history and collaboration ownership. Product UI uses the editing command
 * so live topology, editable and composition guards run at commit time.
 */
export function $setTableRowBreakInside<T extends TableRowNode>(
  row: T,
  breakInside: TableRowBreakInside,
): T {
  if (breakInside !== "auto" && breakInside !== "avoid") {
    throw new TypeError('Table row breakInside must be "auto" or "avoid"');
  }
  return $setState(row, tableRowBreakInsideState, breakInside);
}
