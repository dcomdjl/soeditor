import type { PageRegionLayout } from "../model/page-region-layout.js";
import type {
  CanvasFlowArtifact,
  CanvasFragmentBreakPolicy,
  CanvasLinearFlowFragmentationArtifact,
  CanvasPlacementPlan,
  CanvasVisualTarget,
} from "@soeditor/surface-canvas/extension";

import type { PagesActiveEditingRegion } from "../editing/active-region.js";
import type {
  PageFieldAlignment,
  PageFieldKind,
  PageFieldNumberFormat,
} from "../fields/page-field-model.js";
import type { PageFormat } from "../model/page-format.js";
import type { PageColumns } from "../model/page-columns.js";
import type { PageNumbering } from "../model/page-numbering.js";
import type { PageSectionStart } from "../model/page-section-start.js";
import type {
  PageTemplateId,
  PageTemplateOptions,
} from "../model/page-template.js";
import type { PagesVisualTheme } from "../presentation/visual-theme.js";
import type { PagesLabels } from "../presentation/labels.js";

export type PageFieldRegion = "header" | "footer";

/** Immutable field expression snapshot captured from one section region. */
export interface PageFieldSpec {
  readonly key: string;
  readonly kind: PageFieldKind;
  readonly reservedDigits: number;
  readonly alignment: PageFieldAlignment;
  readonly numberFormat?: PageFieldNumberFormat;
  readonly region: PageFieldRegion;
  /** Section-local template whose story owns this expression. */
  readonly templateId: string;
}

/** Flow identities and effective ownership of one section-local template. */
export interface PageTemplateFlowSpec {
  readonly headerEmpty?: boolean;
  readonly footerEmpty?: boolean;
  readonly headerFlowId: string;
  readonly footerFlowId: string;
  /** Authoritative section key owning the header story (differs when linked). */
  readonly headerOwnerSectionKey?: string;
  readonly headerOwnerTemplateId?: PageTemplateId;
  readonly headerLinkedFromPrevious?: boolean;
  readonly headerEditable?: boolean;
  /** Authoritative section key owning the footer story (differs when linked). */
  readonly footerOwnerSectionKey?: string;
  readonly footerOwnerTemplateId?: PageTemplateId;
  readonly footerLinkedFromPrevious?: boolean;
  readonly footerEditable?: boolean;
}

export interface PageSectionSpec {
  readonly key: string;
  readonly format: PageFormat;
  readonly columns?: PageColumns;
  readonly sectionStart?: PageSectionStart;
  readonly numbering?: PageNumbering;
  readonly bodyFlowId: string;
  /** Enabled templates only, always including `default`. */
  readonly templates: ReadonlyMap<string, PageTemplateFlowSpec>;
  /** Word/Google-Docs variant and link switches; omitted means only `default`. */
  readonly templateOptions?: PageTemplateOptions;
  /** Pages maps its persisted NodeState to Render Kernel's product-neutral policy DTO. */
  readonly breakPolicies?: ReadonlyMap<string, CanvasFragmentBreakPolicy>;
  /** Source identities whose accepted inline boundary is a forced break. */
  readonly forcedBreakSourceKeys?: ReadonlySet<string>;
  readonly pageFields?: readonly PageFieldSpec[];
}

export interface PagesComposeOptions {
  readonly showEditingGuides?: boolean;
  readonly viewportWidth: number;
  readonly pageGap?: number;
  /** View-only gap around the outermost Canvas page targets. */
  readonly surfaceEdgeGap?: number;
  readonly visualTheme?: PagesVisualTheme;
  /** View-only copy for Canvas activation hints and region labels. */
  readonly labels?: PagesLabels;
  /** Selection-derived Pages view state; defaults to the body story. */
  readonly activeEditingRegion?: PagesActiveEditingRegion;
  readonly changedBlockKeys?: ReadonlySet<string>;
  readonly intrinsicChangedBlockKeys?: ReadonlySet<string>;
}

