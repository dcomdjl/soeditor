import { createCommand, type LexicalCommand, type NodeKey } from "lexical";

import type { TableRowBreakInside } from "../document/row-break-inside.js";

export interface SetTableRowBreakInsideCommandPayload {
  readonly tableKey: NodeKey;
  readonly rowKey: NodeKey;
  readonly breakInside: TableRowBreakInside;
}

export const SET_TABLE_ROW_BREAK_INSIDE_COMMAND: LexicalCommand<SetTableRowBreakInsideCommandPayload> =
  createCommand<SetTableRowBreakInsideCommandPayload>(
    "@soeditor/table/SET_TABLE_ROW_BREAK_INSIDE_COMMAND",
  );

export type TableCommandSide = "before" | "after";

export interface InsertTableRowCommandPayload {
  readonly tableKey: NodeKey;
  readonly side: TableCommandSide;
}

export interface InsertTableColumnCommandPayload {
  readonly tableKey: NodeKey;
  readonly side: TableCommandSide;
}

export interface AppendTableRowCommandPayload {
  readonly tableKey: NodeKey;
}

export interface AppendTableColumnCommandPayload {
  readonly tableKey: NodeKey;
}

export interface MoveTableRowCommandPayload {
  readonly tableKey: NodeKey;
  readonly fromIndex: number;
  readonly toIndex: number;
}

export interface MoveTableColumnCommandPayload {
  readonly tableKey: NodeKey;
  readonly fromIndex: number;
  readonly toIndex: number;
}

export interface DeleteTableRowCommandPayload {
  readonly tableKey: NodeKey;
}

export interface DeleteTableColumnCommandPayload {
  readonly tableKey: NodeKey;
}

export interface MergeTableCellsCommandPayload {
  readonly tableKey: NodeKey;
}

export interface UnmergeTableCellCommandPayload {
  readonly tableKey: NodeKey;
}

export const INSERT_TABLE_ROW_COMMAND: LexicalCommand<InsertTableRowCommandPayload> =
  createCommand<InsertTableRowCommandPayload>(
    "@soeditor/table/INSERT_TABLE_ROW_COMMAND",
  );

export const INSERT_TABLE_COLUMN_COMMAND: LexicalCommand<InsertTableColumnCommandPayload> =
  createCommand<InsertTableColumnCommandPayload>(
    "@soeditor/table/INSERT_TABLE_COLUMN_COMMAND",
  );

export const APPEND_TABLE_ROW_COMMAND: LexicalCommand<AppendTableRowCommandPayload> =
  createCommand<AppendTableRowCommandPayload>(
    "@soeditor/table/APPEND_TABLE_ROW_COMMAND",
  );

export const APPEND_TABLE_COLUMN_COMMAND: LexicalCommand<AppendTableColumnCommandPayload> =
  createCommand<AppendTableColumnCommandPayload>(
    "@soeditor/table/APPEND_TABLE_COLUMN_COMMAND",
  );

export const MOVE_TABLE_ROW_COMMAND: LexicalCommand<MoveTableRowCommandPayload> =
  createCommand<MoveTableRowCommandPayload>(
    "@soeditor/table/MOVE_TABLE_ROW_COMMAND",
  );

export const MOVE_TABLE_COLUMN_COMMAND: LexicalCommand<MoveTableColumnCommandPayload> =
  createCommand<MoveTableColumnCommandPayload>(
    "@soeditor/table/MOVE_TABLE_COLUMN_COMMAND",
  );

export const DELETE_TABLE_ROW_COMMAND: LexicalCommand<DeleteTableRowCommandPayload> =
  createCommand<DeleteTableRowCommandPayload>(
    "@soeditor/table/DELETE_TABLE_ROW_COMMAND",
  );

export const DELETE_TABLE_COLUMN_COMMAND: LexicalCommand<DeleteTableColumnCommandPayload> =
  createCommand<DeleteTableColumnCommandPayload>(
    "@soeditor/table/DELETE_TABLE_COLUMN_COMMAND",
  );

export const MERGE_TABLE_CELLS_COMMAND: LexicalCommand<MergeTableCellsCommandPayload> =
  createCommand<MergeTableCellsCommandPayload>(
    "@soeditor/table/MERGE_TABLE_CELLS_COMMAND",
  );

export const UNMERGE_TABLE_CELL_COMMAND: LexicalCommand<UnmergeTableCellCommandPayload> =
  createCommand<UnmergeTableCellCommandPayload>(
    "@soeditor/table/UNMERGE_TABLE_CELL_COMMAND",
  );

export interface SetTableCellVerticalAlignmentCommandPayload {
  readonly tableKey: NodeKey;
  readonly alignment: "top" | "middle" | "bottom";
}

export const SET_TABLE_CELL_VERTICAL_ALIGNMENT_COMMAND =
  createCommand<SetTableCellVerticalAlignmentCommandPayload>(
    "@soeditor/table/SET_TABLE_CELL_VERTICAL_ALIGNMENT_COMMAND",
  );
