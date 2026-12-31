import { atomResizeHandleRects } from "./atom-resize-geometry.js";
import type { CanvasAtomResizeHandle } from "../projection/types.js";
import {
  type LayoutRect,
  pointInRect,
  unionRects,
} from "../shared/geometry.js";
import type { BlockGridCellAddress, BlockGridCellPath } from "./block-tree.js";
import type { BlockAtomLayout, BlockLayout, DocumentLayout } from "./types.js";

export type CanvasResizeAffordanceCandidate =
  | Readonly<{
      readonly kind: "atom";
      readonly block: BlockLayout;
      readonly atom: BlockAtomLayout;
      readonly handle: CanvasAtomResizeHandle;
      readonly gridPath: BlockGridCellPath;
      readonly bounds: LayoutRect;
      readonly order: number;
    }>
  | Readonly<{
      readonly kind: "grid";
      readonly block: BlockLayout;
      readonly gridPath: BlockGridCellPath;
      readonly bounds: LayoutRect;
      readonly order: number;
    }>;

interface ResizeAffordanceIntervalEntry {
  readonly candidate: CanvasResizeAffordanceCandidate;
  readonly prefixMaximumBottom: number;
}

interface ResizeAffordanceIndex {
  readonly entries: readonly ResizeAffordanceIntervalEntry[];
}

const indexesByLayout = new WeakMap<DocumentLayout, ResizeAffordanceIndex>();

/**
 * Query layout-owned resize chrome without walking the document tree.
 *
 * The WeakMap value is disposable derived geometry. Candidates retain the
 * immutable accepted layout objects and document-order paths only; no editor,
 * selection, gesture or mutation state crosses this boundary.
 */
export function resizeAffordancesAtPoint(
  layout: DocumentLayout,
  x: number,
  y: number,
): readonly CanvasResizeAffordanceCandidate[] {
  const entries = resizeAffordanceIndex(layout).entries;
  const first = firstEntryReachingY(entries, y);
  const candidates: CanvasResizeAffordanceCandidate[] = [];
  for (let index = first; index < entries.length; index += 1) {
    const entry = entries[index]!;
    if (entry.candidate.bounds.y > y) {
      break;
    }
    if (pointInRect(x, y, entry.candidate.bounds)) {
      candidates.push(entry.candidate);
    }
  }
  return Object.freeze(
    candidates.sort((left, right) => left.order - right.order),
  );
}

function resizeAffordanceIndex(layout: DocumentLayout): ResizeAffordanceIndex {
  const cached = indexesByLayout.get(layout);
  if (cached !== undefined) {
    return cached;
  }
  const candidates: CanvasResizeAffordanceCandidate[] = [];
  let order = 0;
  for (const block of layout.blocks) {
    const atomCandidates: CanvasResizeAffordanceCandidate[] = [];
    appendAtomResizeCandidates(
      block,
      Object.freeze([]),
      undefined,
      atomCandidates,
    );
    for (const candidate of atomCandidates) {
      candidates.push(Object.freeze({ ...candidate, order }));
      order += 1;
    }
    const gridCandidates: CanvasResizeAffordanceCandidate[] = [];
    if (block.grid !== undefined) {
      appendGridResizeCandidates(block, Object.freeze([]), gridCandidates);
    }
    for (const candidate of gridCandidates) {
      candidates.push(Object.freeze({ ...candidate, order }));
      order += 1;
    }
  }
  const byTop = [...candidates].sort(
    (left, right) => left.bounds.y - right.bounds.y || left.order - right.order,
  );
  let prefixMaximumBottom = Number.NEGATIVE_INFINITY;
  const entries = Object.freeze(
    byTop.map((candidate) => {
      prefixMaximumBottom = Math.max(
        prefixMaximumBottom,
        candidate.bounds.y + candidate.bounds.height,
      );
      return Object.freeze({ candidate, prefixMaximumBottom });
    }),
  );
  const built = Object.freeze({ entries });
  indexesByLayout.set(layout, built);
  return built;
}

function appendAtomResizeCandidates(
  block: BlockLayout,
  gridPath: BlockGridCellPath,
  inheritedClip: LayoutRect | undefined,
  result: CanvasResizeAffordanceCandidate[],
): void {
  const clip = intersectOptionalRects(inheritedClip, block.box.contentClip);
  if (clip === null) {
    return;
  }
  if (block.grid !== undefined) {
    for (const cell of block.grid.cells) {
      const address = gridAddress(block, cell);
      const nestedPath = block.structuralContainer
        ? gridPath
        : Object.freeze([...gridPath, address]);
      for (const nested of cell.blocks) {
        appendAtomResizeCandidates(nested, nestedPath, clip, result);
      }
    }
    return;
  }
  for (const atom of block.atomRuns ?? []) {
    if (atom.resize === undefined) {
      continue;
    }
    for (const { handle, bounds: handleBounds } of atomResizeHandleRects(
      atom.rect,
      atom.resize,
    )) {
      const bounds =
        clip === undefined ? handleBounds : intersectRects(handleBounds, clip);
      if (bounds === null) continue;
      result.push(
        Object.freeze({
          kind: "atom" as const,
          block,
          atom,
          handle,
          gridPath,
          bounds,
          order: -1,
        }),
      );
    }
  }
}

