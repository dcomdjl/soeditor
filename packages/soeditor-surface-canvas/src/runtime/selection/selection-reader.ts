import {
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $isDecoratorNode,
  $isElementNode,
  $isNodeSelection,
  $isRangeSelection,
  $isTextNode,
  type ElementNode,
  type LexicalNode,
  type EditorState,
  type LexicalEditor,
} from "lexical";
import {
  editableBlocksInBlocks,
  isWholeOwnerSelectionTarget,
} from "@soeditor/render-kernel";
import type { BlockLayout } from "@soeditor/render-kernel";

import type {
  BlockOffsetPoint,
  VisualSelection,
  CanvasSelectionMapping,
  LexicalSelectionPointValue,
} from "./selection-types.js";
import {
  visualSelectionHints,
  matchesPointSignature,
  visualPointExists,
} from "./visual-selection-hint.js";
import {
  formattingAddressFields,
  formattingAddressForBoundary,
  formattingAddressForNode,
  formattingAddressForSubtreeEdge,
  isNodeOrDescendantOf,
} from "./visual-point-resolver.js";

/** Whether every selected node explicitly opted into whole-owner semantics. */
export function isWholeOwnerNodeSelection(
  source: LexicalEditor | EditorState,
  blocks: readonly BlockLayout[],
): boolean {
  const editorState = isLexicalEditor(source)
    ? source.getEditorState()
    : source;
  return editorState.read(() => {
    const selection = $getSelection();
    if (!$isNodeSelection(selection)) return false;
    const keys = selection.getNodes().map((node) => node.getKey());
    if (keys.length === 0) return false;
    const owners = wholeOwnerSelectionKeys(blocks);
    return keys.every((key) => owners.has(key));
  });
}

/** Owners whose explicit NodeSelection is a whole-owner selection. */
export function wholeOwnerSelectionKeys(
  blocks: readonly BlockLayout[],
): ReadonlySet<string> {
  const owners = new Set<string>();
  for (const block of editableBlocksInBlocks(blocks)) {
    for (const run of [
      ...(block.nodeSelectionRuns ?? []),
      ...(block.atomRuns ?? []),
    ]) {
      if (isWholeOwnerSelectionTarget(run, true)) owners.add(run.key);
    }
  }
  return owners;
}

export function readSelectionOffsets(
  source: LexicalEditor | EditorState,
  blocks: readonly BlockLayout[],
): VisualSelection | null {
  const editorState = isLexicalEditor(source)
    ? source.getEditorState()
    : source;
  const editableBlocks = editableBlocksInBlocks(blocks);
  return editorState.read(() => {
    const selection = $getSelection();
    if ($isNodeSelection(selection)) {
      return mapNodeSelection(editableBlocks, selection.getNodes());
    }
    if (!$isRangeSelection(selection)) {
      return null;
    }
    const hint = visualSelectionHints.get(editorState);
    if (
      hint !== undefined &&
      matchesPointSignature(selection.anchor, hint.anchor) &&
      matchesPointSignature(selection.focus, hint.focus) &&
      (hint.anchorBlock === undefined ||
        editableBlocks.find(
          (block) => block.key === hint.visual.anchor.blockKey,
        ) === hint.anchorBlock) &&
      (hint.focusBlock === undefined ||
        editableBlocks.find(
          (block) => block.key === hint.visual.focus.blockKey,
        ) === hint.focusBlock) &&
      visualPointExists(editableBlocks, hint.visual.anchor) &&
      visualPointExists(editableBlocks, hint.visual.focus)
    ) {
      return hint.visual;
    }
    const anchor = selection.anchor;
    const focus = selection.focus;
    const anchorMapped = mapPointToBlock(
      editableBlocks,
      anchor.key,
      anchor.offset,
      anchor.type,
    );
    const focusMapped = mapPointToBlock(
      editableBlocks,
      focus.key,
      focus.offset,
      focus.type,
    );
    if (anchorMapped === null || focusMapped === null) {
      return null;
    }
    return {
      anchor: anchorMapped,
      focus: focusMapped,
      collapsed: selection.isCollapsed(),
    };
  });
}

