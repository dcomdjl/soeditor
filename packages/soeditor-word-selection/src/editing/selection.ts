import {
  $createRangeSelection,
  $getNodeByKey,
  $getSelection,
  $isDecoratorNode,
  $isElementNode,
  $isLineBreakNode,
  $isRangeSelection,
  $isRootNode,
  $isTextNode,
  $setSelection,
  type ElementNode,
  type LexicalNode,
  type TextNode,
} from "lexical";
import {
  resolveWordBoundary,
  type WordAffinity,
  type WordBoundaryKind,
  type WordBoundaryOptions,
} from "../model/word-boundary.js";
import type { WordSelectionPoint } from "./commands.js";

export interface WordSelectionRange {
  readonly anchor: WordSelectionPoint;
  readonly focus: WordSelectionPoint;
  readonly text: string;
  readonly kind: WordBoundaryKind;
}

interface TextRunEntry {
  readonly node: TextNode;
  readonly start: number;
  readonly end: number;
}

interface ContiguousTextRun {
  readonly entries: readonly TextRunEntry[];
  readonly text: string;
}

function $findContainingBlock(node: LexicalNode): ElementNode | null {
  let current: LexicalNode | null = node;
  while (current !== null) {
    if ($isRootNode(current)) {
      return null;
    }
    if ($isElementNode(current) && !current.isInline()) {
      return current;
    }
    current = current.getParent();
  }
  return null;
}

function $descendToEdgeTextNode(
  node: LexicalNode,
  edge: "start" | "end",
): TextNode | null {
  let current: LexicalNode | null = node;
  while (current !== null) {
    if ($isTextNode(current)) {
      return current;
    }
    if ($isDecoratorNode(current) || $isLineBreakNode(current)) {
      return null;
    }
    if ($isElementNode(current) && current.isInline()) {
      current =
        edge === "start" ? current.getFirstChild() : current.getLastChild();
      continue;
    }
    return null;
  }
  return null;
}

function $resolveElementPointToTextPoint(
  element: ElementNode,
  offset: number,
  affinity: WordAffinity,
): {
  readonly node: TextNode;
  readonly offset: number;
  readonly affinity: WordAffinity;
} | null {
  const children = element.getChildren();
  if (children.length === 0) {
    return null;
  }
  const clamped = Math.max(0, Math.min(Math.trunc(offset), children.length));

  const tryChild = (
    index: number,
    edge: "start" | "end",
    nextAffinity: WordAffinity,
  ) => {
    const child = children[index];
    if (child === undefined) {
      return null;
    }
    const textNode = $descendToEdgeTextNode(child, edge);
    if (textNode === null) {
      return null;
    }
    return {
      node: textNode,
      offset: edge === "start" ? 0 : textNode.getTextContentSize(),
      affinity: nextAffinity,
    };
  };

  if (clamped >= children.length) {
    return tryChild(children.length - 1, "end", "upstream");
  }
  if (clamped === 0) {
    return tryChild(0, "start", "downstream");
  }
  if (affinity === "upstream") {
    return (
      tryChild(clamped - 1, "end", "upstream") ??
      tryChild(clamped, "start", "downstream")
    );
  }
  return (
    tryChild(clamped, "start", "downstream") ??
    tryChild(clamped - 1, "end", "upstream")
  );
}

function $collectContiguousTextRuns(
  block: ElementNode,
): readonly ContiguousTextRun[] {
  const runs: ContiguousTextRun[] = [];
  let currentEntries: TextRunEntry[] = [];
  let currentText = "";

  const flush = (): void => {
    if (currentEntries.length > 0) {
      runs.push({ entries: currentEntries, text: currentText });
      currentEntries = [];
      currentText = "";
    }
  };

  const visitChildren = (parent: ElementNode): void => {
    for (const child of parent.getChildren()) {
      if ($isTextNode(child)) {
        if (child.isToken()) {
          flush();
          continue;
        }
        const content = child.getTextContent();
        if (content.length === 0) {
          continue;
        }
        const start = currentText.length;
        const end = start + content.length;
        currentEntries.push({ node: child, start, end });
        currentText += content;
      } else if ($isElementNode(child) && child.isInline()) {
        visitChildren(child);
      } else {
        // LineBreakNode, DecoratorNode, and nested block elements are hard
        // boundaries that word selection never crosses.
        flush();
      }
    }
  };

  visitChildren(block);
  flush();
  return runs;
}

