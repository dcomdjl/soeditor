// Official Lexical nodes, commands and JSON types are imported from
// `@lexical/table` directly; this entry exposes only Table-owned API.
export { TableExtension } from "./extension.js";
export type { TableConfig } from "./extension.js";
export {
  MAX_TABLE_BORDER_WIDTH,
  $getTableBorder,
  $setTableBorder,
  $getTableCellBorder,
  $setTableCellBorder,
  type TableBorderStyle,
} from "./document/border-style.js";
export {
  $getTableRowProperties,
  $setTableRowProperties,
  $setTableRowsProperties,
  $setTableRowVisibleByName,
  type TableRowProperties,
} from "./document/row-properties.js";
export {
  $getTableRowBreakInside,
  $setTableRowBreakInside,
  type TableRowBreakInside,
} from "./document/row-break-inside.js";
export { DEFAULT_TABLE_VISUAL_THEME } from "./presentation/visual-theme.js";
export type { TableVisualTheme } from "./presentation/visual-theme.js";
