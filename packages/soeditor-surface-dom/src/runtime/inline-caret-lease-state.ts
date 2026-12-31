import {
  $getNodeByKey,
  $getSelection,
  $isElementNode,
  $isRangeSelection,
  type BaseSelection,
  type EditorState,
  type LexicalEditor,
} from "lexical";
import {
  $applyInlineCaretAction,
  $resolveInlineCaretActionPoint,
} from "@soeditor/core/surface";
import {
  isInlineCaretStopAddressCurrent,
  type InlineCaretAction,
} from "@soeditor/render-kernel";
import {
  safelyResolveDomInlineCaretOwnerAccess,
  type RegisteredDomInlineCaretPolicy,
} from "./inline-caret-access.js";
import type { DomInlineCaretBlankBoundaryCandidate } from "./inline-caret-blank-boundary.js";
import {
  registeredDomInlineCaretOwnerAncestor,
  getDomInlineCaretPartBoundaryTarget,
  getDomInlineCaretOwnerTarget,
} from "./inline-caret-protocol.js";
import type { DomInlineCaretOwnerTarget } from "./inline-caret-protocol.js";
import { createDomInlineCaretCompositionDispatchGuard } from "./inline-caret-composition.js";
import {
  domInlineCaretPartSnapshotAtLocalOffset,
  type DomInlineCaretAffinity,
} from "./inline-caret-hit.js";
import { syncDomInlineCaretNativeBoundary } from "./inline-caret-selection.js";

/**
 * Engines can move their native caret off a committed structural point back
 * into the nearest editable interior at most a couple of times per click
 * commit. Re-asserting beyond this budget gives up the point instead of
 * fighting a pathological engine forever.
 */
export const BOUNDARY_REASSERT_BUDGET = 3;

export interface DomInlineCaretCandidate {
  readonly part: HTMLElement;
  readonly owner: HTMLElement;
  readonly target: DomInlineCaretOwnerTarget;
  readonly boundaryKey: string;
}

export interface DomInlineCaretGesture extends DomInlineCaretCandidate {
  readonly action: InlineCaretAction;
  readonly selectOwner: boolean;
  readonly partId: string;
  readonly text: string;
  readonly textLength: number;
  readonly localOffset: number;
  readonly affinity: DomInlineCaretAffinity | null;
  readonly selection: BaseSelection | null;
}

interface DomInlineOwnerSelectionGesture {
  readonly kind: "owner-selection";
  readonly owner: HTMLElement;
  readonly target: DomInlineCaretOwnerTarget;
  readonly selection: BaseSelection | null;
  readonly allowContentActivation: boolean;
}

type DomInlineCaretPressGesture =
  | (DomInlineCaretGesture & { readonly kind: "part" })
  | (DomInlineCaretBlankBoundaryCandidate & {
      readonly kind: "blank-boundary";
      readonly selection: BaseSelection | null;
    })
  | DomInlineOwnerSelectionGesture;

export interface DomInlineCaretBoundaryLease {
  readonly action: "owner-before" | "owner-after";
  readonly owner: HTMLElement;
  readonly target: DomInlineCaretOwnerTarget;
  readonly boundaryKey: string;
}

export interface DomInlineCaretPresentationLease {
  readonly action: "presentation-before" | "presentation-after";
  readonly owner: HTMLElement;
  readonly part: HTMLElement;
  readonly partId: string;
  readonly text: string;
  readonly textLength: number;
  readonly localOffset: number;
  readonly affinity: DomInlineCaretAffinity;
  readonly target: DomInlineCaretOwnerTarget;
  readonly boundaryKey: string;
}

type DomInlineCaretRestingLease =
  DomInlineCaretBoundaryLease | DomInlineCaretPresentationLease;

export function isBoundaryCaretLease(
  lease: DomInlineCaretRestingLease | null,
): lease is DomInlineCaretBoundaryLease {
  return lease?.action === "owner-before" || lease?.action === "owner-after";
}

export interface DomInlineCaretPreserveClickLease extends DomInlineCaretCandidate {
  readonly action: "preserve";
  readonly partId: string;
  readonly text: string;
  readonly textLength: number;
  readonly selection: BaseSelection | null;
}

