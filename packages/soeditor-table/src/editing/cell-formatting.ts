import {
  $addUpdateTag,
  COMMAND_PRIORITY_EDITOR,
  HISTORY_PUSH_TAG,
  type LexicalEditor,
} from "lexical";
import { isTableTargetPayload } from "../document/table-target.js";
import { canMutateTable } from "../config/gates.js";
import { SET_TABLE_CELL_VERTICAL_ALIGNMENT_COMMAND } from "./commands.js";
import { resolveTableCommandContext } from "./selection.js";

export function registerTableCellFormattingCommands(
  editor: LexicalEditor,
): () => void {
  return editor.registerCommand(
    SET_TABLE_CELL_VERTICAL_ALIGNMENT_COMMAND,
    (payload) => {
      if (
        !canMutateTable(editor) ||
        !isTableTargetPayload(payload) ||
        !["top", "middle", "bottom"].includes(payload.alignment)
      )
        return false;
      const context = resolveTableCommandContext(payload.tableKey);
      if (context === null) return false;
      let changed = false;
      for (const cell of context.rectangle.cells) {
        if ((cell.getVerticalAlign() || "top") !== payload.alignment) {
          cell.setVerticalAlign(payload.alignment);
          changed = true;
        }
      }
      if (changed) $addUpdateTag(HISTORY_PUSH_TAG);
      return true;
    },
    COMMAND_PRIORITY_EDITOR,
  );
}
