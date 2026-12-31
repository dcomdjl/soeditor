import {
  $createRangeSelection,
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $isElementNode,
  $isRangeSelection,
  $isRootOrShadowRoot,
  $isTextNode,
  $setSelection,
  CONTROLLED_TEXT_INSERTION_COMMAND,
  type EditorState,
  type LexicalEditor,
  type NodeKey,
  type LexicalNode,
} from "lexical";

import type { AcceptedCanvasFrame } from "../frame.js";
import { readSelectionOffsets } from "../selection/selection-reader.js";
import {
  readTypingAttributesForPoint,
  resolveInputSelectionPoints,
  selectionHasSingleGridCellPath,
} from "../selection/selection-views.js";
import { $rangeSelectionTouchesRestrictedSource } from "../selection/input-selection-domain.js";
import {
  canComposeInlineOwnerRange,
  editableBlocksInBlocks,
} from "@soeditor/render-kernel";
import type { ParagraphFormattingContextAddress } from "@soeditor/render-kernel";

export interface FrozenSelectionPoint {
  readonly key: NodeKey;
  readonly offset: number;
  readonly type: "text" | "element";
}

export interface CompositionRangeLease {
  readonly format: number;
  readonly style: string;
  readonly anchor: FrozenSelectionPoint;
  readonly focus: FrozenSelectionPoint;
  /** Live Lexical selection points whose movement invalidates this lease. */
  readonly selectionAnchor: FrozenSelectionPoint;
  readonly selectionFocus: FrozenSelectionPoint;
  readonly rangeReceipt: CompositionRangeReceipt;
}

export interface CompositionBookmark extends CompositionRangeLease {
  readonly frameSequence: number;
  readonly blockKey: string;
  readonly startOffset: number;
  readonly endOffset: number;
  readonly formattingContext?: ParagraphFormattingContextAddress;
}

/** Read-only positioning data; a commit lease is captured only at IME start. */
export type CompositionTarget = Pick<
  CompositionBookmark,
  | "blockKey"
  | "startOffset"
  | "endOffset"
  | "anchor"
  | "focus"
  | "formattingContext"
>;

export interface CompositionRangeReceipt {
  readonly text: string;
  readonly anchorContext: CompositionPointContext;
  readonly focusContext: CompositionPointContext;
  readonly nodeStyles: readonly string[];
}

type CompositionPointContext =
  | {
      readonly kind: "text";
      readonly key: NodeKey;
      readonly before: string;
      readonly after: string;
      /** Exact Lexical text-node mutation unit; any same-node edit conflicts. */
      readonly nodeText: string;
    }
  | {
      readonly kind: "element";
      readonly key: NodeKey;
      readonly previousKey: NodeKey | null;
      readonly nextKey: NodeKey | null;
    };

/**
 * IME composition snapshot for paint/layout draft.
 * Preedit never lives in Lexical EditorState.
 */
export interface CompositionAuthorityReceipt {
  /** Monotonic identity of the latest composition lifetime. */
  readonly sessionId: number;
  /** Monotonic identity of every observable composition transition. */
  readonly revision: number;
}

export type CompositionSnapshot = CompositionAuthorityReceipt &
  (
    | { readonly status: "idle" }
    | {
        readonly status: "composing";
        readonly preedit: string;
        readonly bookmark: CompositionBookmark;
      }
  );

export interface CompositionCommit {
  readonly finalText: string;
  readonly bookmark: CompositionBookmark;
}

export interface CompositionSession {
  getSnapshot(): CompositionSnapshot;
  /**
   * Return the stable frozen authority for the current transition.
   *
   * Identity changes only when begin/update/end/cancel changes composition
   * state, so candidate publication can reject a stale draft without retaining
   * preedit or bookmark data.
   */
  getAuthority(): CompositionAuthorityReceipt;
  isComposing(): boolean;
  begin(bookmark: CompositionBookmark): boolean;
  /** Update preedit only — must not write Lexical. */
  updatePreedit(text: string): void;
  /**
   * End composition and return frozen anchor + final text for one Lexical commit.
   * `finalText` argument wins when provided (compositionend `event.data` policy).
   */
  end(finalText?: string): CompositionCommit | null;
  cancel(): void;
}

