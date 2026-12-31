import type { TableCellNode, TableNode } from "@lexical/table";
import { $getState, $setState, createState } from "lexical";

import { normalizeTableColor } from "../model/color.js";

export interface TableBorderStyle {
  readonly color: string;
  readonly width: number;
}

export const MAX_TABLE_BORDER_WIDTH = 8;

function normalizeBorderStyle(value: unknown): TableBorderStyle | null {
  if (value === null || value === undefined) return null;
  if (
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).length !== 2 ||
    !("color" in value) ||
    !("width" in value) ||
    typeof value.color !== "string" ||
    typeof value.width !== "number" ||
    !Number.isFinite(value.width) ||
    value.width < 0 ||
    value.width > MAX_TABLE_BORDER_WIDTH
  )
    throw new TypeError(
      "Table border requires a color and width from 0 to 8px",
    );
  return Object.freeze({
    color: normalizeTableColor(value.color),
    width: value.width,
  });
}

export function parseTableBorderStyle(value: unknown): TableBorderStyle | null {
  return normalizeBorderStyle(value);
}

export function equalTableBorderStyle(
  a: TableBorderStyle | null,
  b: TableBorderStyle | null,
): boolean {
  return (
    a === b ||
    (a !== null && b !== null && a.color === b.color && a.width === b.width)
  );
}

const tableBorderState = createState("soeditorTableBorder", {
  parse: normalizeBorderStyle,
  isEqual: equalTableBorderStyle,
});
const cellBorderState = createState("soeditorTableCellBorder", {
  parse: normalizeBorderStyle,
  isEqual: equalTableBorderStyle,
});

export function $getTableBorder(table: TableNode): TableBorderStyle | null {
  return $getState(table, tableBorderState);
}

export function $setTableBorder<T extends TableNode>(
  table: T,
  border: TableBorderStyle | null,
): T {
  return $setState(table, tableBorderState, normalizeBorderStyle(border));
}

export function $getTableCellBorder(
  cell: TableCellNode,
): TableBorderStyle | null {
  return $getState(cell, cellBorderState);
}

export function $setTableCellBorder<T extends TableCellNode>(
  cell: T,
  border: TableBorderStyle | null,
): T {
  return $setState(cell, cellBorderState, normalizeBorderStyle(border));
}
