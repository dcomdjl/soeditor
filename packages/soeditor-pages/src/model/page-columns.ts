import { isRecord, type PageFormat } from "./page-format.js";

export interface PageColumns {
  readonly count: number;
  /** Logical CSS-pixel gutter between adjacent equal-width body columns. */
  readonly gap: number;
}

export interface PageColumnsInput {
  readonly count?: number;
  readonly gap?: number;
}

export const DEFAULT_PAGE_COLUMNS: PageColumns = Object.freeze({
  count: 1,
  gap: 24,
});

/** Normalize section-owned equal-width body-column policy. */
export function normalizePageColumns(
  input: PageColumnsInput | PageColumns = {},
): PageColumns {
  const count = input.count ?? DEFAULT_PAGE_COLUMNS.count;
  const gap = input.gap ?? DEFAULT_PAGE_COLUMNS.gap;
  if (!Number.isInteger(count) || count < 1 || count > 12) {
    throw new RangeError("Page column count must be an integer from 1 to 12");
  }
  if (!Number.isFinite(gap) || gap < 0 || gap > 20_000) {
    throw new RangeError(
      "Page column gap must be a non-negative finite number no greater than 20000",
    );
  }
  return Object.freeze({ count, gap });
}

/** Read canonical columns, or Lexical's omitted default state. */
export function parsePageColumns(value: unknown): PageColumns {
  if (value === undefined) {
    return DEFAULT_PAGE_COLUMNS;
  }
  if (!isRecord(value)) {
    throw new TypeError("Serialized page columns must be an object");
  }
  if (typeof value.count !== "number" || typeof value.gap !== "number") {
    throw new TypeError("Serialized page columns require count and gap");
  }
  return normalizePageColumns({ count: value.count, gap: value.gap });
}

export function pageColumnsEqual(
  left: PageColumns,
  right: PageColumns,
): boolean {
  return (
    left === right || (left.count === right.count && left.gap === right.gap)
  );
}

/**
 * Resolve one equal body-column width from section paper geometry. This is the
 * shared validation point used by Lexical state, DOM compilation, and Canvas
 * composition; PageFormat itself deliberately remains column-agnostic.
 */
export function pageColumnWidth(
  format: PageFormat,
  columns: PageColumns,
): number {
  const contentWidth =
    format.size.width - format.margins.left - format.margins.right;
  const gutters = columns.gap * (columns.count - 1);
  const usableWidth = contentWidth - gutters;
  if (!Number.isFinite(usableWidth) || usableWidth <= 0) {
    throw new RangeError(
      "Page columns and gaps must leave positive body column width",
    );
  }
  return usableWidth / columns.count;
}
