import type { BaseSelection, LexicalEditor } from "lexical";
import {
  isPresentationInlineCaretAction,
  resolveInlineOwnerPointerIntent,
} from "@soeditor/render-kernel";
import type {
  InlineCaretAction,
  InlineOwnerPointerIntent,
} from "@soeditor/render-kernel";
import {
  safelyResolveDomInlineCaretOwnerAccess,
  type RegisteredDomInlineCaretPolicy,
} from "./inline-caret-access.js";
import {
  resolveDomBlockOwnerBlankBoundary,
  resolveDomInlineCaretBlankBoundaryCandidate,
} from "./inline-caret-blank-boundary.js";
import {
  registeredDomInlineCaretOwnerAncestor,
  getDomInlineCaretOwnerTarget,
  SOEDITOR_INLINE_CARET_CONTENT_ATTRIBUTE,
  SOEDITOR_INLINE_CARET_PART_ATTRIBUTE,
} from "./inline-caret-protocol.js";
import { selectDomInlineOwner } from "./inline-owner-selection.js";
import {
  domInlineCaretHitFromPoint,
  resolveDomInlinePointerTarget,
} from "./inline-caret-hit.js";
import {
  readDomInlineCaretSelectionClone,
  restoreDomInlineCaretSelection,
  syncDomInlinePresentationNativeCaret,
} from "./inline-caret-selection.js";
import {
  clearGesture,
  hideBoundaryIndicator,
  releaseBoundaryAuthority,
  whileReassertingBoundary,
  beginPointerGesture,
  clearAll,
  invalidatePresentationLease,
  presentationLeaseIsCurrent,
  BOUNDARY_REASSERT_BUDGET,
  type DomInlineCaretCandidate,
  type DomInlineCaretGesture,
  type DomInlineCaretPreserveClickLease,
  inlineCaretPartBoundaryKey,
  domInlineCaretOwnerTargetsEqual,
  inlineCaretGraphemeContext,
  ownerBoundaryAvailable,
  restoreBoundaryLease,
  applyCaretAction,
  type DomInlineCaretState,
} from "./inline-caret-lease-state.js";
import {
  evaluatePresentationCaretIndicator,
  stopDomEvent,
} from "./inline-caret-native-sync.js";
import {
  wholeOwnerPointerSelectsOwner,
  selectedWholeOwnerCandidateForTarget,
  wholeOwnerSelectionCandidate,
} from "./inline-owner-navigation.js";

function commitPartClick(
  state: DomInlineCaretState,
  candidate: DomInlineCaretCandidate,
  snapshot: DomInlinePointerSnapshot,
  selection: BaseSelection | null,
  retainBoundary: boolean,
): void {
  if (snapshot.selectOwner) {
    if (selectDomInlineOwner(state.editor, candidate.target.nodeKey)) {
      clearAll(state);
      state.ownerSelectionLease = Object.freeze({
        owner: candidate.owner,
        target: candidate.target,
      });
    }
    return;
  }
  const { action, partId, text, textLength, localOffset, affinity } = snapshot;
  const reconciled =
    action === "preserve"
      ? restoreDomInlineCaretSelection(state.editor, selection)
      : applyCaretAction(
          state.editor,
          state.policies,
          candidate.target,
          candidate.owner,
          candidate.boundaryKey,
          action,
        );
  const nextBoundaryLease =
    reconciled &&
    retainBoundary &&
    (action === "owner-before" || action === "owner-after")
      ? Object.freeze({
          action,
          owner: candidate.owner,
          target: candidate.target,
          boundaryKey: candidate.boundaryKey,
        })
      : null;
  const nextPresentationLease =
    reconciled && isPresentationInlineCaretAction(action) && affinity !== null
      ? Object.freeze({
          action,
          owner: candidate.owner,
          part: candidate.part,
          partId,
          text,
          textLength,
          localOffset,
          affinity,
          target: candidate.target,
          boundaryKey: candidate.boundaryKey,
        })
      : null;
  const preserveLease =
    reconciled && action === "preserve"
      ? Object.freeze({
          action: "preserve" as const,
          part: candidate.part,
          owner: candidate.owner,
          target: candidate.target,
          boundaryKey: candidate.boundaryKey,
          partId,
          text,
          textLength,
          selection,
        })
      : null;
  state.restingCaret = nextBoundaryLease ?? nextPresentationLease;
  state.pendingClickLease = state.restingCaret ?? preserveLease;
  if (nextPresentationLease !== null) {
    state.pendingNativeBoundary = null;
    syncDomInlinePresentationNativeCaret(
      nextPresentationLease.part,
      nextPresentationLease.localOffset,
    );
  }
  evaluatePresentationCaretIndicator(state);
}

