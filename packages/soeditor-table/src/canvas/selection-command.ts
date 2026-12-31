import { $createTableSelectionFrom } from "@lexical/table";
import {
  $setSelection,
  COMMAND_PRIORITY_EDITOR,
  createCommand,
  type LexicalCommand,
  type LexicalEditor,
} from "lexical";

import type { CanvasBlockGridSelectionPayload } from "@soeditor/surface-canvas/extension";

import type { TableRuntimeConfig } from "../config/types.js";
import { $resolveTableTopology } from "../document/live-table-topology.js";
import { createTablePresentationSnapshot } from "../document/table-presentation-snapshot.js";
import { createTableStructureSnapshot } from "../document/table-structure-snapshot.js";

/**
 * Internal Canvas bridge: cell geometry is disposable, while the resulting
 * selection is the official Lexical TableSelection stored in EditorState.
 * The payload comes from the Canvas Surface's own hit test of this table.
 */
export const SET_CANVAS_TABLE_SELECTION_COMMAND: LexicalCommand<CanvasBlockGridSelectionPayload> =
  createCommand<CanvasBlockGridSelectionPayload>(
    "@soeditor/table/SET_CANVAS_TABLE_SELECTION_COMMAND",
  );

export function registerCanvasTableSelectionCommand(
  editor: LexicalEditor,
  visibility: TableRuntimeConfig["visibility"],
): () => void {
  return editor.registerCommand(
    SET_CANVAS_TABLE_SELECTION_COMMAND,
    (payload) => {
      // Readonly controls mutation, not selection or copy. This command only
      // installs an official TableSelection and never changes table content.
      const topology = $resolveTableTopology(payload.gridKey);
      if (topology === null) return false;
      // Presented cells are exactly the selectable ones: a cell of a hidden
      // row is absent unless the host reveals hidden rows.
      const presented = new Set(
        createTablePresentationSnapshot(
          createTableStructureSnapshot(topology),
          visibility.showHiddenRows(),
        ).structure.cells.map((cell) => cell.key),
      );
      if (
        !presented.has(payload.anchorCellKey) ||
        !presented.has(payload.focusCellKey)
      ) {
        return false;
      }
      $setSelection(
        $createTableSelectionFrom(
          topology.table,
          topology.placementByKey.get(payload.anchorCellKey)!.cell,
          topology.placementByKey.get(payload.focusCellKey)!.cell,
        ),
      );
      return true;
    },
    COMMAND_PRIORITY_EDITOR,
  );
}
