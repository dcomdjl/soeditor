import {
  $createRangeSelection,
  $getNodeByKey,
  $getSelection,
  $isElementNode,
  $isNodeSelection,
  $isRangeSelection,
  $isRootOrShadowRoot,
  $isTextNode,
  $setSelection,
  IS_APPLE,
  type ElementNode,
  type LexicalCommand,
  type LexicalEditor,
  type LexicalNode,
  type PointType,
} from "lexical";
import {
  adjacentGridCell,
  adjustGridSelectionFocus,
  editableBlocksInLayout,
  findBlockInLayout,
  gridCellPathForBlockKey,
  gridCellPathForSourceKey,
  gridCornerCells,
  resolveGridRangeNormalization,
  resolvePointerExtensionBase,
  type BlockGridLayout,
  type BlockLayout,
  type CanvasBlockGridSelectionPayload,
  type CanvasInlineCaretStop,
  type CanvasNodeBoundaryAnchor,
  type DocumentLayout,
  type GridSelectionCell,
  type GridSelectionDirection,
  type GridSelectionScope,
  type LayoutHit,
  type ParagraphFormattingContextAddress,
} from "@soeditor/render-kernel";

import type { AcceptedCanvasFrame } from "../frame.js";
import type {
  CanvasArrowDirection,
  VisualNavigationResult,
} from "./navigation.js";
import { readSelectionOffsets } from "./selection-reader.js";
import type {
  BlockOffsetPoint,
  LexicalSelectionPointValue,
  VisualSelection,
} from "./selection-types.js";
import { readTypingAttributesForPoint } from "./selection-views.js";
import { $resolveBlockOffsetEndpoint } from "./selection-writer.js";
import {
  pointSignature,
  visualSelectionHints,
} from "./visual-selection-hint.js";

/**
 * Canvas counterpart of the official Lexical TableObserver selection rules.
 *
 * DOM gets these from `@lexical/table` (native selection plus
 * `$fixRangeSelectionForSelectedTable` and `$handleArrowKey`). Canvas has no
 * table DOM, so it applies the shared render-kernel grid rules over accepted
 * layout and writes the result through Lexical: plain ranges stay
 * RangeSelections and multi-cell results use the grid's own selection command
 * (the product installs the official TableSelection).
 */

type GridDispatch = <TPayload>(
  command: LexicalCommand<TPayload>,
  payload: TPayload,
  updateTag?: string,
) => boolean;

interface SelectableGrid {
  readonly gridKey: string;
  readonly grid: BlockGridLayout & {
    readonly selectionCommand: NonNullable<BlockGridLayout["selectionCommand"]>;
  };
  readonly cells: readonly GridSelectionCell[];
}

function selectableGrid(
  layout: Pick<DocumentLayout, "blocks">,
  gridKey: string,
): SelectableGrid | null {
  const grid = findBlockInLayout(layout, gridKey)?.grid;
  if (grid?.selectionCommand === undefined) return null;
  return {
    gridKey,
    grid: grid as SelectableGrid["grid"],
    cells: grid.cells.map((cell) => cell.source),
  };
}

/** Selectable grid cells enclosing a Lexical node, outermost first. */
function $gridScopesForNode(
  layout: Pick<DocumentLayout, "blocks">,
  node: LexicalNode,
): readonly GridSelectionScope[] {
  for (
    let current: LexicalNode | null = node;
    current !== null;
    current = current.getParent()
  ) {
    const key = current.getKey();
    const path = gridCellPathForSourceKey(layout, key);
    if (path.at(-1)?.cell.source.key === key) {
      return path
        .filter((address) => address.grid.selectionCommand !== undefined)
        .map((address) => ({
          gridKey: address.gridBlock.key,
          cellKey: address.cell.source.key,
        }));
    }
  }
  return [];
}

function isSelectableGridNode(
  layout: Pick<DocumentLayout, "blocks">,
  node: LexicalNode | null,
): node is ElementNode {
  return $isElementNode(node) && selectableGrid(layout, node.getKey()) !== null;
}

