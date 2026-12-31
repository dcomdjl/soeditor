import {
  $getClipboardDataFromSelection,
  copyToClipboard,
  setLexicalClipboardDataTransfer,
  type LexicalClipboardData,
} from "@lexical/clipboard";
import {
  $addUpdateTag,
  $isEventFromEmbeddedInput,
  $setSelection,
  COMMAND_PRIORITY_CRITICAL,
  COPY_COMMAND,
  CUT_COMMAND,
  CUT_TAG,
  mergeRegister,
  type LexicalEditor,
} from "lexical";

import { canMutateTable } from "../config/gates.js";
import type { TableVisibilityPolicy } from "../config/types.js";
import { $hasHiddenTableRowDescendant } from "../presentation/row-visibility.js";
import { ensureLegalRoot } from "../editing/document-normalization.js";
import { $clearTableCells } from "../editing/table-actions.js";
import {
  resolveCurrentTableSelection,
  type TableCommandContext,
} from "../editing/selection.js";
import { encodeTableClipboardHtml } from "./html-codec.js";
import {
  createTableClipboardSnapshot,
  encodeTableClipboardText,
} from "./selection-export.js";

export function registerClipboardCommands(
  editor: LexicalEditor,
  policy: TableVisibilityPolicy,
): () => void {
  return mergeRegister(
    editor.registerCommand(
      COPY_COMMAND,
      (event) => {
        if ($isEventFromEmbeddedInput(event)) return false;
        const context = resolveCurrentTableSelection();
        if (context === null) {
          return false;
        }
        writeClipboardData(editor, event, getTableClipboardData(context));
        return true;
      },
      COMMAND_PRIORITY_CRITICAL,
    ),
    editor.registerCommand(
      CUT_COMMAND,
      (event) => {
        if ($isEventFromEmbeddedInput(event)) return false;
        const context = resolveCurrentTableSelection();
        if (context === null) {
          return false;
        }
        if (!canMutateTable(editor)) {
          return true;
        }
        const data = getTableClipboardData(context);
        writeClipboardData(editor, event, data);
        clearTableSelection(context, policy.showHiddenRows());
        $addUpdateTag(CUT_TAG);
        return true;
      },
      COMMAND_PRIORITY_CRITICAL,
    ),
  );
}

function clearTableSelection(
  context: TableCommandContext,
  showHiddenRows: boolean,
): void {
  const { rectangle, table } = context;
  const isFullTable =
    rectangle.minRow === 0 &&
    rectangle.minColumn === 0 &&
    rectangle.maxRow === rectangle.rowCount - 1 &&
    rectangle.maxColumn === rectangle.columnCount - 1;
  if (isFullTable && (showHiddenRows || !$hasHiddenTableRowDescendant(table))) {
    table.selectPrevious();
    table.remove();
    ensureLegalRoot();
    return;
  }
  $clearTableCells(rectangle.cells, showHiddenRows);
  $setSelection(null);
}

function getTableClipboardData(
  context: TableCommandContext,
): LexicalClipboardData {
  const data = $getClipboardDataFromSelection(context.selection);
  const snapshot = createTableClipboardSnapshot(context);
  data["text/plain"] = encodeTableClipboardText(snapshot);
  if (data["text/html"] === undefined || data["text/html"] === "") {
    data["text/html"] = encodeTableClipboardHtml(snapshot);
  }
  return data;
}

function writeClipboardData(
  editor: LexicalEditor,
  event: ClipboardEvent | KeyboardEvent | null,
  data: LexicalClipboardData,
): void {
  const clipboardEvent = getClipboardEventWithData(event);
  if (clipboardEvent !== null) {
    clipboardEvent.preventDefault();
    clipboardEvent.stopPropagation();
    setLexicalClipboardDataTransfer(clipboardEvent.clipboardData, data);
    return;
  }
  void copyToClipboard(editor, null, data);
}

function getClipboardEventWithData(
  event: ClipboardEvent | KeyboardEvent | null,
): (ClipboardEvent & { readonly clipboardData: DataTransfer }) | null {
  if (
    event !== null &&
    "clipboardData" in event &&
    event.clipboardData !== null
  ) {
    return event as ClipboardEvent & { readonly clipboardData: DataTransfer };
  }
  return null;
}
