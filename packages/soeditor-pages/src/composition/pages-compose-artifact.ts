import {
  type CanvasDocumentComposeContext,
  type CanvasFlowArtifact,
} from "@soeditor/surface-canvas/extension";

import { snapshotPagesReadonlyMap } from "./runtime-readonly-collections.js";
import {
  DEFAULT_PAGES_VISUAL_THEME,
  normalizePagesVisualTheme,
} from "../presentation/visual-theme.js";
import {
  evaluatePageFields,
  validatePageFields,
} from "./page-field-evaluation.js";
import { composePhysicalSectionPages } from "./physical-pages.js";
import { DEFAULT_PAGES_LABELS } from "../presentation/labels.js";
import { sectionNeedsLeadingBlankPage } from "./page-placement.js";
import { DEFAULT_PAGE_SECTION_START } from "../model/page-section-start.js";
import type {
  PageSectionComposeArtifact,
  PageSectionSpec,
  PagesComposeArtifact,
  PagesComposeDiagnostic,
  PagesComposeOptions,
  PagesPaginationStats,
  VisualPage,
} from "./pages-compose-types.js";
import { fragmentPageSection } from "./section-fragmentation.js";
import { reuseVisualPages } from "./visual-page-reuse.js";

export type {
  PageFieldRegion,
  PageFieldSpec,
  PageSectionComposeArtifact,
  PageSectionSpec,
  PageTemplateFlowSpec,
  PageTemplateFlows,
  PagesComposeArtifact,
  PagesComposeDiagnostic,
  PagesComposeOptions,
  PagesPaginationMode,
  PagesPaginationStats,
  PagesVisualPageStats,
  VisualPage,
} from "./pages-compose-types.js";

export const DEFAULT_PAGE_GAP = 24;

type PagesLinearFlowFragmenter =
  CanvasDocumentComposeContext["fragmentLinearFlow"];

/**
 * Product page composition over Render Kernel's accepted linear-flow fragmentation
 * artifact. Direct callers use the same Kernel helper as the Surface context.
 */
export function composePagesDocument(
  sections: readonly PageSectionSpec[],
  flows: readonly CanvasFlowArtifact[],
  options: PagesComposeOptions,
  previousAccepted: PagesComposeArtifact | null = null,
  fragmentLinearFlow: PagesLinearFlowFragmenter,
): PagesComposeArtifact {
  const pageGap = options.pageGap ?? DEFAULT_PAGE_GAP;
  const surfaceEdgeGap = options.surfaceEdgeGap ?? 0;
  const visualTheme = normalizePagesVisualTheme(
    options.visualTheme ?? DEFAULT_PAGES_VISUAL_THEME,
  );
  const activeEditingRegion = options.activeEditingRegion ?? {
    kind: "body" as const,
  };
  assertPagesNonNegativeFinite(pageGap, "pageGap");
  assertPagesNonNegativeFinite(surfaceEdgeGap, "surfaceEdgeGap");
  assertPositiveFinite(options.viewportWidth, "viewportWidth");
  const flowsById = new Map(flows.map((flow) => [flow.id, flow]));
  if (flowsById.size !== flows.length) {
    throw new Error("Pages compose flow ids must be unique");
  }

  const pages: VisualPage[] = [];
  const diagnostics: PagesComposeDiagnostic[] = [];
  const paginationStats: PagesPaginationStats[] = [];
  const sectionArtifacts = new Map<string, PageSectionComposeArtifact>();
  let surfaceY = surfaceEdgeGap;
  let maximumPageWidth = 0;
  let lastLogicalPageNumber = 0;

  for (
    let sectionIndex = 0;
    sectionIndex < sections.length;
    sectionIndex += 1
  ) {
    const section = sections[sectionIndex]!;
    if (sectionArtifacts.has(section.key)) {
      throw new Error("Pages compose section identities must be unique");
    }
    validatePageFields(section);
    const fragmented = fragmentPageSection({
      section,
      firstPageNumber:
        pages.length +
        1 +
        (sectionNeedsLeadingBlankPage(
          section.sectionStart ?? DEFAULT_PAGE_SECTION_START,
          pages.length,
        )
          ? 1
          : 0),
      flowsById,
      previousArtifact: previousAccepted?.sectionArtifacts.get(section.key),
      changedBlockKeys: options.changedBlockKeys,
      intrinsicChangedBlockKeys: options.intrinsicChangedBlockKeys,
      fragmentLinearFlow,
    });
    sectionArtifacts.set(section.key, fragmented.artifact);
    paginationStats.push(fragmented.stats);
    diagnostics.push(...fragmented.diagnostics);

    const physicalPages = composePhysicalSectionPages({
      section,
      sectionIndex,
      sectionCount: sections.length,
      artifact: fragmented.artifact,
      geometry: fragmented.geometry,
      existingPageCount: pages.length,
      previousLogicalPageNumber: lastLogicalPageNumber,
      surfaceY,
      pageGap,
      surfaceEdgeGap,
      viewportWidth: options.viewportWidth,
      visualTheme,
      activeEditingRegion,
      showEditingGuides: options.showEditingGuides === true,
      labels: options.labels ?? DEFAULT_PAGES_LABELS,
    });
    pages.push(...physicalPages.pages);
    diagnostics.push(...physicalPages.diagnostics);
    surfaceY = physicalPages.nextSurfaceY;
    lastLogicalPageNumber = physicalPages.lastLogicalPageNumber;
    maximumPageWidth = Math.max(maximumPageWidth, section.format.size.width);
  }

  const fieldEvaluation = evaluatePageFields(pages, sections, diagnostics);
  const visualPageReuse = reuseVisualPages(
    fieldEvaluation.pages,
    previousAccepted?.pages ?? [],
  );
  const acceptedPages = visualPageReuse.pages;
  const height =
    pages.length === 0 ? 0 : Math.max(0, surfaceY - pageGap + surfaceEdgeGap);
  return Object.freeze({
    width: Math.max(
      options.viewportWidth,
      maximumPageWidth + surfaceEdgeGap * 2,
    ),
    height,
    targets: Object.freeze(acceptedPages.map((page) => page.target)),
    pages: acceptedPages,
    diagnostics: Object.freeze(diagnostics),
    paginationStats: Object.freeze(paginationStats),
    visualPageStats: Object.freeze({
      totalPages: acceptedPages.length,
      reusedPages: visualPageReuse.reusedPages,
      rebuiltPages: acceptedPages.length - visualPageReuse.reusedPages,
      fieldIndexScannedPages: fieldEvaluation.scannedPages,
    }),
    sectionArtifacts: snapshotPagesReadonlyMap(sectionArtifacts),
  });
}

function assertPositiveFinite(value: number, label: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${label} must be a positive finite number`);
  }
}

/** Shared numeric guard for Pages config and compose options. */
export function assertPagesNonNegativeFinite(
  value: number,
  label: string,
): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${label} must be a non-negative finite number`);
  }
}