function $nearestSelectableGrid(
  layout: Pick<DocumentLayout, "blocks">,
  node: LexicalNode,
): ElementNode | null {
  for (
    let current: LexicalNode | null = node;
    current !== null;
    current = current.getParent()
  ) {
    if (isSelectableGridNode(layout, current)) return current;
  }
  return null;
}

function $setElementPoint(
  point: PointType,
  key: string,
  edge: "start" | "end",
) {
  const node = $getNodeByKey(key);
  if (!$isElementNode(node)) return false;
  point.set(key, edge === "start" ? 0 : node.getChildrenSize(), "element");
  return true;
}

/**
 * `$fixRangeSelectionForSelectedTable` for the current RangeSelection: a
 * range across cells of one grid becomes a grid selection; a range entering
 * or leaving a grid covers that whole grid.
 */
export function normalizeCanvasGridRangeSelection(
  editor: LexicalEditor,
  layout: Pick<DocumentLayout, "blocks">,
  dispatch: GridDispatch,
  updateTag?: string,
): void {
  const decision = editor.read("latest", () => {
    const selection = $getSelection();
    if (!$isRangeSelection(selection)) return null;
    return {
      outcome: resolveGridRangeNormalization(
        $gridScopesForNode(layout, selection.anchor.getNode()),
        $gridScopesForNode(layout, selection.focus.getNode()),
      ),
      backward: selection.isBackward(),
    };
  });
  if (decision === null || decision.outcome.kind === "none") return;
  const { outcome, backward } = decision;
  const target = selectableGrid(layout, outcome.gridKey);
  if (target === null) return;
  if (outcome.kind === "grid-selection") {
    dispatch(
      target.grid.selectionCommand,
      Object.freeze({
        gridKey: outcome.gridKey,
        anchorCellKey: outcome.anchorCellKey,
        focusCellKey: outcome.focusCellKey,
      }),
      updateTag,
    );
    return;
  }
  const corners = gridCornerCells(target.cells);
  if (corners === null) return;
  editor.update(
    () => {
      const selection = $getSelection();
      if (!$isRangeSelection(selection)) return;
      const next = selection.clone();
      if (outcome.kind === "cover-focus-grid") {
        $setElementPoint(
          next.focus,
          backward ? corners.firstCellKey : corners.lastCellKey,
          backward ? "start" : "end",
        );
      } else {
        $setElementPoint(
          next.anchor,
          backward ? corners.lastCellKey : corners.firstCellKey,
          backward ? "end" : "start",
        );
      }
      $setSelection(next);
    },
    { discrete: true, ...(updateTag === undefined ? {} : { tag: updateTag }) },
  );
}

export interface NormalizedRangeSelectionOptions {
  readonly anchorAffinity?: "upstream" | "downstream";
  readonly focusAffinity?: "upstream" | "downstream";
  readonly anchorBoundary?: CanvasNodeBoundaryAnchor;
  readonly focusBoundary?: CanvasNodeBoundaryAnchor;
  readonly updateTag?: string;
  readonly anchorInlineCaret?: CanvasInlineCaretStop;
  readonly focusInlineCaret?: CanvasInlineCaretStop;
  readonly anchorInlineOwnerPointerAction?: CanvasInlineCaretStop["action"];
  readonly focusInlineOwnerPointerAction?: CanvasInlineCaretStop["action"];
  readonly anchorFormattingContext?: ParagraphFormattingContextAddress;
  readonly focusFormattingContext?: ParagraphFormattingContextAddress;
}

export type NormalizedRangeSelectionOutcome =
  "range" | "grid" | "unchanged" | "failed";

function sameSelectionPoint(
  left: Pick<PointType, "key" | "offset" | "type">,
  right: LexicalSelectionPointValue,
): boolean {
  return (
    left.key === right.key &&
    left.offset === right.offset &&
    left.type === right.type
  );
}

