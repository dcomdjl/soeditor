import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  access,
  copyFile,
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import {
  exportTargets,
  moduleSpecifiers,
  workspacePackages,
} from "../scripts/package-artifacts.mjs";

import { kernelTestExports } from "./kernel-test-exports.mjs";

const execFileAsync = promisify(execFile);
const repositoryRoot = fileURLToPath(new URL("../", import.meta.url));
const packagesRoot = path.join(repositoryRoot, "packages");
const publicExportContract = Object.freeze({
  "@soeditor/table/ui/dom": {
    values: [
      "mountTableAuthoringDom",
      "mountTableControlsDom",
      "mountTableResizeDom",
      "readTableToolbarAnchor",
    ],
    types: [
      "TableDomMountOptions",
      "TableAuthoringDomOptions",
      "TableToolbarRect",
    ],
  },
  "@soeditor/table": {
    values: [
      "$getTableBorder",
      "$getTableCellBorder",
      "$getTableRowProperties",
      "$setTableRowProperties",
      "$setTableBorder",
      "$setTableCellBorder",
      "$setTableRowsProperties",
      "$setTableRowVisibleByName",
      "$getTableRowBreakInside",
      "$setTableRowBreakInside",
      "DEFAULT_TABLE_VISUAL_THEME",
      "MAX_TABLE_BORDER_WIDTH",
      "TableExtension",
    ],
    types: [
      "TableRowProperties",
      "TableConfig",
      "TableRowBreakInside",
      "TableVisualTheme",
      "TableBorderStyle",
    ],
  },
  "@soeditor/table/plugins/canvas": {
    values: ["TableCanvasPluginExtension"],
    types: [],
  },
  "@soeditor/table/plugins/toolbar": {
    values: ["createTableToolbarController"],
    types: [
      "TableToolbarController",
      "TableToolbarOptions",
      "TableToolbarSnapshot",
      "TableToolbarAction",
      "TableToolbarActionState",
      "TableToolbarResult",
      "TableToolbarPropertiesAction",
      "TableAuthoringController",
      "TableAuthoringSnapshot",
      "TableAuthoringSession",
      "TableAuthoringResult",
      "TableAuthoringCellPatch",
      "TableAuthoringTablePatch",
    ],
  },
  "@soeditor/table/plugins/editing": {
    values: [
      "SET_TABLE_ROW_PROPERTIES_COMMAND",
      "SET_TABLE_PROPERTIES_COMMAND",
      "SET_TABLE_CELL_PROPERTIES_COMMAND",
      "CLEAR_TABLE_CELL_CONTENTS_COMMAND",
      "DELETE_TABLE_COMMAND",
      "INSERT_TABLE_PARAGRAPH_COMMAND",
      "$getTableEditingState",
      "SET_TABLE_CELL_VERTICAL_ALIGNMENT_COMMAND",
      "APPEND_TABLE_COLUMN_COMMAND",
      "APPEND_TABLE_ROW_COMMAND",
      "DELETE_TABLE_COLUMN_COMMAND",
      "DELETE_TABLE_ROW_COMMAND",
      "INSERT_TABLE_COLUMN_COMMAND",
      "INSERT_TABLE_ROW_COMMAND",
      "MERGE_TABLE_CELLS_COMMAND",
      "SET_TABLE_ROW_BREAK_INSIDE_COMMAND",
      "TableEditingPluginExtension",
      "UNMERGE_TABLE_CELL_COMMAND",
    ],
    types: [
      "TableRowPropertiesTarget",
      "SetTableRowPropertiesPayload",
      "TablePropertiesTarget",
      "TableCellPropertiesTarget",
      "TableCellHeaderState",
      "TablePropertiesPatch",
      "TableCellPropertiesPatch",
      "SetTablePropertiesPayload",
      "SetTableCellPropertiesPayload",
      "ClearTableCellContentsCommandPayload",
      "DeleteTableCommandPayload",
      "InsertTableParagraphCommandPayload",
      "TableEditingState",
      "TableEditingPluginConfig",
      "TableCellVerticalAlignment",
      "SetTableCellVerticalAlignmentCommandPayload",
      "AppendTableColumnCommandPayload",
      "AppendTableRowCommandPayload",
      "DeleteTableColumnCommandPayload",
      "DeleteTableRowCommandPayload",
      "InsertTableColumnCommandPayload",
      "InsertTableRowCommandPayload",
      "MergeTableCellsCommandPayload",
      "SetTableRowBreakInsideCommandPayload",
      "TableCommandSide",
      "UnmergeTableCellCommandPayload",
    ],
  },
  "@soeditor/table/plugins/controls": {
    values: ["TableControlsPluginExtension", "TABLE_CONTROLS_ACTION_COMMAND"],
    types: [
      "TableControlsConfig",
      "TableControlsPlan",
      "TableControlsActionPayload",
    ],
  },
  "@soeditor/table/plugins/resize": {
    values: [
      "SET_TABLE_COLUMN_WIDTHS_COMMAND",
      "SET_TABLE_ROW_HEIGHT_COMMAND",
      "TableResizePluginExtension",
    ],
    types: [
      "SetTableColumnWidthsCommandPayload",
      "SetTableRowHeightCommandPayload",
      "TableResizePluginConfig",
      "TableResizePlan",
    ],
  },
  "@soeditor/table/plugins/nested": {
    values: ["NestedTablePluginExtension"],
    types: [],
  },
  "@soeditor/image": {
    values: [
      "$createImageNode",
      "$isImageNode",
      "$createImageFigureNode",
      "$createImageCaptionNode",
      "$isImageFigureNode",
      "$isImageCaptionNode",
      "DEFAULT_IMAGE_CONFIG",
      "DEFAULT_IMAGE_FIT",
      "DEFAULT_IMAGE_HEIGHT",
      "DEFAULT_IMAGE_PRESERVE_ASPECT_RATIO",
      "DEFAULT_IMAGE_VISUAL_THEME",
      "DEFAULT_IMAGE_WIDTH",
      "DEFAULT_IMAGE_WRAP_MARGIN",
      "IMAGE_BORDER_COLOR_DOM_ATTRIBUTE",
      "IMAGE_BORDER_RADIUS_DOM_ATTRIBUTE",
      "IMAGE_BORDER_RADIUS_PRESETS",
      "IMAGE_BORDER_WIDTH_DOM_ATTRIBUTE",
      "IMAGE_BORDER_WIDTH_PRESETS",
      "IMAGE_CONTENT_DOM_ATTRIBUTE",
      "IMAGE_DOM_ATTRIBUTE",
      "IMAGE_FIGURE_SERIALIZATION_VERSION",
      "IMAGE_FIT_DOM_ATTRIBUTE",
      "IMAGE_NATURAL_HEIGHT_DOM_ATTRIBUTE",
      "IMAGE_NATURAL_WIDTH_DOM_ATTRIBUTE",
      "IMAGE_PRESERVE_ASPECT_RATIO_DOM_ATTRIBUTE",
      "IMAGE_SERIALIZATION_VERSION",
      "IMAGE_WRAP_MARGIN_PRESETS",
      "INSERT_IMAGE_COMMAND",
      "ImageImportRules",
      "IMAGE_HTML_IMPORT_ATTRIBUTES",
      "ImageExtension",
      "ImageNode",
      "ImageFigureNode",
      "ImageCaptionNode",
      "RESET_IMAGE_SIZE_COMMAND",
      "RESIZE_IMAGE_COMMAND",
      "REMOVE_IMAGE_COMMAND",
      "SOEDITOR_IMAGE_DOM_CLASS_NAME",
      "UPDATE_IMAGE_COMMAND",
      "SET_IMAGE_LAYOUT_COMMAND",
      "SET_IMAGE_ALIGNMENT_COMMAND",
      "SET_IMAGE_WRAP_MARGIN_COMMAND",
      "SET_IMAGE_CAPTION_VISIBILITY_COMMAND",
      "TOGGLE_IMAGE_CAPTION_COMMAND",
      "imageVisualThemeToDomCssVariables",
      "mergeImageProperties",
      "normalizeImageProperties",
      "normalizeImageDefinition",
      "normalizeImageVisualTheme",
      "normalizeImageWrapMargin",
      "registerImageEditingPolicy",
      "isImageEditingAllowed",
    ],
    types: [
      "ImageAlignment",
      "ImageConfig",
      "ImageConfigInput",
      "ImageDefinition",
      "ImageFigurePlacement",
      "ImageProperties",
      "ImageAsset",
      "ImageFrame",
      "ImageWidthUnit",
      "ImageLayout",
      "ImageDimensionPolicy",
      "ImageEditingPolicy",
      "ImageEditingAction",
      "RemoveImagePayload",
      "ResetImageSizePayload",
      "ImageFit",
      "ImageNodeInput",
      "ImageNodePatch",
      "ImageVisualTheme",
      "ImageVisualThemeInput",
      "InsertImagePayload",
      "ResizeImagePayload",
      "SerializedImageNode",
      "SerializedImageFigureNode",
      "SetImageAlignmentPayload",
      "SetImageLayoutPayload",
      "SetImageWrapMarginPayload",
      "UpdateImagePayload",
    ],
  },
  "@soeditor/image/plugins/toolbar": {
    values: [
      "IMAGE_WIDTH_PRESETS",
      "IMAGE_WRAP_MARGIN_PRESETS",
      "IMAGE_BORDER_WIDTH_PRESETS",
      "IMAGE_BORDER_RADIUS_PRESETS",
    ],
    types: [],
  },
  "@soeditor/image/plugins/caption": {
    values: ["ImageCaptionPluginExtension"],
    types: [],
  },
  "@soeditor/image/plugins/interaction": {
    values: ["createImageInteractionController", "imageLayoutFromNode"],
    types: [
      "ImageInteractionController",
      "ImageInteractionSnapshot",
      "ImagePropertiesDraft",
      "ImagePropertiesForm",
      "ImageInteractionOptions",
      "ImageHostAdapter",
      "ImageHostCapabilities",
      "ImageInteractionMountOptions",
      "ImageInteractionRect",
    ],
  },
  "@soeditor/image/plugins/resize": {
    values: [
      "ImageResizePluginExtension",
      "getImageResizeSnapshot",
      "subscribeImageResize",
    ],
    types: ["ImageResizePluginConfig", "ImageResizeSnapshot"],
  },
  "@soeditor/image/ui/dom": {
    values: ["mountImageToolbarDOM"],
    types: ["MountImageToolbarDOMOptions"],
  },
  "@soeditor/pages": {
    values: [
      "$createPageFieldNode",
      "$createPageSectionNode",
      "$getAllPageSections",
      "$getBlockPaginationPolicy",
      "$getPageFooter",
      "$getPageHeader",
      "$getPageSectionIndex",
      "$getPageStoryAddress",
      "$getPageTemplateFooter",
      "$getPageTemplateHeader",
      "$getPageTemplateIds",
      "$getPagesActiveEditingRegion",
      "$isPageSectionNode",
      "$resolveEffectivePageRegion",
      "$setBlockPaginationPolicy",
      "blockPaginationPoliciesEqual",
      "CENTIMETERS_PER_INCH",
      "centimetersToCssPixels",
      "CONFIGURE_PAGE_NUMBERS_COMMAND",
      "CSS_PIXELS_PER_INCH",
      "cssPixelsToUnit",
      "DEFAULT_BLOCK_PAGINATION_POLICY",
      "DEFAULT_PAGE_FORMAT",
      "DEFAULT_PAGE_NUMBERING",
      "DEFAULT_PAGE_TEMPLATE_ID",
      "DEFAULT_PAGES_EDITING_POLICY",
      "DEFAULT_PAGES_LABELS",
      "DEFAULT_PAGES_VISUAL_THEME",
      "EDIT_PAGE_REGION_COMMAND",
      "EVEN_PAGE_TEMPLATE_ID",
      "EXIT_PAGE_REGION_COMMAND",
      "FIRST_PAGE_TEMPLATE_ID",
      "formatPageNumber",
      "getPagesLayoutSummary",
      "getPagesSectionRegionMetrics",
      "inchesToCssPixels",
      "INSERT_BLANK_PAGE_COMMAND",
      "INSERT_PAGE_BREAK_COMMAND",
      "INSERT_PAGE_FIELD_COMMAND",
      "INSERT_SECTION_BREAK_COMMAND",
      "isPageBreakEditingAllowed",
      "isPageRegionEditingAllowed",
      "isPageRegionLinkedToPrevious",
      "isPageSectionModificationAllowed",
      "isPageSetupModificationAllowed",
      "matchPageMarginPreset",
      "matchPageSizePreset",
      "MERGE_PAGE_SECTION_COMMAND",
      "millimetersToCssPixels",
      "normalizeBlockPaginationPolicy",
      "normalizePageColor",
      "normalizePageFormat",
      "normalizePageNumbering",
      "orientationForSize",
      "PAGE_FOOTER_SLOT",
      "PAGE_HEADER_SLOT",
      "PAGE_MARGIN_PRESETS",
      "PAGE_NUMBER_FORMATS",
      "PAGE_SIZE_PRESETS",
      "PAGE_TEMPLATE_IDS",
      "pageColumnWidth",
      "PageFieldNode",
      "pageFormatsEqual",
      "pageNumberingsEqual",
      "PagesExtension",
      "PageSectionNode",
      "POINTS_PER_INCH",
      "registerPagesLayoutSummaryListener",
      "REMOVE_PAGE_REGION_COMMAND",
      "SET_BLOCK_PAGINATION_POLICY_COMMAND",
      "SET_PAGE_REGION_LINK_COMMAND",
      "unitToCssPixels",
      "UPDATE_PAGE_COLUMNS_COMMAND",
      "UPDATE_PAGE_FORMAT_COMMAND",
      "UPDATE_PAGE_NUMBERING_COMMAND",
      "UPDATE_PAGE_SECTION_START_COMMAND",
      "UPDATE_PAGE_TEMPLATE_OPTIONS_COMMAND",
    ],
    types: [
      "BlockPaginationPolicy",
      "BlockPaginationPolicyInput",
      "ConfigurePageNumbersPayload",
      "InsertSectionBreakPayload",
      "MergePageSectionPayload",
      "PageColumns",
      "PageColumnsInput",
      "PageFieldAlignment",
      "PageFieldInput",
      "PageFieldKind",
      "PageFieldNumberFormat",
      "PageFormat",
      "PageFormatInput",
      "PageLengthUnit",
      "PageMarginPresetName",
      "PageMargins",
      "PageNumberFormat",
      "PageNumbering",
      "PageNumberingInput",
      "PageNumberingMode",
      "PageOrientation",
      "PagesActiveEditingRegion",
      "PagesApplyScope",
      "PagesConfig",
      "PagesCropMarksStyle",
      "PagesEditingPolicy",
      "PagesEditingTarget",
      "PageSectionNodeInput",
      "PageSectionStart",
      "PageSize",
      "PageSizePresetName",
      "PagesLabels",
      "PagesLabelsInput",
      "PagesLayoutPageSummary",
      "PagesLayoutSummary",
      "PagesLayoutSummaryListener",
      "PageSlotName",
      "PagesPaginationMode",
      "PagesPaginationStats",
      "PagesPolicyContext",
      "PagesSectionRegionMetrics",
      "PageStoryAddress",
      "PageStoryKind",
      "PagesVisualPageStats",
      "PagesVisualTheme",
      "PagesVisualThemeInput",
      "PageTemplateId",
      "PageTemplateOptions",
      "PageTemplateOptionsInput",
      "RemovePageRegionPayload",
      "ResolvedPageRegionOwner",
      "SetPageRegionLinkPayload",
      "UpdatePageColumnsPayload",
      "UpdatePageFormatPayload",
      "UpdatePageNumberingPayload",
      "UpdatePageSectionStartPayload",
      "UpdatePageTemplateOptionsPayload",
    ],
  },
  "@soeditor/pages/plugins/pages": {
    values: ["createPagesController"],
    types: [
      "PagesActionErrorCode",
      "PagesActionResult",
      "PagesActiveRegionSnapshot",
      "PagesCapabilities",
      "PagesController",
      "PagesControllerOptions",
      "PagesControllerSnapshot",
      "PagesPageLocationSnapshot",
      "PagesRegionWarning",
      "PagesSectionSnapshot",
    ],
  },
  "@soeditor/pages/ui/dom": {
    values: ["mountPagesHeaderFooterBar"],
    types: ["PagesHeaderFooterBarFeatures", "PagesHeaderFooterBarOptions"],
  },
  "@soeditor/ruler": {
    values: [
      "$getRulerBlockFormat",
      "$setRulerBlockFormat",
      "clampHorizontalPageMargins",
      "clampPageHeaderFooterDistances",
      "clampRulerBlockFormat",
      "clampVerticalPageMargins",
      "createRulerExtension",
      "createRulerHorizontalSegments",
      "createRulerSnapshot",
      "createRulerTicks",
      "createRulerVerticalRegionTicks",
      "cssPixelsToRulerUnits",
      "DEFAULT_RULER_BLOCK_FORMAT",
      "DEFAULT_RULER_CONFIG",
      "DEFAULT_RULER_GEOMETRY_CONFIG",
      "getRulerHorizontalHandleRange",
      "getRulerSnapshot",
      "getRulerSurfaceCapabilities",
      "getRulerVerticalHandleRange",
      "isRulerHorizontalHandle",
      "moveRulerHorizontalHandle",
      "moveRulerVerticalHandle",
      "normalizeRulerBlockFormat",
      "pointerDeltaToRulerDelta",
      "registerRulerSnapshotListener",
      "rulerBlockFormatsEqual",
      "RulerExtension",
      "rulerKeyboardStep",
      "rulerUnitsToCssPixels",
      "SET_RULER_BLOCK_FORMAT_COMMAND",
      "SET_RULER_PAGE_FORMAT_COMMAND",
      "snapRulerCssPixels",
      "snapSignedRulerCssPixels",
    ],
    types: [
      "RulerBlockFormat",
      "RulerBlockFormatInput",
      "RulerBlockSelectionSnapshot",
      "RulerConfig",
      "RulerExpectedBlockFormat",
      "RulerGeometryConfig",
      "RulerHandle",
      "RulerHandleRange",
      "RulerHorizontalHandle",
      "RulerHorizontalValues",
      "RulerPageFormatPatch",
      "RulerPageRegionHeights",
      "RulerPageSnapshot",
      "RulerSelectionPageRegion",
      "RulerSnapshot",
      "RulerSnapshotListener",
      "RulerSurfaceCapabilities",
      "RulerSurfaceMode",
      "RulerTick",
      "RulerTickLevel",
      "RulerTrackSegment",
      "RulerTrackSegmentKind",
      "RulerUnit",
      "RulerVerticalHandle",
      "RulerVerticalRegion",
      "RulerVerticalRegionTick",
      "RulerVerticalValues",
      "SetRulerBlockFormatPayload",
      "SetRulerPageFormatPayload",
    ],
  },
  "@soeditor/ruler/plugins/ruler": {
    values: [
      "buildRulerViewModel",
      "createRulerController",
      "DEFAULT_RULER_LABELS",
      "formatRulerValue",
    ],
    types: [
      "BuildRulerViewModelInput",
      "RulerActionResult",
      "RulerActionStatus",
      "RulerActiveGesture",
      "RulerController",
      "RulerControllerState",
      "RulerGuideViewModel",
      "RulerHandleViewModel",
      "RulerHorizontalHandleKind",
      "RulerHorizontalViewModel",
      "RulerLabels",
      "RulerStepDirection",
      "RulerVerticalHandleKind",
      "RulerVerticalViewModel",
      "RulerVerticalViewTick",
      "RulerViewModel",
      "RulerViewOptions",
      "RulerViewOptionsInput",
      "RulerViewSegment",
      "RulerViewTick",
    ],
  },
  "@soeditor/ruler/ui/dom": {
    values: ["DEFAULT_RULER_LABELS", "mountRulerView"],
    types: [
      "MountRulerViewCommonOptions",
      "MountRulerViewOptions",
      "MountRulerViewWithControllerOptions",
      "MountRulerViewWithEditorOptions",
      "RulerLabels",
      "RulerViewHandle",
    ],
  },
  "@soeditor/outline": {
    values: [
      "$planOutlineSectionMove",
      "$resolveOutlineSectionRange",
      "BUILT_IN_HEADING_OUTLINE_SOURCE",
      "BUILT_IN_HEADING_SOURCE_ID",
      "DEFAULT_HEADING_CAPABILITIES",
      "DEFAULT_MAX_OUTLINE_ENTRIES",
      "DEFAULT_OUTLINE_CONFIG",
      "EMPTY_OUTLINE_SNAPSHOT",
      "MOVE_OUTLINE_SECTION_COMMAND",
      "NAVIGATE_OUTLINE_HEADING_COMMAND",
      "OutlineExtension",
      "READONLY_SOURCE_CAPABILITIES",
      "REMOVE_OUTLINE_HEADING_COMMAND",
      "RENAME_OUTLINE_HEADING_COMMAND",
      "SET_OUTLINE_HEADING_LEVEL_COMMAND",
      "clampOutlineHeadingLevel",
      "createOutlineExtension",
      "createOutlineSlugBase",
      "filterOutlineEntries",
      "findAdjacentSiblingSectionTarget",
      "findOutlineTextMatchRanges",
      "getOutlineOutput",
      "headingTagToLevel",
      "isOutlineHeadingLevel",
      "levelToHeadingTag",
      "normalizeOutlineConfig",
      "readOutlineSnapshotFromState",
      "resolveOutlineActivePath",
      "resolveVisibleActiveKey",
    ],
    types: [
      "MoveOutlineSectionPayload",
      "NavigateOutlineHeadingPayload",
      "OutlineActionResult",
      "OutlineActionStatus",
      "OutlineConfig",
      "OutlineDiagnostic",
      "OutlineDiagnosticCode",
      "OutlineEntry",
      "OutlineEntryCapabilities",
      "OutlineFilterResult",
      "OutlineHeadingLevel",
      "OutlineItem",
      "OutlineLevelCounts",
      "OutlineLevelStepOptions",
      "OutlineMoveDirection",
      "OutlineMoveOptions",
      "OutlineMovePosition",
      "OutlineNavigationOptions",
      "OutlineOutput",
      "OutlineRemoveMode",
      "OutlineRemoveOptions",
      "OutlineRenameOptions",
      "OutlineSectionMovePlan",
      "OutlineSectionRange",
      "OutlineSelectionPlacement",
      "OutlineSetLevelOptions",
      "OutlineSnapshot",
      "OutlineSource",
      "OutlineSourceMatch",
      "OutlineTextMatchRange",
      "RemoveOutlineHeadingPayload",
      "RenameOutlineHeadingPayload",
      "ResolvedOutlineConfig",
      "SetOutlineHeadingLevelPayload",
    ],
  },
  "@soeditor/outline/plugins/outline": {
    values: [
      "DEFAULT_OUTLINE_LABELS",
      "buildOutlineViewModel",
      "createOutlineController",
      "resolveEffectiveActiveKey",
    ],
    types: [
      "BuildOutlineViewModelInput",
      "OutlineActiveTrackingMode",
      "OutlineController",
      "OutlineControllerOptions",
      "OutlineControllerState",
      "OutlineCopyLinkEvent",
      "OutlineLabels",
      "OutlineNavigateEvent",
      "OutlineRenameSession",
      "OutlineRowViewModel",
      "OutlineViewModel",
      "OutlineViewOptions",
      "OutlineViewOptionsPatch",
    ],
  },
  "@soeditor/outline/ui/dom": {
    values: ["DEFAULT_OUTLINE_LABELS", "mountOutlineView"],
    types: [
      "MountOutlineViewCommonOptions",
      "MountOutlineViewOptions",
      "MountOutlineViewWithControllerOptions",
      "MountOutlineViewWithEditorOptions",
      "OutlineLabels",
      "OutlineViewHandle",
    ],
  },
  "@soeditor/toolbar": {
    values: [],
    types: ["ToolbarRect"],
  },
  "@soeditor/word-selection": {
    values: [
      "$resolveWordRangeAtPoint",
      "$selectWordAtPoint",
      "$selectWordAtSelection",
      "DEFAULT_WORD_SELECTION_CONFIG",
      "SELECT_WORD_AT_POINT_COMMAND",
      "SELECT_WORD_AT_SELECTION_COMMAND",
      "WordSelectionExtension",
      "resolveWordBoundary",
    ],
    types: [
      "SelectWordAtPointPayload",
      "SelectWordAtSelectionPayload",
      "WordAffinity",
      "WordBoundaryKind",
      "WordBoundaryOptions",
      "WordBoundaryRange",
      "WordSelectionConfig",
      "WordSelectionPoint",
      "WordSelectionRange",
    ],
  },
  "@soeditor/toolbar/ui/dom": {
    values: ["mountToolbar", "focusToolbarControl", "runToolbarAction"],
    types: ["ToolbarMountOptions"],
  },
  "@soeditor/text-format": {
    values: [
      "TextFormatExtension",
      "TEXT_FORMATS",
      "$getTextFormatSnapshot",
      "toggleTextFormat",
      "REGISTER_TEXT_FORMAT_TOOLBAR_ACTION_COMMAND",
      "REMOVE_TEXT_FORMAT_TOOLBAR_ACTION_COMMAND",
      "registerTextFormatToolbarAction",
    ],
    types: [
      "TextFormat",
      "TextFormatState",
      "TextFormatSnapshot",
      "TextFormatToolbarAction",
      "TextFormatToolbarActionPresentation",
    ],
  },
  "@soeditor/text-format/plugins/selection-toolbar": {
    values: ["createTextFormatToolbarController"],
    types: [
      "TextFormatToolbarController",
      "TextFormatToolbarSnapshot",
      "TextFormatToolbarMountOptions",
      "TextFormatCommitResult",
      "TextFormatToolbarActionResult",
      "TextFormatToolbarRect",
      "TextFormatToolbarViewProps",
    ],
  },
  "@soeditor/text-format/ui/dom": {
    values: ["mountTextFormatToolbarDOM"],
    types: ["MountTextFormatToolbarDOMOptions"],
  },
  "@soeditor/link": {
    values: [
      "$createLinkNode",
      "$getLinkSnapshot",
      "$isLinkNode",
      "$toggleLink",
      "DEFAULT_LINK_VISUAL_THEME",
      "LinkExtension",
      "LinkNode",
      "linkSnapshotsEqual",
      "linkVisualThemeToDomCssVariables",
      "TOGGLE_LINK_COMMAND",
      "UNWRAP_LINK_COMMAND",
      "UPDATE_LINK_COMMAND",
    ],
    types: [
      "LinkAttributes",
      "LinkConfig",
      "LinkSnapshot",
      "LinkVisualTheme",
      "LinkVisualThemeInput",
      "SerializedLinkNode",
      "UnwrapLinkPayload",
      "UpdateLinkPayload",
    ],
  },
  "@soeditor/list": {
    values: [
      "$createListItemNode",
      "$createListNode",
      "$getListDepth",
      "$insertList",
      "$isListItemNode",
      "$isListNode",
      "$removeList",
      "DEFAULT_LIST_PRESENTATION_METRICS",
      "DEFAULT_LIST_VISUAL_THEME",
      "getListRenderPlan",
      "INSERT_CHECK_LIST_COMMAND",
      "INSERT_ORDERED_LIST_COMMAND",
      "INSERT_UNORDERED_LIST_COMMAND",
      "ListExtension",
      "ListItemNode",
      "ListNode",
      "listVisualThemeToDomCssVariables",
      "REMOVE_LIST_COMMAND",
      "SET_LIST_TYPE_COMMAND",
      "TOGGLE_CHECK_LIST_ITEM_COMMAND",
      "UNWRAP_LIST_COMMAND",
      "UPDATE_LIST_START_COMMAND",
    ],
    types: [
      "ListChecklistVisualTheme",
      "ListChecklistVisualThemeInput",
      "ListConfig",
      "ListNodeTagType",
      "ListNormalizedPoint",
      "ListOrderedMarkerFontWeight",
      "ListPresentationMetrics",
      "ListPresentationMetricsInput",
      "ListRenderPlan",
      "ListType",
      "ListVisualTheme",
      "ListVisualThemeInput",
      "SerializedListItemNode",
      "SerializedListNode",
      "SetListTypePayload",
      "ToggleCheckListItemPayload",
      "UnwrapListPayload",
    ],
  },
  "@soeditor/search": {
    values: [
      "DEFAULT_SEARCH_CONFIG",
      "DEFAULT_SEARCH_QUERY_OPTIONS",
      "DEFAULT_SEARCH_VISUAL_THEME",
      "MAX_SEARCH_QUERY_LENGTH",
      "MAX_SEARCH_REPLACEMENT_LENGTH",
      "SearchExtension",
      "getSearchOutput",
      "normalizeSearchVisualTheme",
    ],
    types: [
      "ResolvedSearchQueryOptions",
      "SearchConfig",
      "SearchLogicalPoint",
      "SearchMatch",
      "SearchNavigationOptions",
      "SearchMutationOptions",
      "SearchOutput",
      "SearchQueryError",
      "SearchQueryErrorCode",
      "SearchQueryOptions",
      "SearchReplaceOptions",
      "SearchReplaceResult",
      "SearchSnapshot",
      "SearchVisualTheme",
    ],
  },
  "@soeditor/search/ui/dom": {
    values: ["mountSearchPanel"],
    types: ["SearchPanelOptions"],
  },
  "@soeditor/core": {
    values: [
      "SoeditorExtension",
      "SurfaceBridgeExtension",
      "SOEDITOR_FLOW_BLOCK_GAP_CSS_VARIABLE",
      "SOEDITOR_LINE_HEIGHT_CSS_VARIABLE",
      "SurfaceDisposedError",
      "blurEditorSurface",
      "createEditor",
      "focusEditorSurface",
      "getEditorSurfaceSource",
      "getSurfaceCompositionSource",
      "hasMountedEditorSurface",
      "isEditorComposing",
    ],
    types: [
      "CreateEditorOptions",
      "EditorSurface",
      "EditorSurfaceSnapshot",
      "EditorSurfaceSource",
      "SurfaceDiagnostic",
      "SurfaceFailureStage",
      "SurfaceCompositionPoint",
      "SurfaceCompositionRange",
      "SurfaceCompositionSnapshot",
      "SurfaceCompositionSource",
      "SurfaceCompositionStorage",
    ],
  },
  "@soeditor/core/surface": {
    values: [
      "blurEditorSurface",
      "focusEditorSurface",
      "getEditorSurfaceSource",
      "getSurfaceCompositionSource",
      "$applyInlineCaretAction",
      "$resolveInlineCaretActionPoint",
      "$getAdjacentInlineCaretNode",
      "INLINE_CARET_BOUNDARY_UPDATE_TAG",
      "ManagedSurfaceFailure",
      "SurfaceDisposedError",
      "createManagedSurfaceFailure",
      "createSurfaceLifecycle",
      "hasMountedEditorSurface",
      "installExceptionSafeEditorDisposeBridge",
      "isEditorComposing",
      "managedSurfaceDiagnostic",
      "mountEditorSurface",
      "observeSurfaceOwnershipChain",
      "registerEditorRootCssVariables",
      "SOEDITOR_FLOW_BLOCK_GAP_CSS_VARIABLE",
      "SOEDITOR_LINE_HEIGHT_CSS_VARIABLE",
    ],
    types: [
      "EditorRootCssVariables",
      "EditorSurface",
      "EditorSurfaceSnapshot",
      "EditorSurfaceSource",
      "InlineCaretSelectionAction",
      "InlineCaretSelectionPoint",
      "InlineCaretSelectionTarget",
      "MountedEditorSurface",
      "SurfaceCompositionActivity",
      "SurfaceCompositionPoint",
      "SurfaceCompositionPublisher",
      "SurfaceCompositionRange",
      "SurfaceCompositionSnapshot",
      "SurfaceCompositionSource",
      "SurfaceCompositionStorage",
      "SurfaceDiagnostic",
      "SurfaceFailureDiagnosticCode",
      "SurfaceFailureOptions",
      "SurfaceFailureStage",
      "SurfaceLifecycle",
      "SurfaceLifecycleOptions",
      "SurfaceLifecycleState",
      "SurfaceMountDescriptor",
      "SurfaceRuntimeFactory",
    ],
  },
  "@soeditor/render-kernel": {
    values: [
      ...kernelTestExports,
      "INLINE_VALUE_EDGE_PART_ID",
      "CanvasAdapterProjectionError",
      "DEFAULT_CANVAS_BLOCK_GAP_LINE_FRACTION",
      "FontRegistrationError",
      "FontRegistryError",
      "GraphicsDisposedError",
      "ParagraphLayoutError",
      "TextIndexMap",
      "adjacentGridCell",
      "adjacentInlineCaretStop",
      "adjustGridSelectionFocus",
      "affinityForHitLine",
      "assertCanvasPlainDataGraph",
      "atomResizeCursor",
      "atomResizeHandleRects",
      "atomResizePreviewRect",
      "atomVisualParagraphs",
      "blockForKey",
      "canComposeInlineOwnerRange",
      "canvasBlockDamageForBlockChange",
      "canvasBlockPaintBoundsForBlock",
      "canvasFlowPaintBounds",
      "canvasScenePlacementAddressKey",
      "caretOccurrenceForOffset",
      "caretRectForOffset",
      "classifyInlineCaretKey",
      "compileCanvasPrimitiveDisplayList",
      "compileCanvasTargetBackground",
      "compileCanvasTargetDisplayList",
      "compileParagraphRasterDisplayList",
      "computeImageRects",
      "roundedRectPathCommands",
      "composeCanvasDocumentProjection",
      "composeCanvasFlowLayout",
      "createCanvasFlowArtifact",
      "createCanvasProjectionCapabilities",
      "createCanvasSceneModel",
      "createParagraphArtifactStore",
      "createParagraphIntrinsicLayoutFromArtifact",
      "editableBlocksInBlocks",
      "editableBlocksInLayout",
      "emptyParagraphFormattingContextRect",
      "encodeStableIdentity",
      "equalGridCellPaths",
      "extendedGraphemeBoundaries",
      "findBlockInLayout",
      "findCssTopLevel",
      "fragmentCanvasLinearFlow",
      "freezeAtomVectorVisual",
      "freezeAtomVisual",
      "freezeBlockGridGeometry",
      "freezeBlockParagraphStyle",
      "freezeBoxStyle",
      "freezeChromeStyle",
      "freezeGlyphStyle",
      "freezeInlineFormattingContext",
      "freezeTextStyle",
      "freezeTransientTextStyle",
      "getCanvasFlowLayout",
      "getCanvasFlowVisualExtents",
      "gridCellForBlockKey",
      "gridCellForSourceKey",
      "gridCellPathForBlockKey",
      "gridCellPathForSourceKey",
      "gridCornerCells",
      "groupInlineCaretStops",
      "hasInlineDecorationCaretRunAtOffset",
      "hitTestLayout",
      "inlineCaretMutationDomain",
      "inlineOwnerArrowNavigationRequest",
      "inlineOwnerOutwardSides",
      "intrinsicBlockContentHeight",
      "isInlineCaretAction",
      "isInlineCaretGraphemeBoundary",
      "isInlineCaretSpanGraphemeAligned",
      "isInlineCaretStopAddressCurrent",
      "isPresentationInlineCaretAction",
      "isWholeOwnerSelectionTarget",
      "layoutBlockParagraph",
      "layoutCanvasProjectionUnit",
      "materializeDevicePixelAlignedFillRect",
      "materializeDevicePixelAlignedStrokePath",
      "materializeDevicePixelAlignedStrokeRect",
      "nearestInlineCaretOccurrence",
      "normalizeCanvasColorToken",
      "outerGridCellForBlockKey",
      "paragraphRasterDisplayCommandBounds",
      "paragraphRasterRectsIntersect",
      "paragraphResourceFingerprint",
      "parseCanvasAbsoluteLength",
      "parseCanvasColor",
      "parseCanvasTextShadows",
      "preferredVisualPlacementForSceneCaretOccurrence",
      "prepareParagraphIntrinsicLayout",
      "relayoutUnpositionedBlockGrid",
      "resizeBlockBoxGeometry",
      "resolveAtomResizeDimensions",
      "resolveGridRangeNormalization",
      "resolveInlineCaretActionAtOffset",
      "resolveInlineDecorationCaretRun",
      "resolveInlineDecorationCaretStop",
      "resolveInlineOwnerArrow",
      "resolveInlineOwnerPointerIntent",
      "resolveInlineShellDeletion",
      "resolveLineForOffset",
      "resolvePointerExtensionBase",
      "selectionHighlightRects",
      "sideOwnedByGrapheme",
      "snapshotCanvasAtom",
      "snapshotInteractionPayload",
      "snapshotReadonlyMap",
      "snapshotReadonlySet",
      "sourcePointForSceneTargetPoint",
      "splitCssTopLevel",
      "stackBlocks",
      "throwAdapterProjectionError",
      "validateCanvasCommandToken",
      "validateCanvasPlacementPlan",
      "validateCanvasProjectionNodeShape",
      "validateInlineChromeGeometry",
      "validateOptionalNonNegativeFinite",
      "validatePlainProjectionRecord",
      "validateProjectionChildKind",
      "validateProjectionVisibility",
      "validateSingleLineText",
      "validateStyleKeys",
      "visualPlacementsForSceneCaretOccurrence",
      "visualPlacementsForSceneSourcePoint",
    ],
    types: [
      "CanvasDocumentProjection",
      "AtomResizeDirection",
      "AtomResizeLimits",
      "CanvasInlineContentStyle",
      "CanvasInlineFormattingContext",
      "CanvasProjectionUnit",
      "InlineOwnerPointerIntent",
      "CanvasFlowLayoutUnit",
      "ParagraphFormattingContextAddress",
      "CanvasTargetBorder",
      "CanvasTargetLabel",
      "CanvasSceneSourceOccurrence",
      "CanvasSceneCaretSource",
      "VectorSurface",
      "VectorGlyphRun",
      "VectorTargetRenderer",
    ],
  },
  "@soeditor/surface-canvas": {
    values: ["attachCanvasSurface"],
    types: [
      "CanvasAttachOptions",
      "CanvasAttachTarget",
      "CanvasImageLoader",
      "CanvasImageLoadRequest",
      "CanvasSurface",
      "CanvasSurfaceCapabilities",
      "CanvasSurfaceDiagnostic",
      "CanvasSurfaceFailureDiagnosticCode",
      "CanvasSurfaceFailureStage",
      "CanvasSurfaceTextStyle",
      "ResolvedCanvasImage",
    ],
  },
  "@soeditor/surface-canvas/extension": {
    values: [
      "CANVAS_POINTER_DOUBLE_CLICK_COMMAND",
      "RESOLVE_CANVAS_SELECTION_RECTS_COMMAND",
      "CanvasSurfaceExtension",
      "RESOLVE_CANVAS_NODE_RECT_COMMAND",
      "RESOLVE_CANVAS_TARGET_RECT_COMMAND",
      "RESOLVE_CANVAS_SOURCE_RECTS_COMMAND",
      "SCROLL_CANVAS_SOURCE_INTO_VIEW_COMMAND",
      "CANVAS_POINTER_TARGET_COMMAND",
      "CANVAS_ATOM_RESIZE_ACTIVITY_COMMAND",
      "RESOLVE_CANVAS_SELECTION_TARGET_COMMAND",
      "CAPTURE_CANVAS_VIEW_COMMAND",
      "createInlineOwnerOutlinePath",
      "defineCanvasBlockBoxStyleResolver",
      "defineCanvasDomOverlayRenderer",
      "defineCanvasNodeAdapter",
      "normalizeCanvasColorToken",
    ],
    types: [
      "CanvasPointerDoubleClickPayload",
      "CanvasScrollAlignment",
      "CanvasInlineContentStyle",
      "CanvasInlinePresentationSource",
      "CanvasInlineFocusSource",
      "InlineOwnerOutlineRect",
      "CanvasNodeViewportRect",
      "CanvasTargetViewportRect",
      "CanvasViewRaster",
      "ScrollCanvasSourceIntoViewPayload",
      "InlineOwnerNavigationRequest",
      "CanvasInlineFormattingContext",
      "CanvasTargetBorder",
      "CanvasTargetLabel",
      "CanvasVisualTargetAppearance",
      "InlineCaretAction",
      "InlineCaretPartPolicy",
    ],
  },
  "@soeditor/surface-canvas/testing": {
    values: [
      "applyCompositionDraftWithGraphicsForTest",
      "attachTestSurface",
      "createCanvasContextRecorder",
      "createCanvasFlowArtifactForTest",
      "createCanvasSceneModelForTest",
      "createCanvasTestEditor",
      "createDeterministicCanvasAttachOptions",
      "createDeterministicCanvasGraphicsProvider",
      "createTestEditor",
      "executeCanvasDisplayListForTest",
      "executeCanvasTargetDisplayList",
      "fragmentCanvasFlow",
      "fragmentCanvasLinearFlow",
      "getCanvasAdapterCoverageForTest",
      "getCanvasFlowLayoutForTest",
      "getCanvasNodeAdapterForTest",
      "layoutEditorStateForTest",
      "layoutEditorStateWithGraphicsForTest",
      "projectEditorStateForTest",
      "resolveInlineCaretActionAtOffset",
      "validateCanvasPlacementPlanForTest",
    ],
    types: [],
  },
  "@soeditor/surface-dom": {
    values: ["attachDomSurface"],
    types: ["DomAttachTarget", "DomSurface"],
  },
  "@soeditor/surface-dom/extension": {
    values: [
      "DOM_CONTROLLED_COMPOSITION_UPDATE_TAG",
      "SOEDITOR_DOM_PRESENTATION_HOST_ATTRIBUTE",
      "SOEDITOR_DOM_PRESENTATION_PART_ATTRIBUTE",
      "SOEDITOR_DOM_PRESENTATION_SLOT_ATTRIBUTE",
      "SOEDITOR_INLINE_CARET_CONTENT_ATTRIBUTE",
      "SOEDITOR_INLINE_CARET_END_ATTRIBUTE",
      "SOEDITOR_INLINE_CARET_INTERIOR_ATTRIBUTE",
      "SOEDITOR_INLINE_CARET_PART_ATTRIBUTE",
      "SOEDITOR_INLINE_CARET_START_ATTRIBUTE",
      "bindDomPresentationSlot",
      "canComposeInlineOwnerRange",
      "getDomPresentationSlot",
      "registerDomInlineCaretPolicy",
      "registerDomInlinePresentationSource",
      "registerDomAtomResizeInteraction",
      "resolveDomInlinePointerTarget",
      "setDomInlineCaretOwnerTarget",
      "setDomInlineCaretPartBoundaryTarget",
    ],
    types: [
      "DomInlineCaretOwnerAccess",
      "DomInlineDecoration",
      "DomInlinePresentation",
      "DomInlinePresentationSource",
      "DomAtomResizeContribution",
      "DomAtomResizeTarget",
      "DomInlineCaretOwnerTarget",
      "DomInlineCaretPolicy",
      "InlineOwnerNavigationRequest",
    ],
  },
  "@soeditor/canvaskit": {
    values: [
      "CanvasKitInitializationError",
      "createCanvasKitGraphicsProvider",
      "createOnDemandFontLoader",
    ],
    types: [
      "CanvasKitGraphicsProviderOptions",
      "FontAssetInput",
      "OnDemandFontChunkDescriptor",
      "OnDemandFontLoadResult",
      "OnDemandFontLoader",
      "OnDemandFontLoaderOptions",
      "ParagraphFontRequirement",
      "UnicodeRange",
    ],
  },
  "@soeditor/canvaskit/testing": {
    values: [
      "TEST_CJK_FONT_FAMILY",
      "TEST_FONT_FAMILY",
      "TEST_FONT_ID",
      "createSoftwareSurfaceCanvas",
      "loadDeterministicMixedTextFonts",
      "loadDeterministicTestFont",
      "resolveCanvasKitWasmPath",
    ],
    types: [],
  },
  "@soeditor/testing": {
    values: [
      "CANVAS_PARITY_CANVASKIT_VERSION",
      "CANVAS_PARITY_ENVIRONMENT",
      "CANVAS_PARITY_FONT_ASSET",
      "CANVAS_PARITY_FONT_FAMILY",
      "CANVAS_PARITY_FONT_ID",
      "CANVAS_PARITY_FONT_SHA256",
      "CANVAS_PARITY_MIXED_SCRIPT_FONT",
      "CANVAS_PARITY_MIXED_SCRIPT_FONT_ASSET",
      "CANVAS_PARITY_MIXED_SCRIPT_FONT_FAMILY",
      "CANVAS_PARITY_MIXED_SCRIPT_FONT_ID",
      "CANVAS_PARITY_MIXED_SCRIPT_FONT_SHA256",
      "CANVAS_PARITY_PROFILE_ID",
      "CANVAS_PARITY_SCREENSHOT_OPTIONS",
      "assertCanvasParityBrowserEnvironmentForTest",
      "applyCompositionDraftWithGraphicsForTest",
      "attachTestSurface",
      "canvasParityPointAxisDeltaForTest",
      "compareCanvasParityColorAwareNeighborhoodActiveForTest",
      "compareCanvasParityInkShapeForTest",
      "compareCanvasParityRegionPixelsForTest",
      "createCanvasContextRecorder",
      "createCanvasFlowArtifactForTest",
      "createCanvasKitParityGraphicsProviderForTest",
      "createCanvasParityBrowserFixtureForTest",
      "createCanvasParityInkMaskForTest",
      "createCanvasParitySnapshotForTest",
      "createCanvasSceneModelForTest",
      "createCanvasTestEditor",
      "createDeterministicCanvasAttachOptions",
      "createDeterministicCanvasGraphicsProvider",
      "createTestEditor",
      "executeCanvasDisplayListForTest",
      "executeCanvasTargetDisplayList",
      "fragmentCanvasFlow",
      "fragmentCanvasLinearFlow",
      "getCanvasAdapterCoverageForTest",
      "getCanvasFlowLayoutForTest",
      "getCanvasNodeAdapterForTest",
      "layoutEditorStateForTest",
      "layoutEditorStateWithGraphicsForTest",
      "measureCanvasParityRegionRasterDiagnosticsForTest",
      "measureCanvasSurfaceRasterDiagnosticsForTest",
      "parseCanvasParityOpaqueHexBackgroundForTest",
      "projectEditorStateForTest",
      "relativeCanvasParityMetricDeltaForTest",
      "resolveInlineCaretActionAtOffset",
      "sha256Hex",
      "snapshotCanvasDisplayListForParityTest",
      "snapshotCanvasLayoutForParityTest",
      "snapshotCanvasProjectionForParityTest",
      "snapshotLexicalEditorStateForParityTest",
      "summarizeCanvasParityInkForTest",
      "validateCanvasPlacementPlanForTest",
    ],
    types: [],
  },
});
test("artifact imports ignore command tags, comments and strings", () => {
  const imports = moduleSpecifiers(`
    const tag = "soeditor-json-import";
    const example = 'import("not-a-module")';
    // export * from "not-a-module"
    import "side-effect";
    import { runtime } from "runtime";
    export type { Options } from "types";
    export * from "re-export";
    type Kind = import("type-query").Kind;
    const load = () => import("lazy");
  `);
  assert.deepEqual(
    imports,
    new Set([
      "side-effect",
      "runtime",
      "types",
      "re-export",
      "type-query",
      "lazy",
    ]),
  );
});