type DomInlineCaretPendingClickLease =
  | DomInlineCaretBoundaryLease
  | DomInlineCaretPresentationLease
  | DomInlineCaretPreserveClickLease;

export function runDomInlineCaretPolicyCleanupCallbacks(
  callbacks: readonly (() => void)[],
): readonly unknown[] {
  const errors: unknown[] = [];
  for (const callback of callbacks) {
    try {
      callback();
    } catch (error) {
      if (error instanceof AggregateError) {
        errors.push(...error.errors);
      } else {
        errors.push(error);
      }
    }
  }
  return Object.freeze(errors);
}

export function throwDomInlineCaretPolicyCleanupErrors(
  errors: readonly unknown[],
  message: string,
): void {
  if (errors.length > 0) {
    throw new AggregateError(errors, message);
  }
}

/**
 * Mutable runtime state that the inline caret handlers share. It used to be the
 * closure of `createDomInlineCaretPolicyRuntime`; every handler module now
 * reads and writes this single object so leases never diverge into copies.
 */
export interface DomInlineCaretState {
  readonly editor: LexicalEditor;
  readonly policies: Map<string, RegisteredDomInlineCaretPolicy>;
  readonly committedOwnerClicks: WeakSet<MouseEvent>;
  root: HTMLElement | null;
  gesture: DomInlineCaretPressGesture | null;
  inertClickFallback: DomInlineCaretGesture | null;
  restingCaret: DomInlineCaretRestingLease | null;
  pendingClickLease: DomInlineCaretPendingClickLease | null;
  reassertingBoundary: boolean;
  pendingNativeBoundary: Readonly<{
    readonly lease: DomInlineCaretBoundaryLease;
    readonly reassertBudget: number;
  }> | null;
  boundaryIndicator: HTMLElement | null;
  boundaryIndicatorAnchor: Readonly<{
    readonly owner: HTMLElement;
    readonly action: "owner-before" | "owner-after";
  }> | null;
  ownerSelectionStyle: HTMLStyleElement | null;
  ownerSelectionLease: Readonly<
    Pick<DomInlineOwnerSelectionGesture, "owner" | "target">
  > | null;
  readonly selectedOwnerElements: Set<HTMLElement>;
  readonly compositionDispatchGuard: ReturnType<
    typeof createDomInlineCaretCompositionDispatchGuard
  >;
}

export function createDomInlineCaretState(
  editor: LexicalEditor,
): DomInlineCaretState {
  return {
    editor,
    policies: new Map<string, RegisteredDomInlineCaretPolicy>(),
    committedOwnerClicks: new WeakSet<MouseEvent>(),
    root: null,
    gesture: null,
    inertClickFallback: null,
    restingCaret: null,
    pendingClickLease: null,
    reassertingBoundary: false,
    pendingNativeBoundary: null,
    boundaryIndicator: null,
    boundaryIndicatorAnchor: null,
    ownerSelectionStyle: null,
    ownerSelectionLease: null,
    selectedOwnerElements: new Set<HTMLElement>(),
    compositionDispatchGuard: createDomInlineCaretCompositionDispatchGuard(),
  };
}

export function clearGesture(state: DomInlineCaretState): void {
  state.gesture = null;
}

export function hideBoundaryIndicator(state: DomInlineCaretState): void {
  const indicator = state.boundaryIndicator;
  state.boundaryIndicator = null;
  state.boundaryIndicatorAnchor = null;
  indicator?.remove();
}

export function releaseBoundaryAuthority(state: DomInlineCaretState): void {
  if (isBoundaryCaretLease(state.restingCaret)) state.restingCaret = null;
  state.pendingNativeBoundary = null;
}

export function clearCaretLeases(state: DomInlineCaretState): void {
  state.restingCaret = null;
  state.pendingNativeBoundary = null;
  state.pendingClickLease = null;
  state.reassertingBoundary = false;
  hideBoundaryIndicator(state);
}

export function whileReassertingBoundary<T>(
  state: DomInlineCaretState,
  work: () => T,
): T {
  const previous = state.reassertingBoundary;
  state.reassertingBoundary = true;
  try {
    return work();
  } finally {
    state.reassertingBoundary = previous;
  }
}

export function beginPointerGesture(state: DomInlineCaretState): void {
  state.ownerSelectionLease = null;
  clearCaretLeases(state);
  state.inertClickFallback = null;
}

