import {
  type LayoutRect,
  translateRect,
  unionRects,
} from "../shared/geometry.js";
import type { ParagraphIntrinsicLayout } from "../layout/paragraph-intrinsic-layout.js";
import type { BlockLayout } from "../layout/types.js";

/**
 * Conservative flow-local paint bounds for one block and all of its
 * text-bearing descendants. Stable damage uses both the previous and next
 * result so removing a shadow clears pixels outside unchanged layout geometry.
 *
 * Bounds consume immutable layout geometry only. They deliberately do not
 * dereference native paragraph resources because damage comparison may inspect
 * a just-retired accepted layout after its resources were released.
 */
export function paragraphRasterPaintBoundsForBlock(
  block: BlockLayout,
): LayoutRect {
  return collectBlockParagraphBounds(block, block.box.marginBox);
}

export function paragraphRasterDamageForBlockChange(
  previous: BlockLayout,
  next: BlockLayout,
): LayoutRect {
  return unionRects(
    paragraphRasterPaintBoundsForBlock(previous),
    paragraphRasterPaintBoundsForBlock(next),
  );
}

function collectBlockParagraphBounds(
  block: BlockLayout,
  initial: LayoutRect,
): LayoutRect {
  let bounds = initial;
  if (block.paragraph !== undefined && block.paragraphOrigin !== undefined) {
    bounds = unionRects(
      bounds,
      intrinsicParagraphBounds(
        block.paragraph,
        block.paragraphOrigin.x,
        block.paragraphOrigin.y,
      ),
    );
  }
  if (block.marker !== undefined && block.marker.visual === undefined) {
    bounds = unionRects(
      bounds,
      intrinsicParagraphBounds(
        block.marker.paragraph,
        block.marker.paragraphOrigin.x,
        block.marker.paragraphOrigin.y,
      ),
    );
  }
  for (const atom of block.atomRuns ?? []) {
    if (atom.domOverlay !== undefined) {
      continue;
    }
    for (const part of atom.visualLayout.parts) {
      if (part.kind === "text") {
        bounds = unionRects(
          bounds,
          intrinsicParagraphBounds(
            part.paragraph,
            atom.visualOrigin.x + part.paragraphOrigin.x,
            atom.visualOrigin.y + part.paragraphOrigin.y,
            translateRect(part.rect, atom.visualOrigin.x, atom.visualOrigin.y),
          ),
        );
      } else if (part.kind === "image") {
        bounds = unionRects(
          bounds,
          intrinsicParagraphBounds(
            part.fallback.paragraph,
            atom.visualOrigin.x + part.fallback.paragraphOrigin.x,
            atom.visualOrigin.y + part.fallback.paragraphOrigin.y,
            translateRect(part.rect, atom.visualOrigin.x, atom.visualOrigin.y),
          ),
        );
      } else if (part.kind === "grid") {
        for (const cell of part.cells) {
          bounds = unionRects(
            bounds,
            intrinsicParagraphBounds(
              cell.paragraph,
              atom.visualOrigin.x + cell.paragraphOrigin.x,
              atom.visualOrigin.y + cell.paragraphOrigin.y,
              translateRect(
                cell.rect,
                atom.visualOrigin.x,
                atom.visualOrigin.y,
              ),
            ),
          );
        }
      }
    }
  }
  for (const cell of block.grid?.cells ?? []) {
    for (const nested of cell.blocks) {
      bounds = collectBlockParagraphBounds(nested, bounds);
    }
  }
  return bounds;
}

function intrinsicParagraphBounds(
  paragraph: ParagraphIntrinsicLayout,
  x: number,
  y: number,
  containingBounds?: LayoutRect,
): LayoutRect {
  const layoutBounds =
    containingBounds ??
    Object.freeze({
      x,
      y,
      width: paragraph.width,
      height: paragraph.height,
    });
  return unionRects(
    layoutBounds,
    translateRect(
      paragraph.paintBounds ??
        Object.freeze({
          x: 0,
          y: 0,
          width: paragraph.width,
          height: paragraph.height,
        }),
      x,
      y,
    ),
  );
}