export interface VisualPage {
  readonly id: string;
  /** 1-based physical page index across the entire document. */
  readonly pageNumber: number;
  /** 1-based logical page number after applying section restart/startAt rules. */
  readonly logicalPageNumber: number;
  /** Formatted logical page number according to section pageNumbering.format. */
  readonly formattedPageNumber: string;
  readonly sectionKey: string;
  /** 0-based section index in document order. */
  readonly sectionIndex: number;
  readonly sectionPageNumber: number;
  /** Formatted section-local page number according to section pageNumbering.format. */
  readonly formattedSectionPageNumber: string;
  readonly isBlank: boolean;
  /** Null only for derived parity blank pages with no source-backed stories. */
  readonly templateId: PageTemplateId | null;
  readonly bodySourceStart: number;
  readonly bodySourceEnd: number;
  readonly target: CanvasVisualTarget;
}

export interface PagesComposeDiagnostic {
  readonly code:
    | "PAGE_LINE_OVERFLOW"
    | "PAGE_BODY_INLINE_OVERFLOW"
    | "PAGE_HEADER_OVERFLOW"
    | "PAGE_HEADER_INLINE_OVERFLOW"
    | "PAGE_FOOTER_OVERFLOW"
    | "PAGE_FOOTER_INLINE_OVERFLOW"
    | "PAGE_KEEP_CONSTRAINT_OVERFLOW"
    | "PAGE_WIDOW_ORPHAN_CONSTRAINT"
    | "PAGE_GRID_AVOID_RELAXED"
    | "PAGE_GRID_ATOM_OVERFLOW"
    | "PAGE_GRID_HEADER_NO_BODY_SPACE"
    | "PAGE_GRID_HEADER_SPAN_CONFLICT"
    | "PAGE_GRID_NO_PROGRESS"
    | "PAGE_GRID_MINIMUM_UNITS_CONSTRAINT"
    | "PAGE_FIELD_CAPACITY";
  readonly sectionKey: string;
  readonly blockKey?: string;
  readonly nodeKey?: string;
  readonly message: string;
}

/** Resolved flows and paint heights of one section-local template. */
export interface PageTemplateFlows {
  readonly headerFlow: CanvasFlowArtifact;
  readonly footerFlow: CanvasFlowArtifact;
  readonly headerHeight: number;
  readonly footerHeight: number;
}

export interface PageSectionComposeArtifact {
  /** Accepted region layout of each composed template. */
  readonly regionLayouts: ReadonlyMap<string, PageRegionLayout>;
  readonly columns: PageColumns;
  /** Single owner for all resolved header/footer stories, including default. */
  readonly templateFlows: ReadonlyMap<string, PageTemplateFlows>;
  /** Owns the body flow, policies and checkpoints; never retained in a closure. */
  readonly bodyFragmentation: CanvasLinearFlowFragmentationArtifact;
}

export interface PagesComposeArtifact extends CanvasPlacementPlan {
  readonly pages: readonly VisualPage[];
  readonly diagnostics: readonly PagesComposeDiagnostic[];
  readonly paginationStats: readonly PagesPaginationStats[];
  readonly visualPageStats: PagesVisualPageStats;
  readonly sectionArtifacts: ReadonlyMap<string, PageSectionComposeArtifact>;
}

export interface PagesVisualPageStats {
  readonly totalPages: number;
  readonly reusedPages: number;
  readonly rebuiltPages: number;
  /** One flat field-index pass, or zero when no section declares fields. */
  readonly fieldIndexScannedPages: number;
}

export type PagesPaginationMode =
  "full" | "exact-cache" | "geometry-reuse" | "incremental" | "full-fallback";

export interface PagesPaginationStats {
  readonly sectionKey: string;
  readonly mode: PagesPaginationMode;
  /** Render Kernel linear fragmentainers; one physical page may own multiple columns. */
  readonly totalFragmentainers: number;
  readonly reusedPrefixFragmentainers: number;
  readonly recomputedFragmentainers: number;
  readonly reusedSuffixFragmentainers: number;
  /** Render Kernel fragmentation source objects inspected by this compose. */
  readonly scannedObjects: number;
  readonly scannedUnits: number;
  readonly stablePointReached: boolean;
}
