import {
  $deleteTableColumnAtSelection,
  $deleteTableRowAtSelection,
  $insertTableColumnAtNode,
  $insertTableColumnAtSelection,
  $insertTableRowAtNode,
  $insertTableRowAtSelection,
  $isSimpleTable,
  $isTableCellNode,
  $mergeCells,
  $moveTableColumn,
  $unmergeCell,
} from "@lexical/table";
import {
  $addUpdateTag,
  COMMAND_PRIORITY_EDITOR,
  HISTORY_PUSH_TAG,
  mergeRegister,
  type LexicalEditor,
} from "lexical";

import { $getTableRowProperties } from "../document/row-properties.js";
import type { TableVisibilityPolicy } from "../config/types.js";
import { canEditTableStructure } from "../config/gates.js";
import {
  $hasHiddenTableRowDescendant,
  $isVisibleInTableRows,
} from "../presentation/row-visibility.js";
import { $resolveTableTopology } from "../document/live-table-topology.js";
import { isTableTargetPayload } from "../document/table-target.js";
import {
  APPEND_TABLE_COLUMN_COMMAND,
  APPEND_TABLE_ROW_COMMAND,
  DELETE_TABLE_COLUMN_COMMAND,
  DELETE_TABLE_ROW_COMMAND,
  INSERT_TABLE_COLUMN_COMMAND,
  INSERT_TABLE_ROW_COMMAND,
  MERGE_TABLE_CELLS_COMMAND,
  MOVE_TABLE_COLUMN_COMMAND,
  MOVE_TABLE_ROW_COMMAND,
  UNMERGE_TABLE_CELL_COMMAND,
} from "./commands.js";
import {
  isInsertPayload,
  isMovePayload,
  isValidMove,
} from "./command-validation.js";
import { ensureLegalRoot } from "./document-normalization.js";
import {
  resolveTableCommandContext,
  selectInsertedColumnCell,
  tableSelectionRowsHaveSameVisibility,
} from "./selection.js";

import type { TableEditingPolicy } from "./policy.js";

