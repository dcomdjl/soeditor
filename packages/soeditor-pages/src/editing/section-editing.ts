import {
  $createParagraphNode,
  $createTextNode,
  $getNodeByKey,
  $getSelection,
  $insertNodes,
  $isElementNode,
  $isNodeSelection,
  $isParagraphNode,
  $isRangeSelection,
  $isTextNode,
  type ElementNode,
  type LexicalNode,
} from "lexical";

import type { PageColumnsInput } from "../model/page-columns.js";
import type {
  PageNumberFormat,
  PageNumberingInput,
} from "../model/page-numbering.js";
import type { PageSectionStart } from "../model/page-section-start.js";
import type { PageTemplateOptionsInput } from "../model/page-template.js";

export type PagesApplyScope = "section" | "document";

export interface UpdatePageFormatPayload {
  readonly sectionKey?: string;
  readonly scope?: PagesApplyScope;
  readonly format: PageFormatInput;
}

export interface UpdatePageColumnsPayload {
  readonly sectionKey?: string;
  readonly scope?: PagesApplyScope;
  readonly columns: PageColumnsInput;
}

export interface UpdatePageSectionStartPayload {
  readonly sectionKey?: string;
  readonly sectionStart: PageSectionStart;
}

export interface UpdatePageTemplateOptionsPayload {
  readonly sectionKey?: string;
  readonly scope?: PagesApplyScope;
  readonly options: PageTemplateOptionsInput;
}

export interface UpdatePageNumberingPayload {
  readonly sectionKey?: string;
  readonly scope?: PagesApplyScope;
  readonly numbering: PageNumberingInput;
}

export interface SetPageRegionLinkPayload {
  readonly sectionKey: string;
  readonly kind: "header" | "footer";
  readonly linked: boolean;
}

export interface RemovePageRegionPayload {
  readonly sectionKey: string;
  readonly kind: "header" | "footer";
  readonly templateId?: PageTemplateId;
}

export interface InsertSectionBreakPayload {
  readonly sectionStart?: PageSectionStart;
}

export interface MergePageSectionPayload {
  readonly sectionKey?: string;
}

export interface ConfigurePageNumbersPayload {
  readonly sectionKey?: string;
  readonly region: "header" | "footer";
  readonly alignment?: "left" | "center" | "right";
  readonly showOnFirstPage?: boolean;
  readonly startAt?: number;
  readonly format?: PageNumberFormat;
  readonly includeTotalPages?: boolean;
}
import {
  $createPageSectionNode,
  $getPageTemplateFooter,
  $getPageTemplateHeader,
  $getPageTemplateIds,
  $isPageSectionNode,
  type PageSectionNode,
} from "../document/page-section-node.js";
import { $getPageStoryAddress } from "../document/page-story-address.js";
import {
  $getAllPageSections,
  $getPageSectionIndex,
  $resolveEffectivePageRegion,
  $unlinkPageRegionFromPrevious,
} from "../document/section-inheritance.js";
import { $createPageFieldNode } from "../fields/page-field-node.js";
import {
  DEFAULT_PAGE_FORMAT,
  normalizePageFormat,
  orientationForSize,
  type PageFormat,
  type PageFormatInput,
} from "../model/page-format.js";
import {
  DEFAULT_PAGES_EDITING_POLICY,
  isPageBreakEditingAllowed,
  isPageRegionEditingAllowed,
  isPageSectionModificationAllowed,
  isPageSetupModificationAllowed,
  type PagesEditingPolicy,
} from "../model/page-policy.js";
import {
  DEFAULT_PAGE_TEMPLATE_ID,
  type PageTemplateId,
} from "../model/page-template.js";
import {
  $setBlockPaginationPolicy,
  type BlockPaginationPolicyInput,
} from "../pagination/block-pagination-policy.js";
import { $createPageBreakNode } from "../pagination/page-break-node.js";
import { $getPagesActiveEditingRegion } from "./active-region.js";

/** Resolve target sections for section-scoped or document-scoped commands. */
function $resolveTargetSections(
  sectionKey: string | undefined,
  scope: "section" | "document" = "section",
): readonly PageSectionNode[] {
  const allSections = $getAllPageSections();
  if (allSections.length === 0) {
    return [];
  }
  if (scope === "document") {
    return allSections;
  }
  if (sectionKey !== undefined) {
    const explicit = $getNodeByKey(sectionKey);
    return $isPageSectionNode(explicit) && explicit.isAttached()
      ? [explicit]
      : [];
  }
  const selected = $resolveSelectedSection();
  return selected === null ? [] : [selected];
}