test("package exports resolve as runtime and strict type consumer boundaries", async () => {
  const packages = await workspacePackages();
  const cores = packages.filter(
    ({ manifest }) => manifest.name === "@soeditor/core",
  );
  assert.equal(
    cores.length,
    1,
    "packages/* must contain exactly one @soeditor/core",
  );
  const core = cores[0];
  const runtimeSpecifiers = [];
  const typeSpecifiers = [];
  const publicCoreSpecifiers = new Set(
    Object.keys(core.manifest.exports).map((subpath) =>
      packageSpecifier(core.manifest.name, subpath),
    ),
  );

  for (const packageRecord of packages) {
    const { directory: packageDirectory, manifest } = packageRecord;
    assert.ok(
      manifest.exports,
      `${manifest.name} must declare package exports`,
    );

    const targets = exportTargets(manifest.exports);
    assert.ok(targets.length > 0, `${manifest.name} must export an artifact`);

    for (const { conditions, subpath, target } of targets) {
      const condition = conditions.at(-1) ?? "default";
      assert.match(
        target,
        /^\.\//,
        `${manifest.name} ${subpath} ${condition} must be package-relative`,
      );
      const artifact = path.resolve(packageDirectory, target);
      assert.ok(
        artifact.startsWith(`${packageDirectory}${path.sep}`),
        `${manifest.name} ${subpath} escapes its package directory`,
      );
      await access(artifact);
      assertExportIsPackaged(manifest, subpath, target);
    }

    for (const subpath of exportedSubpaths(manifest.exports)) {
      const subpathTargets = targets.filter(
        (target) => target.subpath === subpath,
      );
      const specifier = packageSpecifier(manifest.name, subpath);
      if (
        subpathTargets.some(
          ({ conditions, target }) =>
            /\.(?:m?js)$/.test(target) &&
            (conditions.length === 0 ||
              conditions.includes("import") ||
              conditions.includes("default")),
        )
      ) {
        runtimeSpecifiers.push(specifier);
      }
      if (
        subpathTargets.some(
          ({ conditions, target }) =>
            conditions.includes("types") || /\.d\.[cm]?ts$/.test(target),
        )
      ) {
        typeSpecifiers.push(specifier);
      }
    }

    for (const declaration of await declarationFiles(
      path.join(packageDirectory, "dist"),
    )) {
      const relativeDeclaration = path
        .relative(packageDirectory, declaration)
        .split(path.sep)
        .join("/");
      assert.equal(
        isTestDeclarationArtifact(relativeDeclaration),
        false,
        `${relativeDeclaration} is test-only source and must not be emitted into a package dist`,
      );
      for (const specifier of moduleSpecifiers(
        await readFile(declaration, "utf8"),
      )) {
        if (
          specifier === "@soeditor/core" ||
          specifier.startsWith("@soeditor/core/")
        ) {
          assert.ok(
            publicCoreSpecifiers.has(specifier),
            `${path.relative(repositoryRoot, declaration)} references non-public ${specifier}`,
          );
        }
      }
    }
  }

  assertExportContracts(runtimeSpecifiers, typeSpecifiers);

  const consumerRoot = await mkdtemp(
    path.join(tmpdir(), "soeditor-package-consumer-"),
  );
  try {
    await linkWorkspacePackages(consumerRoot, packages);
    await writeFile(
      path.join(consumerRoot, "package.json"),
      `${JSON.stringify({ private: true, type: "module" }, null, 2)}\n`,
    );
    await writeRuntimeConsumer(consumerRoot, runtimeSpecifiers);
    await runCommand(
      process.execPath,
      [path.join(consumerRoot, "consumer.mjs")],
      consumerRoot,
      "runtime package consumer",
    );

    await writeTypeConsumer(consumerRoot, typeSpecifiers);
    const typescriptCli = path.join(
      repositoryRoot,
      "node_modules",
      "typescript",
      "bin",
      "tsc",
    );
    for (const mode of ["bundler", "nodenext"]) {
      await runCommand(
        process.execPath,
        [typescriptCli, "--project", `tsconfig.${mode}.json`],
        consumerRoot,
        `strict ${mode} type consumer`,
      );
    }
  } finally {
    await rm(consumerRoot, { recursive: true, force: true });
  }
});

