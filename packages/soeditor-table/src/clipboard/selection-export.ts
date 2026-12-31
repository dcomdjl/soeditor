import { $computeTableMap, $isTableRowNode } from "@lexical/table";
import { $isElementNode, type LexicalNode, type NodeKey } from "lexical";

import { $getTableRowProperties } from "../document/row-properties.js";
import {
  $getTableBorder,
  $getTableCellBorder,
} from "../document/border-style.js";
import { $hasHiddenTableRowDescendant } from "../presentation/row-visibility.js";

import type { TableCommandContext } from "../editing/selection.js";
import type {
  TableClipboardCellSnapshot,
  TableClipboardSnapshot,
} from "./model.js";

export function createTableClipboardSnapshot(
  context: TableCommandContext,
): TableClipboardSnapshot {
  const { anchorCell, focusCell, rectangle, table } = context;
  const [map] = $computeTableMap(table, anchorCell, focusCell);
  const emitted = new Set<NodeKey>();
  const cells: TableClipboardCellSnapshot[] = [];
  for (let row = rectangle.minRow; row <= rectangle.maxRow; row += 1) {
    for (
      let column = rectangle.minColumn;
      column <= rectangle.maxColumn;
      column += 1
    ) {
      const value = map[row]?.[column];
      if (value === undefined || emitted.has(value.cell.getKey())) {
        continue;
      }
      emitted.add(value.cell.getKey());
      cells.push(
        Object.freeze({
          row: row - rectangle.minRow,
          column: column - rectangle.minColumn,
          tag: value.cell.getTag(),
          rowSpan: Math.min(
            value.cell.getRowSpan(),
            rectangle.maxRow - value.startRow + 1,
          ),
          columnSpan: Math.min(
            value.cell.getColSpan(),
            rectangle.maxColumn - value.startColumn + 1,
          ),
          backgroundColor: value.cell.getBackgroundColor(),
          border: $getTableCellBorder(value.cell),
          verticalAlign: value.cell.getVerticalAlign(),
          textContent: value.cell.getTextContent(),
          visibleTextContent: getVisibleTextContent(value.cell),
        }),
      );
    }
  }
  const widths = table.getColWidths();
  return Object.freeze({
    rowCount: rectangle.maxRow - rectangle.minRow + 1,
    columnCount: rectangle.maxColumn - rectangle.minColumn + 1,
    border: $getTableBorder(table),
    rowProperties: Object.freeze(
      table
        .getChildren()
        .filter($isTableRowNode)
        .slice(rectangle.minRow, rectangle.maxRow + 1)
        .map($getTableRowProperties),
    ),
    columnWidths:
      widths === undefined
        ? undefined
        : Object.freeze(
            widths.slice(rectangle.minColumn, rectangle.maxColumn + 1),
          ),
    cells: Object.freeze(cells),
  });
}

/** External plain text follows durable visibility, including nested tables. */
export function encodeTableClipboardText(
  snapshot: TableClipboardSnapshot,
): string {
  return snapshot.rowProperties
    .map((properties, row) => {
      if (!properties.visible) return "";
      const cells = snapshot.cells.filter((cell) => cell.row === row);
      if (cells.length === 0) return "";
      return (
        cells
          .sort((a, b) => a.column - b.column)
          .map((cell) => cell.visibleTextContent)
          .join("\t") + "\n"
      );
    })
    .join("");
}

function getVisibleTextContent(node: LexicalNode): string {
  if ($isTableRowNode(node) && !$getTableRowProperties(node).visible) return "";
  if (!$isElementNode(node) || !$hasHiddenTableRowDescendant(node))
    return node.getTextContent();
  const children = node
    .getChildren()
    .filter(
      (child) =>
        !$isTableRowNode(child) || $getTableRowProperties(child).visible,
    );
  return children
    .map(
      (child, index) =>
        getVisibleTextContent(child) +
        ($isElementNode(child) &&
        !child.isInline() &&
        index < children.length - 1
          ? "\n\n"
          : ""),
    )
    .join("");
}
