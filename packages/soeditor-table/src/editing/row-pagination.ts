import {
  $addUpdateTag,
  COMMAND_PRIORITY_EDITOR,
  HISTORY_PUSH_TAG,
  type LexicalEditor,
} from "lexical";

import { canMutateTable } from "../config/gates.js";
import { $resolveTableTopology } from "../document/live-table-topology.js";
import {
  $getTableRowBreakInside,
  $setTableRowBreakInside,
} from "../document/row-break-inside.js";
import { isNodeKey, isTableTargetPayload } from "../document/table-target.js";
import {
  SET_TABLE_ROW_BREAK_INSIDE_COMMAND,
  type SetTableRowBreakInsideCommandPayload,
} from "./commands.js";

export function registerTableRowPaginationCommand(
  editor: LexicalEditor,
): () => void {
  return editor.registerCommand(
    SET_TABLE_ROW_BREAK_INSIDE_COMMAND,
    (payload) => {
      if (!canMutateTable(editor) || !isRowBreakInsidePayload(payload)) {
        return false;
      }
      const row = $resolveTableTopology(payload.tableKey)?.rows.find(
        (candidate) => candidate.getKey() === payload.rowKey,
      );
      if (
        row === undefined ||
        $getTableRowBreakInside(row) === payload.breakInside
      ) {
        return false;
      }
      $setTableRowBreakInside(row, payload.breakInside);
      $addUpdateTag(HISTORY_PUSH_TAG);
      return true;
    },
    COMMAND_PRIORITY_EDITOR,
  );
}

function isRowBreakInsidePayload(
  value: unknown,
): value is SetTableRowBreakInsideCommandPayload {
  return (
    isTableTargetPayload(value) &&
    "rowKey" in value &&
    isNodeKey(value.rowKey) &&
    "breakInside" in value &&
    (value.breakInside === "auto" || value.breakInside === "avoid")
  );
}
