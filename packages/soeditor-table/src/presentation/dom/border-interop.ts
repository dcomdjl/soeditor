import {
  $isTableNode,
  type TableCellNode,
  type TableNode,
} from "@lexical/table";

import {
  $getTableBorder,
  $getTableCellBorder,
  $setTableBorder,
  $setTableCellBorder,
  parseTableBorderStyle,
  type TableBorderStyle,
} from "../../document/border-style.js";

const COLOR = "data-soeditor-table-border-color";
const WIDTH = "data-soeditor-table-border-width";

function readBorder(element: HTMLElement): TableBorderStyle | null {
  const color = element.getAttribute(COLOR);
  const width = element.getAttribute(WIDTH);
  if (color === null && width === null) return null;
  if (color === null || width === null || width.trim() === "")
    throw new TypeError("Table border HTML requires color and width together");
  return parseTableBorderStyle({ color, width: Number(width) });
}

function writeBorder(element: HTMLElement, border: TableBorderStyle | null) {
  if (border === null) return;
  element.setAttribute(COLOR, border.color);
  element.setAttribute(WIDTH, String(border.width));
  element.style.border = `${border.width}px solid ${border.color}`;
}

export function exportTableBorder(table: TableNode, element: HTMLElement) {
  // Tag checks stay correct across documents/realms, unlike `instanceof`.
  const tableElement =
    element.tagName === "TABLE"
      ? element
      : element.querySelector<HTMLTableElement>(":scope > table");
  if (tableElement !== null) writeBorder(tableElement, $getTableBorder(table));
}

export function exportTableCellBorder(
  cell: TableCellNode,
  element: HTMLElement,
) {
  const own = $getTableCellBorder(cell);
  const table = cell.getParent()?.getParent();
  writeBorder(element, own);
  if (own === null && $isTableNode(table)) {
    const inherited = $getTableBorder(table);
    if (inherited !== null)
      element.style.border = `${inherited.width}px solid ${inherited.color}`;
  }
}

export function importTableBorder(table: TableNode, element: HTMLElement) {
  const border = readBorder(element);
  if (border !== null) $setTableBorder(table, border);
}

export function importTableCellBorder(
  cell: TableCellNode,
  element: HTMLElement,
) {
  const border = readBorder(element);
  if (border !== null) $setTableCellBorder(cell, border);
}
