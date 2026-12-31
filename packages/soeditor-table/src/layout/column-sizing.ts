import type { TableLayoutPolicy } from "../config/types.js";

export interface TableColumnSizingSource {
  readonly tableKey: string;
  readonly columnCount: number;
  readonly columnWidths: readonly number[] | undefined;
}

export type TableColumnSizingPlan =
  | Readonly<{
      readonly mode: "fit-available";
      readonly preferredWidths: readonly number[];
      readonly minimumWidth: number;
    }>
  | Readonly<{
      readonly mode: "fixed";
      readonly preferredWidths: readonly number[];
    }>;

/**
 * Compile durable Table width state into one Surface-neutral sizing plan.
 *
 * Missing official `TableNode.colWidths` means automatic fitting only when
 * the editor policy enables it. The first durable resize materializes
 * `colWidths`, so subsequent projections naturally become fixed without an
 * extra layout-mode field in document state.
 */
export function createTableColumnSizingPlan(
  source: TableColumnSizingSource,
  policy: TableLayoutPolicy,
): TableColumnSizingPlan {
  const stored = source.columnWidths;
  if (stored !== undefined) {
    return Object.freeze({
      mode: "fixed",
      preferredWidths: validateStoredWidths(source, policy),
    });
  }

  const preferredWidths = Object.freeze(
    Array.from({ length: source.columnCount }, () => policy.defaultColumnWidth),
  );
  if (policy.columnSizing === "fixed") {
    return Object.freeze({ mode: "fixed", preferredWidths });
  }
  return Object.freeze({
    mode: "fit-available",
    preferredWidths,
    minimumWidth: policy.minimumAutoColumnWidth,
  });
}

function validateStoredWidths(
  source: TableColumnSizingSource,
  policy: TableLayoutPolicy,
): readonly number[] {
  const stored = source.columnWidths;
  if (stored === undefined) {
    throw new Error("stored table column widths are required");
  }
  if (stored.length !== source.columnCount) {
    throw new Error(
      `TableNode ${source.tableKey} has ${stored.length} stored column widths; expected ${source.columnCount}`,
    );
  }
  return Object.freeze(
    Array.from({ length: source.columnCount }, (_, index) => {
      const width = stored[index];
      if (
        !Object.prototype.hasOwnProperty.call(stored, index) ||
        typeof width !== "number" ||
        !Number.isFinite(width) ||
        width < policy.minimumAutoColumnWidth
      ) {
        throw new Error(
          `TableNode ${source.tableKey} column width ${index} must be finite and at least minimumAutoColumnWidth (${policy.minimumAutoColumnWidth})`,
        );
      }
      return width;
    }),
  );
}