export function $resolveSelectedSection(): PageSectionNode | null {
  const selection = $getSelection();
  const nodes: LexicalNode[] = $isRangeSelection(selection)
    ? [selection.anchor.getNode(), selection.focus.getNode()]
    : $isNodeSelection(selection)
      ? selection.getNodes()
      : [];
  const addresses = nodes.map($getPageStoryAddress);
  const first = addresses[0];
  if (
    first == null ||
    addresses.some(
      (address) => address?.section.getKey() !== first.section.getKey(),
    )
  ) {
    return null;
  }
  return first.section;
}

function mergePageFormat(
  current: PageFormat,
  patch: PageFormatInput,
): PageFormat {
  return normalizePageFormat({
    size: patch.size ?? current.size,
    orientation:
      patch.orientation ??
      (patch.size === undefined
        ? orientationForSize(current.size)
        : typeof patch.size === "string"
          ? orientationForSize(current.size)
          : orientationForSize(patch.size)),
    margins:
      patch.margins === undefined
        ? current.margins
        : {
            ...current.margins,
            ...patch.margins,
          },
    headerDistance: patch.headerDistance ?? current.headerDistance,
    footerDistance: patch.footerDistance ?? current.footerDistance,
    pageColor:
      patch.pageColor === undefined ? current.pageColor : patch.pageColor,
  });
}

export function $updatePageFormat(
  payload: UpdatePageFormatPayload,
  policy: PagesEditingPolicy = DEFAULT_PAGES_EDITING_POLICY,
): boolean {
  const targets = $resolveTargetSections(payload.sectionKey, payload.scope);
  if (targets.length === 0) {
    return false;
  }
  const nextFormats: PageFormat[] = [];
  for (const section of targets) {
    const index = Math.max(0, $getPageSectionIndex(section));
    if (
      !isPageSetupModificationAllowed(policy, {
        sectionKey: section.getKey(),
        sectionIndex: index,
      })
    ) {
      return false;
    }
    let nextFormat: PageFormat;
    try {
      nextFormat = mergePageFormat(section.getPageFormat(), payload.format);
      // Validate compatibility with existing columns before mutating any section.
      section.getPageColumns();
    } catch {
      return false;
    }
    nextFormats.push(nextFormat);
  }
  try {
    for (let index = 0; index < targets.length; index += 1) {
      targets[index]!.setPageFormat(nextFormats[index]!);
    }
  } catch {
    return false;
  }
  return true;
}

export function $updatePageColumns(
  payload: UpdatePageColumnsPayload,
  policy: PagesEditingPolicy = DEFAULT_PAGES_EDITING_POLICY,
): boolean {
  const targets = $resolveTargetSections(payload.sectionKey, payload.scope);
  if (targets.length === 0) {
    return false;
  }
  for (const section of targets) {
    const index = Math.max(0, $getPageSectionIndex(section));
    if (
      !isPageSetupModificationAllowed(policy, {
        sectionKey: section.getKey(),
        sectionIndex: index,
      })
    ) {
      return false;
    }
  }
  try {
    for (const section of targets) {
      const current = section.getPageColumns();
      section.setPageColumns({
        count: payload.columns.count ?? current.count,
        gap: payload.columns.gap ?? current.gap,
      });
    }
  } catch {
    return false;
  }
  return true;
}

export function $updatePageSectionStart(
  payload: UpdatePageSectionStartPayload,
  policy: PagesEditingPolicy = DEFAULT_PAGES_EDITING_POLICY,
): boolean {
  const targets = $resolveTargetSections(payload.sectionKey, "section");
  const section = targets[0];
  if (section === undefined) {
    return false;
  }
  const index = Math.max(0, $getPageSectionIndex(section));
  if (
    !isPageSetupModificationAllowed(policy, {
      sectionKey: section.getKey(),
      sectionIndex: index,
    })
  ) {
    return false;
  }
  try {
    section.setSectionStart(payload.sectionStart);
  } catch {
    return false;
  }
  return true;
}