/**
 * Map an external read-only logical range through the same accepted-state
 * source map as the canonical Lexical RangeSelection. This never installs the
 * supplied range as the editor selection.
 */
export function readLogicalRangeOffsets(
  source: LexicalEditor | EditorState,
  blocks: readonly BlockLayout[],
  anchor: LexicalSelectionPointValue,
  focus: LexicalSelectionPointValue,
): VisualSelection | null {
  const editorState = isLexicalEditor(source)
    ? source.getEditorState()
    : source;
  const editableBlocks = editableBlocksInBlocks(blocks);
  return editorState.read(() => {
    const mappedAnchor = mapPointToBlock(
      editableBlocks,
      anchor.key,
      anchor.offset,
      anchor.type,
    );
    const mappedFocus = mapPointToBlock(
      editableBlocks,
      focus.key,
      focus.offset,
      focus.type,
    );
    if (mappedAnchor === null || mappedFocus === null) {
      return null;
    }
    return Object.freeze({
      anchor: Object.freeze(mappedAnchor),
      focus: Object.freeze(mappedFocus),
      collapsed:
        mappedAnchor.blockKey === mappedFocus.blockKey &&
        mappedAnchor.offset === mappedFocus.offset,
    });
  });
}

/**
 * Classify the canonical selection and its visual projection from one immutable
 * EditorState. Standard selections that fail projection stay distinguishable
 * from product-defined custom selections and therefore fail closed.
 */
export function readCanvasSelectionMapping(
  source: LexicalEditor | EditorState,
  blocks: readonly BlockLayout[],
): CanvasSelectionMapping {
  const editorState = isLexicalEditor(source)
    ? source.getEditorState()
    : source;
  const visual = readSelectionOffsets(editorState, blocks);
  return editorState.read(() => {
    const selection = $getSelection();
    const rootEmpty = $getRoot().isEmpty();
    if (
      rootEmpty &&
      (selection === null ||
        ($isRangeSelection(selection) &&
          selection.isCollapsed() &&
          selection.anchor.key === "root" &&
          selection.anchor.offset === 0 &&
          selection.anchor.type === "element"))
    ) {
      return { kind: "empty-root" };
    }
    if ($isRangeSelection(selection)) {
      return visual === null
        ? { kind: "unmapped-standard" }
        : {
            kind: "mapped-standard",
            selectionType: "range",
            visual,
          };
    }
    if ($isNodeSelection(selection)) {
      return visual === null
        ? { kind: "unmapped-standard" }
        : {
            kind: "mapped-standard",
            selectionType: "node",
            visual,
          };
    }
    if (selection !== null) {
      return { kind: "custom" };
    }
    return { kind: "none" };
  });
}

function mapNodeSelection(
  blocks: readonly BlockLayout[],
  nodes: readonly NonNullable<ReturnType<typeof $getNodeByKey>>[],
): VisualSelection | null {
  if (nodes.length === 0) {
    return null;
  }
  const selectedKeys = new Set(nodes.map((node) => node.getKey()));
  const mappedKeys = new Set<string>();
  const ranges: Array<{
    readonly blockIndex: number;
    readonly blockKey: string;
    readonly start: number;
    readonly end: number;
    readonly formattingContextKey?: string;
  }> = [];
  for (let blockIndex = 0; blockIndex < blocks.length; blockIndex += 1) {
    const block = blocks[blockIndex]!;
    // A decorated atom has both a content atom run and a complete owner run.
    // The explicit owner range is the selection authority; counting its inner
    // atom as another occurrence would reject a valid single NodeSelection.
    const owners = block.nodeSelectionRuns ?? [];
    const runs = [
      ...owners,
      ...(block.atomRuns ?? []).filter(
        (atom) =>
          !atom.sourceFree && !owners.some((owner) => owner.key === atom.key),
      ),
    ];
    for (const run of runs) {
      if (!selectedKeys.has(run.key)) {
        continue;
      }
      if (mappedKeys.has(run.key)) {
        return null;
      }
      mappedKeys.add(run.key);
      ranges.push({
        blockIndex,
        blockKey: block.key,
        start: run.start,
        end: run.end,
        ...(block.inlineFormattingRuns?.some(
          (context) => context.key === run.key,
        )
          ? { formattingContextKey: run.key }
          : {}),
      });
    }
  }
  if (mappedKeys.size !== selectedKeys.size || ranges.length === 0) {
    return null;
  }
  ranges.sort(
    (left, right) =>
      left.blockIndex - right.blockIndex || left.start - right.start,
  );
  if (!nodeSelectionRangesAreContiguous(blocks, ranges)) {
    return null;
  }
  const first = ranges[0]!;
  const last = ranges[ranges.length - 1]!;
  return {
    anchor: {
      blockKey: first.blockKey,
      offset: first.start,
      ...(first.formattingContextKey === undefined
        ? {}
        : {
            formattingContext: {
              key: first.formattingContextKey,
              edge: "before" as const,
            },
          }),
    },
    focus: {
      blockKey: last.blockKey,
      offset: last.end,
      ...(last.formattingContextKey === undefined
        ? {}
        : {
            formattingContext: {
              key: last.formattingContextKey,
              edge: "after" as const,
            },
          }),
    },
    collapsed: false,
  };
}

