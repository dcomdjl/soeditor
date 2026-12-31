import {
  type LayoutRect,
  GEOMETRY_EPSILON,
  rectsIntersect,
} from "../shared/geometry.js";
import { blocksInVerticalRange } from "../layout/flow-index.js";
import { createFragmentedBoxPaintSlice } from "../layout/fragmented-box.js";
import type { BlockLayout, DocumentLayout } from "../layout/types.js";
import {
  canvasBlockPaintBoundsForBlock,
  canvasBlocksIntersectingPaintRect,
} from "./block-paint-bounds.js";
import type { CanvasDisplayListInput } from "./display-list-input.js";

const fragmentWithoutBlockEnd = new WeakSet<BlockLayout>();

/** Select and source-clip blocks for one placement without compiling paint. */
export function canvasBlocksForSourceRect(
  layout: DocumentLayout,
  sourceRect: LayoutRect,
  damage: readonly LayoutRect[] | null,
  includePaintOverflow: boolean,
): readonly BlockLayout[] {
  const bottom = sourceRect.y + sourceRect.height;
  const damagedBlockKeys =
    damage === null
      ? null
      : new Set(
          canvasBlocksForDamage(layout, damage).map((block) => block.key),
        );
  const structurallyVisible = blocksInVerticalRange(
    layout,
    sourceRect.y,
    bottom,
  );
  const candidates = new Map<number, BlockLayout>();
  for (const block of structurallyVisible) {
    const index = layout.blockIndex.indexByKey.get(block.key);
    if (index !== undefined) candidates.set(index, block);
  }
  if (includePaintOverflow) {
    for (const block of canvasBlocksIntersectingPaintRect(layout, sourceRect)) {
      const index = layout.blockIndex.indexByKey.get(block.key);
      if (index !== undefined) candidates.set(index, block);
    }
  }
  return Object.freeze(
    [...candidates.entries()]
      .sort(([left], [right]) => left - right)
      .map(([, block]) => block)
      .map((block) => {
        if (damagedBlockKeys !== null && !damagedBlockKeys.has(block.key)) {
          return null;
        }
        return (
          blockForSourceRect(block, sourceRect) ??
          (includePaintOverflow &&
          rectsIntersect(canvasBlockPaintBoundsForBlock(block), sourceRect)
            ? block
            : null)
        );
      })
      .filter((block): block is BlockLayout => block !== null),
  );
}

export function canvasBlocksForDamage(
  layout: DocumentLayout,
  damage: readonly LayoutRect[],
): readonly BlockLayout[] {
  const byIndex = new Map<number, BlockLayout>();
  for (const band of damage) {
    for (const block of canvasBlocksIntersectingPaintRect(layout, band)) {
      const index = layout.blockIndex.indexByKey.get(block.key);
      if (index !== undefined) byIndex.set(index, block);
    }
  }
  return Object.freeze(
    [...byIndex.entries()]
      .sort(([left], [right]) => left - right)
      .map(([, block]) => block),
  );
}

export function clipCanvasDamageToSource(
  damage: readonly LayoutRect[],
  sourceRect: LayoutRect | undefined,
): readonly LayoutRect[] {
  if (sourceRect === undefined) {
    return Object.freeze([...damage]);
  }
  const sourceBottom = sourceRect.y + sourceRect.height;
  return Object.freeze(
    damage.flatMap((rect) => {
      const top = Math.max(rect.y, sourceRect.y);
      const bottom = Math.min(rect.y + rect.height, sourceBottom);
      return bottom <= top
        ? []
        : [
            Object.freeze({
              x: rect.x,
              y: top,
              width: rect.width,
              height: bottom - top,
            }),
          ];
    }),
  );
}

export function mergeCanvasDamageBands(
  rects: readonly LayoutRect[],
  minimumY: number,
  maximumY: number,
): readonly LayoutRect[] {
  const candidates = rects
    .filter((rect) => rect.width > 0 && rect.height > 0)
    .map((rect) =>
      Object.freeze({
        x: rect.x,
        y: Math.max(minimumY, rect.y - 1),
        width: rect.width,
        height:
          Math.min(maximumY, rect.y + rect.height + 1) -
          Math.max(minimumY, rect.y - 1),
      }),
    )
    .filter((rect) => rect.height > 0)
    .sort((left, right) => left.y - right.y);
  const merged: LayoutRect[] = [];
  for (const rect of candidates) {
    const previous = merged.at(-1);
    if (previous !== undefined && rect.y <= previous.y + previous.height) {
      const bottom = Math.max(
        previous.y + previous.height,
        rect.y + rect.height,
      );
      merged[merged.length - 1] = Object.freeze({
        x: Math.min(previous.x, rect.x),
        y: previous.y,
        width:
          Math.max(previous.x + previous.width, rect.x + rect.width) -
          Math.min(previous.x, rect.x),
        height: bottom - previous.y,
      });
    } else {
      merged.push(rect);
    }
  }
  return Object.freeze(merged);
}

export function mapCanvasDamageToTarget(
  damage: readonly LayoutRect[],
  matrix: CanvasDisplayListInput["sourceToTargetMatrix"],
): readonly LayoutRect[] {
  if (matrix !== undefined) {
    return Object.freeze(
      damage.map((rect) => transformRectBounds(matrix, rect)),
    );
  }
  return damage;
}

export function canvasFragmentIncludesBlockEnd(block: BlockLayout): boolean {
  return (
    !fragmentWithoutBlockEnd.has(block) &&
    (block.box.fragmentPaint === undefined ||
      block.box.fragmentPaint.blockEnd === "source")
  );
}