/** Grid recursion is post-order: deepest visual grid wins before its owner. */
function appendGridResizeCandidates(
  block: BlockLayout,
  gridPath: BlockGridCellPath,
  result: CanvasResizeAffordanceCandidate[],
): void {
  const grid = block.grid!;
  for (const cell of grid.cells) {
    const address = gridAddress(block, cell);
    const nestedPath = block.structuralContainer
      ? gridPath
      : Object.freeze([...gridPath, address]);
    for (const nested of cell.blocks) {
      if (nested.grid !== undefined) {
        appendGridResizeCandidates(nested, nestedPath, result);
      }
    }
  }
  const bounds = gridResizeBounds(block);
  if (bounds !== null) {
    result.push(
      Object.freeze({
        kind: "grid" as const,
        block,
        gridPath,
        bounds,
        order: -1,
      }),
    );
  }
}

function gridResizeBounds(block: BlockLayout): LayoutRect | null {
  const grid = block.grid;
  const resize = grid?.resize;
  if (grid === undefined || resize === undefined) {
    return null;
  }
  const firstCell = grid.cells[0];
  const originX =
    firstCell === undefined
      ? block.box.marginBox.x
      : firstCell.rect.x - (grid.columnOffsets[firstCell.source.column] ?? 0);
  const originY =
    firstCell === undefined
      ? block.box.marginBox.y
      : firstCell.rect.y - (grid.rowOffsets[firstCell.source.row] ?? 0);
  const halfHandle = (resize.handleSize ?? 8) / 2;
  let bounds: LayoutRect | null = null;
  if (resize.columns !== undefined && grid.columnOffsets.length > 1) {
    const firstBoundary = originX + grid.columnOffsets[1]!;
    const lastBoundary = originX + grid.columnOffsets.at(-1)!;
    bounds = Object.freeze({
      x: firstBoundary - halfHandle,
      y: originY - halfHandle,
      width: lastBoundary - firstBoundary + halfHandle * 2,
      height: grid.height + halfHandle * 2,
    });
  }
  if (resize.rows !== undefined && grid.rowOffsets.length > 1) {
    const firstBoundary = originY + grid.rowOffsets[1]!;
    const lastBoundary = originY + grid.rowOffsets.at(-1)!;
    const rowBounds = Object.freeze({
      x: originX - halfHandle,
      y: firstBoundary - halfHandle,
      width: grid.width + halfHandle * 2,
      height: lastBoundary - firstBoundary + halfHandle * 2,
    });
    bounds = bounds === null ? rowBounds : unionRects(bounds, rowBounds);
  }
  return bounds;
}

function gridAddress(
  gridBlock: BlockLayout,
  cell: NonNullable<BlockLayout["grid"]>["cells"][number],
): BlockGridCellAddress {
  return Object.freeze({ gridBlock, grid: gridBlock.grid!, cell });
}

function firstEntryReachingY(
  entries: readonly ResizeAffordanceIntervalEntry[],
  y: number,
): number {
  let low = 0;
  let high = entries.length;
  while (low < high) {
    const middle = low + Math.floor((high - low) / 2);
    if (entries[middle]!.prefixMaximumBottom >= y) {
      high = middle;
    } else {
      low = middle + 1;
    }
  }
  return low;
}

function intersectOptionalRects(
  left: LayoutRect | undefined,
  right: LayoutRect | undefined,
): LayoutRect | undefined | null {
  if (left === undefined) {
    return right;
  }
  if (right === undefined) {
    return left;
  }
  return intersectRects(left, right);
}

function intersectRects(
  left: LayoutRect,
  right: LayoutRect,
): LayoutRect | null {
  const x = Math.max(left.x, right.x);
  const y = Math.max(left.y, right.y);
  const rightEdge = Math.min(left.x + left.width, right.x + right.width);
  const bottom = Math.min(left.y + left.height, right.y + right.height);
  return rightEdge < x || bottom < y
    ? null
    : Object.freeze({ x, y, width: rightEdge - x, height: bottom - y });
}
