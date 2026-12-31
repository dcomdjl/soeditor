import type { CanvasVisualFragmentPlacement } from "@soeditor/surface-canvas/extension";

import type { PagesActiveEditingRegion } from "../editing/active-region.js";
import {
  createBodyPlacement,
  createPlacement,
  selectionActivationFor,
  flowPaintHeight,
} from "./page-placement.js";
import type {
  PageSectionComposeArtifact,
  PageSectionSpec,
} from "./pages-compose-types.js";
import type { PageSectionFragmentationGeometry } from "./section-fragmentation.js";
import type { PageBodyFragment } from "./column-pages.js";
import { pageRegionRects } from "../presentation/editing-guides.js";
import type { PagesLabels } from "../presentation/labels.js";

/**
 * Materializes one physical page's source-backed story placements. This owner
 * knows body/header/footer source geometry but not page target/chrome geometry.
 */
export function createPageStoryPlacements(input: {
  readonly pageId: string;
  readonly section: PageSectionSpec;
  readonly artifact: PageSectionComposeArtifact;
  readonly geometry: PageSectionFragmentationGeometry;
  readonly bodyFragments: readonly PageBodyFragment[];
  readonly templateId: string;
  readonly activeEditingRegion: PagesActiveEditingRegion;
  readonly labels: PagesLabels;
}): readonly CanvasVisualFragmentPlacement[] {
  const { pageId, section, artifact, geometry, bodyFragments } = input;
  const { size, margins, headerDistance, footerDistance } = section.format;
  const regions = pageRegionRects(section.format, geometry);
  const body = artifact.bodyFragmentation.flow;
  const templateSpec = section.templates.get(input.templateId);
  const templateFlows = artifact.templateFlows.get(input.templateId);
  if (templateFlows === undefined) {
    throw new Error(
      `Pages section ${section.key} is missing resolved flows for template ${input.templateId}`,
    );
  }
  const { headerFlow: header, footerFlow: footer } = templateFlows;
  const headerHeight = flowPaintHeight(header);
  const footerHeight = flowPaintHeight(footer);
  const headerOwnerSectionKey =
    templateSpec?.headerOwnerSectionKey ?? section.key;
  const headerOwnerTemplateId =
    templateSpec?.headerOwnerTemplateId ?? input.templateId;
  const footerOwnerSectionKey =
    templateSpec?.footerOwnerSectionKey ?? section.key;
  const footerOwnerTemplateId =
    templateSpec?.footerOwnerTemplateId ?? input.templateId;
  const headerEditable = templateSpec?.headerEditable !== false;
  const footerEditable = templateSpec?.footerEditable !== false;

  const bodySelectionActivation = selectionActivationFor(
    input.activeEditingRegion,
    section.key,
    "body",
  );
  const headerSelectionActivation = headerEditable
    ? selectionActivationFor(
        input.activeEditingRegion,
        headerOwnerSectionKey,
        "header",
        headerOwnerTemplateId,
      )
    : ("double-click" as const);
  const footerSelectionActivation = footerEditable
    ? selectionActivationFor(
        input.activeEditingRegion,
        footerOwnerSectionKey,
        "footer",
        footerOwnerTemplateId,
      )
    : ("double-click" as const);

  const bodyPlacements = bodyFragments.flatMap((bodyFragment, columnIndex) =>
    createBodyColumnPlacements({
      pageId,
      sectionKey: section.key,
      body,
      bodyFragment,
      columnIndex,
      targetX:
        margins.left +
        columnIndex * (geometry.bodyColumnWidth + geometry.bodyColumnGap),
      targetY: geometry.bodyTop,
      availableWidth: geometry.bodyColumnWidth,
      availableHeight: geometry.contentHeight,
      selectionActivation: bodySelectionActivation,
      activationHint: input.labels.editBodyHint,
    }),
  );

  return Object.freeze([
    ...bodyPlacements,
    createPlacement({
      id: `${pageId}:header`,
      ...(headerEditable
        ? {
            interactionRect: regions.header,
            activationHint: input.labels.editHeaderHint,
          }
        : {}),
      flowId: header.id,
      sourceX: 0,
      sourceY: 0,
      targetX: margins.left,
      targetY: headerDistance,
      width: header.metrics.inlineSize,
      height: headerHeight,
      selectionActivation: headerSelectionActivation,
      ...(header.metrics.inlineSize > geometry.pageContentWidth ||
      headerHeight > geometry.headerRegionHeight
        ? {
            clip: Object.freeze({
              x: 0,
              y: 0,
              width: Math.min(
                header.metrics.inlineSize,
                geometry.pageContentWidth,
              ),
              height: Math.min(headerHeight, geometry.headerRegionHeight),
            }),
            overflow: "clip" as const,
          }
        : {}),
    }),
    createPlacement({
      id: `${pageId}:footer`,
      ...(footerEditable
        ? {
            interactionRect: regions.footer,
            activationHint: input.labels.editFooterHint,
          }
        : {}),
      flowId: footer.id,
      sourceX: 0,
      sourceY: 0,
      targetX: margins.left,
      targetY: size.height - footerDistance - footerHeight,
      width: footer.metrics.inlineSize,
      height: footerHeight,
      selectionActivation: footerSelectionActivation,
      ...(footer.metrics.inlineSize > geometry.pageContentWidth ||
      footerHeight > geometry.footerRegionHeight
        ? {
            clip: Object.freeze({
              x: 0,
              y: Math.max(0, footerHeight - geometry.footerRegionHeight),
              width: Math.min(
                footer.metrics.inlineSize,
                geometry.pageContentWidth,
              ),
              height: Math.min(footerHeight, geometry.footerRegionHeight),
            }),
            overflow: "clip" as const,
          }
        : {}),
    }),
  ]);
}

