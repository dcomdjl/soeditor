import {
  $getNodeByKey,
  $isElementNode,
  $isTextNode,
  type LexicalNode,
} from "lexical";
import {
  resolveInlineDecorationCaretRun,
  isInlineCaretStopAddressCurrent,
  isPresentationInlineCaretAction,
} from "@soeditor/render-kernel";
import type {
  BlockLayout,
  CanvasInlineCaretStop,
  ParagraphFormattingContextAddress,
  CanvasNodeBoundaryAnchor,
  CanvasSceneCaretSource,
} from "@soeditor/render-kernel";
import { $resolveInlineCaretActionPoint } from "@soeditor/core/surface";

import type {
  BlockOffsetPoint,
  LexicalSelectionPointValue,
} from "./selection-types.js";

interface ResolvedSelectionEndpoint {
  readonly point: LexicalSelectionPointValue;
  readonly visual: BlockOffsetPoint;
}

export function resolvePoint(
  block: BlockLayout,
  offset: number,
  affinity: "upstream" | "downstream" = "upstream",
  formattingContext?: ParagraphFormattingContextAddress,
): {
  readonly key: string;
  readonly offset: number;
  readonly type: "text" | "element";
} | null {
  return (
    resolvePointWithVisualBoundary(block, offset, affinity, formattingContext)
      ?.point ?? null
  );
}

/**
 * Resolve one visual point and its canonical visual round-trip together.
 *
 * A source-free node-boundary decoration can occupy many UTF-16 units, be
 * split into several visual parts, or repeat for occurrences owned by one
 * structural node. All those pixels resolve to one live Lexical point, so the
 * visual hint must use that point's single outer edge rather than the raw hit
 * offset. Keeping both results in one resolver prevents selection truth and
 * caret/navigation geometry from diverging at decoration seams.
 */
export function resolvePointWithVisualBoundary(
  block: BlockLayout,
  offset: number,
  affinity: "upstream" | "downstream",
  formattingContext?: ParagraphFormattingContextAddress,
): ResolvedSelectionEndpoint | null {
  const clamped = Math.max(0, Math.min(offset, block.text.length));
  let contextNode: LexicalNode | null = null;
  if (formattingContext !== undefined) {
    const context = block.inlineFormattingRuns?.find(
      (run) => run.key === formattingContext.key,
    );
    contextNode = $getNodeByKey(formattingContext.key);
    if (
      context === undefined ||
      contextNode === null ||
      !contextNode.isAttached() ||
      offset < context.start ||
      offset > context.end ||
      !Number.isFinite(offset)
    )
      return null;
    if (formattingContext.edge !== undefined) {
      if (
        offset !==
        (formattingContext.edge === "before" ? context.start : context.end)
      )
        return null;
      const point = resolveNodeBoundary({
        key: context.key,
        type: "node-boundary",
        edge: formattingContext.edge,
      });
      return point === null
        ? null
        : resolvedEndpoint(
            block,
            point,
            formattingContext.edge === "before" ? context.start : context.end,
            undefined,
            formattingContext,
          );
    }
    if (
      context.start === context.end &&
      $isElementNode(contextNode) &&
      contextNode.getChildrenSize() > 0 &&
      contextNode.getTextContentSize() === 0
    ) {
      return resolvedEndpoint(
        block,
        { key: context.key, offset: 0, type: "element" },
        clamped,
        undefined,
        formattingContext,
      );
    }
  }
  if (block.sourceRanges !== undefined) {
    const orderedRanges = rangesForAffinity(
      block.sourceRanges,
      clamped,
      affinity,
    );
    for (const range of orderedRanges) {
      const node = $getNodeByKey(range.key);
      if (
        contextNode !== null &&
        (node === null ||
          !isNodeOrDescendantOf(node, contextNode) ||
          clamped < range.start ||
          clamped > range.end)
      )
        continue;
      if (
        range.mapping === "node-boundary" &&
        range.boundaryEdge !== undefined
      ) {
        const anchor = {
          key: range.key,
          type: "node-boundary" as const,
          edge: range.boundaryEdge,
        };
        const point = resolveNodeBoundary(anchor);
        if (point !== null) {
          return resolvedEndpoint(
            block,
            point,
            canonicalVisualOffsetForBoundary(block, anchor, point, clamped),
            undefined,
            formattingAddressForBoundary(block, anchor.key, anchor.edge),
          );
        }
        continue;
      }
      if (range.type === "text" && $isTextNode(node)) {
        const sourceStart = range.sourceStart;
        const sourceEnd = range.sourceEnd;
        const sourceLength = Math.max(0, sourceEnd - sourceStart);
        // Source-free anchor text (for example an empty-value placeholder)
        // owns exactly one logical caret. Retaining the raw glyph hit here
        // creates a second, visual-only caret that can appear at any point in
        // the placeholder even though every point resolves to the same source
        // offset. Canonicalize the visual round-trip to the anchor's sole
        // start stop so paint, navigation and the Lexical selection agree.
        const visualOffset = range.mapping === "anchor" ? range.start : clamped;
        return resolvedEndpoint(
          block,
          {
            key: range.key,
            offset:
              sourceStart +
              Math.max(0, Math.min(clamped - range.start, sourceLength)),
            type: "text",
          },
          visualOffset,
          undefined,
          formattingContext,
        );
      }
      if ($isElementNode(node)) {
        return resolvedEndpoint(
          block,
          {
            key: range.key,
            offset:
              clamped <= range.start ? 0 : Math.min(1, node.getChildrenSize()),
            type: "element",
          },
          clamped,
          undefined,
          formattingContext,
        );
      }
      const parent = node?.getParent();
      if ($isElementNode(parent) && node !== null) {
        const index = node.getIndexWithinParent();
        return resolvedEndpoint(
          block,
          {
            key: parent.getKey(),
            offset: clamped <= range.start ? index : index + 1,
            type: "element",
          },
          clamped,
        );
      }
    }
  }

  if (contextNode !== null) return null;
  const textRangeEntries = block.textNodeRanges.map((range, index) => ({
    ...range,
    key: block.textNodeKeys[index]!,
  }));
  for (const range of rangesForAffinity(textRangeEntries, clamped, affinity)) {
    const key = range.key;
    if (key !== undefined) {
      const local = Math.max(
        0,
        Math.min(clamped - range.start, range.end - range.start),
      );
      const node = $getNodeByKey(key);
      if (node === null || !$isTextNode(node)) {
        return null;
      }
      return resolvedEndpoint(
        block,
        { key, offset: local, type: "text" },
        clamped,
      );
    }
  }

  const blockNode = $getNodeByKey(block.key);
  if ($isElementNode(blockNode)) {
    return resolvedEndpoint(
      block,
      { key: block.key, offset: 0, type: "element" },
      clamped,
    );
  }
  return null;
}

