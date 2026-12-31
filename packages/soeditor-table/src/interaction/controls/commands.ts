import { $isSimpleTable } from "@lexical/table";
import {
  COMMAND_PRIORITY_EDITOR,
  createCommand,
  type LexicalCommand,
  type LexicalEditor,
  type NodeKey,
} from "lexical";

import type { TableVisibilityPolicy } from "../../config/types.js";
import { $resolveTableTopology } from "../../document/live-table-topology.js";
import { createTablePresentationSnapshot } from "../../document/table-presentation-snapshot.js";
import { createTableStructureSnapshot } from "../../document/table-structure-snapshot.js";
import { isNodeKey } from "../../document/table-target.js";
import {
  APPEND_TABLE_COLUMN_COMMAND,
  APPEND_TABLE_ROW_COMMAND,
  MOVE_TABLE_COLUMN_COMMAND,
  MOVE_TABLE_ROW_COMMAND,
} from "../../editing/commands.js";

/**
 * Track indexes are in presentation order: the order a Surface shows, which
 * omits hidden rows unless the host reveals them. The command converts them
 * to durable row indexes once.
 */
export type TableControlsActionPayload =
  | Readonly<{
      readonly kind: "append";
      readonly gridKey: NodeKey;
      readonly axis: "column" | "row";
    }>
  | Readonly<{
      readonly kind: "move";
      readonly gridKey: NodeKey;
      readonly axis: "column" | "row";
      readonly sourceCellKey: NodeKey;
      readonly fromIndex: number;
      readonly toIndex: number;
    }>;

/**
 * Surface-neutral Controls intent shared by DOM and Canvas. Every durable
 * append/reorder mutation is delegated to the Editing plugin's authoritative
 * command handler, which owns the editable and structure-editing gates.
 */
export const TABLE_CONTROLS_ACTION_COMMAND: LexicalCommand<TableControlsActionPayload> =
  createCommand<TableControlsActionPayload>(
    "@soeditor/table/TABLE_CONTROLS_ACTION_COMMAND",
  );

export function registerTableControlsActionCommand(
  editor: LexicalEditor,
  visibility: TableVisibilityPolicy,
): () => void {
  return editor.registerCommand(
    TABLE_CONTROLS_ACTION_COMMAND,
    (payload) => {
      if (!isTableControlsActionPayload(payload)) return false;
      const topology = $resolveTableTopology(payload.gridKey);
      if (topology === null) return false;
      const tableKey = topology.table.getKey();
      if (payload.kind === "append") {
        return editor.dispatchCommand(
          payload.axis === "column"
            ? APPEND_TABLE_COLUMN_COMMAND
            : APPEND_TABLE_ROW_COMMAND,
          { tableKey },
        );
      }
      if (!$isSimpleTable(topology.table)) return false;
      const rows =
        payload.axis === "row"
          ? createTablePresentationSnapshot(
              createTableStructureSnapshot(topology),
              visibility.showHiddenRows(),
            ).logicalRowIndices
          : null;
      const fromIndex =
        rows === null ? payload.fromIndex : rows[payload.fromIndex];
      const toIndex = rows === null ? payload.toIndex : rows[payload.toIndex];
      const source = topology.placementByKey.get(payload.sourceCellKey);
      if (
        fromIndex === undefined ||
        toIndex === undefined ||
        source === undefined ||
        (payload.axis === "column" ? source.column : source.row) !== fromIndex
      ) {
        return false;
      }
      return editor.dispatchCommand(
        payload.axis === "column"
          ? MOVE_TABLE_COLUMN_COMMAND
          : MOVE_TABLE_ROW_COMMAND,
        { tableKey, fromIndex, toIndex },
      );
    },
    COMMAND_PRIORITY_EDITOR,
  );
}

function isTableControlsActionPayload(
  value: unknown,
): value is TableControlsActionPayload {
  if (
    value === null ||
    typeof value !== "object" ||
    !("kind" in value) ||
    !("gridKey" in value) ||
    !isNodeKey(value.gridKey) ||
    (value.kind !== "append" && value.kind !== "move") ||
    !("axis" in value) ||
    (value.axis !== "column" && value.axis !== "row")
  ) {
    return false;
  }
  return value.kind === "append"
    ? true
    : "fromIndex" in value &&
        "toIndex" in value &&
        "sourceCellKey" in value &&
        Number.isSafeInteger(value.fromIndex) &&
        Number.isSafeInteger(value.toIndex) &&
        isNodeKey(value.sourceCellKey);
}
