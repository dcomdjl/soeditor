/** One logical resize axis shared by DOM and Canvas compilation. */
export interface TableResizeAxisPlan {
  /** Minimum accepted for the track actively changed by a resize gesture. */
  readonly minimumSize: number;
}

export interface TableResizeColumnPlan extends TableResizeAxisPlan {
  /** Minimum retained for untouched tracks materialized from auto-fit geometry. */
  readonly materializedMinimumSize: number;
}

/**
 * Immutable product-owned interaction/visual plan for both Surfaces.
 *
 * Durable dimensions are deliberately absent: they remain in Lexical table
 * nodes. Each Surface only derives a disposable gesture preview from this
 * recipe and commits through the same product commands.
 */
export interface TableResizePlan {
  /**
   * Host-owned runtime gate. It may change without changing table document
   * state; callers must re-check it when presenting or committing a resize.
   */
  readonly isEnabled: () => boolean;
  readonly columns: TableResizeColumnPlan;
  readonly rows: TableResizeAxisPlan;
  readonly handleSize: number;
  readonly guide: {
    readonly size: number;
    readonly color: string;
  };
}

interface TableResizePlanInput {
  readonly isEnabled: () => boolean;
  readonly minimumAutoColumnWidth: number;
  readonly minimumColumnWidth: number;
  readonly minimumRowHeight: number;
  readonly guideColor: string;
}

const TABLE_RESIZE_HANDLE_SIZE = 6;
const TABLE_RESIZE_GUIDE_SIZE = 2;

export function createTableResizePlan(
  input: TableResizePlanInput,
): TableResizePlan {
  return Object.freeze({
    isEnabled: input.isEnabled,
    columns: Object.freeze({
      minimumSize: input.minimumColumnWidth,
      materializedMinimumSize: input.minimumAutoColumnWidth,
    }),
    rows: Object.freeze({
      minimumSize: input.minimumRowHeight,
    }),
    // Keep near-edge cell text clickable while retaining a 3px target on
    // either side of every logical track boundary.
    handleSize: TABLE_RESIZE_HANDLE_SIZE,
    // Core's authoritative block-grid preview is a 2px guide. DOM compiles
    // this same value instead of maintaining a separate visual constant.
    guide: Object.freeze({
      size: TABLE_RESIZE_GUIDE_SIZE,
      color: input.guideColor,
    }),
  });
}
