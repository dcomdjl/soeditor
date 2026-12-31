import {
  $getNodeByKey,
  $getSelection,
  $isElementNode,
  $isNodeSelection,
  $isRangeSelection,
  $isRootOrShadowRoot,
  $isTextNode,
  type EditorState,
  type LexicalEditor,
} from "lexical";
import {
  editableBlocksInBlocks,
  equalGridCellPaths,
  findBlockInLayout,
  gridCellPathForBlockKey,
  gridCellPathForSourceKey,
  gridCornerCells,
  resolveGridRangeNormalization,
} from "@soeditor/render-kernel";
import type { BlockLayout } from "@soeditor/render-kernel";

import type {
  BlockOffsetPoint,
  VisualSelection,
  VisualSelectionSegment,
  LexicalSelectionPointValue,
  ResolvedInputSelectionPoints,
  SelectionTypingAttributes,
  BlockGridSelectionView,
  BlockGridControlsFocusView,
} from "./selection-types.js";
import { readSelectionOffsets, isLexicalEditor } from "./selection-reader.js";
import { resolvePoint, isNodeOrDescendantOf } from "./visual-point-resolver.js";

/**
 * Selected structural grid cells for a non-Range custom Lexical selection.
 * The selection itself remains the sole truth; Canvas only derives paint keys.
 */
export function readBlockGridSelectionView(
  source: LexicalEditor | EditorState,
  blocks: readonly BlockLayout[],
): BlockGridSelectionView | null {
  const editorState = isLexicalEditor(source)
    ? source.getEditorState()
    : source;
  return editorState.read(() => {
    const selection = $getSelection();
    if (
      selection === null ||
      $isRangeSelection(selection) ||
      $isNodeSelection(selection)
    ) {
      return null;
    }
    const points = selection.getStartEndPoints();
    if (points === null) {
      return null;
    }
    const anchorPath = gridCellPathForSourceKey({ blocks }, points[0].key);
    const focusPath = gridCellPathForSourceKey({ blocks }, points[1].key);
    const anchorScope = anchorPath.at(-1);
    const focusScope = focusPath.at(-1);
    if (
      anchorScope === undefined ||
      focusScope === undefined ||
      anchorScope.gridBlock.key !== focusScope.gridBlock.key
    ) {
      return null;
    }
    const selectedKeys = new Set(
      selection.getNodes().map((node) => node.getKey()),
    );
    selectedKeys.add(points[0].key);
    selectedKeys.add(points[1].key);
    const cellKeys = anchorScope.grid.cells
      .filter((cell) => selectedKeys.has(cell.source.key))
      .map((cell) => cell.source.key);
    return cellKeys.length === 0
      ? null
      : Object.freeze({
          gridKey: anchorScope.gridBlock.key,
          cellKeys: Object.freeze(cellKeys),
        });
  });
}

/**
 * Resolve the innermost controls-enabled grid containing the canonical focus.
 * This view is disposable Canvas presentation state; Lexical selection remains
 * the sole selection truth for RangeSelection and product custom selections.
 */
export function readBlockGridControlsFocusView(
  source: LexicalEditor | EditorState,
  blocks: readonly BlockLayout[],
): BlockGridControlsFocusView | null {
  const editorState = isLexicalEditor(source)
    ? source.getEditorState()
    : source;
  const visualSelection = readSelectionOffsets(editorState, blocks);
  return editorState.read(() => {
    const selection = $getSelection();
    if (selection === null || $isNodeSelection(selection)) {
      return null;
    }
    const path = $isRangeSelection(selection)
      ? visualSelection === null
        ? Object.freeze([])
        : gridCellPathForBlockKey({ blocks }, visualSelection.focus.blockKey)
      : (() => {
          const points = selection.getStartEndPoints();
          return points === null
            ? Object.freeze([])
            : gridCellPathForSourceKey({ blocks }, points[1].key);
        })();
    const address = [...path]
      .reverse()
      .find((candidate) => candidate.grid.controls !== undefined);
    if (address?.grid.controls === undefined) {
      return null;
    }
    const sourceCell = address.cell.source;
    return Object.freeze({
      gridKey: address.gridBlock.key,
      cellKey: sourceCell.key,
      row: sourceCell.row,
      column: sourceCell.column,
      rowSpan: sourceCell.rowSpan ?? 1,
      columnSpan: sourceCell.columnSpan ?? 1,
    });
  });
}

