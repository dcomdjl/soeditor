import type { NodeKey } from "lexical";

import type { TableStructureSnapshot } from "../../document/table-structure-snapshot.js";
import { isOptionalPositiveFinite } from "../../model/numeric.js";
import { SOEDITOR_TABLE_DOM_CLASS_NAMES } from "./theme.js";

/**
 * Surface-neutral table topology fields needed to resolve reconciled DOM
 * track geometry. Controls and resize add their own product state around this
 * immutable input instead of maintaining separate DOM measurement paths.
 */
export interface TableDomGeometrySnapshot {
  readonly logicalRowIndices: readonly number[];
  readonly rowCount: number;
  readonly columnCount: number;
  readonly rowCellKeys: readonly NodeKey[];
  readonly columnCellKeys: readonly NodeKey[];
  readonly cellPlacements: readonly {
    readonly cellKey: NodeKey;
    readonly column: number;
    readonly columnSpan: number;
  }[];
  readonly rowHeights: readonly (number | undefined)[];
  readonly columnWidths: readonly number[] | undefined;
}

export interface TableDomGeometryReference {
  /** Logical column used to choose one direct cell identity for each row. */
  readonly rowReferenceColumn: number;
  /** Logical row used to choose one direct cell identity for each column. */
  readonly columnReferenceRow: number;
}

/**
 * Compile the single TableStructureSnapshot into the DOM geometry input used
 * by controls and resize. Consumers may choose different reference row/column
 * identities without rebuilding table topology or persisted dimensions.
 */
export function createTableDomGeometrySnapshot(
  structure: TableStructureSnapshot,
  reference: TableDomGeometryReference,
  logicalRowIndices: readonly number[],
): TableDomGeometrySnapshot {
  assertReferenceIndex(
    reference.rowReferenceColumn,
    structure.columnCount,
    "rowReferenceColumn",
  );
  assertReferenceIndex(
    reference.columnReferenceRow,
    structure.rowCount,
    "columnReferenceRow",
  );
  return Object.freeze({
    logicalRowIndices,
    rowCount: structure.rowCount,
    columnCount: structure.columnCount,
    rowCellKeys: Object.freeze(
      structure.mapCellKeys.map((row) => row[reference.rowReferenceColumn]!),
    ),
    columnCellKeys: Object.freeze(
      structure.mapCellKeys[reference.columnReferenceRow]!.slice(),
    ),
    cellPlacements: Object.freeze(
      structure.cells.map((cell) =>
        Object.freeze({
          cellKey: cell.key,
          column: cell.column,
          columnSpan: cell.columnSpan,
        }),
      ),
    ),
    rowHeights: structure.rowHeights,
    columnWidths: structure.columnWidths,
  });
}

export interface TableDomAxisSegment {
  readonly index: number;
  readonly start: number;
  readonly size: number;
  readonly center: number;
  readonly cellKey: NodeKey;
}

export type TableDomElementResolver = (nodeKey: NodeKey) => HTMLElement | null;

export interface TableDomViewport {
  readonly element: HTMLElement;
  readonly rect: ReadonlyLayoutRect;
}

export interface ReadonlyLayoutRect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
}

/**
 * The table's visible viewport inside its own scrollable wrapper. Returns
 * `null` when the wrapper is missing or not laid out; no size is guessed.
 */
export function resolveTableDomViewport(
  table: HTMLTableElement,
  tableRect: DOMRect,
): TableDomViewport | null {
  const selector = `.${SOEDITOR_TABLE_DOM_CLASS_NAMES.scrollableWrapper}`;
  const scrollableWrapper = table.parentElement?.closest<HTMLElement>(selector);
  if (
    scrollableWrapper === null ||
    scrollableWrapper === undefined ||
    !isOptionalPositiveFinite(scrollableWrapper.clientWidth) ||
    !isOptionalPositiveFinite(scrollableWrapper.clientHeight)
  ) {
    return null;
  }
  const wrapperRect = scrollableWrapper.getBoundingClientRect();
  // DOMRect is in viewport pixels; client dimensions are local CSS units.
  const zoom = scrollableWrapper.currentCSSZoom ?? 1;
  const viewportLeft = wrapperRect.left + scrollableWrapper.clientLeft * zoom;
  const viewportTop = wrapperRect.top + scrollableWrapper.clientTop * zoom;
  const left = Math.max(tableRect.left, viewportLeft);
  const top = Math.max(tableRect.top, viewportTop);
  const right = Math.min(
    tableRect.right,
    viewportLeft + scrollableWrapper.clientWidth * zoom,
  );
  const bottom = Math.min(
    tableRect.bottom,
    viewportTop + scrollableWrapper.clientHeight * zoom,
  );
  if (!(right > left) || !(bottom > top)) {
    return null;
  }
  return {
    element: scrollableWrapper,
    rect: Object.freeze({
      left,
      top,
      right,
      bottom,
      width: right - left,
      height: bottom - top,
    }),
  };
}

export function clipTableDomAxisSegments(
  segments: readonly TableDomAxisSegment[],
  clipStart: number,
  clipEnd: number,
): readonly TableDomAxisSegment[] {
  return Object.freeze(
    segments.flatMap((segment) => {
      const start = Math.max(segment.start, clipStart);
      const end = Math.min(segment.start + segment.size, clipEnd);
      return end > start
        ? [createSegment(segment.index, start, end - start, segment.cellKey)]
        : [];
    }),
  );
}

