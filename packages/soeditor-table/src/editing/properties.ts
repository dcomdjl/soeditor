import type { TableCellNode } from "@lexical/table";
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
  $getTableBorder,
  $getTableCellBorder,
  $setTableBorder,
  $setTableCellBorder,
  equalTableBorderStyle,
  parseTableBorderStyle,
  type TableBorderStyle,
} from "../document/border-style.js";
import { isNodeKey, isRecord } from "../document/table-target.js";
import { parseTableColor } from "../model/color.js";
import { resolveSelectionTableContext } from "./selection.js";
import type { TableCellVerticalAlignment } from "./state.js";

export interface TablePropertiesPatch {
  readonly rowStriping?: boolean;
  readonly border?: TableBorderStyle | null;
}

export interface TableCellPropertiesPatch {
  readonly backgroundColor?: string | null;
  readonly headerState?: TableCellHeaderState;
  readonly verticalAlignment?: TableCellVerticalAlignment;
  readonly border?: TableBorderStyle | null;
}

export type TableCellHeaderState = 0 | 1 | 2 | 3;

export interface TableCellPropertiesTarget {
  readonly cellKey: NodeKey;
  readonly rowKey: NodeKey;
  readonly row: number;
  readonly column: number;
  readonly rowSpan: number;
  readonly columnSpan: number;
  readonly backgroundColor: string | null;
  readonly headerState: TableCellHeaderState;
  readonly verticalAlignment: TableCellVerticalAlignment;
  readonly border: TableBorderStyle | null;
}

/** A data-only receipt captured when a properties interaction opens. */
export interface TablePropertiesTarget {
  readonly tableKey: NodeKey;
  readonly rowStriping: boolean;
  readonly border: TableBorderStyle | null;
  readonly cells: readonly TableCellPropertiesTarget[];
}

export interface SetTablePropertiesPayload {
  readonly target: TablePropertiesTarget;
  readonly patch: TablePropertiesPatch;
}

export interface SetTableCellPropertiesPayload {
  readonly target: TablePropertiesTarget;
  readonly patch: TableCellPropertiesPatch;
}

export const SET_TABLE_PROPERTIES_COMMAND =
  createCommand<SetTablePropertiesPayload>(
    "@soeditor/table/SET_TABLE_PROPERTIES_COMMAND",
  );

export const SET_TABLE_CELL_PROPERTIES_COMMAND =
  createCommand<SetTableCellPropertiesPayload>(
    "@soeditor/table/SET_TABLE_CELL_PROPERTIES_COMMAND",
  );

/** Read within a Lexical read/update. Keys must belong directly to this table. */
export function $readTablePropertiesTarget(
  tableKey: NodeKey,
  cellKeys: readonly NodeKey[] = [],
): TablePropertiesTarget | null {
  const topology = $resolveTableTopology(tableKey);
  if (topology === null) return null;
  const cells: TableCellPropertiesTarget[] = [];
  for (const key of cellKeys) {
    const placement = topology.placementByKey.get(key);
    if (placement === undefined) return null;
    const { cell, row, column } = placement;
    cells.push(
      Object.freeze({
        cellKey: key,
        rowKey: topology.rows[row]!.getKey(),
        row,
        column,
        rowSpan: cell.getRowSpan(),
        columnSpan: cell.getColSpan(),
        backgroundColor: cell.getBackgroundColor(),
        border: $getTableCellBorder(cell),
        headerState: cell.getHeaderStyles() as TableCellHeaderState,
        verticalAlignment: readVerticalAlignment(cell),
      }),
    );
  }
  return Object.freeze({
    tableKey,
    rowStriping: topology.table.getRowStriping(),
    border: $getTableBorder(topology.table),
    cells: Object.freeze(cells),
  });
}

export function $getCurrentTablePropertiesTarget(): TablePropertiesTarget | null {
  const context = resolveSelectionTableContext();
  return context === null
    ? null
    : $readTablePropertiesTarget(
        context.table.getKey(),
        context.rectangle.cells.map((selected) => selected.getKey()),
      );
}

/** Selection/body edits are allowed; changed ownership, spans or attributes conflict. */
export function $isTablePropertiesTargetCurrent(
  target: TablePropertiesTarget,
): boolean {
  const current = $readTablePropertiesTarget(
    target.tableKey,
    target.cells.map((cell) => cell.cellKey),
  );
  return (
    current !== null &&
    current.rowStriping === target.rowStriping &&
    equalTableBorderStyle(current.border, target.border) &&
    current.cells.every((cell, index) => {
      const expected = target.cells[index]!;
      return (
        cell.rowKey === expected.rowKey &&
        cell.row === expected.row &&
        cell.column === expected.column &&
        cell.rowSpan === expected.rowSpan &&
        cell.columnSpan === expected.columnSpan &&
        cell.backgroundColor === expected.backgroundColor &&
        equalTableBorderStyle(cell.border, expected.border) &&
        cell.headerState === expected.headerState &&
        cell.verticalAlignment === expected.verticalAlignment
      );
    })
  );
}

