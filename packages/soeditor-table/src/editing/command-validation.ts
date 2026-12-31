import { isTableTargetPayload } from "../document/table-target.js";
import type {
  InsertTableColumnCommandPayload,
  InsertTableRowCommandPayload,
  MoveTableColumnCommandPayload,
  MoveTableRowCommandPayload,
} from "./commands.js";

/** Command payload entry validation: the trusted boundary for public commands. */
export function isInsertPayload(
  value: unknown,
): value is InsertTableRowCommandPayload | InsertTableColumnCommandPayload {
  return (
    isTableTargetPayload(value) &&
    "side" in value &&
    (value.side === "before" || value.side === "after")
  );
}

export function isMovePayload(
  value: unknown,
): value is MoveTableRowCommandPayload | MoveTableColumnCommandPayload {
  return (
    isTableTargetPayload(value) &&
    "fromIndex" in value &&
    "toIndex" in value &&
    Number.isSafeInteger(value.fromIndex) &&
    Number.isSafeInteger(value.toIndex)
  );
}

export function isValidMove(
  fromIndex: number,
  toIndex: number,
  itemCount: number,
): boolean {
  return (
    fromIndex >= 0 &&
    fromIndex < itemCount &&
    toIndex >= 0 &&
    toIndex < itemCount
  );
}
