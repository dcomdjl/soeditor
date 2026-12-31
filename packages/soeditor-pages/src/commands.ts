import { createCommand, type LexicalCommand } from "lexical";

import type { PageFieldInput } from "./fields/page-field-model.js";
import type { BlockPaginationPolicyInput } from "./pagination/block-pagination-policy.js";
import type { PagesEditingTarget } from "./editing/region-editing.js";
import type {
  ConfigurePageNumbersPayload,
  InsertSectionBreakPayload,
  MergePageSectionPayload,
  PagesApplyScope,
  RemovePageRegionPayload,
  SetPageRegionLinkPayload,
  UpdatePageColumnsPayload,
  UpdatePageFormatPayload,
  UpdatePageNumberingPayload,
  UpdatePageSectionStartPayload,
  UpdatePageTemplateOptionsPayload,
} from "./editing/section-editing.js";

export type {
  ConfigurePageNumbersPayload,
  InsertSectionBreakPayload,
  MergePageSectionPayload,
  PagesApplyScope,
  RemovePageRegionPayload,
  SetPageRegionLinkPayload,
  UpdatePageColumnsPayload,
  UpdatePageFormatPayload,
  UpdatePageNumberingPayload,
  UpdatePageSectionStartPayload,
  UpdatePageTemplateOptionsPayload,
};

/** Enter an explicit section/template story, restoring its last valid position. */
export const EDIT_PAGE_REGION_COMMAND = createCommand<
  Omit<PagesEditingTarget, "templateId"> & {
    readonly templateId?: PagesEditingTarget["templateId"];
  }
>("@soeditor/pages/EDIT_PAGE_REGION_COMMAND");

/** Leave header/footer editing and restore the previous body position. */
export const EXIT_PAGE_REGION_COMMAND = createCommand<void>(
  "@soeditor/pages/EXIT_PAGE_REGION_COMMAND",
);

/** Insert one persistent inline PageBreakNode at the current body selection. */
export const INSERT_PAGE_BREAK_COMMAND: LexicalCommand<void> = createCommand(
  "@soeditor/pages/INSERT_PAGE_BREAK_COMMAND",
);

/** Insert a persistent page-field expression in the selected header/footer. */
export const INSERT_PAGE_FIELD_COMMAND: LexicalCommand<PageFieldInput> =
  createCommand("@soeditor/pages/INSERT_PAGE_FIELD_COMMAND");

/** Update paper size, orientation, margins, distances, or paper color. */
export const UPDATE_PAGE_FORMAT_COMMAND: LexicalCommand<UpdatePageFormatPayload> =
  createCommand("@soeditor/pages/UPDATE_PAGE_FORMAT_COMMAND");

/** Update section body columns count/gap. */
export const UPDATE_PAGE_COLUMNS_COMMAND: LexicalCommand<UpdatePageColumnsPayload> =
  createCommand("@soeditor/pages/UPDATE_PAGE_COLUMNS_COMMAND");

/** Update the section's start-page rule (next/odd/even). */
export const UPDATE_PAGE_SECTION_START_COMMAND: LexicalCommand<UpdatePageSectionStartPayload> =
  createCommand("@soeditor/pages/UPDATE_PAGE_SECTION_START_COMMAND");

/** Update different-first-page / different-odd-even / cross-section link flags. */
export const UPDATE_PAGE_TEMPLATE_OPTIONS_COMMAND: LexicalCommand<UpdatePageTemplateOptionsPayload> =
  createCommand("@soeditor/pages/UPDATE_PAGE_TEMPLATE_OPTIONS_COMMAND");

/** Update section page numbering mode, startAt, or format. */
export const UPDATE_PAGE_NUMBERING_COMMAND: LexicalCommand<UpdatePageNumberingPayload> =
  createCommand("@soeditor/pages/UPDATE_PAGE_NUMBERING_COMMAND");

/** Toggle "Link to previous" for a section's header or footer; unlinking clones upstream content. */
export const SET_PAGE_REGION_LINK_COMMAND: LexicalCommand<SetPageRegionLinkPayload> =
  createCommand("@soeditor/pages/SET_PAGE_REGION_LINK_COMMAND");

/** Clear a header/footer story and exit back to the body (Google Docs "Remove header/footer"). */
export const REMOVE_PAGE_REGION_COMMAND: LexicalCommand<RemovePageRegionPayload> =
  createCommand("@soeditor/pages/REMOVE_PAGE_REGION_COMMAND");

/** Split the current section at the body selection into two sections linked to previous by default. */
export const INSERT_SECTION_BREAK_COMMAND: LexicalCommand<
  InsertSectionBreakPayload | undefined
> = createCommand("@soeditor/pages/INSERT_SECTION_BREAK_COMMAND");

/** Merge the target section's body into the end of the preceding section. */
export const MERGE_PAGE_SECTION_COMMAND: LexicalCommand<
  MergePageSectionPayload | undefined
> = createCommand("@soeditor/pages/MERGE_PAGE_SECTION_COMMAND");

/** Insert a blank page at the current body selection in one undoable step. */
export const INSERT_BLANK_PAGE_COMMAND: LexicalCommand<void> = createCommand(
  "@soeditor/pages/INSERT_BLANK_PAGE_COMMAND",
);

/** One-step Google-Docs-style page number placement and configuration. */
export const CONFIGURE_PAGE_NUMBERS_COMMAND: LexicalCommand<ConfigurePageNumbersPayload> =
  createCommand("@soeditor/pages/CONFIGURE_PAGE_NUMBERS_COMMAND");

/** Apply block pagination rules to all direct section body blocks in the selection. */
export const SET_BLOCK_PAGINATION_POLICY_COMMAND: LexicalCommand<BlockPaginationPolicyInput> =
  createCommand("@soeditor/pages/SET_BLOCK_PAGINATION_POLICY_COMMAND");
