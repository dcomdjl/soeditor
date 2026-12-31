import {
  $createHeadingNode,
  $isHeadingNode,
  type HeadingNode,
} from "@lexical/rich-text";
import {
  $addUpdateTag,
  $createParagraphNode,
  $createTextNode,
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $isElementNode,
  $isRangeSelection,
  $isTextNode,
  HISTORY_PUSH_TAG,
  SKIP_DOM_SELECTION_TAG,
  type ElementNode,
  type LexicalEditor,
  type LexicalNode,
} from "lexical";

import {
  $planOutlineSectionMove,
  $resolveOutlineSectionRange,
  findAdjacentSiblingSectionTarget,
} from "../model/section.js";
import {
  clampOutlineHeadingLevel,
  headingTagToLevel,
  isOutlineHeadingLevel,
  levelToHeadingTag,
} from "../model/sources.js";
import type {
  OutlineActionResult,
  OutlineEntry,
  OutlineHeadingLevel,
  OutlineMoveDirection,
  OutlineMovePosition,
  OutlineRemoveMode,
  OutlineSelectionPlacement,
  OutlineSource,
} from "../model/types.js";

function $applyUpdateTags(
  preserveDOMFocus: boolean | undefined,
  pushHistory: boolean,
): void {
  if (pushHistory) {
    $addUpdateTag(HISTORY_PUSH_TAG);
  }
  if (preserveDOMFocus === true) {
    $addUpdateTag(SKIP_DOM_SELECTION_TAG);
  }
}

function copyBlockFormatting(source: ElementNode, target: ElementNode): void {
  const format = source.getFormatType();
  if (format !== "") {
    target.setFormat(format);
  }
  const indent = source.getIndent();
  if (indent > 0) {
    target.setIndent(indent);
  }
  const direction = source.getDirection();
  if (direction !== null) {
    target.setDirection(direction);
  }
  const style = source.getStyle();
  if (style.length > 0) {
    target.setStyle(style);
  }
}

function matchRegisteredSource(
  node: LexicalNode,
  sources: readonly OutlineSource[],
): boolean {
  for (const source of sources) {
    if (source.match(node) !== null) {
      return true;
    }
  }
  return false;
}

export function $executeOutlineNavigate(
  sources: readonly OutlineSource[],
  key: string,
  options?: {
    readonly placement?: OutlineSelectionPlacement;
    readonly preserveDOMFocus?: boolean;
  },
): OutlineActionResult {
  if (typeof key !== "string" || key.length === 0) {
    return Object.freeze({
      status: "invalid",
      reason: "Heading key must be a non-empty string.",
    });
  }
  const placement = options?.placement ?? "start";
  if (placement !== "start" && placement !== "end" && placement !== "select") {
    return Object.freeze({
      status: "invalid",
      key,
      reason: `Unsupported navigation placement: ${String(placement)}`,
    });
  }

  const node = $getNodeByKey(key);
  if (node === null || !node.isAttached()) {
    return Object.freeze({
      status: "not-found",
      key,
      reason: "Outline target node was not found.",
    });
  }
  if (!matchRegisteredSource(node, sources)) {
    return Object.freeze({
      status: "stale",
      key,
      reason: "Target node is no longer an outline entry.",
    });
  }

  $applyUpdateTags(options?.preserveDOMFocus, false);

  if ($isElementNode(node)) {
    if (placement === "end") {
      node.selectEnd();
    } else if (placement === "select") {
      node.select(0, node.getChildrenSize());
    } else {
      node.selectStart();
    }
  } else {
    node.selectStart();
  }

  return Object.freeze({
    status: "navigated",
    key,
  });
}