/** Read-only presentation caret stops may paint/navigate but never mutate Lexical. */
export function visualSelectionHasPresentationCaret(
  selection: VisualSelection,
): boolean {
  return (
    selection.anchor.presentationCaret !== undefined ||
    selection.focus.presentationCaret !== undefined
  );
}

/** Generic mutations may only replace content inside one exact grid-cell path. */
export function selectionHasSingleGridCellPath(
  blocks: readonly BlockLayout[],
  selection: VisualSelection,
): boolean {
  return equalGridCellPaths(
    gridCellPathForBlockKey({ blocks }, selection.anchor.blockKey),
    gridCellPathForBlockKey({ blocks }, selection.focus.blockKey),
  );
}

/**
 * Whether a visual selection may run generic Lexical RangeSelection mutations
 * (delete, text insertion, paste). Collapsed carets and unnormalized ranges
 * that partially enter/leave a grid stay fail-closed; non-collapsed ranges
 * whose endpoints sit on the whole-grid corner element boundaries installed by
 * grid normalization (such as Lead..C22e:1 or C00e:0..Tail) delegate directly
 * to Lexical like DOM.
 */
export function selectionAllowsGridRangeMutation(
  source: LexicalEditor | EditorState,
  blocks: readonly BlockLayout[],
  selection: VisualSelection,
): boolean {
  if (selectionHasSingleGridCellPath(blocks, selection)) {
    return true;
  }
  if (selection.collapsed) {
    return false;
  }
  const editorState = isLexicalEditor(source)
    ? source.getEditorState()
    : source;
  return editorState.read(() => {
    const live = $getSelection();
    if (!$isRangeSelection(live) || live.isCollapsed()) {
      return false;
    }
    const anchorScopes = gridCellPathForBlockKey(
      { blocks },
      selection.anchor.blockKey,
    )
      .filter((address) => address.grid.selectionCommand !== undefined)
      .map((address) => ({
        gridKey: address.gridBlock.key,
        cellKey: address.cell.source.key,
      }));
    const focusScopes = gridCellPathForBlockKey(
      { blocks },
      selection.focus.blockKey,
    )
      .filter((address) => address.grid.selectionCommand !== undefined)
      .map((address) => ({
        gridKey: address.gridBlock.key,
        cellKey: address.cell.source.key,
      }));
    const outcome = resolveGridRangeNormalization(anchorScopes, focusScopes);
    if (
      outcome.kind !== "cover-focus-grid" &&
      outcome.kind !== "cover-anchor-grid"
    ) {
      return false;
    }
    const grid = findBlockInLayout({ blocks }, outcome.gridKey)?.grid;
    const corners =
      grid === undefined
        ? null
        : gridCornerCells(grid.cells.map((cell) => cell.source));
    if (corners === null) {
      return false;
    }
    const backward = live.isBackward();
    const point =
      outcome.kind === "cover-focus-grid" ? live.focus : live.anchor;
    const expectedCellKey =
      outcome.kind === "cover-focus-grid"
        ? backward
          ? corners.firstCellKey
          : corners.lastCellKey
        : backward
          ? corners.lastCellKey
          : corners.firstCellKey;
    const expectedEdge: "start" | "end" =
      outcome.kind === "cover-focus-grid"
        ? backward
          ? "start"
          : "end"
        : backward
          ? "end"
          : "start";
    if (point.type !== "element" || point.key !== expectedCellKey) {
      return false;
    }
    const cell = $getNodeByKey(expectedCellKey);
    if (!$isElementNode(cell)) {
      return false;
    }
    return (
      point.offset === (expectedEdge === "start" ? 0 : cell.getChildrenSize())
    );
  });
}

