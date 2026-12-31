import {
  $createTableSelectionFrom,
  $isTableCellNode,
  $isTableRowNode,
} from "@lexical/table";
import {
  $addUpdateTag,
  $createParagraphNode,
  $createTextNode,
  $isDecoratorNode,
  $isElementNode,
  $isParagraphNode,
  $isRootOrShadowRoot,
  $setSelection,
  COMMAND_PRIORITY_EDITOR,
  createCommand,
  HISTORY_PUSH_TAG,
  SKIP_SCROLL_INTO_VIEW_TAG,
  type LexicalEditor,
  type LexicalNode,
  type NodeKey,
} from "lexical";
import { canMutateTable } from "../config/gates.js";
import { $resolveTableTopology } from "../document/live-table-topology.js";
import { isNodeKey, isTableTargetPayload } from "../document/table-target.js";
import {
  createTableBatchInsertNamePlan,
  type TableBatchInsertNaming,
  type TableBatchInsertOrder,
} from "../model/batch-insert.js";

export {
  createTableBatchInsertNamePlan,
  type TableBatchInsertNamePlan,
  type TableBatchInsertNaming,
  type TableBatchInsertOrder,
} from "../model/batch-insert.js";

export interface TableBatchInsertTarget {
  readonly tableKey: NodeKey;
  readonly cellKeys: readonly NodeKey[];
}

export interface TableBatchInsertCell {
  readonly cellKey: NodeKey;
  readonly row: number;
  readonly column: number;
  readonly rowSpan: number;
  readonly columnSpan: number;
}

export interface TableBatchInsertState {
  readonly cells: readonly TableBatchInsertCell[];
  readonly rows: number;
  readonly columns: number;
}

export interface BatchInsertTableCellsCommandPayload extends TableBatchInsertTarget {
  readonly naming: TableBatchInsertNaming;
  readonly order: TableBatchInsertOrder;
  readonly expectedCells?: readonly TableBatchInsertCell[];
}

export const BATCH_INSERT_TABLE_CELLS_COMMAND =
  createCommand<BatchInsertTableCellsCommandPayload>(
    "@soeditor/table/BATCH_INSERT_TABLE_CELLS_COMMAND",
  );

function resolveTargets(target: TableBatchInsertTarget) {
  if (
    !isTableTargetPayload(target) ||
    !Array.isArray(target.cellKeys) ||
    !target.cellKeys.every(isNodeKey)
  )
    return null;
  const keys = new Set(target.cellKeys);
  if (keys.size < 2 || keys.size !== target.cellKeys.length) return null;
  const topology = $resolveTableTopology(target.tableKey);
  if (topology === null) return null;
  const cells = topology.placements.filter(({ cell }) =>
    keys.has(cell.getKey()),
  );
  if (cells.length !== keys.size) return null;
  const minRow = Math.min(...cells.map(({ row }) => row));
  const minColumn = Math.min(...cells.map(({ column }) => column));
  const maxRow = Math.max(
    ...cells.map(({ cell, row }) => row + cell.getRowSpan()),
  );
  const maxColumn = Math.max(
    ...cells.map(({ cell, column }) => column + cell.getColSpan()),
  );
  if (maxRow > topology.rowCount || maxColumn > topology.columnCount)
    return null;
  for (let row = minRow; row < maxRow; row++) {
    for (let column = minColumn; column < maxColumn; column++) {
      const entry = topology.map[row]?.[column];
      if (entry === undefined || !keys.has(entry.cell.getKey())) return null;
    }
  }
  return { topology, cells, minRow, minColumn, maxRow, maxColumn };
}

/** Read within a Lexical read/update; no document nodes escape this snapshot. */
export function $getTableBatchInsertState(
  target: TableBatchInsertTarget,
): TableBatchInsertState | null {
  const resolved = resolveTargets(target);
  if (resolved === null) return null;
  return Object.freeze({
    rows: resolved.maxRow - resolved.minRow,
    columns: resolved.maxColumn - resolved.minColumn,
    cells: Object.freeze(
      resolved.cells.map(({ cell, row, column }) =>
        Object.freeze({
          cellKey: cell.getKey(),
          row: row - resolved.minRow,
          column: column - resolved.minColumn,
          rowSpan: cell.getRowSpan(),
          columnSpan: cell.getColSpan(),
        }),
      ),
    ),
  });
}