function sameVisualPoint(
  left: BlockOffsetPoint,
  right: BlockOffsetPoint,
): boolean {
  return (
    left.blockKey === right.blockKey &&
    left.offset === right.offset &&
    left.formattingContext?.key === right.formattingContext?.key &&
    left.formattingContext?.edge === right.formattingContext?.edge &&
    left.presentationCaret?.ownerKey === right.presentationCaret?.ownerKey &&
    left.presentationCaret?.action === right.presentationCaret?.action &&
    left.presentationCaret?.localOffset === right.presentationCaret?.localOffset
  );
}

/**
 * Resolve and commit a pointer-drag range selection in a single atomic update,
 * applying the same grid normalization rules as DOM `@lexical/table`
 * (`$fixRangeSelectionForSelectedTable`).
 */
export function setNormalizedRangeSelectionFromBlockOffsets(
  editor: LexicalEditor,
  layout: Pick<DocumentLayout, "blocks">,
  anchorBlock: BlockLayout,
  anchorOffset: number,
  focusBlock: BlockLayout,
  focusOffset: number,
  dispatch: GridDispatch,
  options: NormalizedRangeSelectionOptions = {},
): NormalizedRangeSelectionOutcome {
  type Plan =
    | { readonly kind: "failed" }
    | { readonly kind: "unchanged" }
    | {
        readonly kind: "grid";
        readonly command: LexicalCommand<CanvasBlockGridSelectionPayload>;
        readonly payload: CanvasBlockGridSelectionPayload;
      }
    | {
        readonly kind: "range";
        readonly anchorPoint: LexicalSelectionPointValue;
        readonly focusPoint: LexicalSelectionPointValue;
        readonly visual: VisualSelection | null;
      };

  const editorState = editor.getEditorState();
  const plan = editor.read(editorState, (): Plan => {
    const anchor = $resolveBlockOffsetEndpoint(
      anchorBlock,
      anchorOffset,
      options.anchorAffinity ?? "upstream",
      options.anchorBoundary,
      options.anchorInlineCaret,
      options.anchorInlineOwnerPointerAction,
      options.anchorFormattingContext,
    );
    const focus = $resolveBlockOffsetEndpoint(
      focusBlock,
      focusOffset,
      options.focusAffinity ?? "upstream",
      options.focusBoundary,
      options.focusInlineCaret,
      options.focusInlineOwnerPointerAction,
      options.focusFormattingContext,
    );
    if (anchor === null || focus === null) return { kind: "failed" };
    const anchorNode = $getNodeByKey(anchor.point.key);
    const focusNode = $getNodeByKey(focus.point.key);
    if (anchorNode === null || focusNode === null) return { kind: "failed" };

    const outcome = resolveGridRangeNormalization(
      $gridScopesForNode(layout, anchorNode),
      $gridScopesForNode(layout, focusNode),
    );
    if (outcome.kind === "grid-selection") {
      const target = selectableGrid(layout, outcome.gridKey);
      if (target === null) return { kind: "failed" };
      return {
        kind: "grid",
        command: target.grid.selectionCommand,
        payload: Object.freeze({
          gridKey: outcome.gridKey,
          anchorCellKey: outcome.anchorCellKey,
          focusCellKey: outcome.focusCellKey,
        }),
      };
    }

    let anchorPoint: LexicalSelectionPointValue = anchor.point;
    let focusPoint: LexicalSelectionPointValue = focus.point;
    let installVisualHint = true;

    if (
      outcome.kind === "cover-focus-grid" ||
      outcome.kind === "cover-anchor-grid"
    ) {
      const target = selectableGrid(layout, outcome.gridKey);
      const corners = target === null ? null : gridCornerCells(target.cells);
      if (corners !== null) {
        const probe = $createRangeSelection();
        probe.anchor.set(
          anchor.point.key,
          anchor.point.offset,
          anchor.point.type,
        );
        probe.focus.set(focus.point.key, focus.point.offset, focus.point.type);
        const backward = probe.isBackward();
        const coverCellKey =
          outcome.kind === "cover-focus-grid"
            ? backward
              ? corners.firstCellKey
              : corners.lastCellKey
            : backward
              ? corners.lastCellKey
              : corners.firstCellKey;
        const coverEdge: "start" | "end" =
          outcome.kind === "cover-focus-grid"
            ? backward
              ? "start"
              : "end"
            : backward
              ? "end"
              : "start";
        const coverCell = $getNodeByKey(coverCellKey);
        if ($isElementNode(coverCell)) {
          const coverPoint: LexicalSelectionPointValue = {
            key: coverCellKey,
            offset: coverEdge === "start" ? 0 : coverCell.getChildrenSize(),
            type: "element",
          };
          if (outcome.kind === "cover-focus-grid") {
            focusPoint = coverPoint;
          } else {
            anchorPoint = coverPoint;
          }
          installVisualHint = false;
        }
      }
    }

    const current = $getSelection();
    const collapsed = sameSelectionPoint(anchorPoint, focusPoint);
    const nextVisual: VisualSelection | null = installVisualHint
      ? {
          anchor: anchor.visual,
          focus: focus.visual,
          collapsed,
        }
      : null;

    if (
      $isRangeSelection(current) &&
      sameSelectionPoint(current.anchor, anchorPoint) &&
      sameSelectionPoint(current.focus, focusPoint)
    ) {
      if (nextVisual === null) {
        return { kind: "unchanged" };
      }
      const existingHint = visualSelectionHints.get(editorState);
      if (
        existingHint !== undefined &&
        existingHint.anchorBlock === anchorBlock &&
        existingHint.focusBlock === focusBlock &&
        sameVisualPoint(existingHint.visual.anchor, nextVisual.anchor) &&
        sameVisualPoint(existingHint.visual.focus, nextVisual.focus)
      ) {
        return { kind: "unchanged" };
      }
    }

    return {
      kind: "range",
      anchorPoint,
      focusPoint,
      visual: nextVisual,
    };
  });

  if (plan.kind === "failed" || plan.kind === "unchanged") {
    return plan.kind;
  }
  if (plan.kind === "grid") {
    return dispatch(plan.command, plan.payload, options.updateTag)
      ? "grid"
      : "failed";
  }

  let applied = false;
  const installVisualHint = (): void => {
    if (!applied || plan.visual === null) return;
    const visual = plan.visual;
    const committed = editor.getEditorState();
    editor.read(committed, () => {
      const selection = $getSelection();
      if (!$isRangeSelection(selection)) return;
      visualSelectionHints.set(committed, {
        anchor: pointSignature(selection.anchor),
        focus: pointSignature(selection.focus),
        anchorBlock,
        focusBlock,
        visual,
      });
    });
  };
  editor.update(
    () => {
      const selection = $createRangeSelection();
      selection.anchor.set(
        plan.anchorPoint.key,
        plan.anchorPoint.offset,
        plan.anchorPoint.type,
      );
      selection.focus.set(
        plan.focusPoint.key,
        plan.focusPoint.offset,
        plan.focusPoint.type,
      );
      const attributes = readTypingAttributesForPoint(
        plan.focusPoint,
        "upstream",
      );
      if (attributes !== null) {
        selection.setFormat(attributes.format);
        selection.setStyle(attributes.style);
      }
      $setSelection(selection);
      applied = true;
    },
    {
      discrete: true,
      onUpdate: installVisualHint,
      ...(options.updateTag === undefined ? {} : { tag: options.updateTag }),
    },
  );
  return applied ? "range" : "failed";
}

