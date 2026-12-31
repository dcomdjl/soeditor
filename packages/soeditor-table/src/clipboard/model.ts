import type { TableBorderStyle } from "../document/border-style.js";

export interface TableClipboardCellSnapshot {
  readonly row: number;
  readonly column: number;
  readonly tag: "td" | "th";
  readonly rowSpan: number;
  readonly columnSpan: number;
  readonly backgroundColor: string | null;
  readonly border: TableBorderStyle | null;
  readonly verticalAlign: string | undefined;
  readonly textContent: string;
  readonly visibleTextContent: string;
}

/** Data-only rectangular export used by external clipboard codecs. */
export interface TableClipboardSnapshot {
  readonly rowCount: number;
  readonly columnCount: number;
  readonly columnWidths: readonly number[] | undefined;
  readonly border: TableBorderStyle | null;
  readonly rowProperties: readonly TableRowProperties[];
  readonly cells: readonly TableClipboardCellSnapshot[];
}
import type { TableRowProperties } from "../document/row-properties.js";