/**
 * Canonicalize an accepted-frame visual RangeSelection for a standard Lexical
 * input command. Root structural slots remain structural (root end, before an
 * atom, or before a block-container such as ListNode); only a direct editable
 * root block is mapped into a text host. Non-root element boundaries resolve
 * downstream without losing the RangeSelection format/style owned by callers.
 */
export function resolveInputSelectionPoints(
  blocks: readonly BlockLayout[],
  visual: VisualSelection,
  anchor: LexicalSelectionPointValue,
  focus: LexicalSelectionPointValue,
): ResolvedInputSelectionPoints | null {
  if (visualSelectionHasPresentationCaret(visual)) {
    return null;
  }
  const editableBlocks = editableBlocksInBlocks(blocks);
  const resolvedAnchor = resolveInputPoint(
    editableBlocks,
    visual.anchor,
    anchor,
  );
  const resolvedFocus = resolveInputPoint(editableBlocks, visual.focus, focus);
  return resolvedAnchor === null || resolvedFocus === null
    ? null
    : { anchor: resolvedAnchor, focus: resolvedFocus };
}

/** Resolve active-edge typing attributes from the same canonical source point. */
export function readTypingAttributesForPoint(
  point: LexicalSelectionPointValue,
  affinity: "upstream" | "downstream" = "upstream",
): SelectionTypingAttributes | null {
  const node = $getNodeByKey(point.key);
  if ($isTextNode(node)) {
    return { format: node.getFormat(), style: node.getStyle() };
  }
  if (!$isElementNode(node)) {
    return null;
  }
  const offset = Math.max(0, Math.min(point.offset, node.getChildrenSize()));
  const downstream = node.getChildAtIndex(offset);
  const upstream = offset > 0 ? node.getChildAtIndex(offset - 1) : null;
  const preferred =
    affinity === "downstream"
      ? firstTextDescendant(downstream)
      : lastTextDescendant(upstream);
  const fallback =
    affinity === "downstream"
      ? lastTextDescendant(upstream)
      : firstTextDescendant(downstream);
  const text = preferred ?? fallback;
  return text === null
    ? null
    : { format: text.getFormat(), style: text.getStyle() };
}

/**
 * Resolve a visual caret/selection geometry from formal layout + visual selection.
 * Shared by paint so selection and caret use the same block offsets.
 */
export function resolveVisualGeometry(
  blocks: readonly BlockLayout[],
  selection: VisualSelection | null,
): {
  readonly selection: {
    readonly segments: readonly VisualSelectionSegment[];
  } | null;
  readonly caretBlockKey: string | null;
  readonly caretOffset: number | null;
} {
  const editableBlocks = editableBlocksInBlocks(blocks);
  if (selection === null) {
    return { selection: null, caretBlockKey: null, caretOffset: null };
  }
  if (selection.collapsed) {
    return {
      selection: null,
      caretBlockKey: selection.focus.blockKey,
      caretOffset: selection.focus.offset,
    };
  }

  const segments = rangeSegments(
    editableBlocks,
    selection.anchor,
    selection.focus,
  );
  return {
    selection: { segments },
    caretBlockKey: null,
    caretOffset: null,
  };
}

