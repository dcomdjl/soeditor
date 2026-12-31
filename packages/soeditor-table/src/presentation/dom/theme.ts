import type { EditorThemeClasses } from "lexical";

export const SOEDITOR_TABLE_DOM_CLASS_NAMES = Object.freeze({
  table: "soeditor-table",
  tableSelected: "soeditor-table-selected",
  row: "soeditor-table-row",
  cell: "soeditor-table-cell",
  cellHeader: "soeditor-table-cell-header",
  cellSelected: "soeditor-table-cell-selected",
  cellResizer: "soeditor-table-cell-resizer",
  cellActionButton: "soeditor-table-cell-action-button",
  cellActionButtonContainer: "soeditor-table-cell-action-button-container",
  addColumns: "soeditor-table-add-columns",
  addRows: "soeditor-table-add-rows",
  scrollableWrapper: "soeditor-table-scrollable-wrapper",
  selection: "soeditor-table-selection",
  rowStriping: "soeditor-table-row-striping",
  alignCenter: "soeditor-table-align-center",
  alignRight: "soeditor-table-align-right",
});

/** Return a fresh theme because Lexical may attach internal caches to it. */
export function createTableDomTheme(): EditorThemeClasses {
  return {
    table: SOEDITOR_TABLE_DOM_CLASS_NAMES.table,
    tableSelected: SOEDITOR_TABLE_DOM_CLASS_NAMES.tableSelected,
    tableRow: SOEDITOR_TABLE_DOM_CLASS_NAMES.row,
    tableCell: SOEDITOR_TABLE_DOM_CLASS_NAMES.cell,
    tableCellHeader: SOEDITOR_TABLE_DOM_CLASS_NAMES.cellHeader,
    tableCellSelected: SOEDITOR_TABLE_DOM_CLASS_NAMES.cellSelected,
    tableCellResizer: SOEDITOR_TABLE_DOM_CLASS_NAMES.cellResizer,
    tableCellActionButton: SOEDITOR_TABLE_DOM_CLASS_NAMES.cellActionButton,
    tableCellActionButtonContainer:
      SOEDITOR_TABLE_DOM_CLASS_NAMES.cellActionButtonContainer,
    tableAddColumns: SOEDITOR_TABLE_DOM_CLASS_NAMES.addColumns,
    tableAddRows: SOEDITOR_TABLE_DOM_CLASS_NAMES.addRows,
    tableScrollableWrapper: SOEDITOR_TABLE_DOM_CLASS_NAMES.scrollableWrapper,
    tableSelection: SOEDITOR_TABLE_DOM_CLASS_NAMES.selection,
    tableRowStriping: SOEDITOR_TABLE_DOM_CLASS_NAMES.rowStriping,
    tableAlignment: {
      center: SOEDITOR_TABLE_DOM_CLASS_NAMES.alignCenter,
      right: SOEDITOR_TABLE_DOM_CLASS_NAMES.alignRight,
    },
  };
}
