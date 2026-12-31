import type { TableBorderStyle } from "../document/border-style.js";
import type { TableVisualTheme } from "./visual-theme.js";

/** Grid line width used when neither the table nor a cell stores a border. */
export const DEFAULT_TABLE_BORDER_WIDTH = 1;

export interface TablePresentationPlan {
  readonly headerFontWeight: number;
  readonly grid: Readonly<{
    /** Default table border; a stored table border replaces it. */
    readonly border: TableBorderStyle;
    readonly strongBorderColor: string;
  }>;
  readonly cell: Readonly<{
    readonly surface: string;
    readonly headerSurface: string;
    readonly stripedSurface: string;
    readonly foreground: string;
    readonly mutedForeground: string;
  }>;
  /** Hidden rows revealed for authoring: muted text inside a marked border. */
  readonly hiddenRow: Readonly<{
    readonly foreground: string;
    readonly borderColor: string;
  }>;
  readonly interaction: Readonly<{
    readonly accent: string;
    readonly focusRing: string;
    readonly selectionTint: string;
    readonly hoverTint: string;
  }>;
}

/**
 * Product-owned immutable presentation recipe shared by all Table compilers.
 * DOM CSS, Canvas grid chrome, controls and resize consume semantic fields
 * from this plan instead of interpreting raw theme tokens independently.
 */
export function createTablePresentationPlan(
  theme: TableVisualTheme,
  headerFontWeight: number,
): TablePresentationPlan {
  return Object.freeze({
    headerFontWeight,
    grid: Object.freeze({
      border: Object.freeze({
        color: theme.border,
        width: DEFAULT_TABLE_BORDER_WIDTH,
      }),
      strongBorderColor: theme.borderStrong,
    }),
    cell: Object.freeze({
      surface: theme.surface,
      headerSurface: theme.headerSurface,
      stripedSurface: theme.stripedSurface,
      foreground: theme.foreground,
      mutedForeground: theme.mutedForeground,
    }),
    hiddenRow: Object.freeze({
      foreground: theme.mutedForeground,
      borderColor: theme.hiddenRow,
    }),
    interaction: Object.freeze({
      accent: theme.accent,
      focusRing: theme.focusRing,
      selectionTint: theme.selectionTint,
      hoverTint: theme.hoverTint,
    }),
  });
}