export function registerStructureCommands(
  editor: LexicalEditor,
  policy: TableVisibilityPolicy,
  editing: TableEditingPolicy,
): () => void {
  return mergeRegister(
    editor.registerCommand(
      INSERT_TABLE_ROW_COMMAND,
      (payload) => {
        if (
          !canEditTableStructure(editor, editing) ||
          !isInsertPayload(payload)
        ) {
          return false;
        }
        const context = resolveTableCommandContext(payload.tableKey);
        if (context === null) return false;
        const { topology } = context;
        const boundary =
          payload.side === "after"
            ? context.rectangle.maxRow + 1
            : context.rectangle.minRow;
        // Official insertion creates a visible row. A hidden merged cell that
        // crosses this boundary cannot extend over that new row.
        if (
          topology.placements.some(
            ({ cell, row }) =>
              row < boundary &&
              row + cell.getRowSpan() > boundary &&
              !$getTableRowProperties(topology.rows[row]!).visible,
          )
        )
          return false;
        const row = $insertTableRowAtSelection(payload.side === "after");
        if (row === null) {
          return false;
        }
        row.selectStart();
        $addUpdateTag(HISTORY_PUSH_TAG);
        return true;
      },
      COMMAND_PRIORITY_EDITOR,
    ),
    editor.registerCommand(
      INSERT_TABLE_COLUMN_COMMAND,
      (payload) => {
        if (
          !canEditTableStructure(editor, editing) ||
          !isInsertPayload(payload)
        ) {
          return false;
        }
        const context = resolveTableCommandContext(payload.tableKey);
        if (context === null) {
          return false;
        }
        const cell = $insertTableColumnAtSelection(payload.side === "after");
        if (cell === null) {
          return false;
        }
        selectInsertedColumnCell(
          context,
          payload.side === "after"
            ? context.rectangle.maxColumn + 1
            : context.rectangle.minColumn,
        );
        $addUpdateTag(HISTORY_PUSH_TAG);
        return true;
      },
      COMMAND_PRIORITY_EDITOR,
    ),
    editor.registerCommand(
      APPEND_TABLE_ROW_COMMAND,
      (payload) => {
        if (
          !canEditTableStructure(editor, editing) ||
          !isTableTargetPayload(payload)
        ) {
          return false;
        }
        const topology = $resolveTableTopology(payload.tableKey);
        if (topology === null) return false;
        const anchorCell =
          topology.map[topology.rowCount - 1]![topology.columnCount - 1]!.cell;
        const row = $insertTableRowAtNode(anchorCell, true);
        const firstCell = row?.getFirstChild();
        if (row === null || !$isTableCellNode(firstCell)) {
          return false;
        }
        firstCell.selectStart();
        $addUpdateTag(HISTORY_PUSH_TAG);
        return true;
      },
      COMMAND_PRIORITY_EDITOR,
    ),
    editor.registerCommand(
      APPEND_TABLE_COLUMN_COMMAND,
      (payload) => {
        if (
          !canEditTableStructure(editor, editing) ||
          !isTableTargetPayload(payload)
        ) {
          return false;
        }
        const topology = $resolveTableTopology(payload.tableKey);
        if (topology === null) return false;
        const anchorCell = topology.map[0]![topology.columnCount - 1]!.cell;
        const cell = $insertTableColumnAtNode(anchorCell, true);
        if (cell === null) {
          return false;
        }
        cell.selectStart();
        $addUpdateTag(HISTORY_PUSH_TAG);
        return true;
      },
      COMMAND_PRIORITY_EDITOR,
    ),
    editor.registerCommand(
      MOVE_TABLE_ROW_COMMAND,
      (payload) => {
        if (
          !canEditTableStructure(editor, editing) ||
          !isMovePayload(payload)
        ) {
          return false;
        }
        const topology = $resolveTableTopology(payload.tableKey);
        if (
          topology === null ||
          !$isSimpleTable(topology.table) ||
          !isValidMove(payload.fromIndex, payload.toIndex, topology.rowCount) ||
          payload.fromIndex === payload.toIndex
        ) {
          return false;
        }
        const rows = [...topology.rows];
        const [movedRow] = rows.splice(payload.fromIndex, 1);
        rows.splice(payload.toIndex, 0, movedRow!);
        topology.table.splice(0, topology.rows.length, rows);
        $addUpdateTag(HISTORY_PUSH_TAG);
        return true;
      },
      COMMAND_PRIORITY_EDITOR,
    ),
    editor.registerCommand(
      MOVE_TABLE_COLUMN_COMMAND,
      (payload) => {
        if (
          !canEditTableStructure(editor, editing) ||
          !isMovePayload(payload)
        ) {
          return false;
        }
        const topology = $resolveTableTopology(payload.tableKey);
        if (
          topology === null ||
          !$isSimpleTable(topology.table) ||
          !isValidMove(
            payload.fromIndex,
            payload.toIndex,
            topology.columnCount,
          ) ||
          payload.fromIndex === payload.toIndex
        ) {
          return false;
        }
        $moveTableColumn(topology.table, payload.fromIndex, payload.toIndex);
        $addUpdateTag(HISTORY_PUSH_TAG);
        return true;
      },
      COMMAND_PRIORITY_EDITOR,
    ),
    editor.registerCommand(
      DELETE_TABLE_ROW_COMMAND,
      (payload) => {
        if (
          !canEditTableStructure(editor, editing) ||
          !isTableTargetPayload(payload)
        ) {
          return false;
        }
        const context = resolveTableCommandContext(payload.tableKey);
        if (context === null) return false;
        if (
          !policy.showHiddenRows() &&
          context.topology.rows
            .slice(context.rectangle.minRow, context.rectangle.maxRow + 1)
            .some(
              (row) =>
                !$isVisibleInTableRows(row) ||
                $hasHiddenTableRowDescendant(row),
            )
        )
          return false;
        $deleteTableRowAtSelection();
        ensureLegalRoot();
        $addUpdateTag(HISTORY_PUSH_TAG);
        return true;
      },
      COMMAND_PRIORITY_EDITOR,
    ),
    editor.registerCommand(
      DELETE_TABLE_COLUMN_COMMAND,
      (payload) => {
        if (
          !canEditTableStructure(editor, editing) ||
          !isTableTargetPayload(payload)
        ) {
          return false;
        }
        const context = resolveTableCommandContext(payload.tableKey);
        if (context === null) return false;
        if (
          !policy.showHiddenRows() &&
          context.topology.placements.some(
            ({ cell, column }) =>
              column <= context.rectangle.maxColumn &&
              column + cell.getColSpan() > context.rectangle.minColumn &&
              (!$isVisibleInTableRows(cell) ||
                $hasHiddenTableRowDescendant(cell)),
          )
        )
          return false;
        $deleteTableColumnAtSelection();
        ensureLegalRoot();
        $addUpdateTag(HISTORY_PUSH_TAG);
        return true;
      },
      COMMAND_PRIORITY_EDITOR,
    ),
    editor.registerCommand(
      MERGE_TABLE_CELLS_COMMAND,
      (payload) => {
        if (
          !canEditTableStructure(editor, editing) ||
          !isTableTargetPayload(payload)
        ) {
          return false;
        }
        const context = resolveTableCommandContext(payload.tableKey, true);
        if (context === null || context.rectangle.cells.length < 2) {
          return false;
        }
        if (!tableSelectionRowsHaveSameVisibility(context)) return false;
        const target = $mergeCells([...context.rectangle.cells]);
        if (target === null) {
          return false;
        }
        target.selectStart();
        $addUpdateTag(HISTORY_PUSH_TAG);
        return true;
      },
      COMMAND_PRIORITY_EDITOR,
    ),
    editor.registerCommand(
      UNMERGE_TABLE_CELL_COMMAND,
      (payload) => {
        if (
          !canEditTableStructure(editor, editing) ||
          !isTableTargetPayload(payload)
        ) {
          return false;
        }
        const context = resolveTableCommandContext(payload.tableKey);
        if (
          context === null ||
          !context.anchorCell.is(context.focusCell) ||
          (context.anchorCell.getColSpan() === 1 &&
            context.anchorCell.getRowSpan() === 1)
        ) {
          return false;
        }
        $unmergeCell();
        $addUpdateTag(HISTORY_PUSH_TAG);
        return true;
      },
      COMMAND_PRIORITY_EDITOR,
    ),
  );
}