function nodeSelectionRangesAreContiguous(
  blocks: readonly BlockLayout[],
  ranges: readonly {
    readonly blockIndex: number;
    readonly start: number;
    readonly end: number;
  }[],
): boolean {
  const first = ranges[0];
  const last = ranges[ranges.length - 1];
  if (first === undefined || last === undefined) {
    return false;
  }
  for (
    let blockIndex = first.blockIndex;
    blockIndex <= last.blockIndex;
    blockIndex += 1
  ) {
    const block = blocks[blockIndex];
    if (block === undefined) {
      return false;
    }
    const blockRanges = ranges.filter(
      (range) => range.blockIndex === blockIndex,
    );
    if (blockRanges.length === 0) {
      return false;
    }
    const expectedStart = blockIndex === first.blockIndex ? first.start : 0;
    const expectedEnd =
      blockIndex === last.blockIndex ? last.end : block.text.length;
    let cursor = expectedStart;
    for (const range of blockRanges) {
      if (range.start !== cursor || range.end < range.start) {
        return false;
      }
      cursor = range.end;
    }
    if (cursor !== expectedEnd) {
      return false;
    }
  }
  return true;
}

function mapPointToBlock(
  blocks: readonly BlockLayout[],
  nodeKey: string,
  offset: number,
  type: "text" | "element",
): BlockOffsetPoint | null {
  if (type === "text") {
    for (const block of blocks) {
      const index = block.textNodeKeys.indexOf(nodeKey);
      if (index === -1) {
        continue;
      }
      const range = block.textNodeRanges[index]!;
      const node = $getNodeByKey(nodeKey);
      const formattingContext =
        formattingAddressForNode(block, node) ??
        ($isTextNode(node)
          ? ((offset === node.getTextContentSize() &&
            node.getNextSibling() !== null
              ? formattingAddressForBoundary(
                  block,
                  node.getNextSibling()!.getKey(),
                  "before",
                )
              : undefined) ??
            (offset === 0 && node.getPreviousSibling() !== null
              ? formattingAddressForBoundary(
                  block,
                  node.getPreviousSibling()!.getKey(),
                  "after",
                )
              : undefined))
          : undefined);
      return {
        blockKey: block.key,
        offset:
          range.start + Math.max(0, Math.min(offset, range.end - range.start)),
        ...formattingAddressFields(formattingContext),
      };
    }
  }

  if (type === "element") {
    const element = $getNodeByKey(nodeKey);
    if (!$isElementNode(element)) {
      return null;
    }
    return mapElementBoundaryAcrossBlocks(blocks, element, offset);
  }
  return null;
}