/** Create a pure composition session (no DOM / Lexical dependency). */
export function createCompositionSession(): CompositionSession {
  let authority = createCompositionAuthority(0, 0);
  let snapshot: CompositionSnapshot = createIdleCompositionSnapshot(authority);

  const advanceAuthority = (beginSession: boolean): void => {
    authority = createCompositionAuthority(
      authority.sessionId + (beginSession ? 1 : 0),
      authority.revision + 1,
    );
  };

  return {
    getSnapshot(): CompositionSnapshot {
      return snapshot;
    },
    getAuthority(): CompositionAuthorityReceipt {
      return authority;
    },
    isComposing(): boolean {
      return snapshot.status === "composing";
    },
    begin(bookmark: CompositionBookmark): boolean {
      if (snapshot.status === "composing") {
        return false;
      }
      advanceAuthority(true);
      snapshot = Object.freeze({
        status: "composing",
        preedit: "",
        bookmark,
        ...authority,
      });
      return true;
    },
    updatePreedit(text: string): void {
      if (snapshot.status !== "composing") {
        return;
      }
      advanceAuthority(false);
      snapshot = Object.freeze({
        ...snapshot,
        preedit: text,
        ...authority,
      });
    },
    end(finalText?: string): CompositionCommit | null {
      if (snapshot.status !== "composing") {
        return null;
      }
      const result: CompositionCommit = {
        // Prefer explicit compositionend data when provided (including "").
        finalText: finalText !== undefined ? finalText : snapshot.preedit,
        bookmark: snapshot.bookmark,
      };
      advanceAuthority(false);
      snapshot = createIdleCompositionSnapshot(authority);
      return result;
    },
    cancel(): void {
      if (snapshot.status !== "composing") {
        return;
      }
      advanceAuthority(false);
      snapshot = createIdleCompositionSnapshot(authority);
    },
  };
}

function createCompositionAuthority(
  sessionId: number,
  revision: number,
): CompositionAuthorityReceipt {
  return Object.freeze({ sessionId, revision });
}

function createIdleCompositionSnapshot(
  authority: CompositionAuthorityReceipt,
): CompositionSnapshot {
  return Object.freeze({ status: "idle", ...authority });
}

/** Resolve the canonical source target without copying selected text or styles. */
export function readCompositionTarget(
  frame: AcceptedCanvasFrame,
): CompositionTarget | null {
  const visual = readSelectionOffsets(
    frame.editorState,
    frame.formalLayout.blocks,
  );
  if (visual === null) {
    return null;
  }
  if (!selectionHasSingleGridCellPath(frame.formalLayout.blocks, visual)) {
    return null;
  }

  if (!canComposeOwnerScopedRange(frame)) return null;

  return frame.editorState.read(() => {
    const selection = $getSelection();
    if (!$isRangeSelection(selection)) {
      return null;
    }
    const resolved = resolveInputSelectionPoints(
      frame.formalLayout.blocks,
      visual,
      selection.anchor,
      selection.focus,
    );
    if (resolved === null) {
      return null;
    }
    if (
      resolveFrozenPoint(resolved.anchor) === null ||
      resolveFrozenPoint(resolved.focus) === null ||
      isStructuralRootPoint(resolved.anchor) ||
      isStructuralRootPoint(resolved.focus)
    ) {
      // The current draft model can only replace text inside one concrete
      // visual block. A structural Root/ShadowRoot slot (for example before a
      // ListNode or at root end) has no such host: painting into the nearest
      // block would disagree with Lexical's eventual structural insertion.
      return null;
    }
    const isSameBlock = visual.anchor.blockKey === visual.focus.blockKey;
    // A cross-block range is still a valid Lexical replacement range. The
    // transient preedit is anchored at the active/focus edge because a single
    // draft block cannot represent removal across multiple blocks; final commit
    // uses the frozen Lexical anchor/focus below and replaces the whole range.
    const blockKey = visual.focus.blockKey;
    const startOffset = isSameBlock
      ? Math.min(visual.anchor.offset, visual.focus.offset)
      : visual.focus.offset;
    const endOffset = isSameBlock
      ? Math.max(visual.anchor.offset, visual.focus.offset)
      : visual.focus.offset;
    const startPoint =
      isSameBlock && !selection.isBackward() ? visual.anchor : visual.focus;
    return Object.freeze({
      blockKey,
      startOffset,
      endOffset,
      anchor: resolved.anchor,
      focus: resolved.focus,
      ...(startPoint.formattingContext === undefined
        ? {}
        : {
            formattingContext: Object.freeze({
              ...startPoint.formattingContext,
            }),
          }),
    });
  });
}

