import {
  type LayoutRect,
  rectsIntersect,
  translateRect,
  unionRects,
} from "../shared/geometry.js";
import type { BlockLayout, DocumentLayout } from "../layout/types.js";
import type {
  CanvasChromeStyle,
  CanvasTransientTextStyle,
} from "../style/types.js";
import { canvasChromePaintBounds } from "./chrome.js";
import { markerVisualRect } from "./marker-visual.js";
import { paragraphRasterPaintBoundsForBlock } from "./paragraph-paint-bounds.js";
import { canvasVectorPaintBounds } from "./vector.js";

interface CanvasFlowPaintIndexEntry {
  readonly block: BlockLayout;
  readonly blockIndex: number;
  readonly bounds: LayoutRect;
  readonly prefixMaximumBottom: number;
}

interface CanvasFlowPaintIndex {
  readonly bounds: LayoutRect;
  readonly entries: readonly CanvasFlowPaintIndexEntry[];
}

const flowPaintIndexes = new WeakMap<DocumentLayout, CanvasFlowPaintIndex>();

/**
 * Conservative flow-local bounds for every stable visual owned by a block.
 *
 * Paragraphs contribute exact SkParagraph paint bounds. Canvas chrome adds
 * its bounded shadow overflow. The result remains disposable accepted-frame
 * state and never changes layout, hit-test or Lexical selection geometry.
 */
export function canvasBlockPaintBoundsForBlock(block: BlockLayout): LayoutRect {
  return collectBlockChromePaintBounds(
    block,
    paragraphRasterPaintBoundsForBlock(block),
  );
}

/** Complete positive/negative flow-local paint extent without changing flow layout. */
export function canvasFlowPaintBounds(layout: DocumentLayout): LayoutRect {
  return canvasFlowPaintIndex(layout).bounds;
}

/**
 * Paint-aware culling for target slices. A source block may be outside the
 * slice while its bounded chrome overflow still contributes visible pixels.
 */
export function canvasBlocksIntersectingPaintRect(
  layout: DocumentLayout,
  rect: LayoutRect,
): readonly BlockLayout[] {
  const index = canvasFlowPaintIndex(layout);
  const first = firstPaintEntryReachingY(index.entries, rect.y);
  const bottom = rect.y + rect.height;
  const matches: CanvasFlowPaintIndexEntry[] = [];
  for (let position = first; position < index.entries.length; position += 1) {
    const entry = index.entries[position]!;
    if (entry.bounds.y >= bottom) {
      break;
    }
    if (rectsIntersect(entry.bounds, rect)) {
      matches.push(entry);
    }
  }
  return Object.freeze(
    matches
      .sort((left, right) => left.blockIndex - right.blockIndex)
      .map((entry) => entry.block),
  );
}

export function canvasBlockDamageForBlockChange(
  previous: BlockLayout,
  next: BlockLayout,
): LayoutRect {
  return unionRects(
    canvasBlockPaintBoundsForBlock(previous),
    canvasBlockPaintBoundsForBlock(next),
  );
}

function collectBlockChromePaintBounds(
  block: BlockLayout,
  initial: LayoutRect,
): LayoutRect {
  const { style } = block.box;
  let bounds = unionRects(
    initial,
    canvasChromePaintBounds(
      block.box.fragmentPaint?.sourceRect ?? block.box.borderBox,
      Object.freeze({
        ...(style.background === undefined
          ? {}
          : { background: style.background }),
        borderRadius: style.borderRadius,
        boxShadows: style.boxShadows,
        opacity: style.opacity,
      }),
    ),
  );
  const markerRect = markerVisualRect(block);
  if (markerRect !== null && block.marker?.visual !== undefined) {
    bounds = unionStyleBounds(
      bounds,
      markerRect,
      block.marker.visual.paintStyle,
      block.marker.visual.transientStyle,
    );
    bounds = unionRects(
      bounds,
      canvasVectorPaintBounds(markerRect, block.marker.visual.primitives),
    );
  }
  for (const atom of block.atomRuns ?? []) {
    if (atom.domOverlay !== undefined) {
      continue;
    }
    bounds = unionStyleBounds(
      bounds,
      atom.rect,
      atom.paintStyle,
      atom.transientStyle,
    );
    for (const part of atom.visualLayout.parts) {
      if (part.kind === "grid") {
        for (const cell of part.cells) {
          const rect = translateRect(
            cell.rect,
            atom.visualOrigin.x,
            atom.visualOrigin.y,
          );
          bounds = unionStyleBounds(
            bounds,
            rect,
            part.source.paintStyle,
            part.source.transientStyle,
          );
          bounds = unionStyleBounds(
            bounds,
            rect,
            cell.source.paintStyle,
            undefined,
          );
        }
        continue;
      }
      const rect = translateRect(
        part.rect,
        atom.visualOrigin.x,
        atom.visualOrigin.y,
      );
      bounds = unionStyleBounds(
        bounds,
        rect,
        part.source.paintStyle,
        part.source.transientStyle,
      );
      if (part.kind === "vector") {
        bounds = unionRects(
          bounds,
          canvasVectorPaintBounds(rect, part.source.primitives),
        );
      }
    }
  }
  for (const cell of block.grid?.cells ?? []) {
    for (const nested of cell.blocks) {
      bounds = collectBlockChromePaintBounds(nested, bounds);
    }
  }
  return bounds;
}

function canvasFlowPaintIndex(layout: DocumentLayout): CanvasFlowPaintIndex {
  const cached = flowPaintIndexes.get(layout);
  if (cached !== undefined) {
    return cached;
  }
  let bounds: LayoutRect = Object.freeze({
    x: 0,
    y: 0,
    width: layout.width,
    height: layout.height,
  });
  const entries = layout.blocks
    .map((block, blockIndex) => {
      const blockBounds = canvasBlockPaintBoundsForBlock(block);
      bounds = unionRects(bounds, blockBounds);
      return { block, blockIndex, bounds: blockBounds };
    })
    .sort(
      (left, right) =>
        left.bounds.y - right.bounds.y || left.blockIndex - right.blockIndex,
    );
  let prefixMaximumBottom = Number.NEGATIVE_INFINITY;
  const indexedEntries = Object.freeze(
    entries.map((entry) => {
      prefixMaximumBottom = Math.max(
        prefixMaximumBottom,
        entry.bounds.y + entry.bounds.height,
      );
      return Object.freeze({ ...entry, prefixMaximumBottom });
    }),
  );
  const index = Object.freeze({ bounds, entries: indexedEntries });
  flowPaintIndexes.set(layout, index);
  return index;
}

function firstPaintEntryReachingY(
  entries: readonly CanvasFlowPaintIndexEntry[],
  y: number,
): number {
  let low = 0;
  let high = entries.length;
  while (low < high) {
    const middle = low + Math.floor((high - low) / 2);
    if (entries[middle]!.prefixMaximumBottom > y) {
      high = middle;
    } else {
      low = middle + 1;
    }
  }
  return low;
}

function unionStyleBounds(
  bounds: LayoutRect,
  rect: LayoutRect,
  style: CanvasChromeStyle | undefined,
  transient: CanvasTransientTextStyle | undefined,
): LayoutRect {
  let result = unionRects(bounds, canvasChromePaintBounds(rect, style));
  result = unionRects(result, canvasChromePaintBounds(rect, transient?.hover));
  return unionRects(result, canvasChromePaintBounds(rect, transient?.pressed));
}
