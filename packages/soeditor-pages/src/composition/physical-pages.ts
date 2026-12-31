import type { PagesActiveEditingRegion } from "../editing/active-region.js";
import {
  DEFAULT_PAGE_NUMBERING,
  formatPageNumber,
} from "../model/page-numbering.js";
import { DEFAULT_PAGE_SECTION_START } from "../model/page-section-start.js";
import { DEFAULT_PAGE_TEMPLATE_OPTIONS } from "../model/page-template.js";
import type { PagesVisualTheme } from "../presentation/visual-theme.js";
import {
  formatActiveRegionGuideLabel,
  type PagesLabels,
} from "../presentation/labels.js";
import {
  sectionNeedsLeadingBlankPage,
  selectionActivationFor,
} from "./page-placement.js";
import { createPageAppearance, createPageTarget } from "./page-target.js";
import { selectPageTemplate } from "./page-template.js";
import { groupBodyFragmentsIntoPhysicalPages } from "./column-pages.js";
import type {
  PageSectionComposeArtifact,
  PageSectionSpec,
  PagesComposeDiagnostic,
  VisualPage,
} from "./pages-compose-types.js";
import type { PageSectionFragmentationGeometry } from "./section-fragmentation.js";
import { sectionOverflowDiagnostics } from "./section-overflow.js";
import { createPageStoryPlacements } from "./story-placement.js";
import { createPageEditingAppearance } from "../presentation/editing-guides.js";

export interface PhysicalPageSectionResult {
  readonly pages: readonly VisualPage[];
  readonly diagnostics: readonly PagesComposeDiagnostic[];
  readonly nextSurfaceY: number;
  readonly lastLogicalPageNumber: number;
}

/**
 * Materializes Pages-owned physical page targets from an already fragmented
 * section. It never invokes Render Kernel fragmentation and never mutates the accepted
 * artifact; source replicas and canonical fragments become ordinary visual
 * placements with explicit page-local coordinates.
 */
