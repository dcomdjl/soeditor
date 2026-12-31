import { $isTableNode, type TableNode } from "@lexical/table";
import {
  $getNearestNodeFromDOMNode,
  type LexicalEditor,
  type LexicalNode,
  type NodeKey,
} from "lexical";

import type { TableVisibilityPolicy } from "../../config/types.js";
import {
  $readTableTopology,
  $resolveTableTopology,
} from "../../document/live-table-topology.js";
import { createTablePresentationSnapshot } from "../../document/table-presentation-snapshot.js";
import { createTableStructureSnapshot } from "../../document/table-structure-snapshot.js";
import {
  createTableDomGeometrySnapshot,
  type TableDomGeometrySnapshot,
} from "../../presentation/dom/geometry.js";

export interface TableDomResizeSnapshot extends TableDomGeometrySnapshot {
  readonly tableKey: NodeKey;
  readonly rowKeys: readonly NodeKey[];
}

export function readTableDomResizeSnapshotForTarget(
  editor: LexicalEditor,
  visibility: TableVisibilityPolicy,
  target: EventTarget | null,
): TableDomResizeSnapshot | null {
  if (!isDomNode(target)) {
    return null;
  }
  return editor.read("latest", () => {
    const table = findNearestTable($getNearestNodeFromDOMNode(target));
    return table === null ? null : createSnapshot(visibility, table);
  });
}

export function readTableDomResizeSnapshot(
  editor: LexicalEditor,
  visibility: TableVisibilityPolicy,
  tableKey: NodeKey,
): TableDomResizeSnapshot | null {
  return editor.read("latest", () => {
    const table = $resolveTableTopology(tableKey)?.table;
    return table === undefined ? null : createSnapshot(visibility, table);
  });
}

function createSnapshot(
  visibility: TableVisibilityPolicy,
  table: TableNode,
): TableDomResizeSnapshot | null {
  const { structure, logicalRowIndices } = createTablePresentationSnapshot(
    createTableStructureSnapshot($readTableTopology(table)),
    visibility.showHiddenRows(),
  );
  if (structure.rowCount === 0) return null;
  const geometry = createTableDomGeometrySnapshot(
    structure,
    { rowReferenceColumn: 0, columnReferenceRow: 0 },
    logicalRowIndices,
  );
  return Object.freeze({
    ...geometry,
    tableKey: table.getKey(),
    rowKeys: structure.rowKeys,
  });
}

function findNearestTable(node: LexicalNode | null): TableNode | null {
  for (
    let current: LexicalNode | null = node;
    current !== null;
    current = current.getParent()
  ) {
    if ($isTableNode(current)) {
      return current;
    }
  }
  return null;
}

function isDomNode(target: EventTarget | null): target is Node {
  return target !== null && typeof target === "object" && "nodeType" in target;
}