export function clearAll(state: DomInlineCaretState): void {
  clearGesture(state);
  state.inertClickFallback = null;
  state.ownerSelectionLease = null;
  clearCaretLeases(state);
}

export function invalidatePresentationLease(
  state: DomInlineCaretState,
  lease: DomInlineCaretPresentationLease,
): void {
  if (state.restingCaret === lease) state.restingCaret = null;
  if (state.pendingClickLease === lease) {
    state.pendingClickLease = null;
  }
  hideBoundaryIndicator(state);
}

export function presentationLeaseIsCurrent(
  state: DomInlineCaretState,
  lease: DomInlineCaretPresentationLease,
  editorState: EditorState = state.editor.getEditorState(),
): boolean {
  if (
    state.root === null ||
    !state.root.isConnected ||
    !state.editor.isEditable() ||
    !state.root.contains(lease.owner) ||
    !lease.owner.contains(lease.part) ||
    registeredDomInlineCaretOwnerAncestor(lease.part) !== lease.owner ||
    inlineCaretPartBoundaryKey(lease.part, lease.target) !==
      lease.boundaryKey ||
    (lease.part.textContent ?? "") !== lease.text ||
    !domInlineCaretOwnerTargetsEqual(
      getDomInlineCaretOwnerTarget(lease.owner),
      lease.target,
    )
  ) {
    return false;
  }
  if (
    !isInlineCaretStopAddressCurrent(
      lease,
      domInlineCaretPartSnapshotAtLocalOffset(
        lease.part,
        lease.localOffset,
        inlineCaretGraphemeContext(state.editor, lease.target, lease.owner),
        lease.affinity,
      ),
    )
  ) {
    return false;
  }
  const boundary = presentationBoundaryLease(lease);
  return state.editor.read(editorState, () =>
    lexicalSelectionMatchesBoundaryInRead(
      state.editor,
      state.policies,
      boundary,
    ),
  );
}

export function currentPresentationLease(
  state: DomInlineCaretState,
  editorState: EditorState = state.editor.getEditorState(),
): DomInlineCaretPresentationLease | null {
  const lease = state.restingCaret;
  if (lease === null || isBoundaryCaretLease(lease)) return null;
  if (!presentationLeaseIsCurrent(state, lease, editorState)) {
    invalidatePresentationLease(state, lease);
    return null;
  }
  return lease;
}

export function inlineCaretPartBoundaryKey(
  part: HTMLElement,
  target: DomInlineCaretOwnerTarget,
): string {
  return getDomInlineCaretPartBoundaryTarget(part)?.nodeKey ?? target.nodeKey;
}

export function domInlineCaretOwnerTargetsEqual(
  left: DomInlineCaretOwnerTarget | null,
  right: DomInlineCaretOwnerTarget,
): boolean {
  return (
    left !== null &&
    left.policyId === right.policyId &&
    left.nodeKey === right.nodeKey &&
    left.instanceId === right.instanceId
  );
}

function safelyCheckOwnerActive(
  policy: RegisteredDomInlineCaretPolicy,
  editor: LexicalEditor,
  target: DomInlineCaretOwnerTarget,
  ownerElement: HTMLElement,
): boolean {
  return (
    safelyResolveDomInlineCaretOwnerAccess(policy, editor, target, ownerElement)
      .status === "active"
  );
}

export function inlineCaretGraphemeContext(
  editor: LexicalEditor,
  target: DomInlineCaretOwnerTarget,
  ownerElement: HTMLElement,
): HTMLElement {
  let context: HTMLElement | null = null;
  editor.read(() => {
    const node = $getNodeByKey(target.nodeKey);
    if (!$isElementNode(node) || !node.isAttached()) return;
    let current = node.getParent();
    while ($isElementNode(current) && current.isInline()) {
      current = current.getParent();
    }
    if (!$isElementNode(current)) return;
    const candidate = editor.getElementByKey(current.getKey());
    if (candidate !== null && candidate.contains(ownerElement)) {
      context = candidate;
    }
  });
  return context ?? ownerElement;
}

