import type { NodeKey } from "lexical";

import type {
  TableStructureCellSnapshot,
  TableStructureSnapshot,
} from "../../document/table-structure-snapshot.js";
import type { TableBorderEdge, TableBorderPlan } from "../borders.js";

type Side = "top" | "left" | "bottom" | "right";

/** CSS custom properties carrying one cell's compiled border paint. */
export const TABLE_DOM_CELL_EDGES_VARIABLE = "--soeditor-table-cell-edges";
export const TABLE_DOM_CELL_SEGMENTS_VARIABLE =
  "--soeditor-table-cell-edge-segments";

export interface TableDomCellEdges {
  /** Inset `box-shadow` list for sides painted by one uniform line. */
  readonly shadows: string;
  /** `background` layers for a merged top side with differing segments. */
  readonly segments: string | null;
}

/**
 * Compile the logical border plan into per-cell CSS paint.
 *
 * Lines paint without changing cell geometry, at the positions the Canvas
 * kernel uses: a boundary line lies inside the cell after it (top/left) and
 * the outer bottom/right line inside the last cell. A merged cell's top side
 * whose segments differ is drawn as background segments at the logical
 * column fractions (`columnWeights`). A merged left side whose segments
 * differ cannot be expressed without measured row heights; those segments
 * move to the uniform right sides of the neighbors (shifted by the line
 * width), or use the first segment when no uniform side exists.
 */
export function compileTableDomCellEdges(
  structure: TableStructureSnapshot,
  plan: TableBorderPlan,
  columnWeights: readonly number[],
): ReadonlyMap<NodeKey, TableDomCellEdges> {
  const byKey = new Map(structure.cells.map((cell) => [cell.key, cell]));
  const cellAt = (row: number, column: number) =>
    byKey.get(structure.mapCellKeys[row]![column]!)!;
  const sides = new Map<NodeKey, Partial<Record<Side, TableBorderEdge>>>(
    structure.cells.map((cell) => [cell.key, {}]),
  );
  const segmented = new Map<NodeKey, string>();
  const assign = (
    cell: TableStructureCellSnapshot,
    side: Side,
    edge: TableBorderEdge | null,
  ) => {
    if (edge !== null && edge.width > 0) sides.get(cell.key)![side] = edge;
  };
  const sideSegments = (
    cell: TableStructureCellSnapshot,
    side: Side,
  ): readonly (TableBorderEdge | null)[] => {
    if (side === "top" || side === "bottom") {
      const boundary = side === "top" ? cell.row : cell.row + cell.rowSpan;
      return plan.horizontal[boundary]!.slice(
        cell.column,
        cell.column + cell.columnSpan,
      );
    }
    const boundary =
      side === "left" ? cell.column : cell.column + cell.columnSpan;
    return plan.vertical[boundary]!.slice(cell.row, cell.row + cell.rowSpan);
  };
  for (const cell of structure.cells) {
    const top = sideSegments(cell, "top");
    if (isUniform(top)) assign(cell, "top", top[0]!);
    else
      segmented.set(
        cell.key,
        topSegmentLayers(
          top,
          columnWeights.slice(cell.column, cell.column + cell.columnSpan),
        ),
      );
    const left = sideSegments(cell, "left");
    if (isUniform(left)) {
      assign(cell, "left", left[0]!);
    } else {
      const neighbors = new Set(
        left.map((_, index) => cellAt(cell.row + index, cell.column - 1)),
      );
      if (
        [...neighbors].every((neighbor) =>
          isUniform(sideSegments(neighbor, "right")),
        )
      ) {
        for (const neighbor of neighbors)
          assign(neighbor, "right", sideSegments(neighbor, "right")[0]!);
      } else {
        assign(cell, "left", left[0]!);
      }
    }
    if (cell.row + cell.rowSpan === structure.rowCount)
      assign(cell, "bottom", sideSegments(cell, "bottom")[0]!);
    if (cell.column + cell.columnSpan === structure.columnCount)
      assign(cell, "right", sideSegments(cell, "right")[0]!);
  }
  return new Map(
    [...sides].map(([key, edges]) => [
      key,
      Object.freeze({
        shadows: toBoxShadow(edges),
        segments: segmented.get(key) ?? null,
      }),
    ]),
  );
}

function isUniform(segments: readonly (TableBorderEdge | null)[]): boolean {
  const first = segments[0] ?? null;
  return segments.every(
    (segment) =>
      segment === first ||
      (segment !== null &&
        first !== null &&
        segment.color === first.color &&
        segment.width === first.width),
  );
}

/** One positioned background layer per painted column segment. */
function topSegmentLayers(
  segments: readonly (TableBorderEdge | null)[],
  weights: readonly number[],
): string {
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let start = 0;
  const layers: string[] = [];
  segments.forEach((segment, index) => {
    const size = weights[index]! / total;
    if (segment !== null && segment.width > 0) {
      // background-position percentages place p·(box − layer), so a layer of
      // fraction `size` starting at fraction `start` sits at start/(1−size).
      const position = size >= 1 ? 0 : start / (1 - size);
      layers.push(
        `linear-gradient(${segment.color}, ${segment.color}) ${percent(position)} 0 / ${percent(size)} ${segment.width}px no-repeat`,
      );
    }
    start += size;
  });
  return layers.length === 0 ? "none" : layers.join(", ");
}

function percent(value: number): string {
  return `${Number((value * 100).toFixed(4))}%`;
}

/** Vertical lines first: Canvas paints them over horizontal runs at corners. */
function toBoxShadow(edges: Partial<Record<Side, TableBorderEdge>>): string {
  const shadows = [
    edges.left && `inset ${edges.left.width}px 0 0 0 ${edges.left.color}`,
    edges.right && `inset -${edges.right.width}px 0 0 0 ${edges.right.color}`,
    edges.top && `inset 0 ${edges.top.width}px 0 0 ${edges.top.color}`,
    edges.bottom &&
      `inset 0 -${edges.bottom.width}px 0 0 ${edges.bottom.color}`,
  ].filter((shadow): shadow is string => typeof shadow === "string");
  return shadows.length === 0 ? "none" : shadows.join(", ");
}