export function $updatePageTemplateOptions(
  payload: UpdatePageTemplateOptionsPayload,
  policy: PagesEditingPolicy = DEFAULT_PAGES_EDITING_POLICY,
  onEnterRegion?: (target: {
    readonly sectionKey: string;
    readonly kind: "header" | "footer";
    readonly templateId: PageTemplateId;
  }) => void,
): boolean {
  const targets = $resolveTargetSections(payload.sectionKey, payload.scope);
  if (targets.length === 0) {
    return false;
  }
  for (const section of targets) {
    const index = Math.max(0, $getPageSectionIndex(section));
    if (
      !isPageSetupModificationAllowed(policy, {
        sectionKey: section.getKey(),
        sectionIndex: index,
      })
    ) {
      return false;
    }
  }
  const activeBefore = $getPagesActiveEditingRegion();
  try {
    for (const section of targets) {
      section.setPageTemplateOptions(payload.options);
    }
  } catch {
    return false;
  }
  // If disabling a variant leaves selection inside a now-disabled slot, fall
  // back cleanly to that section's default variant.
  if (activeBefore.kind === "header" || activeBefore.kind === "footer") {
    const activeSection = $getNodeByKey(activeBefore.sectionKey);
    if (
      $isPageSectionNode(activeSection) &&
      !$getPageTemplateIds(activeSection).includes(activeBefore.templateId)
    ) {
      if (onEnterRegion !== undefined) {
        onEnterRegion({
          sectionKey: activeSection.getKey(),
          kind: activeBefore.kind,
          templateId: DEFAULT_PAGE_TEMPLATE_ID,
        });
      } else {
        const region =
          activeBefore.kind === "header"
            ? $getPageTemplateHeader(activeSection, DEFAULT_PAGE_TEMPLATE_ID)
            : $getPageTemplateFooter(activeSection, DEFAULT_PAGE_TEMPLATE_ID);
        region.selectStart();
      }
    }
  }
  return true;
}

export function $updatePageNumbering(
  payload: UpdatePageNumberingPayload,
  policy: PagesEditingPolicy = DEFAULT_PAGES_EDITING_POLICY,
): boolean {
  const targets = $resolveTargetSections(payload.sectionKey, payload.scope);
  if (targets.length === 0) {
    return false;
  }
  for (const section of targets) {
    const index = Math.max(0, $getPageSectionIndex(section));
    if (
      !isPageSetupModificationAllowed(policy, {
        sectionKey: section.getKey(),
        sectionIndex: index,
      })
    ) {
      return false;
    }
  }
  try {
    for (const section of targets) {
      section.setPageNumbering(payload.numbering);
    }
  } catch {
    return false;
  }
  return true;
}

export function $setPageRegionLink(
  payload: SetPageRegionLinkPayload,
  policy: PagesEditingPolicy = DEFAULT_PAGES_EDITING_POLICY,
): boolean {
  const section = $getNodeByKey(payload.sectionKey);
  if (!$isPageSectionNode(section) || !section.isAttached()) {
    return false;
  }
  const sectionIndex = $getPageSectionIndex(section);
  if (sectionIndex <= 0) {
    return false;
  }
  if (
    !isPageRegionEditingAllowed(policy, {
      sectionKey: section.getKey(),
      sectionIndex,
      region: payload.kind,
    })
  ) {
    return false;
  }

  const activeBefore = $getPagesActiveEditingRegion();
  if (!payload.linked) {
    const unlinked = $unlinkPageRegionFromPrevious(section, payload.kind);
    if (!unlinked) {
      return false;
    }
    // If the user was editing the upstream linked region, smoothly move focus
    // into this section's newly detached copy.
    if (activeBefore.kind === payload.kind) {
      const targetTemplateId = $getPageTemplateIds(section).includes(
        activeBefore.templateId,
      )
        ? activeBefore.templateId
        : DEFAULT_PAGE_TEMPLATE_ID;
      const ownRegion =
        payload.kind === "header"
          ? $getPageTemplateHeader(section, targetTemplateId)
          : $getPageTemplateFooter(section, targetTemplateId);
      ownRegion.selectEnd();
    }
    return true;
  }

  section.setPageTemplateOptions(
    payload.kind === "header"
      ? { linkHeaderToPrevious: true }
      : { linkFooterToPrevious: true },
  );
  // If editing this section's own region while relinking, switch to upstream owner.
  if (
    activeBefore.kind === payload.kind &&
    activeBefore.sectionKey === section.getKey()
  ) {
    const resolved = $resolveEffectivePageRegion(
      section,
      payload.kind,
      activeBefore.templateId,
    );
    resolved.region.selectStart();
  }
  return true;
}

