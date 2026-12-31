import type {
  CanvasDocumentComposeContext,
  CanvasFlowArtifact,
  CanvasFragmentBreakPolicy,
  CanvasFragmentationDiagnostic,
  CanvasLinearFlowFragmentationArtifact,
} from "@soeditor/surface-canvas/extension";

type PagesLinearFlowFragmenter =
  CanvasDocumentComposeContext["fragmentLinearFlow"];

import {
  resolvePageRegionLayout,
  type PageRegionLayout,
} from "../model/page-region-layout.js";
import {
  DEFAULT_PAGE_COLUMNS,
  normalizePageColumns,
  pageColumnWidth,
} from "../model/page-columns.js";
import { flowPaintHeight } from "./page-placement.js";
import { pageTemplateForId, selectPageTemplate } from "./page-template.js";
import type {
  PageSectionComposeArtifact,
  PageSectionSpec,
  PageTemplateFlows,
  PagesComposeDiagnostic,
  PagesPaginationStats,
} from "./pages-compose-types.js";
import {
  snapshotPagesReadonlyMap,
  snapshotPagesReadonlySet,
} from "./runtime-readonly-collections.js";

const EMPTY_BREAK_POLICIES: ReadonlyMap<string, CanvasFragmentBreakPolicy> =
  snapshotBreakPolicies([]);
const EMPTY_FORCED_BREAK_SOURCE_KEYS: ReadonlySet<string> =
  snapshotPagesReadonlySet([]);

export interface PageSectionFragmentationGeometry {
  readonly bodyTop: number;
  readonly bodyBottom: number;
  /** Full body/header/footer region width between physical page margins. */
  readonly pageContentWidth: number;
  /** Inline size of one equal-width body column. */
  readonly bodyColumnWidth: number;
  readonly bodyColumnCount: number;
  readonly bodyColumnGap: number;
  readonly contentHeight: number;
  readonly headerRegionHeight: number;
  readonly footerRegionHeight: number;
}

export interface PageSectionFragmentationResult {
  readonly artifact: PageSectionComposeArtifact;
  /** Region geometry of each composed template; pages use their own template's. */
  readonly geometry: ReadonlyMap<string, PageSectionFragmentationGeometry>;
  readonly stats: PagesPaginationStats;
  readonly diagnostics: readonly PagesComposeDiagnostic[];
}

/**
 * Adapts one Pages section to Render Kernel's product-neutral linear fragmenter.
 * This owner is the only Pages composition module that creates fragmentainers
 * or translates Render Kernel fragmentation diagnostics/statistics.
 */
export function fragmentPageSection(input: {
  readonly section: PageSectionSpec;
  /** Document-wide number of the section's first non-blank physical page. */
  readonly firstPageNumber: number;
  readonly flowsById: ReadonlyMap<string, CanvasFlowArtifact>;
  readonly previousArtifact?: PageSectionComposeArtifact | undefined;
  readonly changedBlockKeys?: ReadonlySet<string> | undefined;
  readonly intrinsicChangedBlockKeys?: ReadonlySet<string> | undefined;
  readonly fragmentLinearFlow: PagesLinearFlowFragmenter;
}): PageSectionFragmentationResult {
  const { section } = input;
  const columns = normalizePageColumns(section.columns ?? DEFAULT_PAGE_COLUMNS);
  const body = requireFlow(input.flowsById, section.bodyFlowId, section.key);
  const templateFlows = new Map<string, PageTemplateFlows>();
  for (const templateId of section.templates.keys()) {
    const templateSpec = pageTemplateForId(section, templateId);
    if (templateSpec === null) {
      continue;
    }
    const templateHeader = requireFlow(
      input.flowsById,
      templateSpec.headerFlowId,
      section.key,
    );
    const templateFooter = requireFlow(
      input.flowsById,
      templateSpec.footerFlowId,
      section.key,
    );
    templateFlows.set(
      templateId,
      Object.freeze({
        headerFlow: templateHeader,
        footerFlow: templateFooter,
        headerHeight: section.templates.get(templateId)?.headerEmpty
          ? 0
          : flowPaintHeight(templateHeader),
        footerHeight: section.templates.get(templateId)?.footerEmpty
          ? 0
          : flowPaintHeight(templateFooter),
      }),
    );
  }
  const { size, margins } = section.format;
  if (templateFlows.size === 0)
    throw new Error(`Pages section ${section.key} has no template flows`);
  // Each template reserves only its own header/footer extent, so a tall
  // first-page header never pushes the body down on the section's other pages.
  const regionLayouts = new Map<string, PageRegionLayout>();
  const geometries = new Map<string, PageSectionFragmentationGeometry>();
  for (const [templateId, template] of templateFlows) {
    const regions = resolvePageRegionLayout(
      section.format,
      template,
      body.metrics.lineHeight,
    );
    regionLayouts.set(templateId, regions);
    geometries.set(
      templateId,
      Object.freeze({
        bodyTop: regions.bodyTop,
        bodyBottom: regions.bodyBottom,
        pageContentWidth: size.width - margins.left - margins.right,
        bodyColumnWidth: pageColumnWidth(section.format, columns),
        bodyColumnCount: columns.count,
        bodyColumnGap: columns.gap,
        contentHeight: regions.bodyHeight,
        headerRegionHeight: regions.headerRegionHeight,
        footerRegionHeight: regions.footerRegionHeight,
      }),
    );
  }
  const geometryForFragmentainer = (
    index: number,
  ): PageSectionFragmentationGeometry => {
    const sectionPageIndex = Math.floor(index / columns.count);
    const template = selectPageTemplate(section, {
      pageNumber: input.firstPageNumber + sectionPageIndex,
      sectionPageNumber: sectionPageIndex + 1,
    });
    return geometries.get(template.id)!;
  };
  const breakPolicies = snapshotBreakPolicies(
    section.breakPolicies ?? EMPTY_BREAK_POLICIES,
  );
  const forcedBreakSourceKeys = snapshotPagesReadonlySet(
    section.forcedBreakSourceKeys ?? EMPTY_FORCED_BREAK_SOURCE_KEYS,
  );
  const bodyFragmentation = input.fragmentLinearFlow({
    flow: body,
    fragmentainerAt(index) {
      const geometry = geometryForFragmentainer(index);
      return Object.freeze({
        id: `section:${section.key}:body:${index}`,
        rect: Object.freeze({
          x: 0,
          y: 0,
          width: geometry.bodyColumnWidth,
          height: geometry.contentHeight,
        }),
        blockSize: geometry.contentHeight,
        writingMode: "horizontal-tb" as const,
      });
    },
    breakPolicies,
    forcedBreakSourceKeys,
    intrinsicChangedObjectKeys:
      input.intrinsicChangedBlockKeys ?? input.changedBlockKeys ?? new Set(),
    // Kernel proves capacity and source identity; Pages does not maintain a
    // second cache-validity model based on unrelated paper/template settings.
    previousAcceptedArtifact: input.previousArtifact?.bodyFragmentation ?? null,
  });
  const diagnostics = Object.freeze(
    bodyFragmentation.diagnostics.map((diagnostic) =>
      mapFragmentationDiagnostic(section.key, diagnostic),
    ),
  );
  const artifact: PageSectionComposeArtifact = Object.freeze({
    regionLayouts: snapshotPagesReadonlyMap(regionLayouts),
    columns,
    templateFlows: snapshotPagesReadonlyMap(templateFlows),
    bodyFragmentation,
  });

  return Object.freeze({
    artifact,
    geometry: snapshotPagesReadonlyMap(geometries),
    stats: mapPaginationStats(section.key, bodyFragmentation),
    diagnostics,
  });
}

