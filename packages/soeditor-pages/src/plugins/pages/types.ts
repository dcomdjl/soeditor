import type {
  ConfigurePageNumbersPayload,
  PagesApplyScope,
} from "../../commands.js";
import type { PageFieldInput } from "../../fields/page-field-model.js";
import type {
  PageColumns,
  PageColumnsInput,
} from "../../model/page-columns.js";
import type {
  PageFormat,
  PageFormatInput,
  PageLengthUnit,
  PageMargins,
  PageOrientation,
  PageSize,
} from "../../model/page-format.js";
import type {
  PageNumbering,
  PageNumberingInput,
} from "../../model/page-numbering.js";
import type { PageSectionStart } from "../../model/page-section-start.js";
import type {
  PageTemplateId,
  PageTemplateOptions,
  PageTemplateOptionsInput,
} from "../../model/page-template.js";
import type { BlockPaginationPolicyInput } from "../../pagination/block-pagination-policy.js";
import type { PagesLabels } from "../../presentation/labels.js";

export type PagesActionErrorCode =
  | "READONLY"
  | "NOT_PAGED"
  | "POLICY_DENIED"
  | "INVALID_VALUE"
  | "STALE_TARGET"
  | "UNSUPPORTED"
  | "DISPOSED";

export type PagesActionResult =
  | Readonly<{ readonly ok: true }>
  | Readonly<{
      readonly ok: false;
      readonly code: PagesActionErrorCode;
      readonly message: string;
    }>;

export interface PagesSectionSnapshot {
  readonly sectionKey: string;
  /** 0-based section index in document order. */
  readonly sectionIndex: number;
  /** 1-based section display number. */
  readonly sectionNumber: number;
  readonly format: PageFormat;
  readonly columns: PageColumns;
  readonly sectionStart: PageSectionStart;
  readonly templateOptions: PageTemplateOptions;
  readonly numbering: PageNumbering;
  readonly orientation: PageOrientation;
  /** Matched preset name from configured sizePresets, or `"custom"`. */
  readonly sizePreset: string;
  /** Matched preset name from configured marginPresets, or `"custom"`. */
  readonly marginPreset: string;
  readonly enabledTemplates: readonly PageTemplateId[];
  /** Effective link state (always false on section 0). */
  readonly headerLinkedToPrevious: boolean;
  readonly footerLinkedToPrevious: boolean;
}

export interface PagesActiveRegionSnapshot {
  readonly kind: "body" | "header" | "footer" | "none";
  readonly sectionKey: string | null;
  readonly sectionIndex: number | null;
  readonly templateId: PageTemplateId | null;
  /** Authoritative owner section key when header/footer is linked to previous. */
  readonly effectiveOwnerSectionKey: string | null;
  readonly effectiveOwnerSectionIndex: number | null;
  readonly linkedFromPrevious: boolean;
  readonly canLinkToPrevious: boolean;
  readonly guideLabel: string | null;
}

export interface PagesPageLocationSnapshot {
  readonly targetId: string;
  readonly pageNumber: number;
  readonly logicalPageNumber: number;
  readonly formattedPageNumber: string;
  readonly totalPages: number;
  readonly sectionPageNumber: number;
  readonly formattedSectionPageNumber: string;
  readonly sectionTotalPages: number;
}

export interface PagesRegionWarning {
  readonly headerOverflow: boolean;
  readonly footerOverflow: boolean;
  readonly message: string;
}

export interface PagesCapabilities {
  readonly canEditHeader: boolean;
  readonly canEditFooter: boolean;
  readonly canModifyPageSetup: boolean;
  readonly canModifySections: boolean;
  readonly canEditPageBreaks: boolean;
  readonly canInsertPageField: boolean;
  readonly canLinkHeaderToPrevious: boolean;
  readonly canLinkFooterToPrevious: boolean;
  readonly canMergeWithPreviousSection: boolean;
}

export interface PagesControllerSnapshot {
  readonly isPaged: boolean;
  readonly isEditable: boolean;
  readonly defaultUnit: PageLengthUnit;
  readonly sectionCount: number;
  readonly pageCount: number | null;
  readonly activeSection: PagesSectionSnapshot | null;
  readonly activeRegion: PagesActiveRegionSnapshot;
  readonly pageLocation: PagesPageLocationSnapshot | null;
  readonly regionWarning: PagesRegionWarning | null;
  readonly capabilities: PagesCapabilities;
  readonly sizePresets: Readonly<Record<string, PageSize>>;
  readonly marginPresets: Readonly<Record<string, PageMargins>>;
  readonly labels: PagesLabels;
}

export interface PagesControllerOptions {
  /** Preferred display/input length unit for OEM UIs (defaults to `"mm"`). */
  readonly defaultUnit?: PageLengthUnit;
}

export interface PagesController {
  getSnapshot(): PagesControllerSnapshot | null;
  subscribe(listener: () => void): () => void;
  mount(): () => void;
  dispose(): void;
  updateFormat(
    format: PageFormatInput,
    options?: Readonly<{ readonly scope?: PagesApplyScope }>,
  ): PagesActionResult;
  setPageSizePreset(
    presetName: string,
    options?: Readonly<{ readonly scope?: PagesApplyScope }>,
  ): PagesActionResult;
  setOrientation(
    orientation: PageOrientation,
    options?: Readonly<{ readonly scope?: PagesApplyScope }>,
  ): PagesActionResult;
  setMarginPreset(
    presetName: string,
    options?: Readonly<{ readonly scope?: PagesApplyScope }>,
  ): PagesActionResult;
  setMargin(
    side: keyof PageMargins,
    value: number,
    unit?: PageLengthUnit,
    options?: Readonly<{ readonly scope?: PagesApplyScope }>,
  ): PagesActionResult;
  setRegionDistance(
    region: "header" | "footer",
    value: number,
    unit?: PageLengthUnit,
    options?: Readonly<{ readonly scope?: PagesApplyScope }>,
  ): PagesActionResult;
  setPageColor(
    color: string | null,
    options?: Readonly<{ readonly scope?: PagesApplyScope }>,
  ): PagesActionResult;
  updateColumns(
    columns: PageColumnsInput,
    options?: Readonly<{ readonly scope?: PagesApplyScope }>,
  ): PagesActionResult;
  setSectionStart(sectionStart: PageSectionStart): PagesActionResult;
  updateTemplateOptions(
    options: PageTemplateOptionsInput,
    apply?: Readonly<{ readonly scope?: PagesApplyScope }>,
  ): PagesActionResult;
  updateNumbering(
    numbering: PageNumberingInput,
    options?: Readonly<{ readonly scope?: PagesApplyScope }>,
  ): PagesActionResult;
  setRegionLink(kind: "header" | "footer", linked: boolean): PagesActionResult;
  enterRegion(
    kind: "header" | "footer",
    templateId?: PageTemplateId,
  ): PagesActionResult;
  exitRegion(): PagesActionResult;
  removeRegion(
    kind: "header" | "footer",
    templateId?: PageTemplateId,
  ): PagesActionResult;
  insertPageBreak(): PagesActionResult;
  insertBlankPage(): PagesActionResult;
  insertSectionBreak(sectionStart?: PageSectionStart): PagesActionResult;
  mergeWithPreviousSection(): PagesActionResult;
  insertPageField(input: PageFieldInput): PagesActionResult;
  configurePageNumbers(
    payload: Omit<ConfigurePageNumbersPayload, "sectionKey">,
  ): PagesActionResult;
  setBlockPaginationPolicy(
    policy: BlockPaginationPolicyInput,
  ): PagesActionResult;
}