/** Freeze the exact Lexical RangeSelection represented by an accepted frame. */
export function readCompositionBookmark(
  frame: AcceptedCanvasFrame,
): CompositionBookmark | null {
  const target = readCompositionTarget(frame);
  if (target === null) return null;

  return frame.editorState.read(() => {
    const selection = $getSelection();
    if (!$isRangeSelection(selection)) return null;
    const focusChanged =
      target.focus.key !== selection.focus.key ||
      target.focus.offset !== selection.focus.offset ||
      target.focus.type !== selection.focus.type;
    const attributes = focusChanged
      ? readTypingAttributesForPoint(target.focus, "downstream")
      : null;
    const rangeReceipt = captureCompositionRangeReceipt(
      target.anchor,
      target.focus,
    );
    if (rangeReceipt === null) {
      return null;
    }
    return {
      ...target,
      frameSequence: frame.sequence,
      format: attributes?.format ?? selection.format,
      style: attributes?.style ?? selection.style,
      selectionAnchor: Object.freeze({
        key: selection.anchor.key,
        offset: selection.anchor.offset,
        type: selection.anchor.type,
      }),
      selectionFocus: Object.freeze({
        key: selection.focus.key,
        offset: selection.focus.offset,
        type: selection.focus.type,
      }),
      rangeReceipt,
    };
  });
}

/** Freeze a structural RangeSelection for composition without a visual draft. */
export function readStructuralCompositionBookmark(
  frame: AcceptedCanvasFrame,
): CompositionRangeLease | null {
  return frame.editorState.read(() => {
    const selection = $getSelection();
    if (!$isRangeSelection(selection) || !selection.isCollapsed()) {
      return null;
    }
    const anchor = Object.freeze({
      key: selection.anchor.key,
      offset: selection.anchor.offset,
      type: selection.anchor.type,
    });
    const focus = Object.freeze({
      key: selection.focus.key,
      offset: selection.focus.offset,
      type: selection.focus.type,
    });
    const rangeReceipt = captureCompositionRangeReceipt(anchor, focus);
    if (rangeReceipt === null) {
      return null;
    }
    return Object.freeze({
      format: selection.format,
      style: selection.style,
      anchor,
      focus,
      selectionAnchor: anchor,
      selectionFocus: focus,
      rangeReceipt,
    });
  });
}

/** Range-scoped authority check; unrelated EditorState updates remain valid. */
export function isCompositionBookmarkCurrent(
  editorState: EditorState,
  bookmark: CompositionRangeLease,
): boolean {
  return editorState.read(() => compositionRangeReceiptMatches(bookmark));
}

/**
 * Resolve a global `partial` IME capability against the exact Lexical range.
 * Unsupported nodes elsewhere in the document must not disable composition in
 * a supported text range, while a range that touches one still fails closed.
 */
function canComposeOwnerScopedRange(frame: AcceptedCanvasFrame): boolean {
  const scopedOwners = new Set(
    editableBlocksInBlocks(frame.formalLayout.blocks).flatMap((block) =>
      (block.nodeSelectionRuns ?? [])
        .filter((run) => run.compositionScope === "owner")
        .map((run) => run.key),
    ),
  );
  return (
    scopedOwners.size === 0 ||
    frame.editorState.read(() => {
      const selection = $getSelection();
      if (!$isRangeSelection(selection)) return false;
      const ownerForNode = (node: LexicalNode): string | null => {
        let current: LexicalNode | null = node;
        while (current !== null) {
          if (scopedOwners.has(current.getKey())) return current.getKey();
          current = current.getParent();
        }
        return null;
      };
      const touchedOwners = selection.isCollapsed()
        ? []
        : selection
            .getNodes()
            .map(ownerForNode)
            .filter((key): key is string => key !== null);
      return canComposeInlineOwnerRange({
        anchorOwner: ownerForNode(selection.anchor.getNode()),
        focusOwner: ownerForNode(selection.focus.getNode()),
        touchedOwners,
      });
    })
  );
}

