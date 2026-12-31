import {
  $getNodeByKey,
  $getSelection,
  $isNodeSelection,
  $isRangeSelection,
  type LexicalNode,
  type RangeSelection,
} from "lexical";
import {
  $getAdjacentInlineCaretNode,
  $resolveInlineCaretActionPoint,
} from "@soeditor/core/surface";
import {
  editableBlocksInLayout,
  inlineOwnerOutwardSides,
  resolveInlineOwnerArrow,
  type BlockLayout,
  type DocumentLayout,
  type InlineOwnerArrowContext,
  type InlineOwnerArrowOutcome,
  type InlineOwnerArrowOwner,
  type InlineOwnerContentCaret,
} from "@soeditor/render-kernel";
import type { VisualNavigationResult } from "./navigation.js";
import type { VisualSelection } from "./selection-types.js";

interface CanvasArrowOwnerRun {
  readonly block: BlockLayout;
  readonly start: number;
  readonly end: number;
  readonly contentStart: number;
  readonly contentEnd: number;
  contentNavigation?: "text";
  ownerSelection?: "whole";
  atom: boolean;
}

const OTHER: InlineOwnerArrowContext = Object.freeze({ kind: "other" });

/**
 * Resolve one unmodified horizontal Arrow against inline owners through the
 * shared kernel reducer. Canvas only normalizes the Lexical selection and
 * its formal-layout geometry into the reducer context. `target` is the
 * SkParagraph-proven next visual stop (null when none can be proven).
 */
export function $resolveCanvasInlineOwnerArrow(
  layout: DocumentLayout,
  side: "left" | "right",
  current: VisualSelection | null,
  target: VisualNavigationResult | null,
): InlineOwnerArrowOutcome | null {
  return resolveInlineOwnerArrow({
    context: $readCanvasInlineOwnerArrowContext(layout, {
      side,
      current,
      target,
    }),
    side,
    proposed: { kind: target === null ? "unproven" : "proven" },
  });
}

interface CanvasArrowProbe {
  readonly side: "left" | "right";
  readonly current: VisualSelection | null;
  readonly target: VisualNavigationResult | null;
}

/** Lexical selection + layout owner runs -> engine-neutral Arrow context. */
export function $readCanvasInlineOwnerArrowContext(
  layout: DocumentLayout,
  probe?: CanvasArrowProbe,
): InlineOwnerArrowContext {
  const runs = canvasArrowOwnerRuns(layout);
  const owners = new Map<string, InlineOwnerArrowOwner>();
  const ownerFor = (node: LexicalNode | null): InlineOwnerArrowOwner | null => {
    if (node === null) return null;
    const key = node.getKey();
    const cached = owners.get(key);
    if (cached !== undefined) return cached;
    const run = runs.get(key);
    if (run === undefined) return null;
    const owner: InlineOwnerArrowOwner = Object.freeze({
      key,
      content: run.atom ? "control" : "editable",
      ...(run.contentNavigation === undefined
        ? {}
        : { contentNavigation: run.contentNavigation }),
      ...(run.ownerSelection === undefined
        ? {}
        : { ownerSelection: run.ownerSelection }),
      outward: inlineOwnerOutwardSides(
        ownerBeforeIsLeft(run.block, run.start, run.end),
      ),
    });
    owners.set(key, owner);
    return owner;
  };
  const selection = $getSelection();
  if ($isNodeSelection(selection)) {
    const nodes = selection.getNodes();
    const owner = nodes.length === 1 ? ownerFor(nodes[0]!) : null;
    return owner === null
      ? OTHER
      : Object.freeze({ kind: "owner-selected", owner });
  }
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) return OTHER;
  const nearest = (
    accepts: (owner: InlineOwnerArrowOwner) => boolean,
  ): InlineOwnerContentCaret | undefined => {
    let node: LexicalNode | null = selection.anchor.getNode();
    while (node !== null) {
      const owner = ownerFor(node);
      if (owner !== null && accepts(owner))
        return contentCaret(selection, owner, runs.get(owner.key)!, probe);
      node = node.getParent();
    }
    return undefined;
  };
  const textOwner = nearest((owner) => owner.contentNavigation === "text");
  const wholeOwner = nearest((owner) => owner.ownerSelection === "whole");
  const previous = ownerFor(
    $getAdjacentInlineCaretNode(selection.anchor, "before"),
  );
  const next = ownerFor($getAdjacentInlineCaretNode(selection.anchor, "after"));
  return Object.freeze({
    kind: "collapsed",
    ...(textOwner === undefined ? {} : { textOwner }),
    ...(wholeOwner === undefined ? {} : { wholeOwner }),
    ...(previous === null ? {} : { previous }),
    ...(next === null ? {} : { next }),
  });
}

