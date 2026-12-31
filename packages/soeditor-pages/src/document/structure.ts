import { PAGE_TEMPLATE_IDS } from "../model/page-template.js";
import {
  $createParagraphNode,
  $getSlot,
  $getSlotHost,
  $getSlotNameWithinHost,
  $getSlotNames,
  $isDecoratorNode,
  $isElementNode,
  $isRootNode,
  $removeSlot,
  $setSlot,
  type ElementNode,
  type LexicalNode,
  type RootNode,
} from "lexical";

import {
  $isPageSectionNode,
  type PageSectionNode,
} from "./page-section-node.js";
import { pageColumnWidth } from "../model/page-columns.js";
import {
  PAGE_FOOTER_SLOT,
  PAGE_HEADER_SLOT,
  pageTemplateSlotName,
  parsePageTemplateSlotName,
  type PageSlotName,
} from "./page-story.js";
import {
  $createPageRegionNode,
  $isPageRegionNode,
  type PageRegionNode,
} from "./page-region-node.js";

/** Keep the persisted PageSectionNode shape canonical after paste/import/direct edits. */
export function $normalizePageSectionNode(node: PageSectionNode): void {
  if (!node.isAttached()) {
    return;
  }
  if ($getSlotHost(node) !== null) {
    throw new Error(
      "PageSectionNode must be a direct child of the Lexical RootNode and cannot be a named-slot resource",
    );
  }
  const parent = node.getParent();
  if (!$isRootNode(parent)) {
    throw new Error(
      "PageSectionNode must be a direct child of the Lexical RootNode",
    );
  }
  pageColumnWidth(node.getPageFormat(), node.getPageColumns());
  validateSectionSlotNames(node);
  for (const templateId of PAGE_TEMPLATE_IDS) {
    ensurePageRegion(node, pageTemplateSlotName(PAGE_HEADER_SLOT, templateId));
    ensurePageRegion(node, pageTemplateSlotName(PAGE_FOOTER_SLOT, templateId));
  }
  normalizeRichTextRootChildren(node, "PageSectionNode body");
}

export function $normalizePageRegionNode(node: PageRegionNode): void {
  if (!node.isAttached()) {
    return;
  }
  const host = $getSlotHost(node);
  if (host === null) {
    throw new Error(
      "PageRegionNode must belong to a PageSectionNode header or footer named slot",
    );
  }
  const slotName = $getSlotNameWithinHost(node);
  // Slot removal clears the host map and the reverse link in separate
  // writable-node steps; transforms may observe that transient as
  // `host !== null && slotName === null` before detached-node GC.
  if (slotName === null) {
    return;
  }
  if (!$isPageSectionNode(host)) {
    // Lexical intentionally transfers named slots to an ElementNode used as
    // a host replacement. Page regions are PageSectionNode-owned resources, so a
    // PageSectionNode -> ordinary block replacement must detach them instead of
    // leaking header/footer slots onto that block.
    $removeSlot(host, slotName);
    return;
  }
  if (parsePageTemplateSlotName(slotName) === null) {
    throw new Error(
      "PageRegionNode must belong to a PageSectionNode header or footer named slot",
    );
  }
  normalizeRichTextRootChildren(node, "PageRegionNode");
}

/** Enforce the document-level activation grammar before a Surface sees it. */
export function $validatePagesRootNode(root: RootNode): void {
  const children = root.getChildren();
  if (
    children.some($isPageSectionNode) &&
    children.some((child) => !$isPageSectionNode(child))
  ) {
    throw new Error(
      "Lexical RootNode cannot mix PageSectionNode with ordinary top-level blocks",
    );
  }
}

function ensurePageRegion(
  page: PageSectionNode,
  slotName: PageSlotName | string,
): void {
  const current = $getSlot(page, slotName);
  if (current === null) {
    $setSlot(page, slotName, $createPageRegionNode());
    return;
  }
  if (!$isPageRegionNode(current)) {
    throw new Error(
      `PageSectionNode ${slotName} slot must contain PageRegionNode`,
    );
  }
}

/** Sections own exactly the fixed header/footer variant slots. */
function validateSectionSlotNames(page: PageSectionNode): void {
  for (const slotName of $getSlotNames(page)) {
    if (parsePageTemplateSlotName(slotName) === null) {
      throw new Error(
        `PageSectionNode ${page.getKey()} has unsupported slot ${slotName}`,
      );
    }
  }
}

function normalizeRichTextRootChildren(
  owner: ElementNode,
  label: string,
): void {
  const children = owner.getChildren();
  if (children.length === 0) {
    owner.append($createParagraphNode());
    return;
  }

  let inlineHost: ReturnType<typeof $createParagraphNode> | null = null;
  for (const child of children) {
    if ($isPageSectionNode(child)) {
      throw new Error(`${label} cannot contain a nested PageSectionNode`);
    }
    if (isBlockNode(child)) {
      inlineHost = null;
      continue;
    }
    if (inlineHost === null) {
      inlineHost = $createParagraphNode();
      child.insertBefore(inlineHost);
    }
    inlineHost.append(child);
  }
}

function isBlockNode(node: LexicalNode): boolean {
  return (
    ($isElementNode(node) || $isDecoratorNode(node)) &&
    node.isInline() === false
  );
}