function blockForSourceRect(
  block: BlockLayout,
  sourceRect: LayoutRect,
): BlockLayout | null {
  const bottom = sourceRect.y + sourceRect.height;
  const lines = block.lines.filter(
    (line) =>
      line.y >= sourceRect.y - GEOMETRY_EPSILON &&
      line.y + line.height <= bottom + GEOMETRY_EPSILON,
  );
  const visibleGrid =
    block.grid === undefined
      ? undefined
      : blockGridForSourceRect(block.grid, sourceRect);
  const wholeUnbreakableVisible =
    block.lines.length === 0 &&
    block.grid === undefined &&
    block.box.marginBox.y >= sourceRect.y - GEOMETRY_EPSILON &&
    block.box.marginBox.y + block.box.marginBox.height <=
      bottom + GEOMETRY_EPSILON;
  if (
    lines.length === 0 &&
    visibleGrid === undefined &&
    !wholeUnbreakableVisible
  ) {
    return null;
  }
  const visibleLineRanges = lines.map((line) => ({
    start: line.startOffset,
    end: line.endOffset,
  }));
  const atomRuns = (block.atomRuns ?? []).filter((atom) =>
    visibleLineRanges.some(
      (range) => atom.start >= range.start && atom.end <= range.end,
    ),
  );
  const marker =
    block.marker !== undefined &&
    block.marker.rect.y + block.marker.rect.height >
      sourceRect.y + GEOMETRY_EPSILON &&
    block.marker.rect.y < bottom - GEOMETRY_EPSILON
      ? block.marker
      : undefined;
  const {
    atomRuns: _atomRuns,
    marker: _marker,
    grid: _grid,
    ...blockBase
  } = block;
  const fragmentBlock: BlockLayout = Object.freeze({
    ...blockBase,
    box: fragmentedBlockBox(block, sourceRect),
    lines: Object.freeze(lines),
    ...(atomRuns.length === 0 ? {} : { atomRuns: Object.freeze(atomRuns) }),
    ...(marker === undefined ? {} : { marker }),
    ...(visibleGrid === undefined ? {} : { grid: visibleGrid }),
  });
  if (lines.length > 0 && lines.at(-1) !== block.lines.at(-1)) {
    fragmentWithoutBlockEnd.add(fragmentBlock);
  }
  return fragmentBlock;
}

function blockGridForSourceRect(
  grid: NonNullable<BlockLayout["grid"]>,
  sourceRect: LayoutRect,
): NonNullable<BlockLayout["grid"]> | undefined {
  const bottom = sourceRect.y + sourceRect.height;
  const cells = grid.cells.flatMap((cell) => {
    const edgePolicy = cell.source.fragmentation?.fragmentEdges ?? {
      blockStart: "suppress" as const,
      blockEnd: "suppress" as const,
    };
    const fragmentPaint = createFragmentedBoxPaintSlice(
      cell.rect,
      cell.contentRect,
      sourceRect,
      edgePolicy,
    );
    const fragmentRect = fragmentPaint?.fragmentRect ?? cell.rect;
    if (
      fragmentRect.y + fragmentRect.height <= sourceRect.y + GEOMETRY_EPSILON ||
      fragmentRect.y >= bottom - GEOMETRY_EPSILON
    ) {
      return [];
    }
    const blocks = Object.freeze(
      cell.blocks.flatMap((child) => {
        const visible = blockForSourceRect(child, sourceRect);
        return visible === null ? [] : [visible];
      }),
    );
    return [
      Object.freeze({
        ...cell,
        rect: fragmentRect,
        contentRect: fragmentPaint?.contentRect ?? cell.contentRect,
        blocks,
        ...(fragmentPaint === undefined ? {} : { fragmentPaint }),
      }),
    ];
  });
  return cells.length === 0
    ? undefined
    : Object.freeze({ ...grid, cells: Object.freeze(cells) });
}

function fragmentedBlockBox(
  block: BlockLayout,
  sourceRect: LayoutRect,
): BlockLayout["box"] {
  const fragmentPaint = createFragmentedBoxPaintSlice(
    block.box.borderBox,
    block.box.contentBox,
    sourceRect,
  );
  return fragmentPaint === undefined
    ? block.box
    : Object.freeze({ ...block.box, fragmentPaint });
}

function transformRectBounds(
  matrix: NonNullable<CanvasDisplayListInput["sourceToTargetMatrix"]>,
  rect: LayoutRect,
): LayoutRect {
  const points = [
    transformPoint(matrix, rect.x, rect.y),
    transformPoint(matrix, rect.x + rect.width, rect.y),
    transformPoint(matrix, rect.x, rect.y + rect.height),
    transformPoint(matrix, rect.x + rect.width, rect.y + rect.height),
  ];
  const left = Math.min(...points.map((point) => point.x));
  const right = Math.max(...points.map((point) => point.x));
  const top = Math.min(...points.map((point) => point.y));
  const bottom = Math.max(...points.map((point) => point.y));
  return Object.freeze({
    x: left,
    y: top,
    width: right - left,
    height: bottom - top,
  });
}

function transformPoint(
  matrix: NonNullable<CanvasDisplayListInput["sourceToTargetMatrix"]>,
  x: number,
  y: number,
): Readonly<{ x: number; y: number }> {
  return Object.freeze({
    x: matrix.a * x + matrix.c * y + matrix.e,
    y: matrix.b * x + matrix.d * y + matrix.f,
  });
}
