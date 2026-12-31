import {
  $addUpdateTag,
  COMMAND_PRIORITY_EDITOR,
  createCommand,
  HISTORY_PUSH_TAG,
  type LexicalEditor,
  type NodeKey,
} from "lexical";

import { canMutateTable } from "../config/gates.js";
import { $resolveTableTopology } from "../document/live-table-topology.js";
import {
  $findTableRowPropertiesViolation,
  $getTableRowProperties,
  $setTableRowsProperties,
  isTableRowProperties,
  type TableRowProperties,
} from "../document/row-properties.js";
import { isNodeKey, isRecord } from "../document/table-target.js";

export interface TableRowPropertiesTarget {
  readonly tableKey: NodeKey;
  readonly rows: readonly {
    readonly rowKey: NodeKey;
    readonly index: number;
    readonly properties: TableRowProperties;
  }[];
  readonly topology: string;
}

export interface SetTableRowPropertiesPayload {
  readonly target: TableRowPropertiesTarget;
  readonly patch: Partial<TableRowProperties>;
}

export const SET_TABLE_ROW_PROPERTIES_COMMAND =
  createCommand<SetTableRowPropertiesPayload>(
    "@soeditor/table/SET_TABLE_ROW_PROPERTIES_COMMAND",
  );

export function $readTableRowPropertiesTarget(
  tableKey: NodeKey,
  rowKeys: readonly NodeKey[],
): TableRowPropertiesTarget | null {
  const topology = $resolveTableTopology(tableKey);
  if (topology === null || rowKeys.length === 0) return null;
  const rows: TableRowPropertiesTarget["rows"][number][] = [];
  for (const rowKey of rowKeys) {
    const index = topology.rows.findIndex((row) => row.getKey() === rowKey);
    if (index < 0) return null;
    rows.push(
      Object.freeze({
        rowKey,
        index,
        properties: $getTableRowProperties(topology.rows[index]!),
      }),
    );
  }
  return Object.freeze({
    tableKey,
    rows: Object.freeze(rows),
    topology: JSON.stringify({
      rows: topology.rows.map((row) => row.getKey()),
      cells: topology.placements.map(({ cell, row, column }) => [
        cell.getKey(),
        row,
        column,
        cell.getRowSpan(),
        cell.getColSpan(),
      ]),
    }),
  });
}

export function $isTableRowPropertiesTargetCurrent(
  target: TableRowPropertiesTarget,
): boolean {
  const current = $readTableRowPropertiesTarget(
    target.tableKey,
    target.rows.map((row) => row.rowKey),
  );
  return (
    current !== null &&
    current.topology === target.topology &&
    current.rows.every((row, index) => {
      const expected = target.rows[index]!;
      return (
        row.index === expected.index &&
        row.properties.name === expected.properties.name &&
        row.properties.visible === expected.properties.visible
      );
    })
  );
}

export function registerTableRowPropertiesCommands(
  editor: LexicalEditor,
): () => void {
  return editor.registerCommand(
    SET_TABLE_ROW_PROPERTIES_COMMAND,
    (payload) => {
      if (
        !canMutateTable(editor) ||
        !isRowPropertiesPayload(payload) ||
        !$isTableRowPropertiesTargetCurrent(payload.target)
      )
        return false;
      const { patch, target } = payload;
      const rows = $resolveTableTopology(target.tableKey)!.rows;
      const changes = target.rows.map(({ index, properties }) => ({
        row: rows[index]!,
        properties: { ...properties, ...patch },
      }));
      // Duplicate names and visibility splitting a merged cell are user input
      // rejections; anything else is an invariant failure and propagates.
      if ($findTableRowPropertiesViolation(changes) !== null) return false;
      $setTableRowsProperties(changes);
      if (
        changes.some(
          ({ properties }, index) =>
            properties.name.trim() !== target.rows[index]!.properties.name ||
            properties.visible !== target.rows[index]!.properties.visible,
        )
      )
        $addUpdateTag(HISTORY_PUSH_TAG);
      return true;
    },
    COMMAND_PRIORITY_EDITOR,
  );
}

/** Command entry: receipt shape and a patch of only name/visible. */
function isRowPropertiesPayload(
  value: unknown,
): value is SetTableRowPropertiesPayload {
  if (!isRecord(value) || !isRecord(value.patch) || !isRecord(value.target))
    return false;
  const { patch, target } = value;
  const keys = Object.keys(patch);
  return (
    isNodeKey(target.tableKey) &&
    Array.isArray(target.rows) &&
    target.rows.length > 0 &&
    target.rows.every(
      (row: unknown) =>
        isRecord(row) &&
        isNodeKey(row.rowKey) &&
        isTableRowProperties(row.properties),
    ) &&
    keys.length > 0 &&
    keys.every((key) => key === "name" || key === "visible") &&
    (!("name" in patch) ||
      (typeof patch.name === "string" && target.rows.length === 1)) &&
    (!("visible" in patch) || typeof patch.visible === "boolean")
  );
}