export function canComposeAtSelection(frame: AcceptedCanvasFrame): boolean {
  if (!canComposeOwnerScopedRange(frame)) return false;
  const ime = frame.formalLayout.capabilities?.ime ?? "text";
  if (ime === "unsupported") {
    return false;
  }
  const visual = readSelectionOffsets(
    frame.editorState,
    frame.formalLayout.blocks,
  );
  if (visual === null || visual.anchor.blockKey !== visual.focus.blockKey) {
    // The current transient draft owns one visual block. A cross-block final
    // Lexical replacement would be valid, but presenting only the focus edge
    // would misrepresent the in-progress composition, so fail closed.
    return false;
  }
  if (!selectionHasSingleGridCellPath(frame.formalLayout.blocks, visual)) {
    return false;
  }

  const hasConcreteDraftHost = frame.editorState.read(() => {
    const selection = $getSelection();
    if (!$isRangeSelection(selection)) {
      return false;
    }
    const resolved = resolveInputSelectionPoints(
      frame.formalLayout.blocks,
      visual,
      selection.anchor,
      selection.focus,
    );
    return (
      resolved !== null &&
      !isStructuralRootPoint(resolved.anchor) &&
      !isStructuralRootPoint(resolved.focus)
    );
  });
  if (!hasConcreteDraftHost) {
    return false;
  }

  const unsupportedKeys = frame.formalLayout.imeUnsupportedNodeKeys ?? [];
  if (ime === "text" || unsupportedKeys.length === 0) {
    return true;
  }
  const unsupported = new Set(unsupportedKeys);

  return frame.editorState.read(() => {
    const selection = $getSelection();
    if (!$isRangeSelection(selection)) {
      return false;
    }
    return !$rangeSelectionTouchesRestrictedSource(
      selection,
      unsupported,
      frame.formalLayout.blocks,
      visual,
    );
  });
}

/**
 * Whether IME may retain a one-shot plain-insertion fallback lease without
 * creating a visual draft. This is intentionally narrower than general input:
 * only a collapsed RangeSelection whose accepted-frame canonical points still
 * resolve to the same structural Root/ShadowRoot slot is eligible.
 */
export function canFallbackStructuralComposition(
  frame: AcceptedCanvasFrame,
): boolean {
  const ime = frame.formalLayout.capabilities?.ime ?? "text";
  if (ime === "unsupported") {
    return false;
  }
  const visual = readSelectionOffsets(
    frame.editorState,
    frame.formalLayout.blocks,
  );
  if (visual === null) {
    return frame.editorState.read(() => {
      if (!$getRoot().isEmpty()) {
        return false;
      }
      const selection = $getSelection();
      return (
        selection === null ||
        ($isRangeSelection(selection) &&
          selection.isCollapsed() &&
          selection.anchor.key === "root" &&
          selection.anchor.offset === 0 &&
          selection.anchor.type === "element")
      );
    });
  }
  if (
    !visual.collapsed ||
    visual.anchor.blockKey !== visual.focus.blockKey ||
    visual.anchor.offset !== visual.focus.offset
  ) {
    return false;
  }

  const unsupported = new Set(frame.formalLayout.imeUnsupportedNodeKeys ?? []);
  if (ime === "partial" && unsupported.has(visual.focus.blockKey)) {
    return false;
  }

  return frame.editorState.read(() => {
    const selection = $getSelection();
    if (!$isRangeSelection(selection) || !selection.isCollapsed()) {
      return false;
    }
    const resolved = resolveInputSelectionPoints(
      frame.formalLayout.blocks,
      visual,
      selection.anchor,
      selection.focus,
    );
    if (
      resolved === null ||
      !isStructuralRootPoint(resolved.anchor) ||
      !isStructuralRootPoint(resolved.focus) ||
      resolved.anchor.key !== resolved.focus.key ||
      resolved.anchor.offset !== resolved.focus.offset ||
      resolved.anchor.type !== resolved.focus.type
    ) {
      return false;
    }

    if (ime !== "partial") {
      return true;
    }
    const root = $getNodeByKey(resolved.focus.key);
    if (!$isElementNode(root)) {
      return false;
    }
    const offset = Math.max(
      0,
      Math.min(resolved.focus.offset, root.getChildrenSize()),
    );
    const adjacent = [
      root.getChildAtIndex(offset),
      offset > 0 ? root.getChildAtIndex(offset - 1) : null,
    ];
    return adjacent.every((start) => {
      let node = start;
      while (node !== null) {
        if (unsupported.has(node.getKey())) {
          return false;
        }
        node = node.getParent();
      }
      return true;
    });
  });
}

