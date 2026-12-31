import type { ReadonlySignal } from "@lexical/extension";

import type { TableRepeatedHeaderRows } from "../fragmentation/types.js";
import type { TablePresentationPlan } from "../presentation/plan.js";
import type { TableVisualTheme } from "../presentation/visual-theme.js";

export interface TableConfig {
  /**
   * Host presentation capability: show hidden rows for authoring; defaults to
   * false. The Extension re-derives DOM/Canvas presentation when it changes.
   */
  readonly showHiddenRows?: ReadonlySignal<boolean>;
  /** Automatic fitting is the default until a TableNode owns colWidths. */
  readonly columnSizing?: "auto" | "fixed";
  /** Preferred width used for unpersisted columns and fixed fallback layout. */
  readonly defaultColumnWidth: number;
  /** Lower bound for auto fitting and untouched tracks materialized by resize. */
  readonly minimumAutoColumnWidth?: number;
  /** Lower bound enforced for the column actively changed by explicit resize. */
  readonly minimumColumnWidth: number;
  /** Lower bound for each DOM/Canvas row. */
  readonly minimumRowHeight: number;
  /** Logical CSS pixels reserved inside every DOM/Canvas cell edge. */
  readonly cellPadding: number;
  /** Minimum structural line box used when a cell block has no taller text. */
  readonly minimumLineHeight?: number;
  /** Numeric font weight shared by DOM header cells and Canvas glyph shaping. */
  readonly headerFontWeight?: number;
  /** Repeat validated leading header rows on Canvas continuation pages. */
  readonly repeatedHeaderRows?: TableRepeatedHeaderRows;
  /** Shared DOM/Canvas visual tokens; never persisted in TableNode JSON. */
  readonly visualTheme: TableVisualTheme;
}

export interface TableLayoutPolicy {
  readonly columnSizing: "auto" | "fixed";
  readonly defaultColumnWidth: number;
  readonly minimumAutoColumnWidth: number;
  readonly minimumColumnWidth: number;
  readonly minimumRowHeight: number;
  readonly cellPadding: number;
  readonly minimumLineHeight: number;
}

export interface TableFragmentationRuntimePolicy {
  readonly repeatedHeaderRows: TableRepeatedHeaderRows;
}

/** One editor-lifetime immutable configuration consumed by all Table owners. */
export interface TableRuntimeConfig {
  readonly visibility: TableVisibilityPolicy;
  readonly layout: TableLayoutPolicy;
  readonly presentation: TablePresentationPlan;
  readonly fragmentation: TableFragmentationRuntimePolicy;
}

export interface TableVisibilityPolicy {
  readonly showHiddenRows: () => boolean;
}