export function registerTablePropertiesCommands(
  editor: LexicalEditor,
): () => void {
  const removeTable = editor.registerCommand(
    SET_TABLE_PROPERTIES_COMMAND,
    (payload) => {
      if (!canMutateTable(editor) || !isPropertiesPayload(payload))
        return false;
      const patch = normalizeTablePatch(payload.patch);
      if (patch === null || !$isTablePropertiesTargetCurrent(payload.target))
        return false;
      const table = $resolveTableTopology(payload.target.tableKey)!.table;
      let changed = false;
      if (
        patch.rowStriping !== undefined &&
        table.getRowStriping() !== patch.rowStriping
      ) {
        table.setRowStriping(patch.rowStriping);
        changed = true;
      }
      if (
        patch.border !== undefined &&
        !equalTableBorderStyle($getTableBorder(table), patch.border)
      ) {
        $setTableBorder(table, patch.border);
        changed = true;
      }
      if (changed) $addUpdateTag(HISTORY_PUSH_TAG);
      return true;
    },
    COMMAND_PRIORITY_EDITOR,
  );
  const removeCells = editor.registerCommand(
    SET_TABLE_CELL_PROPERTIES_COMMAND,
    (payload) => {
      if (!canMutateTable(editor) || !isPropertiesPayload(payload))
        return false;
      const patch = normalizeCellPatch(payload.patch);
      if (
        patch === null ||
        payload.target.cells.length === 0 ||
        !$isTablePropertiesTargetCurrent(payload.target)
      )
        return false;
      const topology = $resolveTableTopology(payload.target.tableKey)!;
      let changed = false;
      for (const { cellKey } of payload.target.cells) {
        const cell = topology.placementByKey.get(cellKey)!.cell;
        changed = applyCellPatch(cell, patch) || changed;
      }
      if (changed) $addUpdateTag(HISTORY_PUSH_TAG);
      return true;
    },
    COMMAND_PRIORITY_EDITOR,
  );
  return () => {
    removeCells();
    removeTable();
  };
}

function normalizeCellPatch(value: unknown): TableCellPropertiesPatch | null {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, [
      "backgroundColor",
      "headerState",
      "verticalAlignment",
      "border",
    ])
  )
    return null;
  const patch: {
    backgroundColor?: string | null;
    headerState?: 0 | 1 | 2 | 3;
    verticalAlignment?: TableCellVerticalAlignment;
    border?: TableBorderStyle | null;
  } = {};
  if ("backgroundColor" in value) {
    if (value.backgroundColor === null) patch.backgroundColor = null;
    else if (typeof value.backgroundColor === "string") {
      const color = parseTableColor(value.backgroundColor);
      if (color === null) return null;
      patch.backgroundColor = color;
    } else return null;
  }
  if ("headerState" in value) {
    if (!isHeaderState(value.headerState)) return null;
    patch.headerState = value.headerState;
  }
  if ("verticalAlignment" in value) {
    if (!isVerticalAlignment(value.verticalAlignment)) return null;
    patch.verticalAlignment = value.verticalAlignment;
  }
  if ("border" in value) {
    if (value.border === undefined) return null;
    try {
      patch.border = parseTableBorderStyle(value.border);
    } catch {
      return null;
    }
  }
  return patch;
}

function normalizeTablePatch(value: unknown): TablePropertiesPatch | null {
  if (!isRecord(value) || !hasOnlyKeys(value, ["rowStriping", "border"]))
    return null;
  const patch: { rowStriping?: boolean; border?: TableBorderStyle | null } = {};
  if ("rowStriping" in value) {
    if (typeof value.rowStriping !== "boolean") return null;
    patch.rowStriping = value.rowStriping;
  }
  if ("border" in value) {
    if (value.border === undefined) return null;
    try {
      patch.border = parseTableBorderStyle(value.border);
    } catch {
      return null;
    }
  }
  return patch;
}

function applyCellPatch(
  cell: TableCellNode,
  patch: TableCellPropertiesPatch,
): boolean {
  let changed = false;
  if (
    patch.backgroundColor !== undefined &&
    cell.getBackgroundColor() !== patch.backgroundColor
  ) {
    cell.setBackgroundColor(patch.backgroundColor);
    changed = true;
  }
  if (
    patch.headerState !== undefined &&
    cell.getHeaderStyles() !== patch.headerState
  ) {
    cell.setHeaderStyles(patch.headerState);
    changed = true;
  }
  if (
    patch.verticalAlignment !== undefined &&
    readVerticalAlignment(cell) !== patch.verticalAlignment
  ) {
    cell.setVerticalAlign(patch.verticalAlignment);
    changed = true;
  }
  if (
    patch.border !== undefined &&
    !equalTableBorderStyle($getTableCellBorder(cell), patch.border)
  ) {
    $setTableCellBorder(cell, patch.border);
    changed = true;
  }
  return changed;
}

/** Command entry: the target receipt shape before any live comparison. */
function isPropertiesPayload(value: unknown): value is {
  readonly target: TablePropertiesTarget;
  readonly patch: unknown;
} {
  return (
    isRecord(value) &&
    isRecord(value.target) &&
    isNodeKey(value.target.tableKey) &&
    Array.isArray(value.target.cells) &&
    value.target.cells.every(
      (cell: unknown) => isRecord(cell) && isNodeKey(cell.cellKey),
    ) &&
    new Set(
      value.target.cells.map((cell: { cellKey: NodeKey }) => cell.cellKey),
    ).size === value.target.cells.length
  );
}

function readVerticalAlignment(
  cell: TableCellNode,
): TableCellVerticalAlignment {
  const value = cell.getVerticalAlign();
  return value === "middle" || value === "bottom" ? value : "top";
}

function hasOnlyKeys(
  value: Record<string, unknown>,
  keys: readonly string[],
): boolean {
  const actual = Object.keys(value);
  return actual.length > 0 && actual.every((key) => keys.includes(key));
}

function isHeaderState(value: unknown): value is TableCellHeaderState {
  return value === 0 || value === 1 || value === 2 || value === 3;
}

function isVerticalAlignment(
  value: unknown,
): value is TableCellVerticalAlignment {
  return value === "top" || value === "middle" || value === "bottom";
}
