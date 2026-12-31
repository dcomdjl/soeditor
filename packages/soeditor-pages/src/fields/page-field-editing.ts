import { $getSelection, $insertNodes, $isRangeSelection } from "lexical";

import { $createPageFieldNode, type PageFieldNode } from "./page-field-node.js";
import type { PageFieldInput } from "./page-field-model.js";
import {
  $getPageStoryAddress,
  pageStoryAddressesEqual,
} from "../document/page-story-address.js";

export function $insertPageFieldAtSelection(input: PageFieldInput): boolean {
  const selection = $getSelection();
  if (!$isRangeSelection(selection)) {
    return false;
  }
  const anchor = $getPageStoryAddress(selection.anchor.getNode());
  const focus = $getPageStoryAddress(selection.focus.getNode());
  if (
    anchor === null ||
    focus === null ||
    anchor.kind === "body" ||
    focus.kind === "body" ||
    !pageStoryAddressesEqual(anchor, focus)
  ) {
    return false;
  }
  $insertNodes([$createPageFieldNode(input)]);
  return true;
}

/** Fail closed: page-instance fields must never enter the body flow. */
export function $validatePageFieldNode(node: PageFieldNode): void {
  const story = node.isAttached() ? $getPageStoryAddress(node) : null;
  if (node.isAttached() && (story === null || story.kind === "body")) {
    throw new Error(
      "PageFieldNode must be inline content inside a PageSectionNode header or footer",
    );
  }
}
