import {
  $getSlotFrame,
  $getSlotHost,
  $getSlotNameWithinHost,
  type LexicalNode,
} from "lexical";

import { parsePageTemplateSlotName, type PageSlotName } from "./page-story.js";
import {
  $isPageSectionNode,
  type PageSectionNode,
} from "./page-section-node.js";
import { $isPageRegionNode } from "./page-region-node.js";
import type { PageTemplateId } from "../model/page-template.js";

export type PageStoryAddress =
  | Readonly<{
      readonly kind: "body";
      readonly section: PageSectionNode;
    }>
  | Readonly<{
      readonly kind: PageSlotName;
      readonly section: PageSectionNode;
      /** Word-style header/footer variant owning this story. */
      readonly templateId: PageTemplateId;
    }>;

/**
 * Resolve one live Lexical node to the Pages story that owns it.
 *
 * This is the single topology owner for body/header/footer membership. Callers
 * must not reconstruct slot-frame/host rules independently.
 */
export function $getPageStoryAddress(
  node: LexicalNode,
): PageStoryAddress | null {
  const slotFrame = $getSlotFrame(node);
  if (slotFrame !== null) {
    if (!$isPageRegionNode(slotFrame)) {
      return null;
    }
    const section = $getSlotHost(slotFrame);
    if (!$isPageSectionNode(section)) {
      return null;
    }
    const slot = $getSlotNameWithinHost(slotFrame);
    if (slot === null) {
      return null;
    }
    const template = parsePageTemplateSlotName(slot);
    if (template === null) return null;
    return Object.freeze({
      kind: template.kind,
      section,
      templateId: template.templateId,
    });
  }

  let current: LexicalNode | null = node;
  while (current !== null) {
    if ($isPageSectionNode(current)) {
      return Object.freeze({ kind: "body" as const, section: current });
    }
    current = current.getParent();
  }
  return null;
}
export function pageStoryAddressesEqual(
  left: PageStoryAddress | null,
  right: PageStoryAddress | null,
): left is PageStoryAddress {
  return (
    left !== null &&
    right !== null &&
    left.kind === right.kind &&
    left.section.getKey() === right.section.getKey() &&
    (left.kind === "body" ||
      (right.kind !== "body" && left.templateId === right.templateId))
  );
}