export function composePhysicalSectionPages(input: {
  readonly section: PageSectionSpec;
  readonly sectionIndex: number;
  readonly sectionCount: number;
  readonly artifact: PageSectionComposeArtifact;
  readonly geometry: ReadonlyMap<string, PageSectionFragmentationGeometry>;
  readonly existingPageCount: number;
  readonly previousLogicalPageNumber: number;
  readonly surfaceY: number;
  readonly pageGap: number;
  readonly surfaceEdgeGap: number;
  readonly viewportWidth: number;
  readonly visualTheme: PagesVisualTheme;
  readonly activeEditingRegion: PagesActiveEditingRegion;
  readonly showEditingGuides: boolean;
  readonly labels: PagesLabels;
}): PhysicalPageSectionResult {
  const { section, artifact, geometry } = input;
  const { size } = section.format;
  const { bodyFragmentation } = artifact;
  const numbering = section.numbering ?? DEFAULT_PAGE_NUMBERING;
  const templateOptions =
    section.templateOptions ?? DEFAULT_PAGE_TEMPLATE_OPTIONS;
  const diagnostics: PagesComposeDiagnostic[] = [
    ...sectionOverflowDiagnostics(section, artifact, geometry),
  ];
  const physicalBodyPages = groupBodyFragmentsIntoPhysicalPages(
    bodyFragmentation.fragments,
    artifact.columns.count,
  );
  const pages: VisualPage[] = [];
  const appearances = new Map(
    [...geometry].map(([templateId, templateGeometry]) => [
      templateId,
      createPageAppearance(section.format, input.visualTheme, templateGeometry),
    ]),
  );
  const blankAppearance = createPageAppearance(
    section.format,
    input.visualTheme,
  );
  let surfaceY = input.surfaceY;
  let logicalPageNumber =
    input.sectionIndex === 0
      ? numbering.startAt - 1
      : numbering.mode === "restart"
        ? numbering.startAt - 1
        : input.previousLogicalPageNumber;

  if (
    sectionNeedsLeadingBlankPage(
      section.sectionStart ?? DEFAULT_PAGE_SECTION_START,
      input.existingPageCount,
    )
  ) {
    const pageNumber = input.existingPageCount + 1;
    // Parity blank page belongs to the preceding numbering sequence before a
    // restarted section, or continues linearly otherwise.
    const blankLogicalPageNumber =
      numbering.mode === "restart"
        ? input.previousLogicalPageNumber + 1
        : ++logicalPageNumber;
    const pageId = `page:${section.key}:parity-blank`;
    const target = createPageTarget({
      id: pageId,
      ariaLabel: `Page ${pageNumber} (blank)`,
      viewportWidth: input.viewportWidth,
      surfaceEdgeGap: input.surfaceEdgeGap,
      surfaceY,
      width: size.width,
      height: size.height,
      placements: Object.freeze([]),
      appearance: blankAppearance,
    });
    pages.push(
      Object.freeze({
        id: pageId,
        pageNumber,
        logicalPageNumber: blankLogicalPageNumber,
        formattedPageNumber: formatPageNumber(
          blankLogicalPageNumber,
          numbering.format,
        ),
        sectionKey: section.key,
        sectionIndex: input.sectionIndex,
        sectionPageNumber: 0,
        formattedSectionPageNumber: "0",
        isBlank: true,
        templateId: null,
        bodySourceStart: 0,
        bodySourceEnd: 0,
        target,
      }),
    );
    surfaceY += size.height + input.pageGap;
  }

  for (
    let sectionPageIndex = 0;
    sectionPageIndex < physicalBodyPages.length;
    sectionPageIndex += 1
  ) {
    const bodyFragments = physicalBodyPages[sectionPageIndex]!;
    const firstBodyFragment = bodyFragments[0]!;
    const lastBodyFragment = bodyFragments.at(-1)!;
    const pageNumber = input.existingPageCount + pages.length + 1;
    const sectionPageNumber = sectionPageIndex + 1;
    logicalPageNumber += 1;
    const formattedPageNumber = formatPageNumber(
      logicalPageNumber,
      numbering.format,
    );
    const formattedSectionPageNumber = formatPageNumber(
      sectionPageNumber,
      numbering.format,
    );
    const pageId = `page:${section.key}:${sectionPageNumber}`;
    const template = selectPageTemplate(section, {
      pageNumber,
      sectionPageNumber,
    });
    const templateFlowSpec = section.templates.get(template.id);
    const pageGeometry = geometry.get(template.id)!;
    const appearance = appearances.get(template.id)!;
    const placements = createPageStoryPlacements({
      pageId,
      section,
      artifact,
      geometry: pageGeometry,
      bodyFragments,
      templateId: template.id,
      activeEditingRegion: input.activeEditingRegion,
      labels: input.labels,
    });
    const headerOwnerSectionKey =
      templateFlowSpec?.headerOwnerSectionKey ?? section.key;
    const headerOwnerTemplateId =
      templateFlowSpec?.headerOwnerTemplateId ?? template.id;
    const footerOwnerSectionKey =
      templateFlowSpec?.footerOwnerSectionKey ?? section.key;
    const footerOwnerTemplateId =
      templateFlowSpec?.footerOwnerTemplateId ?? template.id;
    const active = {
      body:
        selectionActivationFor(
          input.activeEditingRegion,
          section.key,
          "body",
        ) === undefined,
      header:
        templateFlowSpec?.headerEditable !== false &&
        selectionActivationFor(
          input.activeEditingRegion,
          headerOwnerSectionKey,
          "header",
          headerOwnerTemplateId,
        ) === undefined,
      footer:
        templateFlowSpec?.footerEditable !== false &&
        selectionActivationFor(
          input.activeEditingRegion,
          footerOwnerSectionKey,
          "footer",
          footerOwnerTemplateId,
        ) === undefined,
    };
    const activeRegionKind = active.header
      ? "header"
      : active.footer
        ? "footer"
        : null;
    const activeRegionLabel =
      activeRegionKind === null
        ? undefined
        : formatActiveRegionGuideLabel({
            labels: input.labels,
            kind: activeRegionKind,
            templateId: template.id,
            options: templateOptions,
            sectionNumber: input.sectionIndex + 1,
            sectionCount: input.sectionCount,
            linkedFromPrevious:
              activeRegionKind === "header"
                ? templateFlowSpec?.headerLinkedFromPrevious === true
                : templateFlowSpec?.footerLinkedFromPrevious === true,
          });
    const target = createPageTarget({
      id: pageId,
      ariaLabel: `Page ${pageNumber}`,
      viewportWidth: input.viewportWidth,
      surfaceEdgeGap: input.surfaceEdgeGap,
      surfaceY,
      width: size.width,
      height: size.height,
      placements: Object.freeze(placements),
      appearance: !input.showEditingGuides
        ? appearance
        : createPageEditingAppearance({
            paper: appearance,
            format: section.format,
            theme: input.visualTheme,
            labels: input.labels,
            layout: pageGeometry,
            active,
            ...(activeRegionLabel === undefined ? {} : { activeRegionLabel }),
          }),
    });
    pages.push(
      Object.freeze({
        id: pageId,
        pageNumber,
        logicalPageNumber,
        formattedPageNumber,
        sectionKey: section.key,
        sectionIndex: input.sectionIndex,
        sectionPageNumber,
        formattedSectionPageNumber,
        isBlank: false,
        templateId: template.id,
        bodySourceStart: firstBodyFragment.sourceStart,
        bodySourceEnd: lastBodyFragment.sourceEnd,
        target,
      }),
    );
    surfaceY += size.height + input.pageGap;
  }

  return Object.freeze({
    pages: Object.freeze(pages),
    diagnostics,
    nextSurfaceY: surfaceY,
    lastLogicalPageNumber: logicalPageNumber,
  });
}