export function resolveInlineCaretEndpoint(
  block: BlockLayout,
  offset: number,
  address: CanvasInlineCaretStop,
  actionOverride?: CanvasInlineCaretStop["action"],
): ResolvedSelectionEndpoint | null {
  if (address.action === "preserve") return null;
  const run = inlineCaretRunForAddress(block, address);
  if (run === null) {
    return null;
  }
  const action = actionOverride ?? address.action;
  if (action === "preserve") return null;
  const point = $resolveInlineCaretActionPoint(
    {
      ownerKey: address.ownerKey,
      boundaryKey: address.boundaryKey,
    },
    action,
  );
  if (point === null) return null;
  if (isPresentationInlineCaretAction(action)) {
    return resolvedEndpoint(
      block,
      point,
      run.start + address.localOffset,
      address,
    );
  }
  if (action === "content-first" || action === "content-last") {
    const content = block.inlineContentCaretRuns?.find(
      (candidate) => candidate.key === address.ownerKey,
    );
    if (content === undefined) return null;
    return resolvedEndpoint(
      block,
      point,
      action === "content-first" ? content.start : content.end,
      undefined,
      formattingAddressForNode(block, $getNodeByKey(point.key)),
    );
  }
  const anchor: CanvasNodeBoundaryAnchor = {
    key: address.ownerKey,
    type: "node-boundary",
    edge: action === "owner-before" ? "before" : "after",
  };
  return resolvedEndpoint(
    block,
    point,
    canonicalVisualOffsetForBoundary(block, anchor, point, offset),
    undefined,
    formattingAddressForBoundary(block, anchor.key, anchor.edge),
  );
}

export function inlineCaretRunForAddress(
  block: BlockLayout,
  address: CanvasInlineCaretStop,
): NonNullable<BlockLayout["inlineDecorationCaretRuns"]>[number] | null {
  const run = block.inlineDecorationCaretRuns?.find(
    (candidate) =>
      candidate.ownerKey === address.ownerKey &&
      candidate.boundaryKey === address.boundaryKey &&
      candidate.partId === address.partId &&
      candidate.end - candidate.start === address.textLength,
  );
  if (run === undefined) return null;
  return isInlineCaretStopAddressCurrent(address, {
    partId: run.partId,
    textLength: run.end - run.start,
    policy: run.caret,
    affinityProven:
      resolveInlineDecorationCaretRun(
        block,
        run.start + address.localOffset,
        address.affinity,
      ) === run,
  })
    ? run
    : null;
}