function installPartGesture(
  state: DomInlineCaretState,
  editor: LexicalEditor,
  editorRoot: HTMLElement | null,
  event: MouseEvent,
  candidate: DomInlineCaretCandidate,
): void {
  const frozenSelection = readDomInlineCaretSelectionClone(editor);
  const snapshot = resolveDomInlinePointerSnapshot(
    editor,
    state.policies,
    candidate,
    event,
    null,
  );
  if (snapshot === null) return;
  const {
    sourceFreeDecoration,
    action,
    selectOwner,
    partId,
    text,
    textLength,
    localOffset,
    affinity,
  } = snapshot;
  // A host handler may already have prevented the mousedown (drag systems,
  // shell chrome). Keep the exact source-free presentation stop as a click
  // fallback instead of letting the engine normalize into editable content.
  if (event.defaultPrevented) {
    if (sourceFreeDecoration) {
      state.inertClickFallback = Object.freeze({
        ...candidate,
        action,
        selectOwner,
        partId,
        text,
        textLength,
        localOffset,
        affinity,
        selection: frozenSelection,
      });
    }
    return;
  }
  if (!sourceFreeDecoration && action === "preserve") return;
  focusDomEditorRoot(editorRoot);
  state.gesture = Object.freeze({
    kind: "part",
    ...candidate,
    action,
    selectOwner,
    partId,
    text,
    textLength,
    localOffset,
    affinity,
    selection: frozenSelection,
  });
  // Browser native selection around contenteditable=false is not stable
  // across engines. Freeze it until click confirms that this was not a drag.
  consumeDomEvent(event);
}

export function onMouseDown(
  state: DomInlineCaretState,
  event: MouseEvent,
): void {
  clearGesture(state);
  state.inertClickFallback = null;
  if (!state.editor.isEditable() || state.editor.isComposing()) return;
  const candidate = inlineCaretCandidate(event, state.root);
  // A registered decoration has its own geometric receipt. Resolve it
  // before the coarse content/owner path so whole-object selection cannot
  // replace an explicit surrounding-flow caret with an inert owner press.
  if (
    candidate !== null &&
    !candidate.part.hasAttribute(SOEDITOR_INLINE_CARET_CONTENT_ATTRIBUTE) &&
    isPointerGestureChrome(event)
  ) {
    if (ownerBoundaryAvailable(state.editor, state.policies, candidate))
      installPartGesture(state, state.editor, state.root, event, candidate);
    return;
  }
  const blockBlank = isPointerGestureChrome(event)
    ? resolveDomBlockOwnerBlankBoundary(
        correctedPointerTarget(state.root, event),
        event.clientX,
        event.clientY,
        state.root,
      )
    : null;
  if (
    blockBlank !== null &&
    ownerBoundaryAvailable(state.editor, state.policies, blockBlank)
  ) {
    focusDomEditorRoot(state.root);
    state.gesture = Object.freeze({
      kind: "blank-boundary",
      ...blockBlank,
      selection: readDomInlineCaretSelectionClone(state.editor),
    });
    consumeDomEvent(event);
    return;
  }
  const wholeOwner =
    selectedWholeOwnerCandidateForTarget(
      state.editor,
      state.policies,
      correctedPointerTarget(state.root, event),
      state.root,
    ) ??
    wholeOwnerSelectionCandidate(
      state.editor,
      state.policies,
      correctedPointerTarget(state.root, event),
      state.root,
    );
  if (
    wholeOwner !== null &&
    isPointerGestureChrome(event) &&
    wholeOwnerPointerSelectsOwner(wholeOwner)
  ) {
    focusDomEditorRoot(state.root);
    state.gesture = Object.freeze({
      kind: "owner-selection" as const,
      owner: wholeOwner.owner,
      target: wholeOwner.target,
      selection: readDomInlineCaretSelectionClone(state.editor),
      allowContentActivation:
        wholeOwner.insideContent && wholeOwner.content === "control",
    });
    selectDomInlineOwner(state.editor, wholeOwner.target.nodeKey);
    consumeDomEvent(event);
    return;
  }
  if (candidate !== null && isPointerGestureChrome(event)) {
    if (ownerBoundaryAvailable(state.editor, state.policies, candidate)) {
      installPartGesture(state, state.editor, state.root, event, candidate);
    }
    return;
  }
  if (!isPointerGestureChrome(event)) return;
  // The press resolved to no caret part, which includes the blank remainder
  // of a block whose only child is a registered inline owner. Browsers
  // cannot derive a native caret candidate beside that non-editable run, so
  // the same press->click pipeline must commit the owner boundary point the
  // Canvas hit-test derives from the decoration-group outer edge. A blank
  // press cannot start a drag, so a host-prevented mousedown still installs
  // the gesture exactly like the structural fallback observes one.
  const blank = resolveDomInlineCaretBlankBoundaryCandidate(
    state.editor,
    event.target,
    event.clientX,
    event.clientY,
    state.root,
  );
  if (
    blank === null ||
    !ownerBoundaryAvailable(state.editor, state.policies, blank)
  ) {
    return;
  }
  focusDomEditorRoot(state.root);
  state.gesture = Object.freeze({
    kind: "blank-boundary",
    ...blank,
    selection: readDomInlineCaretSelectionClone(state.editor),
  });
  if (!event.defaultPrevented) {
    consumeDomEvent(event);
  }
}

