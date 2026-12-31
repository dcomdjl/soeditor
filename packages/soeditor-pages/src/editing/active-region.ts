import { $getSelection, $isRangeSelection } from "lexical";

import {
  $getPageStoryAddress,
  pageStoryAddressesEqual,
  type PageStoryAddress,
} from "../document/page-story-address.js";
import type { PageSlotName } from "../document/page-story.js";
import type { PageTemplateId } from "../model/page-template.js";

export type PagesActiveEditingRegion =
  | Readonly<{ readonly kind: "body" }>
  | Readonly<{ readonly kind: "none" }>
  | Readonly<{
      readonly kind: PageSlotName;
      readonly sectionKey: string;
      readonly templateId: PageTemplateId;
    }>;

const BODY_REGION = Object.freeze({ kind: "body" as const });
const NO_REGION = Object.freeze({ kind: "none" as const });

/**
 * Selection is the only active-region truth. A missing or ordinary body
 * selection keeps the complete body story editable by default.
 */
export function $getPagesActiveEditingRegion(): PagesActiveEditingRegion {
  const selection = $getSelection();
  if (selection === null) {
    return BODY_REGION;
  }

  if ($isRangeSelection(selection)) {
    const anchor = $getPageStoryAddress(selection.anchor.getNode());
    const focus = $getPageStoryAddress(selection.focus.getNode());
    if (storyIsBodyOrOutside(anchor) && storyIsBodyOrOutside(focus)) {
      return BODY_REGION;
    }
    return pageStoryAddressesEqual(anchor, focus) && anchor.kind !== "body"
      ? Object.freeze({
          kind: anchor.kind,
          sectionKey: anchor.section.getKey(),
          templateId: anchor.templateId,
        })
      : NO_REGION;
  }

  const nodes = selection.getNodes();
  if (nodes.length === 0) {
    return BODY_REGION;
  }
  const stories = nodes.map($getPageStoryAddress);
  if (stories.every(storyIsBodyOrOutside)) {
    return BODY_REGION;
  }
  const first = stories[0] ?? null;
  if (
    first === null ||
    first.kind === "body" ||
    stories.some((story) => !pageStoryAddressesEqual(first, story))
  ) {
    return NO_REGION;
  }
  return Object.freeze({
    kind: first.kind,
    sectionKey: first.section.getKey(),
    templateId: first.templateId,
  });
}

function storyIsBodyOrOutside(story: PageStoryAddress | null): boolean {
  return story === null || story.kind === "body";
}