/** Document-order number for one visual point over editable leaf blocks. */
function flowPosition(
  layout: Pick<DocumentLayout, "blocks">,
  point: Pick<BlockOffsetPoint, "blockKey" | "offset">,
): number | null {
  let base = 0;
  for (const block of editableBlocksInLayout(layout)) {
    if (block.key === point.blockKey) return base + point.offset;
    base += block.text.length + 1;
  }
  return null;
}

/**
 * Shift+click: extend the current RangeSelection to a pointer hit, keeping the
 * platform's base endpoint (macOS keeps the end farther from the click), then
 * apply the grid rules. Any other selection (TableSelection, NodeSelection)
 * has no native range to extend, so the click places a caret like DOM.
 */
export function extendCanvasSelectionToPointerHit(
  editor: LexicalEditor,
  frame: AcceptedCanvasFrame,
  hit: LayoutHit,
  dispatch: GridDispatch,
  updateTag?: string,
): boolean {
  const layout = frame.formalLayout;
  const visual = readSelectionOffsets(frame.editorState, layout.blocks);
  if (
    visual === null ||
    visual.anchor.presentationCaret !== undefined ||
    visual.focus.presentationCaret !== undefined ||
    !editor.read(frame.editorState, () => $isRangeSelection($getSelection()))
  ) {
    return false;
  }
  const anchor = flowPosition(layout, visual.anchor);
  const focus = flowPosition(layout, visual.focus);
  const target = flowPosition(layout, {
    blockKey: hit.block.key,
    offset: hit.offset,
  });
  if (anchor === null || focus === null || target === null) return false;
  const base = resolvePointerExtensionBase({
    anchor,
    focus,
    target,
    behavior: IS_APPLE ? "mac" : "directional",
  });
  let applied = false;
  editor.update(
    () => {
      const selection = $getSelection();
      if (!$isRangeSelection(selection)) return;
      const endpoint = $resolveBlockOffsetEndpoint(
        hit.block,
        hit.offset,
        hit.affinity,
        hit.boundary,
        hit.inlineCaret,
        hit.inlineOwnerPointerAction,
        hit.formattingContext,
      );
      if (endpoint === null) return;
      const kept = base === "anchor" ? selection.anchor : selection.focus;
      const next = $createRangeSelection();
      next.anchor.set(kept.key, kept.offset, kept.type);
      next.focus.set(
        endpoint.point.key,
        endpoint.point.offset,
        endpoint.point.type,
      );
      next.setFormat(selection.format);
      next.setStyle(selection.style);
      $setSelection(next);
      applied = true;
    },
    { discrete: true, ...(updateTag === undefined ? {} : { tag: updateTag }) },
  );
  if (!applied) return false;
  normalizeCanvasGridRangeSelection(editor, layout, dispatch, updateTag);
  return true;
}

