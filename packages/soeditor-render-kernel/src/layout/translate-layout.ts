import { translateRect } from "../shared/geometry.js";
import type {
  BlockGridLayout,
  BlockLayout,
  BlockMarkerLayout,
} from "./types.js";
import { translateBlockBoxGeometry } from "./block-box.js";

/** Translate disposable block geometry without changing its intrinsic source. */
export function translateBlockLayout(
  block: BlockLayout,
  dx: number,
  dy: number,
): BlockLayout {
  if (dx === 0 && dy === 0) {
    return block;
  }
  const box = translateBlockBoxGeometry(block.box, dx, dy);
  return Object.freeze({
    ...block,
    lines: Object.freeze(
      block.lines.map((line) =>
        Object.freeze({
          ...line,
          x: line.x + dx,
          y: line.y + dy,
          nativeRect: translateRect(line.nativeRect, dx, dy),
          baseline: line.baseline + dy,
          nativeBaseline: line.nativeBaseline + dy,
        }),
      ),
    ),
    ...(block.visualLines === undefined
      ? {}
      : {
          visualLines: Object.freeze(
            block.visualLines.map((line) =>
              Object.freeze({
                ...line,
                x: line.x + dx,
                y: line.y + dy,
                nativeRect: translateRect(line.nativeRect, dx, dy),
                baseline: line.baseline + dy,
                nativeBaseline: line.nativeBaseline + dy,
              }),
            ),
          ),
        }),
    ...(block.paragraphOrigin === undefined
      ? {}
      : {
          paragraphOrigin: Object.freeze({
            x: block.paragraphOrigin.x + dx,
            y: block.paragraphOrigin.y + dy,
          }),
        }),
    box,
    ...(block.atomRuns === undefined
      ? {}
      : {
          atomRuns: Object.freeze(
            block.atomRuns.map((atom) =>
              Object.freeze({
                ...atom,
                rect: translateRect(atom.rect, dx, dy),
                visualOrigin: Object.freeze({
                  x: atom.visualOrigin.x + dx,
                  y: atom.visualOrigin.y + dy,
                }),
              }),
            ),
          ),
        }),
    ...(block.marker === undefined
      ? {}
      : { marker: translateMarker(block.marker, dx, dy) }),
    ...(block.grid === undefined
      ? {}
      : { grid: translateBlockGridLayout(block.grid, dx, dy) }),
  });
}

export function translateBlockGridLayout(
  grid: BlockGridLayout,
  dx: number,
  dy: number,
): BlockGridLayout {
  if (dx === 0 && dy === 0) {
    return grid;
  }
  return Object.freeze({
    ...grid,
    cells: Object.freeze(
      grid.cells.map((cell) =>
        Object.freeze({
          ...cell,
          rect: translateRect(cell.rect, dx, dy),
          contentRect: translateRect(cell.contentRect, dx, dy),
          blocks: Object.freeze(
            cell.blocks.map((block) => translateBlockLayout(block, dx, dy)),
          ),
        }),
      ),
    ),
  });
}

function translateMarker(
  marker: BlockMarkerLayout,
  dx: number,
  dy: number,
): BlockMarkerLayout {
  return Object.freeze({
    ...marker,
    rect: translateRect(marker.rect, dx, dy),
    paragraphOrigin: Object.freeze({
      x: marker.paragraphOrigin.x + dx,
      y: marker.paragraphOrigin.y + dy,
    }),
  });
}