export function $executeOutlineRename(
  editor: LexicalEditor,
  key: string,
  text: string,
  options?: {
    readonly expectedText?: string;
    readonly preserveDOMFocus?: boolean;
  },
): OutlineActionResult {
  if (!editor.isEditable()) {
    return Object.freeze({
      status: "readonly",
      key,
      reason: "Cannot rename heading while editor is read-only.",
    });
  }
  if (typeof key !== "string" || key.length === 0 || typeof text !== "string") {
    return Object.freeze({
      status: "invalid",
      key,
      reason: "Rename requires a valid heading key and string text.",
    });
  }

  const normalizedNextText = text.replace(/\r?\n/gu, " ").trim();
  const node = $getNodeByKey(key);
  if (node === null || !node.isAttached()) {
    return Object.freeze({
      status: "not-found",
      key,
      reason: "Heading node was not found.",
    });
  }
  if (!$isHeadingNode(node)) {
    return Object.freeze({
      status: "unsupported",
      key,
      reason: "Only standard HeadingNode entries support rename.",
    });
  }

  const currentText = node.getTextContent().trim();
  if (
    options?.expectedText !== undefined &&
    currentText !== options.expectedText
  ) {
    return Object.freeze({
      status: "stale",
      key,
      reason: "Heading text changed before rename was committed.",
    });
  }
  if (currentText === normalizedNextText) {
    return Object.freeze({
      status: "noop",
      key,
      text: currentText,
    });
  }

  $applyUpdateTags(options?.preserveDOMFocus, true);

  const children = node.getChildren();
  if (normalizedNextText.length === 0) {
    node.clear();
  } else if (children.length === 1 && $isTextNode(children[0])) {
    children[0].setTextContent(normalizedNextText);
  } else {
    const firstText = children.find($isTextNode);
    const replacement = $createTextNode(normalizedNextText);
    if (firstText !== undefined) {
      replacement.setFormat(firstText.getFormat());
      replacement.setStyle(firstText.getStyle());
    }
    node.clear();
    node.append(replacement);
  }

  return Object.freeze({
    status: "committed",
    key,
    text: normalizedNextText,
    affectedKeys: Object.freeze([key]),
  });
}

export function $executeOutlineSetLevel(
  editor: LexicalEditor,
  key: string,
  level: OutlineHeadingLevel,
  options?: {
    readonly includeSubtree?: boolean;
    readonly expectedLevel?: OutlineHeadingLevel;
    readonly preserveDOMFocus?: boolean;
  },
): OutlineActionResult {
  if (!editor.isEditable()) {
    return Object.freeze({
      status: "readonly",
      key,
      reason: "Cannot change heading level while editor is read-only.",
    });
  }
  if (!isOutlineHeadingLevel(level)) {
    return Object.freeze({
      status: "invalid",
      key,
      reason: "Target heading level must be an integer between 1 and 6.",
    });
  }

  const node = $getNodeByKey(key);
  if (node === null || !node.isAttached()) {
    return Object.freeze({
      status: "not-found",
      key,
      reason: "Heading node was not found.",
    });
  }
  if (!$isHeadingNode(node)) {
    return Object.freeze({
      status: "unsupported",
      key,
      reason: "Only standard HeadingNode entries support level changes.",
    });
  }

  const currentLevel = headingTagToLevel(node.getTag());
  if (
    options?.expectedLevel !== undefined &&
    currentLevel !== options.expectedLevel
  ) {
    return Object.freeze({
      status: "stale",
      key,
      reason: "Heading level changed before update was committed.",
    });
  }

  const delta = level - currentLevel;
  if (delta === 0) {
    return Object.freeze({
      status: "noop",
      key,
      level: currentLevel,
    });
  }

  const targets: Array<{
    readonly node: HeadingNode;
    readonly nextLevel: OutlineHeadingLevel;
  }> = [{ node, nextLevel: level }];

  if (options?.includeSubtree === true) {
    const parent = node.getParent();
    if (parent !== null) {
      const siblings = parent.getChildren();
      const startIndex = siblings.findIndex(
        (sibling) => sibling.getKey() === key,
      );
      if (startIndex !== -1) {
        for (let index = startIndex + 1; index < siblings.length; index += 1) {
          const candidate = siblings[index]!;
          if (!$isHeadingNode(candidate)) {
            continue;
          }
          const candidateLevel = headingTagToLevel(candidate.getTag());
          if (candidateLevel <= currentLevel) {
            break;
          }
          const nextSubLevel = clampOutlineHeadingLevel(candidateLevel + delta);
          if (nextSubLevel !== candidateLevel) {
            targets.push({ node: candidate, nextLevel: nextSubLevel });
          }
        }
      }
    }
  }

  $applyUpdateTags(options?.preserveDOMFocus, true);

  const selection = $getSelection();
  const selectedAnchorKey = $isRangeSelection(selection)
    ? selection.anchor.getNode().getKey()
    : null;

  const affectedKeys: string[] = [];
  let replacementPrimaryKey = key;

  for (let index = 0; index < targets.length; index += 1) {
    const item = targets[index]!;
    const replacement = $createHeadingNode(levelToHeadingTag(item.nextLevel));
    copyBlockFormatting(item.node, replacement);
    const children = item.node.getChildren();
    if (children.length > 0) {
      replacement.append(...children);
    }
    item.node.replace(replacement);
    const newKey = replacement.getKey();
    affectedKeys.push(newKey);
    if (index === 0) {
      replacementPrimaryKey = newKey;
    }
    if (selectedAnchorKey === item.node.getKey()) {
      replacement.selectStart();
    }
  }

  return Object.freeze({
    status: "committed",
    key: replacementPrimaryKey,
    level,
    affectedKeys: Object.freeze(affectedKeys),
  });
}

