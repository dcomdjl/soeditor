export {
  APPEND_TABLE_COLUMN_COMMAND,
  APPEND_TABLE_ROW_COMMAND,
  DELETE_TABLE_COLUMN_COMMAND,
  DELETE_TABLE_ROW_COMMAND,
  INSERT_TABLE_COLUMN_COMMAND,
  INSERT_TABLE_ROW_COMMAND,
  MERGE_TABLE_CELLS_COMMAND,
  SET_TABLE_ROW_BREAK_INSIDE_COMMAND,
  SET_TABLE_CELL_VERTICAL_ALIGNMENT_COMMAND,
  UNMERGE_TABLE_CELL_COMMAND,
} from "../../editing/commands.js";
export type {
  AppendTableColumnCommandPayload,
  AppendTableRowCommandPayload,
  DeleteTableColumnCommandPayload,
  DeleteTableRowCommandPayload,
  InsertTableColumnCommandPayload,
  InsertTableRowCommandPayload,
  MergeTableCellsCommandPayload,
  SetTableRowBreakInsideCommandPayload,
  SetTableCellVerticalAlignmentCommandPayload,
  TableCommandSide,
  UnmergeTableCellCommandPayload,
} from "../../editing/commands.js";
export { TableEditingPluginExtension } from "../../editing/extension.js";
export type { TableEditingPluginConfig } from "../../editing/extension.js";
export {
  SET_TABLE_ROW_PROPERTIES_COMMAND,
  type TableRowPropertiesTarget,
  type SetTableRowPropertiesPayload,
} from "../../editing/row-properties.js";
export {
  SET_TABLE_PROPERTIES_COMMAND,
  SET_TABLE_CELL_PROPERTIES_COMMAND,
  type TablePropertiesTarget,
  type TableCellPropertiesTarget,
  type TableCellHeaderState,
  type TablePropertiesPatch,
  type TableCellPropertiesPatch,
  type SetTablePropertiesPayload,
  type SetTableCellPropertiesPayload,
} from "../../editing/properties.js";
export {
  CLEAR_TABLE_CELL_CONTENTS_COMMAND,
  DELETE_TABLE_COMMAND,
  INSERT_TABLE_PARAGRAPH_COMMAND,
  type ClearTableCellContentsCommandPayload,
  type DeleteTableCommandPayload,
  type InsertTableParagraphCommandPayload,
} from "../../editing/table-actions.js";
export { $getTableEditingState } from "../../editing/state.js";
export type {
  TableEditingState,
  TableCellVerticalAlignment,
} from "../../editing/state.js";