function gridDirection(
  direction: CanvasArrowDirection,
): GridSelectionDirection {
  return direction === "left"
    ? "backward"
    : direction === "right"
      ? "forward"
      : direction;
}

/** `$getBlockParentIfFirstNode` from `@lexical/table`. */
function $blockParentIfFirstNode(node: LexicalNode): ElementNode | null {
  for (
    let previous: LexicalNode = node, current: LexicalNode | null = node;
    current !== null;
    previous = current, current = current.getParent()
  ) {
    if ($isElementNode(current)) {
      if (current !== previous && current.getFirstChild() !== previous) {
        return null;
      }
      if (!current.isInline()) return current;
    }
  }
  return null;
}

export interface CanvasGridArrowInput {
  readonly editor: LexicalEditor;
  readonly layout: Pick<DocumentLayout, "blocks">;
  readonly direction: CanvasArrowDirection;
  readonly shiftKey: boolean;
  readonly dispatch: GridDispatch;
  /** Extend-navigation target for the current selection (null at an edge). */
  readonly navigate: () => VisualNavigationResult | null;
}

/**
 * `$handleArrowKey` from `@lexical/table`, over accepted grid layout. Returns
 * true when the grid rules consumed the key; otherwise the regular visual
 * navigation runs (and Shift+Arrow results are then normalized).
 */
