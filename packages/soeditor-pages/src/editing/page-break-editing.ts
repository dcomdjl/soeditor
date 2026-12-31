import { $getSelection, $insertNodes, $isRangeSelection } from "lexical";

import {
  $createPageBreakNode,
  PageBreakNode,
} from "../pagination/page-break-node.js";
import {
  $getPageStoryAddress,
  pageStoryAddressesEqual,
} from "../document/page-story-address.js";
import { $getPageSectionIndex } from "../document/section-inheritance.js";
import {
  DEFAULT_PAGES_EDITING_POLICY,
  isPageBreakEditingAllowed,
  type PagesEditingPolicy,
} from "../model/page-policy.js";

export function $insertPageBreakAtSelection(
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
    !pageStoryAddressesEqual(anchor, focus)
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
  $insertNodes([$createPageBreakNode()]);
  return true;
}

export function $selectionIsInsideOnePageSectionNode(): boolean {
  const selection = $getSelection();
  if (!$isRangeSelection(selection)) {
    return false;
  }
  const anchor = $getPageStoryAddress(selection.anchor.getNode());
  const focus = $getPageStoryAddress(selection.focus.getNode());
  return (
    anchor !== null &&
    focus !== null &&
    anchor.section.getKey() === focus.section.getKey()
  );
}

/** Fail closed when imported/direct edits place page-local semantics elsewhere. */
export function $validatePageBreakNode(node: PageBreakNode): void {
  const story = node.isAttached() ? $getPageStoryAddress(node) : null;
  if (node.isAttached() && (story === null || story.kind !== "body")) {
    throw new Error(
      "PageBreakNode must be inline content inside a PageSectionNode body",
    );
  }
}
