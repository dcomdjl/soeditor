import type { PageSectionComposeArtifact } from "./pages-compose-types.js";

export type PageBodyFragment =
  PageSectionComposeArtifact["bodyFragmentation"]["fragments"][number];

/**
 * Groups Core-owned linear fragmentainers into Pages-owned physical pages.
 * Capacity/constraint breaks advance to the next column. A Pages PageBreakNode
 * reaches Core as a forced fragmentainer break, which closes the physical page
 * so the next source starts on the next page rather than merely the next column.
 */
export function groupBodyFragmentsIntoPhysicalPages(
  fragments: readonly PageBodyFragment[],
  columnCount: number,
): readonly (readonly PageBodyFragment[])[] {
  if (!Number.isInteger(columnCount) || columnCount < 1) {
    throw new RangeError(
      "Physical page column count must be a positive integer",
    );
  }
  const pages: PageBodyFragment[][] = [];
  let current: PageBodyFragment[] = [];
  for (const fragment of fragments) {
    current.push(fragment);
    if (
      current.length === columnCount ||
      fragment.breakCause === "forced" ||
      fragment.breakCause === "content-complete"
    ) {
      pages.push(current);
      current = [];
    }
  }
  if (current.length > 0) {
    pages.push(current);
  }
  return Object.freeze(pages.map((page) => Object.freeze([...page])));
}
