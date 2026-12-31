import type { TableCellNode } from "@lexical/table";
import {
  $addUpdateTag,
  $createParagraphNode,
  $isParagraphNode,
  COMMAND_PRIORITY_EDITOR,
  createCommand,
  HISTORY_PUSH_TAG,
  mergeRegister,
  type LexicalEditor,
  type NodeKey,
} from "lexical";

import { canEditTableStructure, canMutateTable } from "../config/gates.js";
import type { TableVisibilityPolicy } from "../config/types.js";
import { isTableTargetPayload } from "../document/table-target.js";
import {
  $hasHiddenTableRowDescendant,
  $isVisibleInTableRows,
} from "../presentation/row-visibility.js";
import { isInsertPayload } from "./command-validation.js";
import type { TableCommandSide } from "./commands.js";
import { ensureLegalRoot } from "./document-normalization.js";
import type { TableEditingPolicy } from "./policy.js";
import { resolveTableCommandContext } from "./selection.js";

export interface ClearTableCellContentsCommandPayload {
  readonly tableKey: NodeKey;
}

export interface DeleteTableCommandPayload {
  readonly tableKey: NodeKey;
}

export interface InsertTableParagraphCommandPayload {
  readonly tableKey: NodeKey;
  readonly side: TableCommandSide;
}

export const CLEAR_TABLE_CELL_CONTENTS_COMMAND =
  createCommand<ClearTableCellContentsCommandPayload>(
    "@soeditor/table/CLEAR_TABLE_CELL_CONTENTS_COMMAND",
  );

export const DELETE_TABLE_COMMAND = createCommand<DeleteTableCommandPayload>(
  "@soeditor/table/DELETE_TABLE_COMMAND",
);

export const INSERT_TABLE_PARAGRAPH_COMMAND =
  createCommand<InsertTableParagraphCommandPayload>(
    "@soeditor/table/INSERT_TABLE_PARAGRAPH_COMMAND",
  );

/**
 * The one "clear cells" semantics shared by the clear command and CUT:
 * paragraphs are emptied in place (keeping their block format), other blocks
 * are removed, and every cell keeps at least one paragraph. Unless hidden
 * rows are shown, concealed cells and cells owning hidden nested rows stay.
 */
export function $clearTableCells(
  cells: readonly TableCellNode[],
  showHiddenRows: boolean,
): boolean {
  let changed = false;
  for (const cell of cells) {
    if (
      !showHiddenRows &&
      (!$isVisibleInTableRows(cell) || $hasHiddenTableRowDescendant(cell))
    )
      continue;
    let hasParagraph = false;
    for (const child of cell.getChildren()) {
      if ($isParagraphNode(child)) {
        hasParagraph = true;
        if (!child.isEmpty()) {
          child.clear();
          changed = true;
        }
      } else {
        child.remove();
        changed = true;
      }
    }
    if (!hasParagraph) {
      cell.append($createParagraphNode());
      changed = true;
    }
  }
  return changed;
}

export function registerTableActionCommands(
  editor: LexicalEditor,
  policy: TableVisibilityPolicy,
  editing: TableEditingPolicy,
): () => void {
  return mergeRegister(
    editor.registerCommand(
      CLEAR_TABLE_CELL_CONTENTS_COMMAND,
      (payload) => {
        if (!canMutateTable(editor) || !isTableTargetPayload(payload))
          return false;
        const context = resolveTableCommandContext(payload.tableKey, true);
        if (context === null || context.rectangle.cells.length < 2)
          return false;
        if ($clearTableCells(context.rectangle.cells, policy.showHiddenRows()))
          $addUpdateTag(HISTORY_PUSH_TAG);
        return true;
      },
      COMMAND_PRIORITY_EDITOR,
    ),
    editor.registerCommand(
      DELETE_TABLE_COMMAND,
      (payload) => {
        if (
          !canEditTableStructure(editor, editing) ||
          !isTableTargetPayload(payload)
        )
          return false;
        const context = resolveTableCommandContext(payload.tableKey);
        if (context === null) return false;
        const parent = context.table.getParentOrThrow();
        context.table.remove();
        // Nested tables may be the only block inside their owning cell.
        if (parent.isEmpty()) {
          const paragraph = $createParagraphNode();
          parent.append(paragraph);
          paragraph.selectStart();
        }
        ensureLegalRoot();
        $addUpdateTag(HISTORY_PUSH_TAG);
        return true;
      },
      COMMAND_PRIORITY_EDITOR,
    ),
    editor.registerCommand(
      INSERT_TABLE_PARAGRAPH_COMMAND,
      (payload) => {
        if (!canMutateTable(editor) || !isInsertPayload(payload)) return false;
        const context = resolveTableCommandContext(payload.tableKey);
        if (context === null) return false;
        const paragraph = $createParagraphNode();
        if (payload.side === "before") context.table.insertBefore(paragraph);
        else context.table.insertAfter(paragraph);
        paragraph.selectStart();
        $addUpdateTag(HISTORY_PUSH_TAG);
        return true;
      },
      COMMAND_PRIORITY_EDITOR,
    ),
  );
}