function assertExportContracts(runtimeSpecifiers, typeSpecifiers) {
  const runtimeEntries = new Set(runtimeSpecifiers);
  const typeEntries = new Set(typeSpecifiers);
  const publicEntries = new Set([...runtimeEntries, ...typeEntries]);

  for (const specifier of publicEntries) {
    assert.ok(
      Object.hasOwn(publicExportContract, specifier),
      `${specifier} must declare its required named export contract`,
    );
  }
  for (const [specifier, contract] of Object.entries(publicExportContract)) {
    if (contract.values.length > 0) {
      assert.ok(
        runtimeEntries.has(specifier),
        `${specifier} must expose a runtime entry`,
      );
    }
    if (contract.types.length > 0) {
      assert.ok(typeEntries.has(specifier), `${specifier} must expose types`);
    }
  }
}

function exportedSubpaths(exportsField) {
  if (typeof exportsField === "string" || Array.isArray(exportsField)) {
    return ["."];
  }
  const keys = Object.keys(exportsField);
  return keys.some((key) => key.startsWith(".")) ? keys : ["."];
}

function packageSpecifier(packageName, subpath) {
  return subpath === "." ? packageName : `${packageName}/${subpath.slice(2)}`;
}

function assertExportIsPackaged(manifest, subpath, target) {
  if (!Array.isArray(manifest.files)) {
    return;
  }
  const relativeTarget = target.slice(2).replaceAll("\\", "/");
  const included = manifest.files.some((entry) => {
    const normalized = entry.replace(/^\.\//, "").replace(/\/$/, "");
    const wildcard = normalized.search(/[?*\[]/u);
    const prefix = (
      wildcard === -1 ? normalized : normalized.slice(0, wildcard)
    ).replace(/\/$/, "");
    return (
      prefix.length === 0 ||
      relativeTarget === prefix ||
      relativeTarget.startsWith(`${prefix}/`)
    );
  });
  assert.ok(
    included,
    `${manifest.name} ${subpath} target ${target} is excluded by package files`,
  );
}

async function declarationFiles(directory) {
  const files = [];
  await collectDeclarationFiles(directory, files);
  return files.sort();
}

function isTestDeclarationArtifact(file) {
  return (
    /(?:^|\/)(?:tests?|__tests__)(?:\/|$)/u.test(file) ||
    /(?:^|\/)(?:[^/]+\.(?:test|spec|test-support)|test-helpers)\.d\.[cm]?ts$/u.test(
      file,
    )
  );
}

async function collectDeclarationFiles(directory, files) {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error?.code === "ENOENT") {
      return;
    }
    throw error;
  }
  for (const entry of entries) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      await collectDeclarationFiles(entryPath, files);
    } else if (/\.d\.[cm]?ts$/.test(entry.name)) {
      files.push(entryPath);
    }
  }
}

