import {
  $getSelection,
  $isRangeSelection,
  type ElementNode,
  type LexicalNode,
} from "lexical";

import {
  $getPageStoryAddress,
  pageColumnWidth,
  type PageSectionNode,
  type PageStoryKind,
} from "@soeditor/pages";

import { $isRulerBlockTarget } from "../model/block-target.js";

export type RulerSelectionPageRegion = PageStoryKind | "mixed";

/** Pages owns story capacity; an unpaged block needs host-provided geometry. */
export function $getRulerBlockContentWidth(node: ElementNode): number | null {
  const address = $getPageStoryAddress(node);
  if (address === null) return null;
  const format = address.section.getPageFormat();
  return address.kind === "body"
    ? pageColumnWidth(format, address.section.getPageColumns())
    : format.size.width - format.margins.left - format.margins.right;
}

export function $getRulerSelectionBlockTargets(): readonly ElementNode[] {
  const selection = $getSelection();
  if (!$isRangeSelection(selection)) {
    return Object.freeze([]);
  }
  const candidates = [
    selection.anchor.getNode(),
    ...selection.getNodes(),
    selection.focus.getNode(),
  ];
  const targets = new Map<string, ElementNode>();
  for (const candidate of candidates) {
    const target = nearestRulerBlock(candidate);
    if (target !== null) {
      targets.set(target.getKey(), target);
    }
  }
  return Object.freeze(
    [...targets.values()].sort((left, right) => {
      if (left.isBefore(right)) {
        return -1;
      }
      return right.isBefore(left) ? 1 : 0;
    }),
  );
}

export function $getRulerSelectionPageSection(): PageSectionNode | null {
  const selection = $getSelection();
  if (!$isRangeSelection(selection)) {
    return null;
  }
  const anchor = $getPageStoryAddress(selection.anchor.getNode());
  const focus = $getPageStoryAddress(selection.focus.getNode());
  return anchor !== null && focus?.section.getKey() === anchor.section.getKey()
    ? anchor.section
    : null;
}

export function $getRulerSelectionPageRegion(): RulerSelectionPageRegion {
  const selection = $getSelection();
  if (!$isRangeSelection(selection)) {
    return "mixed";
  }
  const anchor =
    $getPageStoryAddress(selection.anchor.getNode())?.kind ?? "body";
  const focus = $getPageStoryAddress(selection.focus.getNode())?.kind ?? "body";
  return anchor === focus ? anchor : "mixed";
}
function nearestRulerBlock(node: LexicalNode): ElementNode | null {
  let current: LexicalNode | null = node;
  while (current !== null) {
    if ($isRulerBlockTarget(current)) {
      return current;
    }
    current = current.getParent();
  }
  return null;
}
