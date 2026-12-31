import type { TableRowBreakInside } from "../document/row-break-inside.js";

export type TableRepeatedHeaderRows = "none" | "repeat-leading";

export interface TableCellFragmentationIntent {
  readonly breakInside: "auto" | "avoid";
  readonly minimumStartUnits: number;
  readonly minimumEndUnits: number;
  /** Every physical fragment owns a closed cell box at its page boundary. */
  readonly fragmentEdges: Readonly<{
    readonly blockStart: "paint" | "suppress";
    readonly blockEnd: "paint" | "suppress";
  }>;
}

export interface TableFragmentationCellIntent {
  readonly key: string;
  readonly row: number;
  readonly column: number;
  readonly rowSpan: number;
  readonly columnSpan: number;
  readonly fragmentation: TableCellFragmentationIntent;
}

/** Minimal product intent consumed by the Canvas block-grid compiler. */
export interface TableFragmentationIntent {
  readonly rowFragmentation: readonly Readonly<{
    readonly breakInside: TableRowBreakInside;
  }>[];
  readonly continuationPrefixRows?: Readonly<{
    readonly startRow: number;
    readonly endRow: number;
  }>;
  readonly cells: readonly TableFragmentationCellIntent[];
}