export function onClick(state: DomInlineCaretState, event: MouseEvent): void {
  const active = state.gesture;
  state.gesture = null;
  const fallback = state.inertClickFallback;
  state.inertClickFallback = null;
  if (active !== null && active.kind === "owner-selection") {
    const current = wholeOwnerSelectionCandidate(
      state.editor,
      state.policies,
      correctedPointerTarget(state.root, event),
      state.root,
    );
    if (
      !state.editor.isEditable() ||
      state.editor.isComposing() ||
      !isPointerGestureChrome(event) ||
      current === null ||
      current.owner !== active.owner ||
      !domInlineCaretOwnerTargetsEqual(current.target, active.target)
    ) {
      return;
    }
    event.preventDefault();
    if (selectDomInlineOwner(state.editor, active.target.nodeKey)) {
      clearAll(state);
      state.ownerSelectionLease = Object.freeze({
        owner: active.owner,
        target: active.target,
      });
      state.committedOwnerClicks.add(event);
    }
    if (!active.allowContentActivation) {
      stopDomEvent(event);
    }
    return;
  }
  if (active !== null && active.kind === "blank-boundary") {
    if (!isSupportedPointerGesture(state.editor, event)) return;
    const blank =
      resolveDomBlockOwnerBlankBoundary(
        correctedPointerTarget(state.root, event),
        event.clientX,
        event.clientY,
        state.root,
      ) ??
      resolveDomInlineCaretBlankBoundaryCandidate(
        state.editor,
        event.target,
        event.clientX,
        event.clientY,
        state.root,
      );
    if (
      blank === null ||
      blank.owner !== active.owner ||
      blank.action !== active.action ||
      blank.boundaryKey !== active.boundaryKey ||
      !domInlineCaretOwnerTargetsEqual(blank.target, active.target) ||
      !ownerBoundaryAvailable(state.editor, state.policies, blank)
    ) {
      return;
    }
    event.preventDefault();
    const applied = applyCaretAction(
      state.editor,
      state.policies,
      active.target,
      active.owner,
      active.boundaryKey,
      active.action,
    );
    const nextLease = applied
      ? Object.freeze({
          action: active.action,
          owner: active.owner,
          target: active.target,
          boundaryKey: active.boundaryKey,
        })
      : null;
    state.restingCaret = nextLease;
    state.pendingClickLease = nextLease;
    return;
  }
  if (active === null) {
    if (fallback === null || !isSupportedPointerGesture(state.editor, event)) {
      return;
    }
    const candidate = inlineCaretCandidate(event, state.root);
    if (
      candidate === null ||
      !candidateMatchesGesture(
        state.editor,
        state.policies,
        candidate,
        fallback,
      )
    ) {
      return;
    }
    const snapshot = resolveDomInlinePointerSnapshot(
      state.editor,
      state.policies,
      candidate,
      event,
      fallback,
    );
    if (snapshot === null || !pointerSnapshotMatchesGesture(snapshot, fallback))
      return;
    event.preventDefault();
    commitPartClick(state, candidate, snapshot, fallback.selection, false);
    if (snapshot.selectOwner) event.stopImmediatePropagation();
    return;
  }
  if (!isSupportedPointerGesture(state.editor, event)) return;
  const candidate = inlineCaretCandidate(event, state.root);
  if (
    candidate === null ||
    !candidateMatchesGesture(state.editor, state.policies, candidate, active)
  ) {
    return;
  }
  const snapshot = resolveDomInlinePointerSnapshot(
    state.editor,
    state.policies,
    candidate,
    event,
    active,
  );
  if (snapshot === null || !pointerSnapshotMatchesGesture(snapshot, active)) {
    return;
  }
  event.preventDefault();
  commitPartClick(state, candidate, snapshot, active.selection, true);
  if (snapshot.selectOwner) event.stopImmediatePropagation();
}

