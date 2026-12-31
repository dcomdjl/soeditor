import type { TableEditingPolicy } from "../../editing/policy.js";
import type { TablePresentationPlan } from "../../presentation/plan.js";

export interface TableControlsConfig {
  /** Thickness of the top and right focus rails in CSS pixels. */
  readonly railSize: number;
  /** Space between the table edge and the corresponding focus rail. */
  readonly railGap: number;
  /** Diameter of the append-row and append-column buttons. */
  readonly addButtonSize: number;
  /** Pointer travel required before a press becomes a reorder gesture. */
  readonly dragThreshold: number;
}

export interface TableControlsPlan extends TableEditingPolicy {
  readonly railSize: number;
  readonly railGap: number;
  readonly addButtonSize: number;
  readonly dragThreshold: number;
  readonly style: Readonly<{
    readonly railColor: string;
    readonly dividerColor: string;
    readonly hoverColor: string;
    readonly activeColor: string;
    readonly activeBorderColor: string;
    readonly dropTargetColor: string;
    readonly focusRingColor: string;
    readonly buttonBackgroundColor: string;
    readonly buttonBorderColor: string;
    readonly buttonForegroundColor: string;
  }>;
}

export const DEFAULT_TABLE_CONTROLS_CONFIG: Readonly<TableControlsConfig> =
  Object.freeze({
    railSize: 10,
    railGap: 6,
    addButtonSize: 18,
    dragThreshold: 4,
  });

export function createTableControlsPlan(
  config: Readonly<TableControlsConfig>,
  presentation: TablePresentationPlan,
  editing: TableEditingPolicy,
): TableControlsPlan {
  assertPositiveFinite(config.railSize, "railSize");
  assertNonNegativeFinite(config.railGap, "railGap");
  assertPositiveFinite(config.addButtonSize, "addButtonSize");
  assertNonNegativeFinite(config.dragThreshold, "dragThreshold");
  return Object.freeze({
    isStructureEditingEnabled: editing.isStructureEditingEnabled,
    railSize: config.railSize,
    railGap: config.railGap,
    addButtonSize: config.addButtonSize,
    dragThreshold: config.dragThreshold,
    style: Object.freeze({
      railColor: presentation.grid.border.color,
      dividerColor: presentation.grid.strongBorderColor,
      hoverColor: presentation.interaction.hoverTint,
      activeColor: presentation.interaction.selectionTint,
      activeBorderColor: presentation.interaction.accent,
      dropTargetColor: presentation.interaction.accent,
      focusRingColor: presentation.interaction.focusRing,
      buttonBackgroundColor: presentation.cell.surface,
      buttonBorderColor: presentation.grid.strongBorderColor,
      buttonForegroundColor: presentation.interaction.accent,
    }),
  });
}

function assertPositiveFinite(value: number, name: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new TypeError(
      `@soeditor/table controls ${name} must be positive and finite`,
    );
  }
}

function assertNonNegativeFinite(value: number, name: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new TypeError(
      `@soeditor/table controls ${name} must be non-negative and finite`,
    );
  }
}
