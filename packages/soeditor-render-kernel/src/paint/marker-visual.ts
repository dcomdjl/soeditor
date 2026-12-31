import type { LayoutRect } from "../shared/geometry.js";
import type { BlockLayout } from "../layout/types.js";

/**
 * Resolve the fixed marker visual inside the marker hit rectangle.
 *
 * The visual keeps its declared dimensions and is vertically centered against
 * the first line's tight shaped content. This matches the visible glyphs
 * across fonts and line-height multipliers instead of the line box's leading.
 * Empty lines fall back to their shaped line box. Clamping keeps the visual
 * inside the marker hit geometry when paragraph top-leading shifts the first
 * line within the block.
 */
export function markerVisualRect(block: BlockLayout): LayoutRect | null {
  const marker = block.marker;
  const visual = marker?.visual;
  if (marker === undefined || visual === undefined) {
    return null;
  }
  if (
    visual.width > marker.rect.width + Number.EPSILON ||
    visual.height > marker.rect.height + Number.EPSILON
  ) {
    throw new Error(
      `Canvas marker visual ${block.key} must fit inside its marker rectangle`,
    );
  }

  const firstLine = block.lines[0];
  const tightContent = firstLineTightContentRect(block);
  const referenceY = tightContent?.y ?? firstLine?.y ?? marker.rect.y;
  const referenceHeight =
    tightContent?.height ?? firstLine?.height ?? marker.rect.height;
  const idealY = referenceY + (referenceHeight - visual.height) / 2;
  const maximumY = marker.rect.y + marker.rect.height - visual.height;

  return Object.freeze({
    x: marker.rect.x + (marker.rect.width - visual.width) / 2,
    y: clamp(idealY, marker.rect.y, maximumY),
    width: visual.width,
    height: visual.height,
  });
}

function firstLineTightContentRect(block: BlockLayout): LayoutRect | null {
  const firstLine = block.lines[0];
  const paragraph = block.paragraph;
  const origin = block.paragraphOrigin;
  if (
    firstLine === undefined ||
    paragraph === undefined ||
    origin === undefined ||
    firstLine.startOffset >= firstLine.displayEnd
  ) {
    return null;
  }

  const rects = paragraph
    .selectionRects({
      start: firstLine.startOffset,
      end: firstLine.displayEnd,
    })
    .rects.map((rect) =>
      Object.freeze({
        x: origin.x + rect.x,
        y: origin.y + rect.y,
        width: rect.width,
        height: rect.height,
      }),
    )
    .filter(
      (rect) =>
        rect.y < firstLine.y + firstLine.height &&
        rect.y + rect.height > firstLine.y,
    );
  if (rects.length === 0) {
    return null;
  }

  const top = Math.min(...rects.map((rect) => rect.y));
  const bottom = Math.max(...rects.map((rect) => rect.y + rect.height));
  return Object.freeze({
    x: Math.min(...rects.map((rect) => rect.x)),
    y: top,
    width:
      Math.max(...rects.map((rect) => rect.x + rect.width)) -
      Math.min(...rects.map((rect) => rect.x)),
    height: bottom - top,
  });
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}