export function onDragStart(state: DomInlineCaretState): void {
  // A dragstart means the aborted press became a drag, so no click can be
  // committed from it anymore. Drop both the pending gesture and any
  // host-prevented inert click fallback, mirroring the document
  // pointerdown/mousedown cleanup pair, so a later click never restores a
  // frozen selection on behalf of a press that dragged.
  if (state.gesture?.kind === "owner-selection") {
    restoreDomInlineCaretSelection(state.editor, state.gesture.selection);
  }
  clearGesture(state);
  state.inertClickFallback = null;
  if (state.pendingClickLease?.action === "preserve") {
    state.pendingClickLease = null;
  }
}

export function onDocumentClickCapture(
  state: DomInlineCaretState,
  event: MouseEvent,
): void {
  const active = state.gesture;
  if (
    active === null ||
    active.kind !== "owner-selection" ||
    active.allowContentActivation ||
    !state.editor.isEditable() ||
    state.editor.isComposing() ||
    !isPointerGestureChrome(event)
  ) {
    return;
  }
  const ownerNode = state.root?.ownerDocument.defaultView?.Node;
  if (
    state.root === null ||
    ownerNode === undefined ||
    !(event.target instanceof ownerNode) ||
    !active.owner.contains(event.target)
  ) {
    return;
  }
  state.gesture = null;
  consumeDomEvent(event);
  if (selectDomInlineOwner(state.editor, active.target.nodeKey)) {
    state.ownerSelectionLease = Object.freeze({
      owner: active.owner,
      target: active.target,
    });
  }
}

