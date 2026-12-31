import {
  $isTableCellNode,
  $isTableNode,
  $isTableRowNode,
  TableRowNode,
  type TableNode,
} from "@lexical/table";
import {
  $getState,
  $nodesOfType,
  $setState,
  createState,
  RootNode,
  type LexicalEditor,
  type NodeKey,
} from "lexical";

export interface TableRowProperties {
  readonly name: string;
  readonly visible: boolean;
}

const defaultProperties: TableRowProperties = Object.freeze({
  name: "",
  visible: true,
});
const tableRowPropertiesState = createState("soeditorTableRowProperties", {
  parse: (value: unknown): TableRowProperties => {
    if (value === undefined) return defaultProperties;
    if (!isTableRowProperties(value) || value.name !== value.name.trim()) {
      throw new TypeError(
        "Table row properties require a trimmed name and boolean visible",
      );
    }
    return Object.freeze({ name: value.name, visible: value.visible });
  },
  isEqual: (a, b) => a.name === b.name && a.visible === b.visible,
});

export function isTableRowProperties(
  value: unknown,
): value is TableRowProperties {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).length === 2 &&
    "name" in value &&
    typeof value.name === "string" &&
    "visible" in value &&
    typeof value.visible === "boolean"
  );
}

export function $getTableRowProperties(row: TableRowNode): TableRowProperties {
  return $getState(row, tableRowPropertiesState);
}

export interface TableRowPropertiesChange {
  readonly row: TableRowNode;
  readonly properties: TableRowProperties;
}

/**
 * Validate a complete next state, including name swaps, without writing.
 * Returns the violated document rule so commands can reject user input
 * while unexpected failures still propagate.
 */
export function $findTableRowPropertiesViolation(
  changes: readonly TableRowPropertiesChange[],
): string | null {
  return findRowPropertiesViolation(proposeRowProperties(changes));
}

/** Validate the complete next state before writing any row, including name swaps. */
export function $setTableRowsProperties(
  changes: readonly TableRowPropertiesChange[],
): void {
  const proposed = proposeRowProperties(changes);
  const violation = findRowPropertiesViolation(proposed);
  if (violation !== null) throw new Error(violation);
  for (const { row } of changes)
    $setState(row, tableRowPropertiesState, proposed.get(row.getKey())!);
}

function proposeRowProperties(
  changes: readonly TableRowPropertiesChange[],
): ReadonlyMap<NodeKey, TableRowProperties> {
  const proposed = new Map<NodeKey, TableRowProperties>();
  for (const { row, properties } of changes) {
    if (!isTableRowProperties(properties))
      throw new TypeError("Invalid table row properties");
    if (proposed.has(row.getKey()))
      throw new Error("Duplicate table row target");
    proposed.set(
      row.getKey(),
      Object.freeze({
        name: properties.name.trim(),
        visible: properties.visible,
      }),
    );
  }
  return proposed;
}

/** Call within an editor update; UI should dispatch the guarded editing command. */
export function $setTableRowProperties<T extends TableRowNode>(
  row: T,
  properties: TableRowProperties,
): T {
  $setTableRowsProperties([{ row, properties }]);
  return row;
}

/** Named rows are display containers, independent of product data bindings. */
export function $setTableRowVisibleByName(
  name: string,
  visible: boolean,
): boolean {
  if (typeof name !== "string" || typeof visible !== "boolean")
    throw new TypeError("Invalid table row visibility");
  const normalized = name.trim();
  if (!normalized) return false;
  const rows = $nodesOfType(TableRowNode).filter(
    (row) =>
      row.isAttached() && $getTableRowProperties(row).name === normalized,
  );
  if (rows.length > 1)
    throw new Error("Table row name must be unique within the editor");
  const row = rows[0];
  if (row === undefined) return false;
  $setTableRowProperties(row, { ...$getTableRowProperties(row), visible });
  return true;
}

/**
 * The single document-invariant boundary for table structure: every update
 * (including imports through transforms) ends with direct row/cell ownership,
 * unique row names and merged cells that never cross visibility. Readers and
 * commands trust these invariants instead of re-checking them.
 */
export function registerTableRowPropertiesValidation(
  editor: LexicalEditor,
): () => void {
  return editor.registerNodeTransform(RootNode, () => {
    const violation = findRowPropertiesViolation(new Map());
    if (violation !== null) throw new Error(violation);
  });
}

function findRowPropertiesViolation(
  proposed: ReadonlyMap<NodeKey, TableRowProperties>,
): string | null {
  const rows = new Map(
    $nodesOfType(TableRowNode)
      .filter((row) => row.isAttached())
      .map((row) => [row.getKey(), row]),
  );
  const names = new Set<string>();
  const tables = new Map<NodeKey, TableNode>();
  const read = (row: TableRowNode) =>
    proposed.get(row.getKey()) ?? $getTableRowProperties(row);
  for (const row of rows.values()) {
    const { name } = read(row);
    if (name && names.has(name))
      return "Table row name must be unique within the editor";
    if (name) names.add(name);
    const table = row.getParent();
    if (!$isTableNode(table))
      return "Table row must belong directly to a table";
    tables.set(table.getKey(), table);
  }
  for (const table of tables.values()) {
    const violation = findTableVisibilityViolation(table, read);
    if (violation !== null) return violation;
  }
  return null;
}

function findTableVisibilityViolation(
  table: TableNode,
  read: (row: TableRowNode) => TableRowProperties,
): string | null {
  const tableRows = table.getChildren();
  if (!tableRows.every($isTableRowNode))
    return "Table must contain only direct rows";
  for (const [start, origin] of tableRows.entries()) {
    const visible = read(origin).visible;
    for (const cell of origin.getChildren()) {
      if (!$isTableCellNode(cell))
        return "Table row must contain only direct cells";
      for (
        let index = start + 1;
        index < start + cell.getRowSpan();
        index += 1
      ) {
        const row = tableRows[index];
        if (row === undefined || read(row).visible !== visible)
          return "Rows covered by a merged cell must have the same visibility";
      }
    }
  }
  return null;
}
