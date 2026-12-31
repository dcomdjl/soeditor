import { translateBlockLayout } from "../layout/translate-layout.js";
import type {
  BlockBoxGeometry,
  BlockGridCellLayout,
  BlockLayout,
  FragmentedBoxPaintSlice,
} from "../layout/types.js";
import type { LayoutRect } from "../shared/geometry.js";
import type { GridSourceOccurrence } from "./grid-fragment-types.js";

export function translateGridFragmentRect(
  rect: LayoutRect,
  dx: number,
  dy: number,
): LayoutRect {
  return Object.freeze({ ...rect, x: rect.x + dx, y: rect.y + dy });
}

function translatePaint(
  paint: FragmentedBoxPaintSlice,
  dx: number,
  dy: number,
): FragmentedBoxPaintSlice {
  return Object.freeze({
    ...paint,
    sourceRect: translateGridFragmentRect(paint.sourceRect, dx, dy),
    fragmentRect: translateGridFragmentRect(paint.fragmentRect, dx, dy),
    clipRect: translateGridFragmentRect(paint.clipRect, dx, dy),
    contentRect: translateGridFragmentRect(paint.contentRect, dx, dy),
  });
}

export function translateGridFragmentCell(
  cell: BlockGridCellLayout,
  dx: number,
  dy: number,
): BlockGridCellLayout {
  return Object.freeze({
    ...cell,
    rect: translateGridFragmentRect(cell.rect, dx, dy),
    contentRect: translateGridFragmentRect(cell.contentRect, dx, dy),
    blocks: Object.freeze(
      cell.blocks.map((block) => translateGridFragmentBlock(block, dx, dy)),
    ),
    ...(cell.fragmentPaint === undefined
      ? {}
      : { fragmentPaint: translatePaint(cell.fragmentPaint, dx, dy) }),
  });
}

/** Translation of fragment paint ownership accompanies all geometry. */
export function translateGridFragmentBlock(
  block: BlockLayout,
  dx: number,
  dy: number,
): BlockLayout {
  const translated = translateBlockLayout(block, dx, dy);
  return Object.freeze({
    ...translated,
    ...(block.box.fragmentPaint === undefined
      ? {}
      : {
          box: Object.freeze({
            ...translated.box,
            fragmentPaint: translatePaint(block.box.fragmentPaint, dx, dy),
          }),
        }),
    ...(block.grid === undefined
      ? {}
      : {
          grid: Object.freeze({
            ...translated.grid!,
            cells: Object.freeze(
              block.grid.cells.map((cell, index) =>
                Object.freeze({
                  ...translated.grid!.cells[index]!,
                  blocks: Object.freeze(
                    cell.blocks.map((child) =>
                      translateGridFragmentBlock(child, dx, dy),
                    ),
                  ),
                  ...(cell.fragmentPaint === undefined
                    ? {}
                    : {
                        fragmentPaint: translatePaint(
                          cell.fragmentPaint,
                          dx,
                          dy,
                        ),
                      }),
                }),
              ),
            ),
          }),
        }),
  });
}

export function translateGridOccurrences(
  occurrences: readonly GridSourceOccurrence[],
  sourceBlocks: readonly BlockLayout[],
  translatedBlocks: readonly BlockLayout[],
  dx: number,
  dy: number,
): readonly GridSourceOccurrence[] {
  const translated = new Map<BlockLayout, BlockLayout>();
  const visit = (before: BlockLayout, after: BlockLayout) => {
    translated.set(before, after);
    before.grid?.cells.forEach((cell, cellIndex) =>
      cell.blocks.forEach((child, blockIndex) =>
        visit(child, after.grid!.cells[cellIndex]!.blocks[blockIndex]!),
      ),
    );
  };
  sourceBlocks.forEach((block, index) =>
    visit(block, translatedBlocks[index]!),
  );
  return Object.freeze(
    occurrences.map((occurrence) =>
      Object.freeze({
        ...occurrence,
        fragmentBlock: translated.get(occurrence.fragmentBlock)!,
        fragmentRect: translateGridFragmentRect(
          occurrence.fragmentRect,
          dx,
          dy,
        ),
      }),
    ),
  );
}

/** Preserve the source box as chrome owner while exposing only this slice. */
export function sliceGridLeafBox(
  box: BlockBoxGeometry,
  top: number,
  bottom: number,
): BlockBoxGeometry {
  const slice = (rect: LayoutRect): LayoutRect => {
    const y = Math.max(top, Math.min(bottom, rect.y));
    const end = Math.max(y, Math.min(bottom, rect.y + rect.height));
    return Object.freeze({ ...rect, y, height: end - y });
  };
  const fragmentRect = slice(box.borderBox);
  const clipRect = Object.freeze({
    x: box.marginBox.x,
    y: top,
    width: box.marginBox.width,
    height: Math.max(0, bottom - top),
  });
  return Object.freeze({
    ...box,
    marginBox: slice(box.marginBox),
    borderBox: fragmentRect,
    paddingBox: slice(box.paddingBox),
    contentBox: slice(box.contentBox),
    contentClip: clipRect,
    fragmentPaint: Object.freeze({
      sourceRect: box.borderBox,
      fragmentRect,
      clipRect,
      contentRect: slice(box.contentBox),
      blockStart: top > box.borderBox.y ? "suppress" : "source",
      blockEnd:
        bottom < box.borderBox.y + box.borderBox.height ? "suppress" : "source",
    }),
  });
}
