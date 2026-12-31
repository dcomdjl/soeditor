import {
  $insertTableRowAtNode,
  $isTableCellNode,
  type TableRowNode,
} from "@lexical/table";
import {
  $addUpdateTag,
  $getSelection,
  $isRangeSelection,
  COMMAND_PRIORITY_HIGH,
  HISTORY_PUSH_TAG,
  KEY_TAB_COMMAND,
  type LexicalEditor,
} from "lexical";

import { canMutateTable } from "../config/gates.js";
import type { TableVisibilityPolicy } from "../config/types.js";
import { $readTableTopology } from "../document/live-table-topology.js";
import { $getTableRowProperties } from "../document/row-properties.js";
import { findNearestTableCell } from "../document/table-target.js";
import type { TableEditingPolicy } from "./policy.js";
import { getDirectTable } from "./selection.js";

export function registerTableTabCommand(
  editor: LexicalEditor,
  policy: TableVisibilityPolicy,
  editing: TableEditingPolicy,
): () => void {
  return editor.registerCommand(
    KEY_TAB_COMMAND,
    (event) => {
      if (!canMutateTable(editor)) {
        return false;
      }
      const selection = $getSelection();
      if (!$isRangeSelection(selection) || !selection.isCollapsed()) {
        return false;
      }
      const anchorCell = findNearestTableCell(selection.anchor.getNode());
      const focusCell = findNearestTableCell(selection.focus.getNode());
      if (
        anchorCell === null ||
        focusCell === null ||
        !anchorCell.is(focusCell)
      ) {
        return false;
      }
      const table = getDirectTable(anchorCell);
      const allCells = $readTableTopology(table).cells;
      const cells = policy.showHiddenRows()
        ? allCells
        : allCells.filter(
            (cell) =>
              $getTableRowProperties(cell.getParentOrThrow() as TableRowNode)
                .visible,
          );
      const currentIndex = cells.findIndex((cell) => cell.is(anchorCell));
      if (currentIndex < 0) {
        return false;
      }

      if (event.shiftKey) {
        const previous = cells[currentIndex - 1];
        if (previous === undefined) {
          table.selectPrevious();
        } else {
          previous.selectEnd();
        }
        stopKeyboardEvent(event);
        return true;
      }

      const next = cells[currentIndex + 1];
      if (next !== undefined) {
        next.selectStart();
        stopKeyboardEvent(event);
        return true;
      }

      if (!editing.isStructureEditingEnabled()) {
        table.selectNext();
        stopKeyboardEvent(event);
        return true;
      }
      const insertedRow = $insertTableRowAtNode(
        allCells[allCells.length - 1]!,
        true,
      );
      const firstCell = insertedRow?.getFirstChild();
      if (!$isTableCellNode(firstCell)) {
        return false;
      }
      firstCell.selectStart();
      $addUpdateTag(HISTORY_PUSH_TAG);
      stopKeyboardEvent(event);
      return true;
    },
    COMMAND_PRIORITY_HIGH,
  );
}

function stopKeyboardEvent(event: KeyboardEvent): void {
  event.preventDefault();
  event.stopPropagation();
}
