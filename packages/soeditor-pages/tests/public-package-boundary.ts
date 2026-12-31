import {
  CONFIGURE_PAGE_NUMBERS_COMMAND,
  CSS_PIXELS_PER_INCH,
  DEFAULT_BLOCK_PAGINATION_POLICY,
  DEFAULT_PAGES_EDITING_POLICY,
  DEFAULT_PAGES_VISUAL_THEME,
  DEFAULT_PAGE_FORMAT,
  DEFAULT_PAGE_NUMBERING,
  INSERT_SECTION_BREAK_COMMAND,
  PAGE_MARGIN_PRESETS,
  PAGE_SIZE_PRESETS,
  PagesExtension,
  SET_PAGE_REGION_LINK_COMMAND,
  UPDATE_PAGE_FORMAT_COMMAND,
  $createPageFieldNode,
  $createPageSectionNode,
  $getPageStoryAddress,
  $getPageTemplateFooter,
  $getPageTemplateHeader,
  $getPageTemplateIds,
  $resolveEffectivePageRegion,
  formatPageNumber,
  getPagesLayoutSummary,
  getPagesSectionRegionMetrics,
  normalizeBlockPaginationPolicy,
  normalizePageFormat,
  pageColumnWidth,
  registerPagesLayoutSummaryListener,
  type BlockPaginationPolicy,
  type PageColumns,
  type PageColumnsInput,
  type PageFieldInput,
  type PageFieldKind,
  type PageFormat,
  type PageFormatInput,
  type PageMargins,
  type PageNumberFormat,
  type PageNumbering,
  type PageOrientation,
  type PageSectionNodeInput,
  type PageSectionStart,
  type PageSize,
  type PageSizePresetName,
  type PageSlotName,
  type PageStoryAddress,
  type PageStoryKind,
  type PageTemplateId,
  type PageTemplateOptions,
  type PageTemplateOptionsInput,
  type PagesConfig,
  type PagesEditingPolicy,
  type PagesLayoutPageSummary,
  type PagesLayoutSummary,
  type PagesLayoutSummaryListener,
  type PagesPaginationMode,
  type PagesPaginationStats,
  type PagesSectionRegionMetrics,
  type PagesVisualPageStats,
  type PagesVisualTheme,
} from "../src/index.js";
import {
  createPagesController,
  type PagesController,
  type PagesControllerSnapshot,
} from "../src/plugins/pages/index.js";
import {
  mountPagesHeaderFooterBar,
  type PagesHeaderFooterBarOptions,
} from "../src/ui/dom/index.js";

export type PublicPackageBoundarySmoke = {
  readonly extension: typeof PagesExtension;
  readonly createController: typeof createPagesController;
  readonly controller: PagesController;
  readonly controllerSnapshot: PagesControllerSnapshot;
  readonly mountBar: typeof mountPagesHeaderFooterBar;
  readonly barOptions: PagesHeaderFooterBarOptions;
  readonly config: PagesConfig;
  readonly policy: PagesEditingPolicy;
  readonly defaultPolicy: typeof DEFAULT_PAGES_EDITING_POLICY;
  readonly theme: PagesVisualTheme;
  readonly defaultTheme: typeof DEFAULT_PAGES_VISUAL_THEME;
  readonly defaultBlockPaginationPolicy: typeof DEFAULT_BLOCK_PAGINATION_POLICY;
  readonly defaultPageFormat: typeof DEFAULT_PAGE_FORMAT;
  readonly defaultPageNumbering: typeof DEFAULT_PAGE_NUMBERING;
  readonly sizePresets: typeof PAGE_SIZE_PRESETS;
  readonly marginPresets: typeof PAGE_MARGIN_PRESETS;
  readonly cssPixelsPerInch: typeof CSS_PIXELS_PER_INCH;
  readonly formatPageNumber: typeof formatPageNumber;
  readonly normalizeBlockPaginationPolicy: typeof normalizeBlockPaginationPolicy;
  readonly normalizePageFormat: typeof normalizePageFormat;
  readonly getPageTemplateHeader: typeof $getPageTemplateHeader;
  readonly getPageTemplateFooter: typeof $getPageTemplateFooter;
  readonly getPageTemplateIds: typeof $getPageTemplateIds;
  readonly resolveEffectivePageRegion: typeof $resolveEffectivePageRegion;
  readonly createPageFieldNode: typeof $createPageFieldNode;
  readonly getLayoutSummary: typeof getPagesLayoutSummary;
  readonly getSectionRegionMetrics: typeof getPagesSectionRegionMetrics;
  readonly getPageStoryAddress: typeof $getPageStoryAddress;
  readonly registerLayoutSummaryListener: typeof registerPagesLayoutSummaryListener;
  readonly commands: readonly [
    typeof UPDATE_PAGE_FORMAT_COMMAND,
    typeof INSERT_SECTION_BREAK_COMMAND,
    typeof SET_PAGE_REGION_LINK_COMMAND,
    typeof CONFIGURE_PAGE_NUMBERS_COMMAND,
  ];
  readonly layoutSummary: PagesLayoutSummary;
  readonly layoutPageSummary: PagesLayoutPageSummary;
  readonly layoutSummaryListener: PagesLayoutSummaryListener;
  readonly sectionRegionMetrics: PagesSectionRegionMetrics;
  readonly storyAddress: PageStoryAddress;
  readonly storyKind: PageStoryKind;
  readonly sectionInput: PageSectionNodeInput;
  readonly blockPaginationPolicy: BlockPaginationPolicy;
  readonly templateOptions: PageTemplateOptions;
  readonly templateOptionsInput: PageTemplateOptionsInput;
  readonly templateId: PageTemplateId;
  readonly columns: PageColumns;
  readonly columnsInput: PageColumnsInput;
  readonly fieldInput: PageFieldInput;
  readonly fieldKind: PageFieldKind;
  readonly format: PageFormat;
  readonly formatInput: PageFormatInput;
  readonly margins: PageMargins;
  readonly numbering: PageNumbering;
  readonly numberFormat: PageNumberFormat;
  readonly orientation: PageOrientation;
  readonly size: PageSize;
  readonly sizePresetName: PageSizePresetName;
  readonly slotName: PageSlotName;
  readonly sectionStart: PageSectionStart;
  readonly paginationMode: PagesPaginationMode;
  readonly paginationStats: PagesPaginationStats;
  readonly visualPageStats: PagesVisualPageStats;
};

export const pageSectionInputSmoke = {
  format: { size: "A4" as const },
  columns: { count: 2, gap: 24 },
  sectionStart: "odd" as const,
  templateOptions: { differentFirstPage: true, differentOddEven: true },
} satisfies PageSectionNodeInput;

export const bodyColumnWidthSmoke: number = pageColumnWidth(
  DEFAULT_PAGE_FORMAT,
  { count: 2, gap: 24 },
);

export const paginationStatsSmoke = {
  sectionKey: "section",
  mode: "incremental",
  totalFragmentainers: 4,
  reusedPrefixFragmentainers: 2,
  recomputedFragmentainers: 1,
  reusedSuffixFragmentainers: 1,
  scannedObjects: 3,
  scannedUnits: 5,
  stablePointReached: true,
} satisfies PagesPaginationStats;