async function linkWorkspacePackages(consumerRoot, packages) {
  const nodeModules = path.join(consumerRoot, "node_modules");
  await mkdir(nodeModules, { recursive: true });
  for (const { directory, manifest } of packages) {
    const link = path.join(nodeModules, ...manifest.name.split("/"));
    await mkdir(path.dirname(link), { recursive: true });
    await symlink(directory, link, "dir");
  }
  await symlink(
    path.join(packagesRoot, "soeditor-core", "node_modules", "lexical"),
    path.join(nodeModules, "lexical"),
    "dir",
  );
}

async function writeRuntimeConsumer(consumerRoot, specifiers) {
  const source = `const entries = ${JSON.stringify([...new Set(specifiers)].sort())};
const requiredExports = ${JSON.stringify(publicExportContract)};
for (const entry of entries) {
  const module = await import(entry);
  for (const name of requiredExports[entry].values) {
    if (!Object.hasOwn(module, name) || module[name] === undefined) {
      throw new TypeError(\`\${entry} must export runtime value \${name}\`);
    }
  }
  const actualNames = Object.keys(module).sort();
  const expectedNames = [...requiredExports[entry].values].sort();
  if (JSON.stringify(actualNames) !== JSON.stringify(expectedNames)) {
    throw new TypeError(
      \`\${entry} public runtime exports changed. Expected \${expectedNames.join(", ")}; received \${actualNames.join(", ")}\`,
    );
  }
}
for (const internal of ["@soeditor/core/src/index.js", "@soeditor/core/dist/index.js"]) {
  try {
    await import(internal);
  } catch (error) {
    if (error?.code === "ERR_PACKAGE_PATH_NOT_EXPORTED") {
      continue;
    }
    throw error;
  }
  throw new Error(\`Core internal path must not be exported: \${internal}\`);
}
`;
  await writeFile(path.join(consumerRoot, "consumer.mjs"), source);
}