export function $removePageRegion(
  payload: RemovePageRegionPayload,
  policy: PagesEditingPolicy = DEFAULT_PAGES_EDITING_POLICY,
  exitRegion?: () => boolean,
): boolean {
  const section = $getNodeByKey(payload.sectionKey);
  if (!$isPageSectionNode(section) || !section.isAttached()) {
    return false;
  }
  const sectionIndex = Math.max(0, $getPageSectionIndex(section));
  const templateId = payload.templateId ?? DEFAULT_PAGE_TEMPLATE_ID;
  if (
    !isPageRegionEditingAllowed(policy, {
      sectionKey: section.getKey(),
      sectionIndex,
      region: payload.kind,
      templateId,
    })
  ) {
    return false;
  }
  const resolved = $resolveEffectivePageRegion(
    section,
    payload.kind,
    templateId,
  );
  if (
    resolved.linkedFromPrevious &&
    !isPageRegionEditingAllowed(policy, {
      sectionKey: resolved.ownerSection.getKey(),
      sectionIndex: resolved.ownerSectionIndex,
      region: payload.kind,
      templateId: resolved.ownerTemplateId,
    })
  ) {
    return false;
  }
  resolved.region.clear();
  resolved.region.append($createParagraphNode());

  const active = $getPagesActiveEditingRegion();
  if (
    active.kind === payload.kind &&
    active.sectionKey === resolved.ownerSection.getKey() &&
    active.templateId === resolved.ownerTemplateId
  ) {
    if (exitRegion === undefined || !exitRegion()) {
      section.selectStart();
    }
  }
  return true;
}

/**
 * Split the current PageSectionNode at the body selection into two sections.
 * The newly created section inherits paper format, columns, and variant flags,
 * and links both header and footer to the previous section by default (matching
 * Google Docs / Word section break behavior).
 */
export function $insertSectionBreak(
  payload: InsertSectionBreakPayload | undefined,
  policy: PagesEditingPolicy = DEFAULT_PAGES_EDITING_POLICY,
): boolean {
  const selection = $getSelection();
  if (!$isRangeSelection(selection)) {
    return false;
  }
  const anchorAddress = $getPageStoryAddress(selection.anchor.getNode());
  const focusAddress = $getPageStoryAddress(selection.focus.getNode());
  if (
    anchorAddress === null ||
    focusAddress === null ||
    anchorAddress.kind !== "body" ||
    focusAddress.kind !== "body" ||
    anchorAddress.section.getKey() !== focusAddress.section.getKey()
  ) {
    return false;
  }

  const section = anchorAddress.section;
  const sectionIndex = Math.max(0, $getPageSectionIndex(section));
  if (
    !isPageSectionModificationAllowed(policy, {
      sectionKey: section.getKey(),
      sectionIndex,
    })
  ) {
    return false;
  }

  if (!selection.isCollapsed()) {
    selection.removeText();
  }
  const currentSelection = $getSelection();
  if (!$isRangeSelection(currentSelection)) {
    return false;
  }

  const topBlock = $findDirectChildOfSection(
    currentSelection.anchor.getNode(),
    section,
  );
  if (topBlock === null) {
    return false;
  }

  // Split the active top-level paragraph when the caret sits in the middle so
  // trailing text flows cleanly into the new section.
  let firstMovedBlock: LexicalNode | null = topBlock.getNextSibling();
  if (
    $isParagraphNode(topBlock) &&
    !$isAtBlockEnd(currentSelection, topBlock)
  ) {
    if ($isAtBlockStart(currentSelection, topBlock)) {
      if (topBlock.getPreviousSibling() !== null) {
        firstMovedBlock = topBlock;
      } else {
        // Caret at very start of the section: leave an empty paragraph in the
        // first section and move this block into the new section.
        const placeholder = $createParagraphNode();
        topBlock.insertBefore(placeholder);
        firstMovedBlock = topBlock;
      }
    } else {
      currentSelection.insertParagraph();
      const afterSplit = $getSelection();
      if ($isRangeSelection(afterSplit)) {
        const splitBlock = $findDirectChildOfSection(
          afterSplit.anchor.getNode(),
          section,
        );
        if (splitBlock !== null) {
          firstMovedBlock = splitBlock;
        }
      }
    }
  }

  const currentOptions = section.getPageTemplateOptions();
  const currentNumbering = section.getPageNumbering();
  const nextSection = $createPageSectionNode({
    format: section.getPageFormat(),
    columns: section.getPageColumns(),
    sectionStart: payload?.sectionStart ?? "next",
    templateOptions: {
      differentFirstPage: currentOptions.differentFirstPage,
      differentOddEven: currentOptions.differentOddEven,
      linkHeaderToPrevious: true,
      linkFooterToPrevious: true,
    },
    numbering: {
      mode: "continue",
      startAt: 1,
      format: currentNumbering.format,
    },
  });

  if (firstMovedBlock !== null) {
    const trailingBlocks: LexicalNode[] = [];
    let cursor: LexicalNode | null = firstMovedBlock;
    while (cursor !== null) {
      trailingBlocks.push(cursor);
      cursor = cursor.getNextSibling();
    }
    nextSection.clear();
    nextSection.append(...trailingBlocks);
  }
  if (section.getChildrenSize() === 0) {
    section.append($createParagraphNode());
  }

  section.insertAfter(nextSection);
  nextSection.selectStart();
  return true;
}

