import { createTablePresentationPlan } from "../presentation/plan.js";
import { normalizeTableGate } from "../presentation/refresh.js";
import {
  DEFAULT_TABLE_VISUAL_THEME,
  normalizeTableVisualTheme,
} from "../presentation/visual-theme.js";
import type { TableConfig, TableRuntimeConfig } from "./types.js";

export const DEFAULT_TABLE_MINIMUM_LINE_HEIGHT = 20;
export const DEFAULT_TABLE_HEADER_FONT_WEIGHT = 600;
export const DEFAULT_TABLE_MINIMUM_AUTO_COLUMN_WIDTH = 24;

export const DEFAULT_TABLE_CONFIG: Readonly<TableConfig> = Object.freeze({
  columnSizing: "auto",
  defaultColumnWidth: 120,
  minimumAutoColumnWidth: DEFAULT_TABLE_MINIMUM_AUTO_COLUMN_WIDTH,
  minimumColumnWidth: 40,
  minimumRowHeight: 40,
  cellPadding: 8,
  minimumLineHeight: DEFAULT_TABLE_MINIMUM_LINE_HEIGHT,
  headerFontWeight: DEFAULT_TABLE_HEADER_FONT_WEIGHT,
  repeatedHeaderRows: "none",
  visualTheme: DEFAULT_TABLE_VISUAL_THEME,
});

export function normalizeTableConfig(config: TableConfig): TableRuntimeConfig {
  const showHiddenRowsGate = normalizeTableGate(
    config.showHiddenRows,
    false,
    "@soeditor/table showHiddenRows",
  );
  const columnSizing = config.columnSizing ?? "auto";
  if (columnSizing !== "auto" && columnSizing !== "fixed") {
    throw new TypeError("@soeditor/table columnSizing must be auto or fixed");
  }
  assertPositiveFinite(config.defaultColumnWidth, "defaultColumnWidth");
  const minimumAutoColumnWidth =
    config.minimumAutoColumnWidth ?? DEFAULT_TABLE_MINIMUM_AUTO_COLUMN_WIDTH;
  assertPositiveFinite(minimumAutoColumnWidth, "minimumAutoColumnWidth");
  if (minimumAutoColumnWidth > config.defaultColumnWidth) {
    throw new TypeError(
      "@soeditor/table minimumAutoColumnWidth must be less than or equal to defaultColumnWidth",
    );
  }
  assertPositiveFinite(config.minimumColumnWidth, "minimumColumnWidth");
  if (minimumAutoColumnWidth > config.minimumColumnWidth) {
    throw new TypeError(
      "@soeditor/table minimumAutoColumnWidth must be less than or equal to minimumColumnWidth",
    );
  }
  if (config.defaultColumnWidth < config.minimumColumnWidth) {
    throw new TypeError(
      "@soeditor/table defaultColumnWidth must be greater than or equal to minimumColumnWidth",
    );
  }
  assertPositiveFinite(config.minimumRowHeight, "minimumRowHeight");
  assertNonNegativeFinite(config.cellPadding, "cellPadding");
  const minimumLineHeight =
    config.minimumLineHeight ?? DEFAULT_TABLE_MINIMUM_LINE_HEIGHT;
  assertPositiveFinite(minimumLineHeight, "minimumLineHeight");
  const headerFontWeight =
    config.headerFontWeight ?? DEFAULT_TABLE_HEADER_FONT_WEIGHT;
  assertFontWeight(headerFontWeight);
  const repeatedHeaderRows = config.repeatedHeaderRows ?? "none";
  if (
    repeatedHeaderRows !== "none" &&
    repeatedHeaderRows !== "repeat-leading"
  ) {
    throw new TypeError(
      "@soeditor/table repeatedHeaderRows must be none or repeat-leading",
    );
  }
  const visualTheme = normalizeTableVisualTheme(config.visualTheme);
  return Object.freeze({
    visibility: Object.freeze({
      showHiddenRows: () => showHiddenRowsGate.peek(),
    }),
    layout: Object.freeze({
      columnSizing,
      defaultColumnWidth: config.defaultColumnWidth,
      minimumAutoColumnWidth,
      minimumColumnWidth: config.minimumColumnWidth,
      minimumRowHeight: config.minimumRowHeight,
      cellPadding: config.cellPadding,
      minimumLineHeight,
    }),
    presentation: createTablePresentationPlan(visualTheme, headerFontWeight),
    fragmentation: Object.freeze({ repeatedHeaderRows }),
  });
}

function assertPositiveFinite(value: number, name: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new TypeError(`@soeditor/table ${name} must be positive and finite`);
  }
}

function assertNonNegativeFinite(value: number, name: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new TypeError(
      `@soeditor/table ${name} must be non-negative and finite`,
    );
  }
}

function assertFontWeight(value: number): void {
  if (!Number.isFinite(value) || value < 1 || value > 1000) {
    throw new TypeError(
      "@soeditor/table headerFontWeight must be finite and between 1 and 1000",
    );
  }
}