export function $executeOutlineRemoveHeading(
  editor: LexicalEditor,
  sources: readonly OutlineSource[],
  key: string,
  options?: {
    readonly mode?: OutlineRemoveMode;
    readonly expectedText?: string;
    readonly preserveDOMFocus?: boolean;
  },
): OutlineActionResult {
  if (!editor.isEditable()) {
    return Object.freeze({
      status: "readonly",
      key,
      reason: "Cannot remove heading while editor is read-only.",
    });
  }
  const mode = options?.mode ?? "convert-to-paragraph";
  if (mode !== "convert-to-paragraph" && mode !== "delete-section") {
    return Object.freeze({
      status: "invalid",
      key,
      reason: `Unsupported remove mode: ${String(mode)}`,
    });
  }

  const node = $getNodeByKey(key);
  if (node === null || !node.isAttached()) {
    return Object.freeze({
      status: "not-found",
      key,
      reason: "Heading node was not found.",
    });
  }

  if (mode === "convert-to-paragraph") {
    if (!$isHeadingNode(node)) {
      return Object.freeze({
        status: "unsupported",
        key,
        reason:
          "Only standard HeadingNode entries can be converted to paragraph.",
      });
    }
    if (
      options?.expectedText !== undefined &&
      node.getTextContent().trim() !== options.expectedText
    ) {
      return Object.freeze({
        status: "stale",
        key,
        reason: "Heading text changed before removal was committed.",
      });
    }

    $applyUpdateTags(options?.preserveDOMFocus, true);

    const paragraph = $createParagraphNode();
    copyBlockFormatting(node, paragraph);
    const children = node.getChildren();
    if (children.length > 0) {
      paragraph.append(...children);
    }
    node.replace(paragraph);
    return Object.freeze({
      status: "committed",
      key: paragraph.getKey(),
      affectedKeys: Object.freeze([paragraph.getKey()]),
    });
  }

  // mode === "delete-section"
  if (
    options?.expectedText !== undefined &&
    node.getTextContent().trim() !== options.expectedText
  ) {
    return Object.freeze({
      status: "stale",
      key,
      reason: "Heading text changed before section deletion was committed.",
    });
  }

  const range = $resolveOutlineSectionRange(key, sources);
  if (range === null) {
    return Object.freeze({
      status: "unsupported",
      key,
      reason: "Only top-level sections can be deleted as a section.",
    });
  }

  $applyUpdateTags(options?.preserveDOMFocus, true);

  const flowContainer = node.getParent();
  const nodesToRemove: LexicalNode[] = [];
  for (const blockKey of range.blockKeys) {
    const block = $getNodeByKey(blockKey);
    if (block !== null && block.isAttached()) {
      nodesToRemove.push(block);
    }
  }
  for (const block of nodesToRemove) {
    block.remove();
  }
  const fallbackContainer =
    flowContainer !== null && flowContainer.isAttached()
      ? flowContainer
      : $getRoot();
  if (fallbackContainer.getChildrenSize() === 0) {
    const emptyParagraph = $createParagraphNode();
    fallbackContainer.append(emptyParagraph);
    emptyParagraph.selectStart();
  }

  return Object.freeze({
    status: "committed",
    key,
    affectedKeys: range.blockKeys,
  });
}