export function resolveExplicitNodeBoundary(
  block: BlockLayout,
  offset: number,
  anchor: CanvasNodeBoundaryAnchor,
): ResolvedSelectionEndpoint | null {
  const point = resolveNodeBoundary(anchor);
  if (point === null) {
    return null;
  }
  const clamped = Math.max(0, Math.min(offset, block.text.length));
  return resolvedEndpoint(
    block,
    point,
    canonicalVisualOffsetForBoundary(block, anchor, point, clamped),
    undefined,
    formattingAddressForBoundary(block, anchor.key, anchor.edge),
  );
}

function resolvedEndpoint(
  block: BlockLayout,
  point: LexicalSelectionPointValue,
  offset: number,
  presentationCaret?: CanvasInlineCaretStop,
  formattingContext?: ParagraphFormattingContextAddress,
): ResolvedSelectionEndpoint {
  const context =
    formattingContext ??
    (presentationCaret === undefined
      ? formattingAddressForNode(block, $getNodeByKey(point.key))
      : undefined);
  return {
    point,
    visual: {
      blockKey: block.key,
      offset: Math.max(0, Math.min(offset, block.text.length)),
      ...(presentationCaret === undefined ? {} : { presentationCaret }),
      ...formattingAddressFields(context),
    },
  };
}

function resolveNodeBoundary(anchor: CanvasNodeBoundaryAnchor): {
  readonly key: string;
  readonly offset: number;
  readonly type: "element";
} | null {
  const node = $getNodeByKey(anchor.key);
  const parent = node?.getParent();
  if (node === null || node === undefined || !$isElementNode(parent)) {
    return null;
  }
  const index = node.getIndexWithinParent();
  return {
    key: parent.getKey(),
    offset: anchor.edge === "before" ? index : index + 1,
    type: "element",
  };
}

/** Resolve a live structural endpoint to its projected source identity for Scene ownership. */
export function $resolveCanvasCaretSourcePoint(
  block: BlockLayout,
  visualOffset: number,
  point: LexicalSelectionPointValue,
  affinity: "upstream" | "downstream" = "downstream",
): CanvasSceneCaretSource | null {
  if (point.type !== "element") return null;
  const sourceRanges = block.sourceRanges ?? [];
  const preferredBoundaryMatch = (
    range: NonNullable<BlockLayout["sourceRanges"]>[number],
  ): boolean =>
    affinity === "upstream"
      ? visualOffset > range.start && visualOffset <= range.end
      : visualOffset >= range.start && visualOffset < range.end;
  for (const strictPass of [true, false]) {
    for (const range of sourceRanges) {
      if (
        range.mapping !== "node-boundary" ||
        range.boundaryEdge === undefined ||
        visualOffset < range.start ||
        visualOffset > range.end ||
        (strictPass && !preferredBoundaryMatch(range))
      )
        continue;
      const boundary: CanvasNodeBoundaryAnchor = {
        key: range.key,
        type: "node-boundary",
        edge: range.boundaryEdge,
      };
      const resolved = resolveNodeBoundary(boundary);
      if (resolved !== null && equalLexicalPoints(point, resolved))
        return boundary;
    }
  }
  const element = $getNodeByKey(point.key);
  if (
    !$isElementNode(element) ||
    point.offset < 0 ||
    point.offset > element.getChildrenSize()
  )
    return null;
  // A Lexical ElementPoint counts children. Scene accepts source-local offsets,
  // so prove the adjacent child subtree using the same downstream-first rule
  // as mapElementBoundaryAcrossBlocks instead of passing the parent index on.
  const adjacent = [
    { node: element.getChildAtIndex(point.offset), edge: "before" as const },
    { node: element.getChildAtIndex(point.offset - 1), edge: "after" as const },
  ];
  for (const { node, edge } of adjacent) {
    if (node === null) continue;
    const ranges =
      edge === "before"
        ? (block.sourceRanges ?? [])
        : [...(block.sourceRanges ?? [])].reverse();
    for (const range of ranges) {
      if (
        range.mapping === "node-boundary" ||
        visualOffset !== (edge === "before" ? range.start : range.end)
      )
        continue;
      const source = $getNodeByKey(range.key);
      if (source !== null && isNodeOrDescendantOf(source, node)) {
        return {
          key: range.key,
          type: range.type,
          offset: edge === "before" ? range.sourceStart : range.sourceEnd,
        };
      }
    }
  }

  return null;
}