export function applyCanvasGridArrow(input: CanvasGridArrowInput): boolean {
  const { editor, layout, direction, shiftKey, dispatch } = input;
  type Plan =
    | { readonly kind: "pass" }
    | { readonly kind: "consume" }
    | ({ readonly kind: "grid"; readonly grid: SelectableGrid } & Readonly<{
        anchorCellKey: string;
        focusCellKey: string;
      }>)
    | { readonly kind: "select-end"; readonly cellKey: string }
    | {
        readonly kind: "range-focus";
        readonly focus: readonly [string, number, "text" | "element"];
      }
    | {
        readonly kind: "in-cell";
        readonly grid: SelectableGrid;
        readonly cellKey: string;
        readonly collapsed: boolean;
      };
  const plan = editor.read("latest", (): Plan => {
    const selection = $getSelection();
    if (selection === null || $isNodeSelection(selection)) {
      return { kind: "pass" };
    }
    if (!$isRangeSelection(selection)) {
      const points = selection.getStartEndPoints();
      const anchorAddress =
        points === null
          ? null
          : gridCellPathForSourceKey(layout, points[0].key).at(-1);
      const focusAddress =
        points === null
          ? null
          : gridCellPathForSourceKey(layout, points[1].key).at(-1);
      if (
        anchorAddress == null ||
        focusAddress == null ||
        anchorAddress.gridBlock.key !== focusAddress.gridBlock.key
      ) {
        return { kind: "pass" };
      }
      const grid = selectableGrid(layout, anchorAddress.gridBlock.key);
      if (grid === null) return { kind: "pass" };
      if (!shiftKey) {
        return { kind: "select-end", cellKey: focusAddress.cell.source.key };
      }
      const next = adjustGridSelectionFocus(
        grid.cells,
        anchorAddress.cell.source.key,
        focusAddress.cell.source.key,
        gridDirection(direction),
      );
      return next === null
        ? { kind: "consume" }
        : { kind: "grid", grid, ...next };
    }
    if (!shiftKey) return { kind: "pass" };
    const focusNode = selection.focus.getNode();
    const focusScope = $gridScopesForNode(layout, focusNode).at(-1);
    const anchorScopes = $gridScopesForNode(layout, selection.anchor.getNode());
    if (
      focusScope !== undefined &&
      anchorScopes.some((scope) => scope.gridKey === focusScope.gridKey)
    ) {
      const grid = selectableGrid(layout, focusScope.gridKey);
      return grid === null
        ? { kind: "pass" }
        : {
            kind: "in-cell",
            grid,
            cellKey: focusScope.cellKey,
            collapsed: selection.isCollapsed(),
          };
    }
    // The selection is not inside the grid next to it.
    if (direction === "left") {
      if (selection.focus.offset > 0) return { kind: "pass" };
      const parent = $blockParentIfFirstNode(focusNode);
      const sibling = parent?.getPreviousSibling() ?? null;
      if (!isSelectableGridNode(layout, sibling)) return { kind: "pass" };
      return {
        kind: "range-focus",
        focus: [
          sibling.getParentOrThrow().getKey(),
          sibling.getIndexWithinParent(),
          "element",
        ],
      };
    }
    if (direction !== "up" && direction !== "down") return { kind: "pass" };
    const up = direction === "up";
    const unselect =
      !selection.isCollapsed() &&
      ((up && !selection.isBackward()) || (!up && selection.isBackward()));
    if (unselect) {
      const table = $nearestSelectableGrid(layout, focusNode);
      const sibling =
        table === null
          ? null
          : up
            ? table.getPreviousSibling()
            : table.getNextSibling();
      if (sibling === null) return { kind: "pass" };
      let target: LexicalNode = sibling;
      let offset = 0;
      if (up && $isElementNode(sibling)) {
        target = sibling.getLastChild() ?? sibling;
        offset = $isTextNode(target) ? target.getTextContentSize() : 0;
      }
      if (
        !up &&
        $isElementNode(target) &&
        $isTextNode(target.getFirstChild())
      ) {
        // DOM reads an element start back as its first text point.
        target = target.getFirstChild()!;
      }
      return {
        kind: "range-focus",
        focus: [
          target.getKey(),
          offset,
          $isTextNode(target) ? "text" : "element",
        ],
      };
    }
    if ($isRootOrShadowRoot(focusNode)) {
      const nodes = selection.getNodes();
      const node = up ? nodes.at(-1) : nodes[0];
      const scope =
        node === undefined
          ? undefined
          : $gridScopesForNode(layout, node).at(-1);
      const grid =
        scope === undefined ? null : selectableGrid(layout, scope.gridKey);
      const corners = grid === null ? null : gridCornerCells(grid.cells);
      return grid === null || corners === null
        ? { kind: "pass" }
        : {
            kind: "grid",
            grid,
            anchorCellKey: corners.firstCellKey,
            focusCellKey: corners.lastCellKey,
          };
    }
    let block: LexicalNode | null = focusNode;
    while (block !== null && !($isElementNode(block) && !block.isInline())) {
      block = block.getParent();
    }
    if (block === null) return { kind: "pass" };
    const cellScope = $gridScopesForNode(layout, block).at(-1);
    if (cellScope?.cellKey === block.getKey()) {
      block = $getNodeByKey(cellScope.gridKey);
      if (block === null) return { kind: "pass" };
    }
    const sibling = up ? block.getPreviousSibling() : block.getNextSibling();
    const grid =
      sibling === null ? null : selectableGrid(layout, sibling.getKey());
    const corners = grid === null ? null : gridCornerCells(grid.cells);
    if (corners === null) return { kind: "pass" };
    const cellKey = up ? corners.firstCellKey : corners.lastCellKey;
    const cell = $getNodeByKey(cellKey);
    if (!$isElementNode(cell)) return { kind: "pass" };
    return {
      kind: "range-focus",
      focus: [cellKey, up ? 0 : cell.getChildrenSize(), "element"],
    };
  });

  switch (plan.kind) {
    case "pass":
      return false;
    case "consume":
      return true;
    case "grid":
      dispatch(
        plan.grid.grid.selectionCommand,
        Object.freeze({
          gridKey: plan.grid.gridKey,
          anchorCellKey: plan.anchorCellKey,
          focusCellKey: plan.focusCellKey,
        }) satisfies CanvasBlockGridSelectionPayload,
      );
      return true;
    case "select-end":
      editor.update(
        () => {
          const cell = $getNodeByKey(plan.cellKey);
          if ($isElementNode(cell)) cell.selectEnd();
        },
        { discrete: true },
      );
      return true;
    case "range-focus":
      editor.update(
        () => {
          const selection = $getSelection();
          if (!$isRangeSelection(selection)) return;
          const next = selection.clone();
          next.focus.set(...plan.focus);
          $setSelection(next);
        },
        { discrete: true },
      );
      return true;
    case "in-cell": {
      const result = input.navigate();
      const leaves =
        result === null ||
        !gridCellPathForBlockKey(layout, result.focus.blockKey).some(
          (address) =>
            address.gridBlock.key === plan.grid.gridKey &&
            address.cell.source.key === plan.cellKey,
        );
      if (!leaves) return false;
      const horizontal = direction === "left" || direction === "right";
      const backward = direction === "left" || direction === "up";
      const adjacent = adjacentGridCell(
        plan.grid.cells,
        plan.cellKey,
        backward ? "backward" : "forward",
      );
      // Vertical extension of a non-collapsed range continues natively; the
      // engine's next line position past a cell edge is the adjacent source
      // cell, or the flow outside the grid after its first/last cell.
      if (!horizontal && !plan.collapsed && adjacent === null) return false;
      const focusCellKey =
        !horizontal && plan.collapsed
          ? plan.cellKey
          : (adjacent ?? plan.cellKey);
      dispatch(
        plan.grid.grid.selectionCommand,
        Object.freeze({
          gridKey: plan.grid.gridKey,
          anchorCellKey: plan.cellKey,
          focusCellKey,
        }),
      );
      return true;
    }
  }
}
