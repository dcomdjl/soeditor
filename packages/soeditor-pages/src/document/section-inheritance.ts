import {
  $createParagraphNode,
  $deepCopy,
  $getRoot,
  type ElementNode,
} from "lexical";

import {
  DEFAULT_PAGE_TEMPLATE_ID,
  isPageRegionLinkedToPrevious,
  type PageTemplateId,
} from "../model/page-template.js";
import {
  $getPageTemplateFooter,
  $getPageTemplateHeader,
  $getPageTemplateIds,
  $isPageSectionNode,
  type PageSectionNode,
} from "./page-section-node.js";
import { PAGE_HEADER_SLOT, type PageSlotName } from "./page-story.js";

export interface ResolvedPageRegionOwner {
  /** The section whose slot actually owns the rich-text story. */
  readonly ownerSection: PageSectionNode;
  /** 0-based index of `ownerSection` under RootNode. */
  readonly ownerSectionIndex: number;
  /** The slot template variant on `ownerSection` providing content. */
  readonly ownerTemplateId: PageTemplateId;
  /** The live PageRegionNode to read, compose, or edit. */
  readonly region: ElementNode;
  /** True when the requested section inherits this region from an earlier section. */
  readonly linkedFromPrevious: boolean;
}

/** Return the 0-based index of a PageSectionNode among RootNode children, or -1. */
export function $getPageSectionIndex(section: PageSectionNode): number {
  const root = $getRoot();
  const key = section.getKey();
  const children = root.getChildren();
  let sectionIndex = 0;
  for (const child of children) {
    if (!$isPageSectionNode(child)) {
      continue;
    }
    if (child.getKey() === key) {
      return sectionIndex;
    }
    sectionIndex += 1;
  }
  return -1;
}

/** Return all attached PageSectionNodes under RootNode in document order. */
export function $getAllPageSections(): readonly PageSectionNode[] {
  const sections: PageSectionNode[] = [];
  for (const child of $getRoot().getChildren()) {
    if ($isPageSectionNode(child)) {
      sections.push(child);
    }
  }
  return sections;
}

/**
 * Single owner for resolving cross-section header/footer inheritance
 * ("Link to previous"). Walks backward across preceding sections until it finds
 * the first unlinked section (or section 0). If that owner section enables the
 * requested variant, its matching slot is used; otherwise it falls back to the
 * owner section's `default` slot.
 */
export function $resolveEffectivePageRegion(
  section: PageSectionNode,
  kind: PageSlotName,
  templateId: PageTemplateId,
): ResolvedPageRegionOwner {
  const sections = $getAllPageSections();
  const startIndex = sections.findIndex(
    (candidate) => candidate.getKey() === section.getKey(),
  );
  if (startIndex <= 0) {
    const effectiveIndex = Math.max(0, startIndex);
    return Object.freeze({
      ownerSection: section,
      ownerSectionIndex: effectiveIndex,
      ownerTemplateId: templateId,
      region: getSlotRegion(section, kind, templateId),
      linkedFromPrevious: false,
    });
  }

  let currentIndex = startIndex;
  let linked = false;
  while (
    currentIndex > 0 &&
    isPageRegionLinkedToPrevious(
      sections[currentIndex]!.getPageTemplateOptions(),
      kind,
      currentIndex,
    )
  ) {
    linked = true;
    currentIndex -= 1;
  }

  const ownerSection = sections[currentIndex]!;
  const ownerEnabledTemplates = $getPageTemplateIds(ownerSection);
  const ownerTemplateId = ownerEnabledTemplates.includes(templateId)
    ? templateId
    : DEFAULT_PAGE_TEMPLATE_ID;
  return Object.freeze({
    ownerSection,
    ownerSectionIndex: currentIndex,
    ownerTemplateId,
    region: getSlotRegion(ownerSection, kind, ownerTemplateId),
    linkedFromPrevious: linked,
  });
}

/**
 * Break "Link to previous" for one region kind on `section`. Every enabled
 * variant copies its currently inherited upstream content into `section`'s own
 * slot in a single undoable transaction so visual content does not disappear.
 */
export function $unlinkPageRegionFromPrevious(
  section: PageSectionNode,
  kind: PageSlotName,
): boolean {
  const sectionIndex = $getPageSectionIndex(section);
  if (
    sectionIndex <= 0 ||
    !isPageRegionLinkedToPrevious(
      section.getPageTemplateOptions(),
      kind,
      sectionIndex,
    )
  ) {
    return false;
  }

  const enabled = $getPageTemplateIds(section);
  for (const templateId of enabled) {
    const resolved = $resolveEffectivePageRegion(section, kind, templateId);
    if (resolved.ownerSection.getKey() === section.getKey()) {
      continue;
    }
    const targetRegion = getSlotRegion(section, kind, templateId);
    $cloneRegionChildren(resolved.region, targetRegion);
  }

  section.setPageTemplateOptions(
    kind === PAGE_HEADER_SLOT
      ? { linkHeaderToPrevious: false }
      : { linkFooterToPrevious: false },
  );
  return true;
}

/** Copy rich text, including nested slots and NodeState, with fresh node keys. */
export function $cloneRegionChildren(
  source: ElementNode,
  target: ElementNode,
): void {
  const children = source.getChildren().map($deepCopy);
  target.clear();
  if (children.length === 0) {
    target.append($createParagraphNode());
    return;
  }
  target.append(...children);
}

function getSlotRegion(
  section: PageSectionNode,
  kind: PageSlotName,
  templateId: PageTemplateId,
): ElementNode {
  return kind === PAGE_HEADER_SLOT
    ? $getPageTemplateHeader(section, templateId)
    : $getPageTemplateFooter(section, templateId);
}