function mapRunOffsetToPoint(
  run: ContiguousTextRun,
  offset: number,
  edge: "start" | "end",
): WordSelectionPoint | null {
  if (edge === "start") {
    for (const entry of run.entries) {
      if (entry.start <= offset && offset < entry.end) {
        return Object.freeze({
          key: entry.node.getKey(),
          offset: offset - entry.start,
          type: "text" as const,
        });
      }
    }
    return null;
  }

  for (let index = run.entries.length - 1; index >= 0; index -= 1) {
    const entry = run.entries[index]!;
    if (entry.start < offset && offset <= entry.end) {
      return Object.freeze({
        key: entry.node.getKey(),
        offset: offset - entry.start,
        type: "text" as const,
      });
    }
  }
  return null;
}

/**
 * Resolve the Lexical word range around a given point inside the current
 * EditorState read/update scope.
 */
export function $resolveWordRangeAtPoint(
  point: WordSelectionPoint,
  affinity: WordAffinity = "downstream",
  options?: WordBoundaryOptions,
): WordSelectionRange | null {
  const rawNode = $getNodeByKey(point.key);
  if (rawNode === null || !rawNode.isAttached()) {
    return null;
  }

  let targetTextNode: TextNode | null = null;
  let targetOffset = point.offset;
  let effectiveAffinity = affinity;

  if (point.type === "text" && $isTextNode(rawNode)) {
    targetTextNode = rawNode;
  } else if (point.type === "element" && $isElementNode(rawNode)) {
    const resolved = $resolveElementPointToTextPoint(
      rawNode,
      point.offset,
      affinity,
    );
    if (resolved === null) {
      return null;
    }
    targetTextNode = resolved.node;
    targetOffset = resolved.offset;
    effectiveAffinity = resolved.affinity;
  } else {
    return null;
  }

  const textSize = targetTextNode.getTextContentSize();
  if (textSize === 0) {
    return null;
  }

  // Lexical token text nodes (e.g. mentions/tags) represent an atomic word unit.
  if (targetTextNode.isToken()) {
    const key = targetTextNode.getKey();
    return Object.freeze({
      anchor: Object.freeze({ key, offset: 0, type: "text" as const }),
      focus: Object.freeze({ key, offset: textSize, type: "text" as const }),
      text: targetTextNode.getTextContent(),
      kind: "word" as const,
    });
  }

  const block = $findContainingBlock(targetTextNode);
  if (block === null) {
    return null;
  }

  const runs = $collectContiguousTextRuns(block);
  const targetKey = targetTextNode.getKey();
  let containingRun: ContiguousTextRun | null = null;
  let targetEntry: TextRunEntry | null = null;

  for (const run of runs) {
    const found = run.entries.find(
      (entry) => entry.node.getKey() === targetKey,
    );
    if (found !== undefined) {
      containingRun = run;
      targetEntry = found;
      break;
    }
  }

  if (containingRun === null || targetEntry === null) {
    return null;
  }

  const clampedLocalOffset = Math.max(
    0,
    Math.min(Math.trunc(targetOffset), textSize),
  );
  const runOffset = targetEntry.start + clampedLocalOffset;
  const boundary = resolveWordBoundary(
    containingRun.text,
    runOffset,
    effectiveAffinity,
    options,
  );
  if (boundary === null || boundary.start >= boundary.end) {
    return null;
  }

  const anchor = mapRunOffsetToPoint(containingRun, boundary.start, "start");
  const focus = mapRunOffsetToPoint(containingRun, boundary.end, "end");
  if (anchor === null || focus === null) {
    return null;
  }

  return Object.freeze({
    anchor,
    focus,
    text: containingRun.text.slice(boundary.start, boundary.end),
    kind: boundary.kind,
  });
}

/**
 * Set the active Lexical RangeSelection to the resolved word around `point`.
 * Returns `true` when a non-empty word range was selected.
 */
export function $selectWordAtPoint(
  point: WordSelectionPoint,
  affinity: WordAffinity = "downstream",
  options?: WordBoundaryOptions,
): boolean {
  const range = $resolveWordRangeAtPoint(point, affinity, options);
  if (range === null) {
    return false;
  }
  const selection = $createRangeSelection();
  selection.anchor.set(
    range.anchor.key,
    range.anchor.offset,
    range.anchor.type,
  );
  selection.focus.set(range.focus.key, range.focus.offset, range.focus.type);
  const focusNode = $getNodeByKey(range.focus.key);
  if ($isTextNode(focusNode)) {
    selection.setFormat(focusNode.getFormat());
    selection.setStyle(focusNode.getStyle());
  }
  $setSelection(selection);
  return true;
}

/**
 * Expand the current Lexical RangeSelection focus point to its surrounding word.
 */
export function $selectWordAtSelection(
  affinity: WordAffinity = "downstream",
  options?: WordBoundaryOptions,
): boolean {
  const selection = $getSelection();
  if (!$isRangeSelection(selection)) {
    return false;
  }
  return $selectWordAtPoint(
    {
      key: selection.focus.key,
      offset: selection.focus.offset,
      type: selection.focus.type,
    },
    affinity,
    options,
  );
}
