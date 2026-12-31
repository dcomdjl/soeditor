import {
  $isTableNode,
  $isTableRowNode,
  $isTableSelection,
  type TableNode,
  type TableRowNode,
} from "@lexical/table";
import {
  $createRangeSelection,
  $getSelection,
  $isElementNode,
  $isTextNode,
  $setSelection,
  $isNodeSelection,
  $isRangeSelection,
  COMMAND_PRIORITY_CRITICAL,
  KEY_ARROW_DOWN_COMMAND,
  KEY_ARROW_UP_COMMAND,
  KEY_TAB_COMMAND,
  mergeRegister,
  RootNode,
  SELECTION_CHANGE_COMMAND,
  type ElementNode,
  type LexicalEditor,
  type LexicalNode,
} from "lexical";

import type { TableVisibilityPolicy } from "../config/types.js";
import { $readTableTopology } from "../document/live-table-topology.js";
import { $getTableRowProperties } from "../document/row-properties.js";

/** Keep the canonical selection out of hidden content in the same update. */
export function registerTableRowVisibilitySelection(
  editor: LexicalEditor,
  policy: TableVisibilityPolicy,
): () => void {
  let backwards = false;
  const repair = (): void => {
    if (policy.showHiddenRows()) return;
    const selection = $getSelection();
    const nodes =
      $isRangeSelection(selection) || $isTableSelection(selection)
        ? [selection.focus.getNode(), selection.anchor.getNode()]
        : $isNodeSelection(selection)
          ? selection.getNodes()
          : [];
    for (const node of nodes) {
      const row = findOutermostHiddenRow(node);
      if (row !== null) {
        moveOutsideHiddenRow(row, node, backwards);
        return;
      }
    }
  };
  return mergeRegister(
    editor.registerNodeTransform(RootNode, repair),
    editor.registerCommand(
      SELECTION_CHANGE_COMMAND,
      () => {
        repair();
        return false;
      },
      COMMAND_PRIORITY_CRITICAL,
    ),
    editor.registerCommand(
      KEY_ARROW_UP_COMMAND,
      () => {
        backwards = true;
        return false;
      },
      COMMAND_PRIORITY_CRITICAL,
    ),
    editor.registerCommand(
      KEY_ARROW_DOWN_COMMAND,
      () => {
        backwards = false;
        return false;
      },
      COMMAND_PRIORITY_CRITICAL,
    ),
    editor.registerCommand(
      KEY_TAB_COMMAND,
      (event) => {
        backwards = event.shiftKey;
        return false;
      },
      COMMAND_PRIORITY_CRITICAL,
    ),
  );
}

function findOutermostHiddenRow(node: LexicalNode): TableRowNode | null {
  let hidden: TableRowNode | null = null;
  for (
    let current: LexicalNode | null = node;
    current !== null;
    current = current.getParent()
  ) {
    if ($isTableRowNode(current) && !$getTableRowProperties(current).visible)
      hidden = current;
  }
  return hidden;
}

function moveOutsideHiddenRow(
  row: TableRowNode,
  selectedNode: LexicalNode,
  backwards: boolean,
): void {
  const table = row.getParentOrThrow() as TableNode;
  const topology = $readTableTopology(table);
  const index = topology.rows.findIndex((candidate) => candidate.is(row));
  let cell = selectedNode;
  while (cell.getParent() !== null && !cell.getParent()!.is(row)) {
    cell = cell.getParent()!;
  }
  const column = topology.placementByKey.get(cell.getKey())!.column;
  const previous = topology.rows
    .slice(0, index)
    .map((_, i) => i)
    .reverse();
  const next = topology.rows.slice(index + 1).map((_, i) => index + i + 1);
  for (const candidateIndex of backwards
    ? [...previous, ...next]
    : [...next, ...previous]) {
    const candidate = topology.rows[candidateIndex]!;
    if (!$getTableRowProperties(candidate).visible) continue;
    const target = topology.map[candidateIndex]?.[column]?.cell;
    if (target === undefined) continue;
    selectVisibleEdge(target, backwards);
    return;
  }
  selectOutsideHiddenTable(table, backwards);
}

/** Resolve a visible endpoint before selecting; selectStart/End descend into hidden rows. */
function selectVisibleEdge(node: LexicalNode, backwards: boolean): boolean {
  if ($isTableRowNode(node) && !$getTableRowProperties(node).visible)
    return false;
  if ($isElementNode(node)) {
    const children = node.getChildren();
    for (const child of backwards ? children.reverse() : children) {
      if (selectVisibleEdge(child, backwards)) return true;
    }
    // A fully hidden table has no selectable rendered content. Its containing
    // cell can still own a legal element boundary without entering that table.
    if ($isTableNode(node) || $isTableRowNode(node)) return false;
    selectElementBoundary(node, backwards ? node.getChildrenSize() : 0);
    return true;
  }
  if ($isTextNode(node)) {
    const offset = backwards ? node.getTextContentSize() : 0;
    node.select(offset, offset);
    return true;
  }
  const parent = node.getParent();
  if (parent === null) return false;
  selectElementBoundary(
    parent,
    node.getIndexWithinParent() + (backwards ? 1 : 0),
  );
  return true;
}

function selectOutsideHiddenTable(
  table: LexicalNode,
  backwards: boolean,
): void {
  const parent = table.getParent();
  if (parent === null) return;
  let boundary = table.getIndexWithinParent() + (backwards ? 0 : 1);
  for (
    let sibling = backwards
      ? table.getPreviousSibling()
      : table.getNextSibling();
    sibling !== null;
    sibling = backwards
      ? sibling.getPreviousSibling()
      : sibling.getNextSibling()
  ) {
    if (selectVisibleEdge(sibling, backwards)) return;
    boundary = sibling.getIndexWithinParent() + (backwards ? 0 : 1);
  }
  selectElementBoundary(parent, boundary);
}

function selectElementBoundary(node: ElementNode, offset: number): void {
  const selection = $createRangeSelection();
  selection.anchor.set(node.getKey(), offset, "element");
  selection.focus.set(node.getKey(), offset, "element");
  $setSelection(selection);
}