async function writeTypeConsumer(consumerRoot, specifiers) {
  const imports = [...new Set(specifiers)]
    .sort()
    .map((specifier, entryIndex) => {
      const contract = publicExportContract[specifier];
      const valueImports = contract.values
        .map((name, nameIndex) => `${name} as Value${entryIndex}_${nameIndex}`)
        .join(", ");
      const typeImports = contract.types
        .map((name, nameIndex) => `${name} as Type${entryIndex}_${nameIndex}`)
        .join(", ");
      return [
        valueImports.length === 0
          ? ""
          : `import { ${valueImports} } from ${JSON.stringify(specifier)};`,
        typeImports.length === 0
          ? ""
          : `import type { ${typeImports} } from ${JSON.stringify(specifier)};`,
        contract.values.length === 0
          ? ""
          : `void [${contract.values.map((_, nameIndex) => `Value${entryIndex}_${nameIndex}`).join(", ")}];`,
      ]
        .filter(Boolean)
        .join("\n");
    })
    .join("\n");
  const source = `${imports}

// @ts-expect-error Core source paths are not public package exports.
import * as ForbiddenCoreSource from "@soeditor/core/src/index.js";
void ForbiddenCoreSource;
// @ts-expect-error Core dist paths are not public package exports.
import * as ForbiddenCoreDist from "@soeditor/core/dist/index.js";
void ForbiddenCoreDist;
`;
  await writeFile(path.join(consumerRoot, "consumer.ts"), source);
  await Promise.all(
    [
      "public-api-consumer.ts",
      "public-extension-api-consumer.ts",
      "public-testing-api-consumer.ts",
    ].map((fixture) =>
      copyFile(
        path.join(repositoryRoot, "tests/fixtures", fixture),
        path.join(consumerRoot, fixture),
      ),
    ),
  );

  const common = {
    target: "ES2022",
    lib: ["ES2022", "DOM", "DOM.Iterable", "ESNext.Disposable"],
    strict: true,
    noUncheckedIndexedAccess: true,
    exactOptionalPropertyTypes: true,
    verbatimModuleSyntax: true,
    isolatedModules: true,
    skipLibCheck: false,
    noEmit: true,
    types: [],
  };
  for (const [mode, compilerOptions] of [
    ["bundler", { ...common, module: "ESNext", moduleResolution: "Bundler" }],
    [
      "nodenext",
      { ...common, module: "NodeNext", moduleResolution: "NodeNext" },
    ],
  ]) {
    await writeFile(
      path.join(consumerRoot, `tsconfig.${mode}.json`),
      `${JSON.stringify({ compilerOptions, include: ["*.ts"] }, null, 2)}\n`,
    );
  }
}

async function runCommand(command, args, cwd, label) {
  try {
    await execFileAsync(command, args, {
      cwd,
      maxBuffer: 10 * 1024 * 1024,
    });
  } catch (error) {
    const output = [error.stdout, error.stderr].filter(Boolean).join("\n");
    assert.fail(`${label} failed${output.length === 0 ? "" : `:\n${output}`}`);
  }
}