function isStructuralRootPoint(point: FrozenSelectionPoint): boolean {
  if (point.type !== "element") {
    return false;
  }
  const node = $getNodeByKey(point.key);
  return node !== null && $isRootOrShadowRoot(node);
}

/**
 * Commit composition final text at the **frozen** block-local anchor, not "whatever
 * Lexical selection happens to be now".
 */
export function commitCompositionToLexical(
  editor: LexicalEditor,
  commit: {
    readonly finalText: string;
    readonly bookmark: CompositionRangeLease;
  },
): boolean {
  if (commit.finalText.length === 0) {
    return false;
  }

  let handled = false;
  editor.update(
    () => {
      if (!compositionRangeReceiptMatches(commit.bookmark)) {
        return;
      }
      const originalSelection = $getSelection();
      if (!$isRangeSelection(originalSelection)) {
        return;
      }
      const selectionSnapshot = originalSelection.clone();
      const anchor = resolveFrozenPoint(commit.bookmark.anchor);
      const focus = resolveFrozenPoint(commit.bookmark.focus);
      if (anchor === null || focus === null) {
        return;
      }
      const selection = $createRangeSelection();
      selection.anchor.set(anchor.key, anchor.offset, anchor.type);
      selection.focus.set(focus.key, focus.offset, focus.type);
      selection.setFormat(commit.bookmark.format);
      selection.setStyle(commit.bookmark.style);
      $setSelection(selection);
      const normalizedSignature = rangeSelectionSignature(selection);
      handled = editor.dispatchCommand(
        CONTROLLED_TEXT_INSERTION_COMMAND,
        commit.finalText,
      );
      if (!handled || liveRangeSelectionMatches(normalizedSignature)) {
        $setSelection(selectionSnapshot);
      }
    },
    { discrete: true },
  );
  return handled;
}

function compositionRangeReceiptMatches(
  bookmark: CompositionRangeLease,
): boolean {
  const liveSelection = $getSelection();
  if (
    !$isRangeSelection(liveSelection) ||
    liveSelection.anchor.key !== bookmark.selectionAnchor.key ||
    liveSelection.anchor.offset !== bookmark.selectionAnchor.offset ||
    liveSelection.anchor.type !== bookmark.selectionAnchor.type ||
    liveSelection.focus.key !== bookmark.selectionFocus.key ||
    liveSelection.focus.offset !== bookmark.selectionFocus.offset ||
    liveSelection.focus.type !== bookmark.selectionFocus.type
  ) {
    return false;
  }
  const current = captureCompositionRangeReceipt(
    bookmark.anchor,
    bookmark.focus,
  );
  return (
    current !== null &&
    current.text === bookmark.rangeReceipt.text &&
    pointContextsEqual(
      current.anchorContext,
      bookmark.rangeReceipt.anchorContext,
    ) &&
    pointContextsEqual(
      current.focusContext,
      bookmark.rangeReceipt.focusContext,
    ) &&
    current.nodeStyles.length === bookmark.rangeReceipt.nodeStyles.length &&
    current.nodeStyles.every(
      (value, index) => value === bookmark.rangeReceipt.nodeStyles[index],
    )
  );
}

function captureCompositionRangeReceipt(
  anchor: FrozenSelectionPoint,
  focus: FrozenSelectionPoint,
): CompositionRangeReceipt | null {
  const resolvedAnchor = resolveFrozenPoint(anchor);
  const resolvedFocus = resolveFrozenPoint(focus);
  if (resolvedAnchor === null || resolvedFocus === null) {
    return null;
  }
  const selection = $createRangeSelection();
  selection.anchor.set(
    resolvedAnchor.key,
    resolvedAnchor.offset,
    resolvedAnchor.type,
  );
  selection.focus.set(
    resolvedFocus.key,
    resolvedFocus.offset,
    resolvedFocus.type,
  );
  const anchorContext = capturePointContext(resolvedAnchor);
  const focusContext = capturePointContext(resolvedFocus);
  if (anchorContext === null || focusContext === null) {
    return null;
  }
  return Object.freeze({
    text: selection.getTextContent(),
    anchorContext,
    focusContext,
    nodeStyles: Object.freeze(
      selection
        .getNodes()
        .map((node) =>
          $isTextNode(node)
            ? `${node.getKey()}\u0000${node.getType()}\u0000${node.getFormat()}\u0000${node.getStyle()}`
            : `${node.getKey()}\u0000${node.getType()}`,
        ),
    ),
  });
}

