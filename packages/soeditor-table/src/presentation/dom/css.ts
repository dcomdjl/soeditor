import type { EditorRootCssVariables } from "@soeditor/core/surface";

import type { TableRuntimeConfig } from "../../config/types.js";

/** Compile the immutable Table runtime plan into DOM root variables. */
export function compileTableDomCssVariables(
  config: TableRuntimeConfig,
): EditorRootCssVariables {
  const { layout, presentation } = config;
  return Object.freeze({
    "--soeditor-table-accent": presentation.interaction.accent,
    "--soeditor-table-focus-ring": presentation.interaction.focusRing,
    "--soeditor-table-selection-tint": presentation.interaction.selectionTint,
    "--soeditor-table-hover-tint": presentation.interaction.hoverTint,
    "--soeditor-table-border": presentation.grid.border.color,
    "--soeditor-table-border-strong": presentation.grid.strongBorderColor,
    "--soeditor-table-surface": presentation.cell.surface,
    "--soeditor-table-header-background": presentation.cell.headerSurface,
    "--soeditor-table-striped-background": presentation.cell.stripedSurface,
    "--soeditor-table-text": presentation.cell.foreground,
    "--soeditor-table-muted-text": presentation.cell.mutedForeground,
    "--soeditor-table-hidden-row-color": presentation.hiddenRow.borderColor,
    "--soeditor-table-hidden-row-text": presentation.hiddenRow.foreground,
    "--soeditor-table-default-column-width": `${layout.defaultColumnWidth}px`,
    "--soeditor-table-minimum-auto-column-width": `${layout.minimumAutoColumnWidth}px`,
    "--soeditor-table-minimum-column-width": `${layout.minimumColumnWidth}px`,
    "--soeditor-table-minimum-row-height": `${layout.minimumRowHeight}px`,
    "--soeditor-table-cell-padding": `${layout.cellPadding}px`,
    "--soeditor-table-minimum-line-height": `${layout.minimumLineHeight}px`,
    "--soeditor-table-header-font-weight": String(
      presentation.headerFontWeight,
    ),
  });
}