export function onDocumentClick(
  state: DomInlineCaretState,
  event: MouseEvent,
): void {
  const pending = state.pendingClickLease;
  state.pendingClickLease = null;
  const preserveClick = pending?.action === "preserve" ? pending : null;
  const presentationClick =
    pending?.action === "presentation-before" ||
    pending?.action === "presentation-after"
      ? pending
      : null;
  const lease =
    pending?.action === "owner-before" || pending?.action === "owner-after"
      ? pending
      : null;
  const ownerNode = state.root?.ownerDocument.defaultView?.Node;
  if (
    preserveClick !== null &&
    state.root !== null &&
    ownerNode !== undefined &&
    event.target instanceof ownerNode &&
    preserveClickLeaseMatches(
      state.editor,
      state.policies,
      state.root,
      preserveClick,
      event.target,
    )
  ) {
    // Root click reconciliation may normalize a source-free preserve press
    // to the nearest structural/content point even though mousedown was
    // prevented. Restore the frozen logical selection once, after Lexical's
    // root click handler, without creating a persistent presentation or
    // owner-boundary lease.
    restoreDomInlineCaretSelection(state.editor, preserveClick.selection);
    return;
  }
  if (
    presentationClick !== null &&
    state.root !== null &&
    ownerNode !== undefined &&
    event.target instanceof ownerNode &&
    state.root.contains(presentationClick.owner) &&
    presentationClick.owner.contains(event.target)
  ) {
    if (!presentationLeaseIsCurrent(state, presentationClick)) {
      invalidatePresentationLease(state, presentationClick);
      return;
    }
    // Lexical's ordinary root click reconciliation has already run. Reassert
    // the canonical logical boundary, then restore the DOM-only visual caret
    // without consuming the document click seen by host integrations.
    const restored = applyCaretAction(
      state.editor,
      state.policies,
      presentationClick.target,
      presentationClick.owner,
      presentationClick.boundaryKey,
      presentationClick.action,
    );
    state.restingCaret = restored ? presentationClick : null;
    state.pendingNativeBoundary = null;
    if (state.restingCaret !== null) {
      syncDomInlinePresentationNativeCaret(
        state.restingCaret.part,
        state.restingCaret.localOffset,
      );
      evaluatePresentationCaretIndicator(state);
    } else {
      hideBoundaryIndicator(state);
    }
    return;
  }
  if (
    lease === null ||
    state.root === null ||
    ownerNode === undefined ||
    !(event.target instanceof ownerNode) ||
    !state.root.contains(lease.owner) ||
    !lease.owner.contains(event.target)
  ) {
    return;
  }
  // Lexical's root click reconciliation has run before bubbling reaches the
  // document. Restore the same live structural point in both selection
  // owners in this synchronous turn. Do not consume the document click:
  // host analytics, dismissal, and other application listeners must still
  // observe the gesture after the Surface-owned boundary is reasserted.
  state.pendingNativeBoundary =
    lease.action === "owner-after"
      ? Object.freeze({ lease, reassertBudget: BOUNDARY_REASSERT_BUDGET })
      : null;
  const restored = whileReassertingBoundary(state, () =>
    restoreBoundaryLease(state.editor, state.policies, lease),
  );
  if (!restored) {
    releaseBoundaryAuthority(state);
  }
}

export function onDocumentPointerDown(state: DomInlineCaretState): void {
  // Every new pointer gesture ends the previous owner-edge/presentation
  // lease. The root mousedown handler installs the next caret intent after
  // this reset.
  beginPointerGesture(state);
}

export function onDocumentMouseDown(
  state: DomInlineCaretState,
  event: MouseEvent,
): void {
  // Browser automation and older input stacks may emit mouse events without
  // PointerEvent. Mirror the pointerdown lease reset before root mousedown.
  beginPointerGesture(state);
  if (
    !state.editor.isEditable() ||
    state.editor.isComposing() ||
    event.button !== 0 ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey
  ) {
    return;
  }
  const candidate = inlineCaretCandidate(event, state.root);
  if (
    candidate === null ||
    !candidate.part.hasAttribute(SOEDITOR_INLINE_CARET_CONTENT_ATTRIBUTE) ||
    !ownerBoundaryAvailable(state.editor, state.policies, candidate)
  ) {
    return;
  }
  const hit = domInlineCaretHitFromPoint(
    candidate.part,
    event.clientX,
    event.clientY,
    inlineCaretGraphemeContext(state.editor, candidate.target, candidate.owner),
  );
  if (hit === null || hit.action === "preserve") return;
  const frozenSelection = readDomInlineCaretSelectionClone(state.editor);
  focusDomEditorRoot(state.root);
  state.gesture = Object.freeze({
    kind: "part",
    ...candidate,
    action: hit.action,
    selectOwner: false,
    partId: hit.partId,
    text: candidate.part.textContent ?? "",
    textLength: hit.textLength,
    localOffset: hit.localOffset,
    affinity: hit.affinity ?? null,
    selection: frozenSelection,
  });
  event.preventDefault();
  event.stopPropagation();
}

