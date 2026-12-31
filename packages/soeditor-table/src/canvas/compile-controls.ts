import type { CanvasBlockGridControlsConfig } from "@soeditor/surface-canvas/extension";

import type { TableControlsPlan } from "../interaction/controls/plan.js";
import { TABLE_CONTROLS_ACTION_COMMAND } from "../interaction/controls/commands.js";

export function compileTableControlsForCanvas(
  plan: TableControlsPlan,
  reorder: boolean,
): CanvasBlockGridControlsConfig {
  return Object.freeze({
    command: TABLE_CONTROLS_ACTION_COMMAND,
    railSize: plan.railSize,
    railGap: plan.railGap,
    addButtonSize: plan.addButtonSize,
    dragThreshold: plan.dragThreshold,
    reorder,
    style: plan.style,
  });
}
