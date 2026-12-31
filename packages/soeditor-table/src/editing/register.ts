import type { TableVisibilityPolicy } from "../config/types.js";
import { mergeRegister, type LexicalEditor } from "lexical";

import { registerTableCellFormattingCommands } from "./cell-formatting.js";
import { registerClipboardCommands } from "../clipboard/commands.js";
import { registerTableTabCommand } from "./navigation.js";
import { registerTableRowPaginationCommand } from "./row-pagination.js";
import { registerStructureCommands } from "./structure.js";
import { registerTablePropertiesCommands } from "./properties.js";
import { registerTableBatchInsertCommands } from "./batch-insert.js";
import { registerTableActionCommands } from "./table-actions.js";
import { registerTableRowPropertiesCommands } from "./row-properties.js";
import type { TableEditingPolicy } from "./policy.js";

/** Composition root for Surface-neutral Table editing behavior. */
export function registerTableEditingCommands(
  editor: LexicalEditor,
  policy: TableVisibilityPolicy,
  editing: TableEditingPolicy,
): () => void {
  return mergeRegister(
    registerClipboardCommands(editor, policy),
    registerStructureCommands(editor, policy, editing),
    registerTablePropertiesCommands(editor),
    registerTableRowPropertiesCommands(editor),
    registerTableBatchInsertCommands(editor),
    registerTableActionCommands(editor, policy, editing),
    registerTableCellFormattingCommands(editor),
    registerTableRowPaginationCommand(editor),
    registerTableTabCommand(editor, policy, editing),
  );
}