/**
 * Column tracks from the table's direct colgroup, or from cell edges when
 * every logical boundary has a measured cell edge. Anything else is `null`:
 * no track is interpolated or derived from stored widths.
 */
export function resolveTableDomColumnSegments(
  resolveElementByKey: TableDomElementResolver,
  table: HTMLTableElement,
  tableRect: DOMRect,
  snapshot: TableDomGeometrySnapshot,
): readonly TableDomAxisSegment[] | null {
  // Only a direct colgroup belongs to this table. A descendant query can pick
  // the colgroup of a nested table and publish foreign track geometry.
  const colgroup = [...table.children].find(
    (element): element is HTMLTableColElement => element.tagName === "COLGROUP",
  );
  const columns =
    colgroup === undefined
      ? []
      : [...colgroup.children].filter(
          (element): element is HTMLTableColElement =>
            element.tagName === "COL",
        );
  if (columns.length === snapshot.columnCount) {
    const rects = columns.map((column) => column.getBoundingClientRect());
    if (rects.every((rect) => isOptionalPositiveFinite(rect.width))) {
      return Object.freeze(
        rects.map((rect, index) =>
          createSegment(
            index,
            rect.left,
            rect.width,
            snapshot.columnCellKeys[index]!,
          ),
        ),
      );
    }
  }
  const boundaries: Array<number | null> = Array.from(
    { length: snapshot.columnCount + 1 },
    () => null,
  );
  boundaries[0] = tableRect.left;
  boundaries[snapshot.columnCount] = tableRect.right;
  for (const placement of snapshot.cellPlacements) {
    const cell = resolveElementByKey(placement.cellKey);
    if (!isTableCellElement(cell) || cell.closest("table") !== table) continue;
    const rect = cell.getBoundingClientRect();
    if (!isOptionalPositiveFinite(rect.width)) continue;
    boundaries[placement.column] ??= rect.left;
    boundaries[placement.column + placement.columnSpan] ??= rect.right;
  }
  const sizes = boundaries
    .slice(0, -1)
    .map((start, index) =>
      start === null || boundaries[index + 1] === null
        ? 0
        : boundaries[index + 1]! - start,
    );
  return sizes.every(isOptionalPositiveFinite)
    ? createSegments(tableRect.left, sizes, snapshot.columnCellKeys)
    : null;
}

/** Row tracks from the reconciled direct rows; `null` when they disagree. */
export function resolveTableDomRowSegments(
  table: HTMLTableElement,
  snapshot: TableDomGeometrySnapshot,
): readonly TableDomAxisSegment[] | null {
  const directRows = [...table.rows].filter(
    (row) => row.closest("table") === table,
  );
  const rects = snapshot.logicalRowIndices.map((index) =>
    directRows[index]?.getBoundingClientRect(),
  );
  if (
    rects.length !== snapshot.rowCount ||
    !rects.every((rect) => isOptionalPositiveFinite(rect?.height))
  ) {
    return null;
  }
  return Object.freeze(
    rects.map((rect, index) =>
      createSegment(
        index,
        rect!.top,
        rect!.height,
        snapshot.rowCellKeys[index]!,
      ),
    ),
  );
}

export function nearestTableDomAxisSegmentIndex(
  segments: readonly TableDomAxisSegment[],
  coordinate: number,
): number {
  let nearest = segments[0];
  for (const segment of segments) {
    if (
      coordinate >= segment.start &&
      coordinate <= segment.start + segment.size
    ) {
      return segment.index;
    }
    if (
      nearest === undefined ||
      Math.abs(segment.center - coordinate) <
        Math.abs(nearest.center - coordinate)
    ) {
      nearest = segment;
    }
  }
  return nearest?.index ?? 0;
}

function assertReferenceIndex(
  value: number,
  count: number,
  name: keyof TableDomGeometryReference,
): void {
  if (!Number.isSafeInteger(value) || value < 0 || value >= count) {
    throw new RangeError(
      `TABLE_DOM_GEOMETRY_INVALID: ${name} ${value} is outside 0..${count - 1}`,
    );
  }
}

function createSegments(
  start: number,
  sizes: readonly number[],
  cellKeys: readonly NodeKey[],
): readonly TableDomAxisSegment[] {
  let offset = start;
  return Object.freeze(
    sizes.map((size, index) => {
      const segment = createSegment(index, offset, size, cellKeys[index]!);
      offset += size;
      return segment;
    }),
  );
}

function createSegment(
  index: number,
  start: number,
  size: number,
  cellKey: NodeKey,
): TableDomAxisSegment {
  return Object.freeze({
    index,
    start,
    size,
    center: start + size / 2,
    cellKey,
  });
}

export function isTableCellElement(
  element: HTMLElement | null,
): element is HTMLTableCellElement {
  return element?.tagName === "TD" || element?.tagName === "TH";
}

/**
 * Resolve the owning `<table>` for a root or table element. Non-table elements
 * fall back to their first descendant table.
 */
export function resolveTableElement(
  element: HTMLElement | null,
): HTMLTableElement | null {
  if (element?.tagName === "TABLE") {
    return element as HTMLTableElement;
  }
  return element?.querySelector<HTMLTableElement>("table") ?? null;
}