function canonicalVisualOffsetForBoundary(
  block: BlockLayout,
  anchor: CanvasNodeBoundaryAnchor,
  point: LexicalSelectionPointValue,
  fallback: number,
): number {
  const candidates: number[] = [];
  for (const range of block.sourceRanges ?? []) {
    if (
      range.mapping !== "node-boundary" ||
      range.boundaryEdge !== anchor.edge
    ) {
      continue;
    }
    const candidatePoint = resolveNodeBoundary({
      key: range.key,
      type: "node-boundary",
      edge: range.boundaryEdge,
    });
    if (candidatePoint !== null && equalLexicalPoints(point, candidatePoint)) {
      candidates.push(anchor.edge === "before" ? range.start : range.end);
    }
  }

  // Atomic visuals carry source-free boundary selection on their individual
  // parts instead of BlockSourceRange. Repeated owned occurrences must still
  // round-trip to the one outer structural edge.
  for (const atom of block.atomRuns ?? []) {
    for (const part of atom.visualLayout.parts) {
      const selection = part.source.selection;
      if (selection?.edge !== anchor.edge) {
        continue;
      }
      const candidatePoint = resolveNodeBoundary(selection);
      if (
        candidatePoint !== null &&
        equalLexicalPoints(point, candidatePoint)
      ) {
        candidates.push(anchor.edge === "before" ? atom.start : atom.end);
      }
    }
  }

  if (candidates.length === 0) {
    return fallback;
  }
  return anchor.edge === "before"
    ? Math.min(...candidates)
    : Math.max(...candidates);
}

function equalLexicalPoints(
  left: LexicalSelectionPointValue,
  right: LexicalSelectionPointValue,
): boolean {
  return (
    left.key === right.key &&
    left.offset === right.offset &&
    left.type === right.type
  );
}

export function formattingAddressFields(
  address: ParagraphFormattingContextAddress | undefined,
): Readonly<{ formattingContext?: ParagraphFormattingContextAddress }> {
  return address === undefined ? {} : { formattingContext: address };
}

export function formattingAddressForBoundary(
  block: BlockLayout,
  key: string,
  edge: "before" | "after",
): ParagraphFormattingContextAddress | undefined {
  return block.inlineFormattingRuns?.some((run) => run.key === key)
    ? Object.freeze({ key, edge })
    : undefined;
}

export function formattingAddressForNode(
  block: BlockLayout,
  node: LexicalNode | null,
): ParagraphFormattingContextAddress | undefined {
  let current = node;
  while (current !== null) {
    if (
      block.inlineFormattingRuns?.some((run) => run.key === current!.getKey())
    )
      return Object.freeze({ key: current.getKey() });
    current = current.getParent();
  }
  return undefined;
}

export function formattingAddressForSubtreeEdge(
  block: BlockLayout,
  node: LexicalNode,
  edge: "before" | "after",
): ParagraphFormattingContextAddress | undefined {
  const ranges =
    edge === "before"
      ? (block.sourceRanges ?? [])
      : [...(block.sourceRanges ?? [])].reverse();
  for (const range of ranges) {
    const source = $getNodeByKey(range.key);
    if (source === null || !isNodeOrDescendantOf(source, node)) continue;
    const address = formattingAddressForNode(block, source);
    return address === undefined
      ? undefined
      : Object.freeze({ key: address.key, edge });
  }
  return undefined;
}

function rangesForAffinity<
  TRange extends { readonly start: number; readonly end: number },
>(
  ranges: readonly TRange[],
  offset: number,
  affinity: "upstream" | "downstream",
): readonly TRange[] {
  if (ranges.length === 0) {
    return [];
  }
  const downstream =
    affinity === "downstream"
      ? ranges.find((range) => range.start === offset)
      : undefined;
  const primary =
    downstream ??
    ranges.find(
      (range, index) => offset <= range.end || index === ranges.length - 1,
    );
  return primary === undefined
    ? []
    : [primary, ...ranges.filter((range) => range !== primary)];
}

export function isNodeOrDescendantOf(
  node: NonNullable<ReturnType<typeof $getNodeByKey>>,
  ancestor: NonNullable<ReturnType<typeof $getNodeByKey>>,
): boolean {
  let current: ReturnType<typeof $getNodeByKey> = node;
  while (current !== null) {
    if (current.getKey() === ancestor.getKey()) {
      return true;
    }
    current = current.getParent();
  }
  return false;
}
