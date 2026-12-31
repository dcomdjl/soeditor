import { registerTableResources } from "../dom/lifecycle.js";
import {
  $addUpdateTag,
  COMMAND_PRIORITY_EDITOR,
  createCommand,
  HISTORY_PUSH_TAG,
  type LexicalCommand,
  type LexicalEditor,
  type NodeKey,
} from "lexical";

import { canResizeTable } from "../../config/gates.js";
import { $resolveTableTopology } from "../../document/live-table-topology.js";
import {
  isNodeKey,
  isTableTargetPayload,
} from "../../document/table-target.js";
import { isPositiveFinite } from "../../model/numeric.js";
import type { TableResizePlan } from "./plan.js";

export interface SetTableColumnWidthsCommandPayload {
  readonly tableKey: NodeKey;
  readonly widths: readonly number[] | undefined;
  /** Track whose gesture minimum must be enforced; omitted for full replacements/reset. */
  readonly resizedColumnIndex?: number;
}

export interface SetTableRowHeightCommandPayload {
  readonly tableKey: NodeKey;
  readonly rowKey: NodeKey;
  readonly height: number | undefined;
}

export const SET_TABLE_COLUMN_WIDTHS_COMMAND: LexicalCommand<SetTableColumnWidthsCommandPayload> =
  createCommand<SetTableColumnWidthsCommandPayload>(
    "@soeditor/table/SET_TABLE_COLUMN_WIDTHS_COMMAND",
  );

export const SET_TABLE_ROW_HEIGHT_COMMAND: LexicalCommand<SetTableRowHeightCommandPayload> =
  createCommand<SetTableRowHeightCommandPayload>(
    "@soeditor/table/SET_TABLE_ROW_HEIGHT_COMMAND",
  );

export function registerTableResizeCommands(
  editor: LexicalEditor,
  plan: Pick<TableResizePlan, "isEnabled" | "columns" | "rows">,
): () => void {
  return registerTableResources(
    () =>
      editor.registerCommand(
        SET_TABLE_COLUMN_WIDTHS_COMMAND,
        (payload) => {
          if (
            !canResizeTable(editor, plan) ||
            !isColumnWidthsPayload(payload)
          ) {
            return false;
          }
          const topology = $resolveTableTopology(payload.tableKey);
          if (topology === null) return false;
          const nextWidths = normalizeColumnWidthsPayload(
            payload,
            topology.columnCount,
            plan.columns,
          );
          if (nextWidths === null) return false;
          const current = topology.table.getColWidths();
          if (equalOptionalNumbers(current, nextWidths)) {
            return false;
          }
          topology.table.setColWidths(
            nextWidths === undefined ? undefined : [...nextWidths],
          );
          $addUpdateTag(HISTORY_PUSH_TAG);
          return true;
        },
        COMMAND_PRIORITY_EDITOR,
      ),
    () =>
      editor.registerCommand(
        SET_TABLE_ROW_HEIGHT_COMMAND,
        (payload) => {
          if (!canResizeTable(editor, plan) || !isRowHeightPayload(payload)) {
            return false;
          }
          const row = $resolveTableTopology(payload.tableKey)?.rows.find(
            (candidate) => candidate.getKey() === payload.rowKey,
          );
          if (
            row === undefined ||
            (payload.height !== undefined &&
              (!isPositiveFinite(payload.height) ||
                payload.height < plan.rows.minimumSize)) ||
            row.getHeight() === payload.height
          ) {
            return false;
          }
          row.setHeight(payload.height);
          $addUpdateTag(HISTORY_PUSH_TAG);
          return true;
        },
        COMMAND_PRIORITY_EDITOR,
      ),
  );
}

function isColumnWidthsPayload(
  value: unknown,
): value is SetTableColumnWidthsCommandPayload {
  const resizedColumnIndex =
    value !== null && typeof value === "object" && "resizedColumnIndex" in value
      ? value.resizedColumnIndex
      : undefined;
  return (
    isTableTargetPayload(value) &&
    "widths" in value &&
    (value.widths === undefined || Array.isArray(value.widths)) &&
    (resizedColumnIndex === undefined ||
      (typeof resizedColumnIndex === "number" &&
        Number.isSafeInteger(resizedColumnIndex) &&
        resizedColumnIndex >= 0))
  );
}

function isRowHeightPayload(
  value: unknown,
): value is SetTableRowHeightCommandPayload {
  return (
    isTableTargetPayload(value) &&
    "rowKey" in value &&
    isNodeKey(value.rowKey) &&
    "height" in value &&
    (value.height === undefined || typeof value.height === "number")
  );
}

function normalizeColumnWidthsPayload(
  payload: SetTableColumnWidthsCommandPayload,
  expectedCount: number,
  plan: TableResizePlan["columns"],
): readonly number[] | undefined | null {
  if (payload.widths === undefined) {
    return payload.resizedColumnIndex === undefined ? undefined : null;
  }
  if (payload.resizedColumnIndex !== undefined) {
    return normalizeResizedColumnWidths(
      payload.widths,
      expectedCount,
      plan,
      payload.resizedColumnIndex,
    );
  }
  return hasValidTrackSizes(payload.widths, expectedCount, plan.minimumSize)
    ? Object.freeze([...payload.widths])
    : null;
}

function hasValidTrackSizes(
  values: readonly number[],
  expectedCount: number,
  minimum: number,
): boolean {
  if (values.length !== expectedCount) {
    return false;
  }
  for (let index = 0; index < expectedCount; index += 1) {
    if (!Object.prototype.hasOwnProperty.call(values, index)) {
      return false;
    }
    const value = values[index];
    if (
      typeof value !== "number" ||
      !Number.isFinite(value) ||
      value < minimum
    ) {
      return false;
    }
  }
  return true;
}

// Browser fixed-table geometry can report a nominal 24px auto track a fraction
// below 24 because of device-independent subpixel distribution. Accept only
// that bounded materialization drift, then persist the declared product floor.
const MATERIALIZED_TRACK_ROUNDING_TOLERANCE = 0.5;

export function normalizeResizedColumnWidths(
  values: readonly number[],
  expectedCount: number,
  plan: Pick<
    TableResizePlan["columns"],
    "materializedMinimumSize" | "minimumSize"
  >,
  resizedColumnIndex: number,
): readonly number[] | null {
  if (
    Number.isSafeInteger(resizedColumnIndex) &&
    resizedColumnIndex >= 0 &&
    resizedColumnIndex < expectedCount &&
    values.length === expectedCount
  ) {
    const normalized: number[] = [];
    for (let index = 0; index < expectedCount; index += 1) {
      if (!Object.prototype.hasOwnProperty.call(values, index)) {
        return null;
      }
      const value = values[index];
      const minimum =
        index === resizedColumnIndex
          ? plan.minimumSize
          : plan.materializedMinimumSize;
      if (
        typeof value !== "number" ||
        !Number.isFinite(value) ||
        value < minimum - MATERIALIZED_TRACK_ROUNDING_TOLERANCE
      ) {
        return null;
      }
      normalized.push(Math.max(minimum, value));
    }
    return Object.freeze(normalized);
  }
  return null;
}

function equalOptionalNumbers(
  left: readonly number[] | undefined,
  right: readonly number[] | undefined,
): boolean {
  if (left === undefined || right === undefined) {
    return left === right;
  }
  return (
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}