export interface TableBatchInsertFactoryContext extends TableBatchInsertCell {
  readonly index: number;
  readonly name: string;
}

/**
 * Trusted host integration, called inside editor.update. The factory must only
 * construct new detached nodes and must not mutate the existing document or
 * external state. Metadata/button identity and binding validation belong to the
 * host domain. Factory exceptions propagate to abort the Lexical transaction.
 */
export function $appendTableCellBatch(
  editor: LexicalEditor,
  payload: BatchInsertTableCellsCommandPayload,
  createNode: (context: TableBatchInsertFactoryContext) => LexicalNode,
  reservedNames: ReadonlySet<string> = new Set(),
): boolean {
  if (
    !canMutateTable(editor) ||
    !isTableTargetPayload(payload) ||
    (payload.order !== "row-major" && payload.order !== "column-major")
  )
    return false;
  const resolved = resolveTargets(payload);
  if (resolved === null) return false;
  if (payload.expectedCells !== undefined) {
    const current = $getTableBatchInsertState(payload);
    if (
      !Array.isArray(payload.expectedCells) ||
      current === null ||
      payload.expectedCells.length !== current.cells.length ||
      payload.expectedCells.some((expected, index) => {
        const cell = current.cells[index]!;
        return (
          expected === null ||
          typeof expected !== "object" ||
          expected.cellKey !== cell.cellKey ||
          expected.row !== cell.row ||
          expected.column !== cell.column ||
          expected.rowSpan !== cell.rowSpan ||
          expected.columnSpan !== cell.columnSpan
        );
      })
    )
      return false;
  }
  const plan = createTableBatchInsertNamePlan(
    resolved.cells.length,
    payload.naming,
    reservedNames,
  );
  if (plan.diagnostics.length > 0) return false;
  const ordered = [...resolved.cells].sort((left, right) =>
    payload.order === "column-major"
      ? left.column - right.column || left.row - right.row
      : left.row - right.row || left.column - right.column,
  );
  const prepared = ordered.map(({ cell, row, column }, index) => ({
    cell,
    node: createNode({
      cellKey: cell.getKey(),
      row: row - resolved.minRow,
      column: column - resolved.minColumn,
      rowSpan: cell.getRowSpan(),
      columnSpan: cell.getColSpan(),
      index,
      name: plan.names[index]!,
    }),
  }));
  const seen = new Set<NodeKey>();
  for (const { node } of prepared) {
    if (
      node === null ||
      typeof node !== "object" ||
      typeof node.isAttached !== "function" ||
      node.isAttached() ||
      node.getParent() !== null ||
      $isRootOrShadowRoot(node) ||
      $isTableRowNode(node) ||
      $isTableCellNode(node) ||
      seen.has(node.getKey())
    )
      return false;
    seen.add(node.getKey());
  }
  for (const { cell, node } of prepared) {
    if (($isElementNode(node) || $isDecoratorNode(node)) && !node.isInline()) {
      cell.append(node);
    } else {
      const last = cell.getLastChild();
      const paragraph = $isParagraphNode(last) ? last : $createParagraphNode();
      if (paragraph !== last) cell.append(paragraph);
      paragraph.append(node);
    }
  }
  const first = resolved.cells[0]!;
  const last = resolved.cells.at(-1)!;
  $setSelection(
    $createTableSelectionFrom(resolved.topology.table, first.cell, last.cell),
  );
  $addUpdateTag(HISTORY_PUSH_TAG);
  $addUpdateTag(SKIP_SCROLL_INTO_VIEW_TAG);
  return true;
}

export function registerTableBatchInsertCommands(
  editor: LexicalEditor,
): () => void {
  return editor.registerCommand(
    BATCH_INSERT_TABLE_CELLS_COMMAND,
    (payload) =>
      $appendTableCellBatch(editor, payload, ({ name }) =>
        $createTextNode(name),
      ),
    COMMAND_PRIORITY_EDITOR,
  );
}
