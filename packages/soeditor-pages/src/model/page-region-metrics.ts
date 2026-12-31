/**
 * Section-wide unzoomed content extents used to preserve every persisted page
 * template while editing the owning PageFormat. Each value is the maximum of
 * that region across the section's default and additional templates.
 */
export interface PagesSectionRegionMetrics {
  readonly sectionKey: string;
  /** Accepted, content-adjusted body boundaries when a Surface is mounted. */
  readonly bodyTop?: number;
  readonly bodyBottom?: number;
  readonly headerHeight: number;
  readonly footerHeight: number;
}

/** @internal Shared Canvas/DOM reducer for the section-wide max contract. */
export function maxPagesRegionContentHeights(
  regions: Iterable<
    Pick<PagesSectionRegionMetrics, "headerHeight" | "footerHeight">
  >,
): Readonly<{ headerHeight: number; footerHeight: number }> | null {
  let hasRegion = false;
  let headerHeight = 0;
  let footerHeight = 0;
  for (const region of regions) {
    if (
      !Number.isFinite(region.headerHeight) ||
      region.headerHeight < 0 ||
      !Number.isFinite(region.footerHeight) ||
      region.footerHeight < 0
    ) {
      return null;
    }
    hasRegion = true;
    headerHeight = Math.max(headerHeight, region.headerHeight);
    footerHeight = Math.max(footerHeight, region.footerHeight);
  }
  return hasRegion ? Object.freeze({ headerHeight, footerHeight }) : null;
}