function rangeSegments(
  blocks: readonly BlockLayout[],
  anchor: BlockOffsetPoint,
  focus: BlockOffsetPoint,
): readonly VisualSelectionSegment[] {
  const anchorIndex = blocks.findIndex((b) => b.key === anchor.blockKey);
  const focusIndex = blocks.findIndex((b) => b.key === focus.blockKey);
  if (anchorIndex === -1 || focusIndex === -1) {
    return [];
  }

  let startBlock = anchorIndex;
  let startOffset = anchor.offset;
  let endBlock = focusIndex;
  let endOffset = focus.offset;
  if (
    startBlock > endBlock ||
    (startBlock === endBlock && startOffset > endOffset)
  ) {
    startBlock = focusIndex;
    startOffset = focus.offset;
    endBlock = anchorIndex;
    endOffset = anchor.offset;
  }

  const segments: VisualSelectionSegment[] = [];
  for (let i = startBlock; i <= endBlock; i += 1) {
    const block = blocks[i]!;
    const start = i === startBlock ? startOffset : 0;
    const end = i === endBlock ? endOffset : block.text.length;
    const includesBlockBreak = i < endBlock;
    // Crossing a block boundary selects structural content even when the
    // block itself has no text. Preserve that fact for Canvas paint.
    if (start < end || includesBlockBreak) {
      segments.push({
        blockKey: block.key,
        start,
        end,
        includesBlockBreak,
      });
    }
  }
  return Object.freeze(segments);
}

function resolveInputPoint(
  blocks: readonly BlockLayout[],
  visual: BlockOffsetPoint,
  lexical: LexicalSelectionPointValue,
): LexicalSelectionPointValue | null {
  if (lexical.type === "text") {
    return lexical;
  }
  const element = $getNodeByKey(lexical.key);
  if (!$isElementNode(element)) {
    return null;
  }
  // The same zero offset can be content or a parent insertion point. Its
  // accepted context edge must never promote surrounding input into a child.
  if (visual.formattingContext?.edge !== undefined) return lexical;
  if ($isRootOrShadowRoot(element)) {
    const childOffset = Math.max(
      0,
      Math.min(lexical.offset, element.getChildrenSize()),
    );
    const next = element.getChildAtIndex(childOffset);
    if (next === null) {
      return lexical;
    }
    const directBlock = blocks.find((block) => block.key === next.getKey());
    if (
      directBlock === undefined ||
      directBlock.type === "atom" ||
      directBlock.type === "unsupported" ||
      directBlock.atomRuns?.some(
        (atom) =>
          atom.key === next.getKey() &&
          atom.start === 0 &&
          atom.end === directBlock.text.length,
      ) === true
    ) {
      return lexical;
    }
    const resolved = resolvePoint(directBlock, 0, "downstream");
    return resolved ?? lexical;
  }

  const block = blocks.find((candidate) => candidate.key === visual.blockKey);
  if (block === undefined) {
    return null;
  }
  const resolved = resolvePoint(
    block,
    visual.offset,
    "downstream",
    visual.formattingContext,
  );
  if (resolved === null) {
    return lexical;
  }
  const resolvedNode = $getNodeByKey(resolved.key);
  if (resolvedNode === null) {
    return null;
  }
  if (!isNodeOrDescendantOf(resolvedNode, element)) {
    return lexical;
  }
  return resolved;
}

function firstTextDescendant(node: ReturnType<typeof $getNodeByKey>):
  | (ReturnType<typeof $getNodeByKey> & {
      getFormat(): number;
      getStyle(): string;
    })
  | null {
  if ($isTextNode(node)) {
    return node;
  }
  if (!$isElementNode(node)) {
    return null;
  }
  for (const child of node.getChildren()) {
    const text = firstTextDescendant(child);
    if (text !== null) {
      return text;
    }
  }
  return null;
}

function lastTextDescendant(node: ReturnType<typeof $getNodeByKey>):
  | (ReturnType<typeof $getNodeByKey> & {
      getFormat(): number;
      getStyle(): string;
    })
  | null {
  if ($isTextNode(node)) {
    return node;
  }
  if (!$isElementNode(node)) {
    return null;
  }
  const children = node.getChildren();
  for (let index = children.length - 1; index >= 0; index -= 1) {
    const text = lastTextDescendant(children[index]!);
    if (text !== null) {
      return text;
    }
  }
  return null;
}
