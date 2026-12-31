import type { CanvasBlockGridColumnSizing } from "@soeditor/surface-canvas/extension";

import type { TableColumnSizingPlan } from "../layout/column-sizing.js";

export interface CanvasTableColumnSizing {
  readonly columnWidths: readonly number[];
  readonly columnSizing?: CanvasBlockGridColumnSizing;
}

/** Compile the product plan into the generic Canvas block-grid sizing seam. */
export function compileTableColumnSizingForCanvas(
  plan: TableColumnSizingPlan,
): CanvasTableColumnSizing {
  return Object.freeze({
    columnWidths: plan.preferredWidths,
    ...(plan.mode === "fit-available"
      ? {
          columnSizing: Object.freeze({
            mode: "fit-available" as const,
            minimumWidth: plan.minimumWidth,
          }),
        }
      : {}),
  });
}