function capturePointContext(
  point: FrozenSelectionPoint,
): CompositionPointContext | null {
  const node = $getNodeByKey(point.key);
  if (point.type === "text" && $isTextNode(node)) {
    const text = node.getTextContent();
    return Object.freeze({
      kind: "text",
      key: point.key,
      before: text.slice(
        Math.max(0, point.offset - COMPOSITION_POINT_CONTEXT_CODE_UNIT_BUDGET),
        point.offset,
      ),
      after: text.slice(
        point.offset,
        point.offset + COMPOSITION_POINT_CONTEXT_CODE_UNIT_BUDGET,
      ),
      nodeText: text,
    });
  }
  if (point.type === "element" && $isElementNode(node)) {
    return Object.freeze({
      kind: "element",
      key: point.key,
      previousKey: node.getChildAtIndex(point.offset - 1)?.getKey() ?? null,
      nextKey: node.getChildAtIndex(point.offset)?.getKey() ?? null,
    });
  }
  return null;
}

function pointContextsEqual(
  left: CompositionPointContext,
  right: CompositionPointContext,
): boolean {
  if (left.kind !== right.kind || left.key !== right.key) {
    return false;
  }
  return left.kind === "text" && right.kind === "text"
    ? left.before === right.before &&
        left.after === right.after &&
        left.nodeText === right.nodeText
    : left.kind === "element" && right.kind === "element"
      ? left.previousKey === right.previousKey && left.nextKey === right.nextKey
      : false;
}

// This bounds the local endpoint conflict fingerprint; it is not a timeout,
// retry count, or heuristic rebase window. Exact same-text-node currentness is
// additionally enforced by `nodeText` above.
const COMPOSITION_POINT_CONTEXT_CODE_UNIT_BUDGET = 16;

interface CompositionRangeSelectionSignature {
  readonly anchor: FrozenSelectionPoint;
  readonly focus: FrozenSelectionPoint;
  readonly format: number;
  readonly style: string;
}

function rangeSelectionSignature(
  selection: ReturnType<typeof $createRangeSelection>,
): CompositionRangeSelectionSignature {
  return {
    anchor: {
      key: selection.anchor.key,
      offset: selection.anchor.offset,
      type: selection.anchor.type,
    },
    focus: {
      key: selection.focus.key,
      offset: selection.focus.offset,
      type: selection.focus.type,
    },
    format: selection.format,
    style: selection.style,
  };
}

function liveRangeSelectionMatches(
  signature: CompositionRangeSelectionSignature,
): boolean {
  const selection = $getSelection();
  return (
    $isRangeSelection(selection) &&
    selection.anchor.key === signature.anchor.key &&
    selection.anchor.offset === signature.anchor.offset &&
    selection.anchor.type === signature.anchor.type &&
    selection.focus.key === signature.focus.key &&
    selection.focus.offset === signature.focus.offset &&
    selection.focus.type === signature.focus.type &&
    selection.format === signature.format &&
    selection.style === signature.style
  );
}

/**
 * Commit plain text once into Lexical at the current selection.
 */
export function commitTextToLexical(
  editor: LexicalEditor,
  text: string,
): boolean {
  if (text.length === 0) {
    return false;
  }
  let handled = false;
  editor.update(
    () => {
      handled = editor.dispatchCommand(CONTROLLED_TEXT_INSERTION_COMMAND, text);
    },
    { discrete: true },
  );
  return handled;
}

/** Insert a paragraph break via Lexical selection (Enter). */

function resolveFrozenPoint(
  point: FrozenSelectionPoint,
): FrozenSelectionPoint | null {
  const node = $getNodeByKey(point.key);
  if (point.type === "text") {
    if (
      node === null ||
      !$isTextNode(node) ||
      point.offset < 0 ||
      point.offset > node.getTextContentSize()
    ) {
      return null;
    }
    return point;
  }
  if (
    node === null ||
    !$isElementNode(node) ||
    point.offset < 0 ||
    point.offset > node.getChildrenSize()
  ) {
    return null;
  }
  return point;
}