/** Merge `section` body blocks into the end of its preceding PageSectionNode. */
export function $mergePageSectionWithPrevious(
  payload: MergePageSectionPayload | undefined,
  policy: PagesEditingPolicy = DEFAULT_PAGES_EDITING_POLICY,
): boolean {
  const targets = $resolveTargetSections(payload?.sectionKey, "section");
  const section = targets[0];
  if (section === undefined) {
    return false;
  }
  const previous = section.getPreviousSibling();
  if (!$isPageSectionNode(previous)) {
    return false;
  }
  const sectionIndex = Math.max(0, $getPageSectionIndex(section));
  if (
    !isPageSectionModificationAllowed(policy, {
      sectionKey: section.getKey(),
      sectionIndex,
    })
  ) {
    return false;
  }

  const movedChildren = section.getChildren();
  const firstMoved = movedChildren[0] ?? null;
  if (movedChildren.length > 0) {
    previous.append(...movedChildren);
  }
  section.remove();

  if (firstMoved !== null && $isElementNode(firstMoved)) {
    firstMoved.selectStart();
  } else {
    previous.selectEnd();
  }
  return true;
}

export function $insertBlankPage(
  policy: PagesEditingPolicy = DEFAULT_PAGES_EDITING_POLICY,
): boolean {
  const selection = $getSelection();
  if (!$isRangeSelection(selection)) {
    return false;
  }
  const anchor = $getPageStoryAddress(selection.anchor.getNode());
  const focus = $getPageStoryAddress(selection.focus.getNode());
  if (
    anchor === null ||
    focus === null ||
    anchor.kind !== "body" ||
    focus.kind !== "body" ||
    anchor.section.getKey() !== focus.section.getKey()
  ) {
    return false;
  }
  const sectionIndex = Math.max(0, $getPageSectionIndex(anchor.section));
  if (
    !isPageBreakEditingAllowed(policy, {
      sectionKey: anchor.section.getKey(),
      sectionIndex,
      region: "body",
    })
  ) {
    return false;
  }
  $insertNodes([$createPageBreakNode(), $createPageBreakNode()]);
  return true;
}

/**
 * Google-Docs-style one-step page numbering setup:
 * configures `differentFirstPage` (when specified), updates `pageNumbering`,
 * and inserts formatted page-number field(s) into the target header/footer.
 */