/** Resolve the frozen pointer facts of one caret-part press or click. */
function resolveDomInlinePointerSnapshot(
  editor: LexicalEditor,
  policies: ReadonlyMap<string, RegisteredDomInlineCaretPolicy>,
  candidate: DomInlineCaretCandidate,
  event: MouseEvent,
  fallback: DomInlineCaretGesture | null,
) {
  const sourceFreeDecoration = !candidate.part.hasAttribute(
    SOEDITOR_INLINE_CARET_CONTENT_ATTRIBUTE,
  );
  const hit = domInlineCaretHitFromPoint(
    candidate.part,
    event.clientX,
    event.clientY,
    inlineCaretGraphemeContext(editor, candidate.target, candidate.owner),
  );
  const hitAction = hit?.action ?? ("preserve" as const);
  const affinity = hit?.affinity ?? fallback?.affinity ?? null;
  const rawAction =
    fallback === null &&
    isPresentationInlineCaretAction(hitAction) &&
    affinity === null
      ? ("preserve" as const)
      : hitAction;
  const pointerIntent = sourceFreeDecoration
    ? hit === null
      ? ({ kind: "preserve" } as const)
      : resolveDomInlineOwnerPointerIntent(editor, policies, candidate, {
          kind: "shell",
          action: rawAction,
        })
    : null;
  const action =
    pointerIntent?.kind === "caret"
      ? pointerIntent.action
      : pointerIntent?.kind === "preserve" ||
          pointerIntent?.kind === "select-owner"
        ? ("preserve" as const)
        : rawAction;
  const partId =
    hit?.partId ??
    fallback?.partId ??
    candidate.part.getAttribute(SOEDITOR_INLINE_CARET_PART_ATTRIBUTE) ??
    "";
  if (partId.length === 0) return null;
  const text = candidate.part.textContent ?? "";
  return Object.freeze({
    sourceFreeDecoration,
    action,
    selectOwner: pointerIntent?.kind === "select-owner",
    partId,
    text,
    textLength: hit?.textLength ?? fallback?.textLength ?? text.length,
    localOffset: hit?.localOffset ?? fallback?.localOffset ?? 0,
    affinity,
  });
}

type DomInlinePointerSnapshot = NonNullable<
  ReturnType<typeof resolveDomInlinePointerSnapshot>
>;

function candidateMatchesGesture(
  editor: LexicalEditor,
  policies: ReadonlyMap<string, RegisteredDomInlineCaretPolicy>,
  candidate: DomInlineCaretCandidate,
  expected: DomInlineCaretGesture,
): boolean {
  return (
    candidate.part === expected.part &&
    candidate.owner === expected.owner &&
    candidate.boundaryKey === expected.boundaryKey &&
    domInlineCaretOwnerTargetsEqual(candidate.target, expected.target) &&
    ownerBoundaryAvailable(editor, policies, candidate)
  );
}

function pointerSnapshotMatchesGesture(
  snapshot: DomInlinePointerSnapshot,
  expected: DomInlineCaretGesture,
): boolean {
  return (
    snapshot.action === expected.action &&
    snapshot.selectOwner === expected.selectOwner &&
    snapshot.partId === expected.partId &&
    snapshot.text === expected.text &&
    snapshot.textLength === expected.textLength &&
    snapshot.localOffset === expected.localOffset &&
    snapshot.affinity === expected.affinity
  );
}

/** Cancel the default action and stop every later listener for this event. */
function consumeDomEvent(event: Event): void {
  event.preventDefault();
  stopDomEvent(event);
}

function focusDomEditorRoot(editorRoot: HTMLElement | null): void {
  if (
    editorRoot !== null &&
    editorRoot.ownerDocument.activeElement !== editorRoot
  ) {
    editorRoot.focus({ preventScroll: true });
  }
}

/** A preserve click still targets the exact frozen source-free part. */
function preserveClickLeaseMatches(
  editor: LexicalEditor,
  policies: ReadonlyMap<string, RegisteredDomInlineCaretPolicy>,
  editorRoot: HTMLElement,
  lease: DomInlineCaretPreserveClickLease,
  target: Node,
): boolean {
  return (
    editorRoot.contains(lease.owner) &&
    lease.owner.contains(target) &&
    lease.owner.contains(lease.part) &&
    registeredDomInlineCaretOwnerAncestor(lease.part) === lease.owner &&
    inlineCaretPartBoundaryKey(lease.part, lease.target) ===
      lease.boundaryKey &&
    domInlineCaretOwnerTargetsEqual(
      getDomInlineCaretOwnerTarget(lease.owner),
      lease.target,
    ) &&
    lease.part.getAttribute(SOEDITOR_INLINE_CARET_PART_ATTRIBUTE) ===
      lease.partId &&
    (lease.part.textContent ?? "") === lease.text &&
    (lease.part.textContent?.length ?? 0) === lease.textLength &&
    ownerBoundaryAvailable(editor, policies, lease)
  );
}