function mapFragmentationDiagnostic(
  sectionKey: string,
  diagnostic: CanvasFragmentationDiagnostic,
): PagesComposeDiagnostic {
  const gridCode = {
    GRID_AVOID_RELAXED: "PAGE_GRID_AVOID_RELAXED",
    GRID_ATOM_OVERFLOW: "PAGE_GRID_ATOM_OVERFLOW",
    GRID_HEADER_NO_BODY_SPACE: "PAGE_GRID_HEADER_NO_BODY_SPACE",
    GRID_HEADER_SPAN_CONFLICT: "PAGE_GRID_HEADER_SPAN_CONFLICT",
    GRID_NO_PROGRESS: "PAGE_GRID_NO_PROGRESS",
    GRID_MINIMUM_UNITS_CONSTRAINT: "PAGE_GRID_MINIMUM_UNITS_CONSTRAINT",
  } as const;
  const code =
    diagnostic.code in gridCode
      ? gridCode[diagnostic.code as keyof typeof gridCode]
      : diagnostic.code === "FRAGMENT_CONSTRAINT"
        ? diagnostic.constraint === "minimum-units"
          ? ("PAGE_WIDOW_ORPHAN_CONSTRAINT" as const)
          : ("PAGE_KEEP_CONSTRAINT_OVERFLOW" as const)
        : ("PAGE_LINE_OVERFLOW" as const);
  return Object.freeze({
    code,
    sectionKey,
    ...(diagnostic.ownerKey === undefined
      ? {}
      : { blockKey: diagnostic.ownerKey }),
    message: diagnostic.message,
  });
}

function snapshotBreakPolicies(
  policies: Iterable<readonly [string, CanvasFragmentBreakPolicy]>,
): ReadonlyMap<string, CanvasFragmentBreakPolicy> {
  return snapshotPagesReadonlyMap(
    [...policies].map(([key, policy]) =>
      Object.freeze([key, Object.freeze({ ...policy })] as const),
    ),
  );
}

function mapPaginationStats(
  sectionKey: string,
  artifact: CanvasLinearFlowFragmentationArtifact,
): PagesPaginationStats {
  const stats = artifact.stats;
  return Object.freeze({
    sectionKey,
    mode: stats.mode,
    totalFragmentainers: stats.totalFragmentainers,
    reusedPrefixFragmentainers: stats.reusedPrefixFragmentainers,
    recomputedFragmentainers: stats.recomputedFragmentainers,
    reusedSuffixFragmentainers: stats.reusedSuffixFragmentainers,
    scannedObjects: stats.scannedObjects,
    scannedUnits: stats.scannedUnits,
    stablePointReached: stats.stablePointReached,
  });
}

function requireFlow(
  flows: ReadonlyMap<string, CanvasFlowArtifact>,
  id: string,
  sectionKey: string,
): CanvasFlowArtifact {
  const flow = flows.get(id);
  if (flow === undefined) {
    throw new Error(`Pages section ${sectionKey} is missing flow ${id}`);
  }
  return flow;
}