function mapElementBoundaryAcrossBlocks(
  blocks: readonly BlockLayout[],
  element: ElementNode,
  offset: number,
): BlockOffsetPoint | null {
  const children = element.getChildren();
  const childOffset = Math.max(0, Math.min(offset, children.length));

  // A structural point right after a block-level owner is that owner's
  // after edge, painted at the end of its own line (where Arrow and pointer
  // wrote it). Reading it as the next block's start would make the next
  // Arrow skip a visual stop.
  if (childOffset > 0 && !element.isInline()) {
    const previous = children[childOffset - 1]!;
    if (
      ($isElementNode(previous) || $isDecoratorNode(previous)) &&
      !previous.isInline() &&
      blocks.some((block) =>
        block.sourceRanges?.some(
          (range) =>
            range.mapping === "node-boundary" &&
            range.key === previous.getKey() &&
            range.boundaryEdge === "after",
        ),
      )
    ) {
      const resolved = mapAfterChild(blocks, element, previous);
      if (resolved !== null) return resolved;
    }
  }
  // Lexical's canonical element-boundary insertion semantics prefer the next
  // child when one exists. Resolve that subtree across every visual block
  // before considering the previous child; per-block iteration would let the
  // previous block win too early at a root boundary.
  if (childOffset < children.length) {
    const next = children[childOffset]!;
    for (const block of blocks) {
      const nextStart = firstRangeBoundary(block.sourceRanges ?? [], next);
      if (nextStart !== null) {
        return {
          blockKey: block.key,
          offset: nextStart,
          ...formattingAddressFields(
            formattingAddressForBoundary(block, next.getKey(), "before") ??
              formattingAddressForNode(block, element) ??
              formattingAddressForSubtreeEdge(block, next, "before"),
          ),
        };
      }
      if (block.key === next.getKey()) {
        return { blockKey: block.key, offset: 0 };
      }
    }
  }
  if (childOffset > 0) {
    const resolved = mapAfterChild(blocks, element, children[childOffset - 1]!);
    if (resolved !== null) return resolved;
  }

  for (const block of blocks) {
    const ownSource = block.sourceRanges?.find(
      (range) => range.key === element.getKey(),
    );
    if (ownSource !== undefined) {
      return {
        blockKey: block.key,
        offset: childOffset <= 0 ? ownSource.start : ownSource.end,
        ...formattingAddressFields(formattingAddressForNode(block, element)),
      };
    }
  }
  const ownBlock = blocks.find((block) => block.key === element.getKey());
  if (ownBlock !== undefined) {
    return {
      blockKey: ownBlock.key,
      offset: childOffset <= 0 ? 0 : ownBlock.text.length,
    };
  }
  return null;
}

function mapAfterChild(
  blocks: readonly BlockLayout[],
  element: ElementNode,
  previous: LexicalNode,
): BlockOffsetPoint | null {
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    const block = blocks[index]!;
    const previousEnd = lastRangeBoundary(block.sourceRanges ?? [], previous);
    if (previousEnd !== null) {
      return {
        blockKey: block.key,
        offset: previousEnd,
        ...formattingAddressFields(
          formattingAddressForBoundary(block, previous.getKey(), "after") ??
            formattingAddressForNode(block, element) ??
            formattingAddressForSubtreeEdge(block, previous, "after"),
        ),
      };
    }
  }
  return null;
}

function firstRangeBoundary(
  ranges: NonNullable<BlockLayout["sourceRanges"]>,
  node: NonNullable<ReturnType<typeof $getNodeByKey>>,
): number | null {
  for (const range of ranges) {
    const sourceNode = $getNodeByKey(range.key);
    if (sourceNode !== null && isNodeOrDescendantOf(sourceNode, node)) {
      return range.start;
    }
  }
  return null;
}

function lastRangeBoundary(
  ranges: NonNullable<BlockLayout["sourceRanges"]>,
  node: NonNullable<ReturnType<typeof $getNodeByKey>>,
): number | null {
  for (let index = ranges.length - 1; index >= 0; index -= 1) {
    const range = ranges[index]!;
    const sourceNode = $getNodeByKey(range.key);
    if (sourceNode !== null && isNodeOrDescendantOf(sourceNode, node)) {
      return range.end;
    }
  }
  return null;
}

export function isLexicalEditor(
  value: LexicalEditor | EditorState,
): value is LexicalEditor {
  return "getEditorState" in value;
}
