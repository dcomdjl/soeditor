import {
  COMMAND_PRIORITY_EDITOR,
  createCommand,
  type LexicalCommand,
  type LexicalEditor,
} from "lexical";

import type { CanvasBlockGridResizePayload } from "@soeditor/surface-canvas/extension";

import type { TableRuntimeConfig } from "../config/types.js";
import { $resolveTableTopology } from "../document/live-table-topology.js";
import { createTablePresentationSnapshot } from "../document/table-presentation-snapshot.js";
import { createTableStructureSnapshot } from "../document/table-structure-snapshot.js";
import {
  SET_TABLE_COLUMN_WIDTHS_COMMAND,
  SET_TABLE_ROW_HEIGHT_COMMAND,
} from "../interaction/resize/commands.js";

/**
 * Internal Canvas bridge. It only translates the Surface's presented track
 * into the formal resize commands, which own every gate and value check.
 */
export const RESIZE_CANVAS_TABLE_GRID_COMMAND: LexicalCommand<CanvasBlockGridResizePayload> =
  createCommand<CanvasBlockGridResizePayload>(
    "@soeditor/table/RESIZE_CANVAS_TABLE_GRID_COMMAND",
  );

export function registerCanvasTableGridResizeCommand(
  editor: LexicalEditor,
  visibility: TableRuntimeConfig["visibility"],
): () => void {
  return editor.registerCommand(
    RESIZE_CANVAS_TABLE_GRID_COMMAND,
    (payload) => {
      const topology = $resolveTableTopology(payload.gridKey);
      if (topology === null) return false;
      const tableKey = topology.table.getKey();
      if (payload.axis === "column") {
        return editor.dispatchCommand(SET_TABLE_COLUMN_WIDTHS_COMMAND, {
          tableKey,
          widths: payload.trackSizes,
          resizedColumnIndex: payload.trackIndex,
        });
      }
      const { logicalRowIndices } = createTablePresentationSnapshot(
        createTableStructureSnapshot(topology),
        visibility.showHiddenRows(),
      );
      const row = topology.rows[logicalRowIndices[payload.trackIndex]!];
      return (
        row !== undefined &&
        editor.dispatchCommand(SET_TABLE_ROW_HEIGHT_COMMAND, {
          tableKey,
          rowKey: row.getKey(),
          height: payload.trackSizes[payload.trackIndex],
        })
      );
    },
    COMMAND_PRIORITY_EDITOR,
  );
}
