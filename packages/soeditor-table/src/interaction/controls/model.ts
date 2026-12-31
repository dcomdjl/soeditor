import { $isTableSelection } from "@lexical/table";
import { $getSelection, $isRangeSelection, type NodeKey } from "lexical";

import type { TableVisibilityPolicy } from "../../config/types.js";
import {
  $readTableTopology,
  $resolveTableTopology,
} from "../../document/live-table-topology.js";
import { createTablePresentationSnapshot } from "../../document/table-presentation-snapshot.js";
import { createTableStructureSnapshot } from "../../document/table-structure-snapshot.js";
import { findNearestTableCell } from "../../document/table-target.js";
import { getDirectTable } from "../../editing/selection.js";
import {
  createTableDomGeometrySnapshot,
  type TableDomGeometrySnapshot,
} from "../../presentation/dom/geometry.js";

/** Immutable Lexical-derived input for one DOM Controls presentation. */
export interface TableControlsSnapshot extends TableDomGeometrySnapshot {
  readonly tableKey: NodeKey;
  readonly focusCellKey: NodeKey;
  /** Focus position in presentation order. */
  readonly focusRow: number;
  readonly focusColumn: number;
  readonly rowSpan: number;
  readonly columnSpan: number;
  readonly simpleTable: boolean;
}

/** A presented track control: which cell its activation focuses. */
export interface TableControlsCellTarget {
  readonly tableKey: NodeKey;
  readonly cellKey: NodeKey;
  readonly axis: "column" | "row";
  /** Track index on `axis`, in presentation order. */
  readonly index: number;
  /** Track index on the perpendicular axis, in presentation order. */
  readonly crossIndex: number;
}

export function $readTableControlsSnapshot(
  visibility: TableVisibilityPolicy,
): TableControlsSnapshot | null {
  const selection = $getSelection();
  if (
    !$isRangeSelection(selection) &&
    !($isTableSelection(selection) && selection.isValid())
  ) {
    return null;
  }
  const focusCell = findNearestTableCell(selection.focus.getNode());
  if (focusCell === null) return null;
  const topology = $readTableTopology(getDirectTable(focusCell));
  const placement = topology.placementByKey.get(focusCell.getKey())!;
  const logicalStructure = createTableStructureSnapshot(topology);
  const { structure, logicalRowIndices } = createTablePresentationSnapshot(
    logicalStructure,
    visibility.showHiddenRows(),
  );
  const focusRow = logicalRowIndices.indexOf(placement.row);
  if (focusRow < 0) return null;
  const geometry = createTableDomGeometrySnapshot(
    structure,
    { rowReferenceColumn: placement.column, columnReferenceRow: focusRow },
    logicalRowIndices,
  );
  return Object.freeze({
    ...geometry,
    tableKey: topology.table.getKey(),
    focusCellKey: focusCell.getKey(),
    focusRow,
    focusColumn: placement.column,
    rowSpan: focusCell.getRowSpan(),
    columnSpan: focusCell.getColSpan(),
    simpleTable: logicalStructure.simpleTable,
  });
}

/**
 * Select the cell a control addresses if it still sits at that presented
 * position. Returns false when the table changed since the control rendered.
 */
export function $selectTableControlsCell(
  visibility: TableVisibilityPolicy,
  target: TableControlsCellTarget,
): boolean {
  const topology = $resolveTableTopology(target.tableKey);
  if (topology === null) return false;
  const { logicalRowIndices } = createTablePresentationSnapshot(
    createTableStructureSnapshot(topology),
    visibility.showHiddenRows(),
  );
  const row =
    logicalRowIndices[
      target.axis === "column" ? target.crossIndex : target.index
    ];
  const column = target.axis === "column" ? target.index : target.crossIndex;
  const cell =
    row === undefined ? undefined : topology.map[row]?.[column]?.cell;
  if (cell === undefined || cell.getKey() !== target.cellKey) return false;
  cell.selectStart();
  return true;
}