export function $configurePageNumbers(
  payload: ConfigurePageNumbersPayload,
  policy: PagesEditingPolicy = DEFAULT_PAGES_EDITING_POLICY,
): boolean {
  const targets = $resolveTargetSections(payload.sectionKey, "section");
  const section = targets[0];
  if (section === undefined) {
    return false;
  }
  const sectionIndex = Math.max(0, $getPageSectionIndex(section));
  if (
    !isPageRegionEditingAllowed(policy, {
      sectionKey: section.getKey(),
      sectionIndex,
      region: payload.region,
    })
  ) {
    return false;
  }

  if (payload.showOnFirstPage !== undefined) {
    section.setPageTemplateOptions({
      differentFirstPage: !payload.showOnFirstPage,
    });
  }
  if (payload.startAt !== undefined || payload.format !== undefined) {
    const current = section.getPageNumbering();
    section.setPageNumbering({
      mode: payload.startAt !== undefined ? "restart" : current.mode,
      startAt: payload.startAt ?? current.startAt,
      format: payload.format ?? current.format,
    });
  }

  const targetTemplateId: PageTemplateId = DEFAULT_PAGE_TEMPLATE_ID;
  const resolved = $resolveEffectivePageRegion(
    section,
    payload.region,
    targetTemplateId,
  );
  if (
    resolved.linkedFromPrevious &&
    !isPageRegionEditingAllowed(policy, {
      sectionKey: resolved.ownerSection.getKey(),
      sectionIndex: resolved.ownerSectionIndex,
      region: payload.region,
      templateId: resolved.ownerTemplateId,
    })
  ) {
    return false;
  }

  const region = resolved.region;
  const alignment = payload.alignment ?? "right";
  const fieldAlignment =
    alignment === "left" ? "start" : alignment === "center" ? "center" : "end";
  const firstChild = region.getFirstChild();
  const isSingleEmptyParagraph =
    region.getChildrenSize() === 1 &&
    $isParagraphNode(firstChild) &&
    firstChild.getChildrenSize() === 0;
  const paragraph = isSingleEmptyParagraph
    ? firstChild
    : $createParagraphNode();
  if (!isSingleEmptyParagraph) {
    region.append(paragraph);
  }
  paragraph.setFormat(alignment);
  const pageField = $createPageFieldNode({
    kind: "page-number",
    alignment: fieldAlignment,
  });
  paragraph.append(pageField);
  if (payload.includeTotalPages === true) {
    paragraph.append(
      $createTextNode(" / "),
      $createPageFieldNode({
        kind: "total-pages",
        alignment: "start",
      }),
    );
  }
  paragraph.selectEnd();
  return true;
}

export function $setSelectionBlockPaginationPolicy(
  input: BlockPaginationPolicyInput,
  policy: PagesEditingPolicy = DEFAULT_PAGES_EDITING_POLICY,
): boolean {
  const selection = $getSelection();
  if (!$isRangeSelection(selection)) {
    return false;
  }
  const nodes = selection.getNodes();
  const directBlocks = new Map<string, ElementNode>();
  for (const node of nodes) {
    const story = $getPageStoryAddress(node);
    if (story === null || story.kind !== "body") {
      return false;
    }
    const sectionIndex = Math.max(0, $getPageSectionIndex(story.section));
    if (
      !isPageSetupModificationAllowed(policy, {
        sectionKey: story.section.getKey(),
        sectionIndex,
      })
    ) {
      return false;
    }
    const block = $findDirectChildOfSection(node, story.section);
    if (block !== null && $isElementNode(block)) {
      directBlocks.set(block.getKey(), block);
    }
  }
  if (directBlocks.size === 0) {
    return false;
  }
  try {
    for (const block of directBlocks.values()) {
      $setBlockPaginationPolicy(block, input);
    }
  } catch {
    return false;
  }
  return true;
}

/** Export default format fallback for external callers creating fresh sections. */
export function resolveDefaultSectionFormat(
  configured?: PageFormatInput,
): PageFormat {
  return configured === undefined
    ? DEFAULT_PAGE_FORMAT
    : normalizePageFormat(configured);
}

function $findDirectChildOfSection(
  node: LexicalNode,
  section: PageSectionNode,
): LexicalNode | null {
  let current: LexicalNode | null = node;
  while (current !== null) {
    const parent = current.getParent();
    if (parent !== null && parent.getKey() === section.getKey()) {
      return current;
    }
    current = parent;
  }
  return null;
}

function $isAtBlockStart(
  selection: ReturnType<typeof $getSelection>,
  block: ElementNode,
): boolean {
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) {
    return false;
  }
  const { anchor } = selection;
  if (anchor.offset !== 0) {
    return false;
  }
  if (anchor.key === block.getKey()) {
    return true;
  }
  const firstDescendant = block.getFirstDescendant();
  return firstDescendant !== null && anchor.key === firstDescendant.getKey();
}

function $isAtBlockEnd(
  selection: ReturnType<typeof $getSelection>,
  block: ElementNode,
): boolean {
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) {
    return false;
  }
  const { anchor } = selection;
  if (anchor.key === block.getKey()) {
    return anchor.offset === block.getChildrenSize();
  }
  const lastDescendant = block.getLastDescendant();
  if (lastDescendant === null || anchor.key !== lastDescendant.getKey()) {
    return false;
  }
  if ($isTextNode(lastDescendant)) {
    return anchor.offset === lastDescendant.getTextContentSize();
  }
  if ($isElementNode(lastDescendant)) {
    return anchor.offset === lastDescendant.getChildrenSize();
  }
  return true;
}
