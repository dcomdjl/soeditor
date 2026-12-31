import {
  $isTableNode,
  TableCellNode,
  TableNode,
  TableRowNode,
} from "@lexical/table";
import {
  $getNodeByKey,
  $getRoot,
  $isElementNode,
  mergeRegister,
  type LexicalEditor,
  type LexicalNode,
  type NodeKey,
} from "lexical";

import type { TableRuntimeConfig } from "../../config/types.js";
import { $readTableTopology } from "../../document/live-table-topology.js";
import { createTablePresentationSnapshot } from "../../document/table-presentation-snapshot.js";
import { createTableStructureSnapshot } from "../../document/table-structure-snapshot.js";
import { createTableColumnSizingPlan } from "../../layout/column-sizing.js";
import { compileTableBorderPlan } from "../borders.js";
import {
  compileTableDomCellEdges,
  TABLE_DOM_CELL_EDGES_VARIABLE,
  TABLE_DOM_CELL_SEGMENTS_VARIABLE,
} from "./cell-edges.js";

/**
 * Compile each table's logical border plan into reconciled cell CSS.
 *
 * No geometry is measured: edges are written as inset shadows on the cells
 * Lexical already reconciled. Any row/cell/table mutation (including DOM
 * re-creation and `$refreshTablePresentation`) re-syncs its owning table.
 */
export function registerTableDomBorders(
  editor: LexicalEditor,
  config: Pick<TableRuntimeConfig, "visibility" | "presentation" | "layout">,
): () => void {
  const styled = new Map<NodeKey, HTMLElement>();

  const syncTable = (table: TableNode) => {
    const topology = $readTableTopology(table);
    const { structure } = createTablePresentationSnapshot(
      createTableStructureSnapshot(topology),
      config.visibility.showHiddenRows(),
    );
    const edges = compileTableDomCellEdges(
      structure,
      compileTableBorderPlan(structure, config.presentation),
      createTableColumnSizingPlan(structure, config.layout).preferredWidths,
    );
    for (const cell of topology.cells) {
      const element = editor.getElementByKey(cell.getKey());
      if (element === null) continue;
      const value = edges.get(cell.getKey());
      if (value === undefined) {
        clearCell(element);
        styled.delete(cell.getKey());
      } else {
        element.style.setProperty(TABLE_DOM_CELL_EDGES_VARIABLE, value.shadows);
        if (value.segments === null)
          element.style.removeProperty(TABLE_DOM_CELL_SEGMENTS_VARIABLE);
        else
          element.style.setProperty(
            TABLE_DOM_CELL_SEGMENTS_VARIABLE,
            value.segments,
          );
        styled.set(cell.getKey(), element);
      }
    }
  };

  /** Re-created ancestors also re-create nested table DOM; sync the subtree. */
  const syncTree = (node: LexicalNode) => {
    if ($isTableNode(node)) syncTable(node);
    if ($isElementNode(node))
      for (const child of node.getChildren()) syncTree(child);
  };

  const syncKeys = (keys: Iterable<NodeKey>) => {
    if (editor.getRootElement() === null) return;
    editor.read("latest", () => {
      const tables = new Map<NodeKey, TableNode>();
      for (const key of keys) {
        let node: LexicalNode | null = $getNodeByKey(key);
        while (node !== null && !$isTableNode(node)) node = node.getParent();
        if (node !== null && node.isAttached()) tables.set(node.getKey(), node);
      }
      for (const table of tables.values()) syncTree(table);
    });
  };

  const onMutation = (mutations: ReadonlyMap<NodeKey, string>) => {
    const live: NodeKey[] = [];
    for (const [key, mutation] of mutations) {
      if (mutation === "destroyed") styled.delete(key);
      else live.push(key);
    }
    syncKeys(live);
  };
  const options = { skipInitialization: false } as const;
  return mergeRegister(
    editor.registerMutationListener(TableNode, onMutation, options),
    editor.registerMutationListener(TableRowNode, onMutation, options),
    editor.registerMutationListener(TableCellNode, onMutation, options),
    editor.registerRootListener((root) => {
      if (root === null) return;
      editor.read("latest", () => syncTree($getRoot()));
    }),
    () => {
      for (const element of styled.values()) clearCell(element);
      styled.clear();
    },
  );
}

function clearCell(element: HTMLElement): void {
  element.style.removeProperty(TABLE_DOM_CELL_EDGES_VARIABLE);
  element.style.removeProperty(TABLE_DOM_CELL_SEGMENTS_VARIABLE);
}