function canvasArrowOwnerRuns(
  layout: DocumentLayout,
): ReadonlyMap<string, CanvasArrowOwnerRun> {
  const runs = new Map<string, CanvasArrowOwnerRun>();
  const run = (
    block: BlockLayout,
    key: string,
    start: number,
    end: number,
    atom: boolean,
    contentStart = start,
    contentEnd = end,
  ): CanvasArrowOwnerRun => {
    const existing = runs.get(key);
    if (existing !== undefined) return existing;
    const created: CanvasArrowOwnerRun = {
      block,
      start,
      end,
      contentStart,
      contentEnd,
      atom,
    };
    runs.set(key, created);
    return created;
  };
  for (const block of editableBlocksInLayout(layout)) {
    for (const owner of block.inlineContentNavigationRuns ?? []) {
      run(
        block,
        owner.key,
        owner.start,
        owner.end,
        false,
        owner.contentStart,
        owner.contentEnd,
      ).contentNavigation = "text";
    }
    for (const owner of block.nodeSelectionRuns ?? []) {
      if (
        owner.contentNavigation !== "text" &&
        owner.ownerSelection !== "whole"
      )
        continue;
      const entry = run(
        block,
        owner.key,
        owner.start,
        owner.end,
        false,
        owner.contentStart,
        owner.contentEnd,
      );
      if (owner.contentNavigation === "text") entry.contentNavigation = "text";
      if (owner.ownerSelection === "whole") entry.ownerSelection = "whole";
    }
    for (const atom of block.atomRuns ?? []) {
      if (atom.ownerSelection !== "whole") continue;
      run(block, atom.key, atom.start, atom.end, true).ownerSelection = "whole";
    }
  }
  return runs;
}

/**
 * SkParagraph caret geometry proves which physical side the before edge is on.
 * Edge x positions only compare on one line: an owner wrapped across lines
 * starts at the right end of one line and ends near the left of the next,
 * which is not a right-to-left owner. There the bidi direction of the run at
 * the before edge decides.
 */
function ownerBeforeIsLeft(
  block: BlockLayout,
  start: number,
  end: number,
): boolean {
  const paragraph = block.paragraph;
  if (paragraph === undefined) return true;
  const startCaret = paragraph.caretRect(start, "downstream");
  const endCaret = paragraph.caretRect(end, "upstream");
  if (startCaret.lineIndex !== endCaret.lineIndex)
    return startCaret.direction !== "rtl";
  const startX = startCaret.rect.x;
  const endX = endCaret.rect.x;
  return !Number.isFinite(startX) || !Number.isFinite(endX) || startX <= endX;
}

function contentCaret(
  selection: RangeSelection,
  owner: InlineOwnerArrowOwner,
  run: CanvasArrowOwnerRun,
  probe: CanvasArrowProbe | undefined,
): InlineOwnerContentCaret {
  const target = { ownerKey: owner.key, boundaryKey: owner.key };
  const anchor = selection.anchor;
  const at = (action: "content-first" | "content-last") => {
    const point = $resolveInlineCaretActionPoint(target, action);
    return point !== null &&
      anchor.key === point.key &&
      anchor.offset === point.offset &&
      anchor.type === point.type
      ? point
      : null;
  };
  const first = at("content-first");
  const last = at("content-last");
  const edge = first ?? last;
  // A content edge's outward direction is the direction whose proven
  // SkParagraph step leaves the content (bidi runs may reverse the owner's
  // own edge order, like the DOM content-edge glyph probe).
  const contentEdge =
    first !== null && last === null
      ? "before"
      : last !== null && first === null
        ? "after"
        : null;
  const leaves = contentEdge === null ? null : stepLeavesContent(run, probe);
  return Object.freeze({
    owner:
      contentEdge === null || leaves === null || probe === undefined
        ? owner
        : Object.freeze({
            ...owner,
            outward: Object.freeze({
              ...owner.outward,
              [contentEdge]: leaves
                ? probe.side
                : probe.side === "left"
                  ? "right"
                  : "left",
            }),
          }),
    atFirst: first !== null,
    atLast: last !== null,
    textEdge:
      edge?.type === "text" &&
      ($getNodeByKey(owner.key)?.getTextContentSize() ?? 0) !== 0,
  });
}

/** null when SkParagraph proves no step from the current caret. */
function stepLeavesContent(
  run: CanvasArrowOwnerRun,
  probe: CanvasArrowProbe | undefined,
): boolean | null {
  const current = probe?.current;
  const target = probe?.target;
  if (current == null || target == null) return null;
  if (target.focus.blockKey !== run.block.key) return true;
  const offset = target.focus.offset;
  const action = target.focusInlineCaret?.action;
  return (
    offset < run.contentStart ||
    offset > run.contentEnd ||
    offset === current.focus.offset ||
    (action !== undefined &&
      action !== "content-first" &&
      action !== "content-last")
  );
}