function isSupportedPointerGesture(
  editor: LexicalEditor,
  event: MouseEvent,
): boolean {
  return (
    !event.defaultPrevented &&
    editor.isEditable() &&
    !editor.isComposing() &&
    isPointerGestureChrome(event)
  );
}

function isPointerGestureChrome(event: MouseEvent): boolean {
  return (
    event.button === 0 &&
    !event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey
  );
}

/** One corrected target for every whole-owner and caret-part decision. */
function correctedPointerTarget(
  editorRoot: HTMLElement | null,
  event: MouseEvent,
): EventTarget | null {
  return editorRoot === null
    ? event.target
    : resolveDomInlinePointerTarget(editorRoot, event);
}

function inlineCaretCandidate(
  event: MouseEvent,
  editorRoot: HTMLElement | null,
): DomInlineCaretCandidate | null {
  if (editorRoot === null) return null;
  const ownerWindow = editorRoot.ownerDocument.defaultView;
  if (ownerWindow === null) return null;
  // Part ownership follows glyph advance geometry, the same seam Canvas uses
  // with SkParagraph. Native element hit testing may assign a point inside
  // one part's advance to a neighbour (ink overflow); only such clearly
  // misattributed targets are reassigned, otherwise the native target stands.
  const target = resolveDomInlinePointerTarget(editorRoot, event);
  const element =
    target instanceof ownerWindow.Element
      ? target
      : target instanceof ownerWindow.Node
        ? target.parentElement
        : null;
  const part = element?.closest<HTMLElement>(
    `[${SOEDITOR_INLINE_CARET_PART_ATTRIBUTE}]`,
  );
  const owner = registeredDomInlineCaretOwnerAncestor(part);
  // A nested owner with no caret parts (for example an atomic child) owns
  // its own pointer intent. An ancestor's content slot cannot measure it as
  // native text or turn its press into the ancestor's content edge.
  const targetOwner = registeredDomInlineCaretOwnerAncestor(
    element as HTMLElement | null,
  );
  if (
    part === null ||
    part === undefined ||
    owner === null ||
    owner === undefined ||
    !editorRoot.contains(owner) ||
    (targetOwner !== null && targetOwner !== owner)
  ) {
    return null;
  }
  const caretTarget = getDomInlineCaretOwnerTarget(owner);
  return caretTarget === null
    ? null
    : Object.freeze({
        part,
        owner,
        target: caretTarget,
        boundaryKey: inlineCaretPartBoundaryKey(part, caretTarget),
      });
}

function resolveDomInlineOwnerPointerIntent(
  editor: LexicalEditor,
  policies: ReadonlyMap<string, RegisteredDomInlineCaretPolicy>,
  candidate: DomInlineCaretCandidate,
  hit: Readonly<{
    readonly kind: "shell";
    readonly action: InlineCaretAction;
  }>,
): InlineOwnerPointerIntent {
  const policy = policies.get(candidate.target.policyId);
  if (policy === undefined) return Object.freeze({ kind: "preserve" });
  let intent: InlineOwnerPointerIntent = Object.freeze({ kind: "preserve" });
  editor.read(() => {
    const access = safelyResolveDomInlineCaretOwnerAccess(
      policy,
      editor,
      candidate.target,
      candidate.owner,
    );
    if (access.status !== "active") return;
    intent = resolveInlineOwnerPointerIntent({
      content: access.content,
      ...(access.ownerSelection === undefined
        ? {}
        : { ownerSelection: access.ownerSelection }),
      ...(access.pointerSelection === undefined
        ? {}
        : { pointerSelection: access.pointerSelection }),
      hit,
    });
  });
  return intent;
}
