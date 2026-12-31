import { isOptionalPositiveFinite } from "../../model/numeric.js";
import {
  resolveTableDomColumnSegments,
  resolveTableDomRowSegments,
  resolveTableDomViewport,
  resolveTableElement,
  type TableDomAxisSegment,
  type TableDomElementResolver,
  type TableDomGeometrySnapshot,
  type TableDomViewport,
} from "../../presentation/dom/geometry.js";

export interface TableDomGeometryFrame {
  readonly tableElement: HTMLTableElement;
  readonly viewport: TableDomViewport;
  readonly columns: readonly TableDomAxisSegment[];
  readonly rows: readonly TableDomAxisSegment[];
}

/**
 * The single reconciled-DOM geometry materializer shared by Controls/Resize.
 * It reads DOM only after a frozen logical snapshot has already been created;
 * measured geometry never flows back into Lexical or Canvas layout.
 */
export function measureTableDomGeometryFrame(
  rootElement: HTMLElement,
  tableElementCandidate: HTMLElement | null,
  resolveElementByKey: TableDomElementResolver,
  snapshot: TableDomGeometrySnapshot,
): TableDomGeometryFrame | null {
  const tableElement = resolveTableElement(tableElementCandidate);
  if (tableElement === null || !rootElement.contains(tableElement)) {
    return null;
  }
  const tableRect = tableElement.getBoundingClientRect();
  if (
    !isOptionalPositiveFinite(tableRect.width) ||
    !isOptionalPositiveFinite(tableRect.height)
  ) {
    return null;
  }
  const viewport = resolveTableDomViewport(tableElement, tableRect);
  if (viewport === null) {
    return null;
  }
  const columns = resolveTableDomColumnSegments(
    resolveElementByKey,
    tableElement,
    tableRect,
    snapshot,
  );
  const rows = resolveTableDomRowSegments(tableElement, snapshot);
  if (columns === null || rows === null) {
    return null;
  }
  return Object.freeze({ tableElement, viewport, columns, rows });
}
