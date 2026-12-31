import {
  $getNodeByKey,
  $isElementNode,
  $isRootNode,
  type ElementNode,
  type LexicalNode,
} from "lexical";

import type {
  OutlineHeadingLevel,
  OutlineMoveDirection,
  OutlineMovePosition,
  OutlineSectionRange,
  OutlineSource,
} from "./types.js";

export interface OutlineSectionMovePlan {
  readonly status: "move" | "noop" | "invalid" | "not-found" | "unsupported";
  readonly reason?: string;
  readonly sourceRange?: OutlineSectionRange;
  readonly targetRange?: OutlineSectionRange;
  readonly anchorKey?: string;
  readonly position?: OutlineMovePosition;
}

/**
 * Returns true for Root or a direct shadow-root child of Root (e.g. a paged
 * section container), excluding nested shadow roots such as table cells.
 */
export function $isOutlineFlowContainer(
  node: LexicalNode | null,
): node is ElementNode {
  if (node === null || !$isElementNode(node)) {
    return false;
  }
  if ($isRootNode(node)) {
    return true;
  }
  return node.isShadowRoot() && $isRootNode(node.getParent());
}

function matchFlowOutlineNode(
  node: LexicalNode,
  sources: readonly OutlineSource[],
): OutlineHeadingLevel | null {
  for (const source of sources) {
    const matched = source.match(node);
    if (matched !== null) {
      return matched.level;
    }
  }
  return null;
}

/**
 * Resolves the contiguous block range belonging to a flow-level heading
 * (a direct child of Root or of a root-level shadow-root section container).
 *
 * A section starts at `headingKey` and extends until (exclusive) the next
 * sibling outline node whose level is <= the section heading's level.
 * Returns `null` when `headingKey` is not in a flow container or not an outline entry.
 */
export function $resolveOutlineSectionRange(
  headingKey: string,
  sources: readonly OutlineSource[],
): OutlineSectionRange | null {
  const headingNode = $getNodeByKey(headingKey);
  if (headingNode === null || !headingNode.isAttached()) {
    return null;
  }
  const container = headingNode.getParent();
  if (!$isOutlineFlowContainer(container)) {
    return null;
  }

  const children = container.getChildren();
  const startIndex = children.findIndex(
    (child) => child.getKey() === headingKey,
  );
  if (startIndex === -1) {
    return null;
  }
  const startNode = children[startIndex]!;
  const level = matchFlowOutlineNode(startNode, sources);
  if (level === null) {
    return null;
  }

  let endIndex = startIndex;
  for (let index = startIndex + 1; index < children.length; index += 1) {
    const candidateLevel = matchFlowOutlineNode(children[index]!, sources);
    if (candidateLevel !== null && candidateLevel <= level) {
      break;
    }
    endIndex = index;
  }

  const blockKeys: string[] = [];
  for (let index = startIndex; index <= endIndex; index += 1) {
    blockKeys.push(children[index]!.getKey());
  }

  return Object.freeze({
    headingKey,
    level,
    startIndex,
    endIndex,
    blockKeys: Object.freeze(blockKeys),
  });
}

/**
 * Plans a safe section move between two headings within the same flow container.
 *
 * - `before`: inserts the source section right before `targetKey`.
 * - `after`: inserts the source section right after the entire `targetKey` section,
 *   keeping the target heading and its body intact.
 */
export function $planOutlineSectionMove(
  sourceKey: string,
  targetKey: string,
  position: OutlineMovePosition,
  sources: readonly OutlineSource[],
): OutlineSectionMovePlan {
  if (sourceKey === targetKey) {
    return Object.freeze({
      status: "noop",
      reason: "Source and target heading are identical.",
    });
  }

  const sourceNode = $getNodeByKey(sourceKey);
  const targetNode = $getNodeByKey(targetKey);
  if (
    sourceNode === null ||
    !sourceNode.isAttached() ||
    targetNode === null ||
    !targetNode.isAttached()
  ) {
    return Object.freeze({
      status: "not-found",
      reason: "Heading not found in EditorState.",
    });
  }

  const sourceContainer = sourceNode.getParent();
  const targetContainer = targetNode.getParent();
  if (
    !$isOutlineFlowContainer(sourceContainer) ||
    !$isOutlineFlowContainer(targetContainer) ||
    sourceContainer !== targetContainer
  ) {
    return Object.freeze({
      status: "unsupported",
      reason: "Sections can only be moved within the same flow container.",
    });
  }

  const sourceRange = $resolveOutlineSectionRange(sourceKey, sources);
  const targetRange = $resolveOutlineSectionRange(targetKey, sources);
  if (sourceRange === null || targetRange === null) {
    return Object.freeze({
      status: "not-found",
      reason: "Heading not found in registered outline sources.",
    });
  }

  if (
    targetRange.startIndex >= sourceRange.startIndex &&
    targetRange.startIndex <= sourceRange.endIndex
  ) {
    return Object.freeze({
      status: "invalid",
      reason: "Cannot move a section inside itself.",
    });
  }

  if (position === "before") {
    if (sourceRange.endIndex + 1 === targetRange.startIndex) {
      return Object.freeze({
        status: "noop",
        reason: "Section is already immediately before the target.",
      });
    }
    return Object.freeze({
      status: "move",
      sourceRange,
      targetRange,
      anchorKey: targetRange.headingKey,
      position: "before",
    });
  }

  if (sourceRange.startIndex === targetRange.endIndex + 1) {
    return Object.freeze({
      status: "noop",
      reason: "Section is already immediately after the target.",
    });
  }

  const targetEndKey = targetRange.blockKeys[targetRange.blockKeys.length - 1]!;
  return Object.freeze({
    status: "move",
    sourceRange,
    targetRange,
    anchorKey: targetEndKey,
    position: "after",
  });
}

/**
 * Finds the adjacent flow-level sibling heading (same parent in the outline tree)
 * for step-wise section reordering (`up` or `down`).
 */
export function findAdjacentSiblingSectionTarget(
  entries: readonly {
    readonly key: string;
    readonly parentKey: string | null;
    readonly isTopLevel: boolean;
  }[],
  sourceKey: string,
  direction: OutlineMoveDirection,
): Readonly<{
  readonly targetKey: string;
  readonly position: OutlineMovePosition;
}> | null {
  const source = entries.find((entry) => entry.key === sourceKey);
  if (source === undefined || !source.isTopLevel) {
    return null;
  }
  const siblings = entries.filter(
    (entry) => entry.parentKey === source.parentKey && entry.isTopLevel,
  );
  const siblingIndex = siblings.findIndex((entry) => entry.key === sourceKey);
  if (siblingIndex === -1) {
    return null;
  }
  if (direction === "up") {
    const previous = siblings[siblingIndex - 1];
    if (previous === undefined) {
      return null;
    }
    return Object.freeze({ targetKey: previous.key, position: "before" });
  }
  const next = siblings[siblingIndex + 1];
  if (next === undefined) {
    return null;
  }
  return Object.freeze({ targetKey: next.key, position: "after" });
}
