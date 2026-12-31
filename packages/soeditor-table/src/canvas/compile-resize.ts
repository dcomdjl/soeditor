import type { CanvasBlockGridResizeConfig } from "@soeditor/surface-canvas/extension";

import type { TableResizePlan } from "../interaction/resize/plan.js";
import { RESIZE_CANVAS_TABLE_GRID_COMMAND } from "./resize-command.js";

export function compileTableResizeForCanvas(
  plan: TableResizePlan,
): CanvasBlockGridResizeConfig {
  return Object.freeze({
    command: RESIZE_CANVAS_TABLE_GRID_COMMAND,
    columns: Object.freeze({ minimumSize: plan.columns.minimumSize }),
    rows: plan.rows,
    handleSize: plan.handleSize,
  });
}