export function ownerBoundaryAvailable(
  editor: LexicalEditor,
  policies: ReadonlyMap<string, RegisteredDomInlineCaretPolicy>,
  ref: Readonly<{
    owner: HTMLElement;
    target: DomInlineCaretOwnerTarget;
  }>,
): boolean {
  const policy = policies.get(ref.target.policyId);
  if (policy === undefined) return false;
  const currentTarget = getDomInlineCaretOwnerTarget(ref.owner);
  if (
    currentTarget === null ||
    !domInlineCaretOwnerTargetsEqual(currentTarget, ref.target)
  ) {
    return false;
  }
  // Compare the owner with the state that produced its current DOM.
  return editor.read("latest", () => {
    const node = $getNodeByKey(ref.target.nodeKey);
    return (
      node !== null &&
      node.isAttached() &&
      editor.getElementByKey(node.getKey()) === ref.owner &&
      safelyCheckOwnerActive(policy, editor, ref.target, ref.owner)
    );
  });
}

export function restoreBoundaryLease(
  editor: LexicalEditor,
  policies: ReadonlyMap<string, RegisteredDomInlineCaretPolicy>,
  lease: DomInlineCaretBoundaryLease,
): boolean {
  const boundaryElement = editor.getElementByKey(lease.boundaryKey);
  if (boundaryElement === null) return false;
  // Native input needs the DOM range at the same structural edge, but native
  // selectionchange may normalize Lexical toward an adjacent TextNode. Write
  // the DOM range first, then make the Lexical point authoritative again.
  syncDomInlineCaretNativeBoundary(boundaryElement, lease.action);
  return applyCaretAction(
    editor,
    policies,
    lease.target,
    lease.owner,
    lease.boundaryKey,
    lease.action,
  );
}

export function applyCaretAction(
  editor: LexicalEditor,
  policies: ReadonlyMap<string, RegisteredDomInlineCaretPolicy>,
  target: DomInlineCaretOwnerTarget,
  ownerElement: HTMLElement,
  boundaryKey: string,
  action: Exclude<InlineCaretAction, "preserve">,
): boolean {
  const policy = policies.get(target.policyId);
  if (policy === undefined) return false;
  let applied = false;
  editor.update(
    () => {
      const node = $getNodeByKey(target.nodeKey);
      if (
        node === null ||
        !node.isAttached() ||
        !domInlineCaretOwnerTargetsEqual(
          getDomInlineCaretOwnerTarget(ownerElement),
          target,
        ) ||
        !safelyCheckOwnerActive(policy, editor, target, ownerElement) ||
        editor.getElementByKey(node.getKey()) !== ownerElement
      ) {
        return;
      }
      applied =
        $applyInlineCaretAction(
          { ownerKey: target.nodeKey, boundaryKey },
          action,
        ) !== null;
    },
    { discrete: true },
  );
  return applied;
}

function presentationBoundaryLease(
  lease: DomInlineCaretPresentationLease,
): DomInlineCaretBoundaryLease {
  return Object.freeze({
    action:
      lease.action === "presentation-before" ? "owner-before" : "owner-after",
    owner: lease.owner,
    target: lease.target,
    boundaryKey: lease.boundaryKey,
  });
}

export function lexicalSelectionMatchesBoundaryInRead(
  editor: LexicalEditor,
  policies: ReadonlyMap<string, RegisteredDomInlineCaretPolicy>,
  lease: DomInlineCaretBoundaryLease,
): boolean {
  const policy = policies.get(lease.target.policyId);
  if (policy === undefined) return false;
  if (
    !domInlineCaretOwnerTargetsEqual(
      getDomInlineCaretOwnerTarget(lease.owner),
      lease.target,
    )
  ) {
    return false;
  }
  const node = $getNodeByKey(lease.target.nodeKey);
  if (
    node === null ||
    !node.isAttached() ||
    editor.getElementByKey(node.getKey()) !== lease.owner ||
    !safelyCheckOwnerActive(policy, editor, lease.target, lease.owner)
  ) {
    return false;
  }
  const selection = $getSelection();
  if (!$isRangeSelection(selection)) return false;
  const point = $resolveInlineCaretActionPoint(
    { ownerKey: lease.target.nodeKey, boundaryKey: lease.boundaryKey },
    lease.action,
  );
  if (point === null) return false;
  return (
    selection.isCollapsed() &&
    selection.anchor.key === point.key &&
    selection.anchor.offset === point.offset &&
    selection.anchor.type === point.type
  );
}