export function $executeOutlineMoveSection(
  editor: LexicalEditor,
  sources: readonly OutlineSource[],
  entries: readonly OutlineEntry[],
  params: {
    readonly sourceKey: string;
    readonly targetKey?: string;
    readonly position?: OutlineMovePosition;
    readonly direction?: OutlineMoveDirection;
    readonly preserveDOMFocus?: boolean;
  },
): OutlineActionResult {
  if (!editor.isEditable()) {
    return Object.freeze({
      status: "readonly",
      key: params.sourceKey,
      reason: "Cannot move section while editor is read-only.",
    });
  }

  let resolvedTargetKey = params.targetKey;
  let resolvedPosition = params.position;

  if (params.direction !== undefined) {
    const stepTarget = findAdjacentSiblingSectionTarget(
      entries,
      params.sourceKey,
      params.direction,
    );
    if (stepTarget === null) {
      const entry = entries.find((item) => item.key === params.sourceKey);
      if (entry === undefined) {
        return Object.freeze({
          status: "not-found",
          key: params.sourceKey,
          reason: "Heading node was not found.",
        });
      }
      if (!entry.isTopLevel || !entry.capabilities.moveSection) {
        return Object.freeze({
          status: "unsupported",
          key: params.sourceKey,
          reason: "Only top-level sections can be moved.",
        });
      }
      return Object.freeze({
        status: "noop",
        key: params.sourceKey,
        reason: `Section cannot move further ${params.direction}.`,
      });
    }
    resolvedTargetKey = stepTarget.targetKey;
    resolvedPosition = stepTarget.position;
  }

  if (
    resolvedTargetKey === undefined ||
    (resolvedPosition !== "before" && resolvedPosition !== "after")
  ) {
    return Object.freeze({
      status: "invalid",
      key: params.sourceKey,
      reason: "Section move requires either direction or targetKey + position.",
    });
  }

  const plan = $planOutlineSectionMove(
    params.sourceKey,
    resolvedTargetKey,
    resolvedPosition,
    sources,
  );
  if (plan.status !== "move") {
    return Object.freeze({
      status: plan.status,
      key: params.sourceKey,
      ...(plan.reason === undefined ? {} : { reason: plan.reason }),
    });
  }

  const anchor = $getNodeByKey(plan.anchorKey!);
  if (anchor === null || !anchor.isAttached()) {
    return Object.freeze({
      status: "stale",
      key: params.sourceKey,
      reason: "Target anchor node is no longer attached.",
    });
  }

  const blocks: LexicalNode[] = [];
  for (const blockKey of plan.sourceRange!.blockKeys) {
    const block = $getNodeByKey(blockKey);
    if (block === null || !block.isAttached()) {
      return Object.freeze({
        status: "stale",
        key: params.sourceKey,
        reason: "Section blocks changed before move was committed.",
      });
    }
    blocks.push(block);
  }

  $applyUpdateTags(params.preserveDOMFocus, true);

  if (plan.position === "before") {
    for (const block of blocks) {
      anchor.insertBefore(block);
    }
  } else {
    let cursor: LexicalNode = anchor;
    for (const block of blocks) {
      cursor.insertAfter(block);
      cursor = block;
    }
  }

  return Object.freeze({
    status: "committed",
    key: params.sourceKey,
    affectedKeys: plan.sourceRange!.blockKeys,
  });
}