function createBodyColumnPlacements(input: {
  readonly pageId: string;
  readonly sectionKey: string;
  readonly body: PageSectionComposeArtifact["bodyFragmentation"]["flow"];
  readonly bodyFragment: PageBodyFragment;
  readonly columnIndex: number;
  readonly targetX: number;
  readonly targetY: number;
  readonly availableWidth: number;
  readonly availableHeight: number;
  readonly selectionActivation: CanvasVisualFragmentPlacement["selectionActivation"];
  readonly activationHint: string;
}): readonly CanvasVisualFragmentPlacement[] {
  const layoutFragment = input.bodyFragment.layoutFragment;
  if (layoutFragment !== undefined) {
    const placement = createBodyPlacement({
      pageId: input.pageId,
      placementId:
        input.columnIndex === 0 ? "body" : `body:${input.columnIndex}`,
      sectionKey: input.sectionKey,
      flowId: input.body.id,
      sourceStart: 0,
      sourceEnd: layoutFragment.height,
      targetX: input.targetX,
      targetY: input.targetY,
      width: layoutFragment.width,
      availableWidth: input.availableWidth,
      availableHeight: input.availableHeight,
      fragment: layoutFragment,
      selectionActivation: input.selectionActivation,
      activationHint: input.activationHint,
    });
    return Object.freeze(placement === null ? [] : [placement]);
  }
  const bodyPlacement = createBodyPlacement({
    pageId: input.pageId,
    placementId: input.columnIndex === 0 ? "body" : `body:${input.columnIndex}`,
    sectionKey: input.sectionKey,
    flowId: input.body.id,
    sourceStart: input.bodyFragment.sourceStart,
    sourceEnd: input.bodyFragment.sourceEnd,
    targetX: input.targetX,
    targetY: input.targetY,
    width: input.body.metrics.inlineSize,
    availableWidth: input.availableWidth,
    availableHeight: input.availableHeight,
    selectionActivation: input.selectionActivation,
    activationHint: input.activationHint,
  });
  return Object.freeze(bodyPlacement === null ? [] : [bodyPlacement]);
}
