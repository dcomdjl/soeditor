import {
  $getNodeByKey,
  $getSelection,
  $isRangeSelection,
  $isElementNode,
  $isTextNode,
  COMPOSITION_START_COMMAND,
  CONTROLLED_TEXT_INSERTION_COMMAND,
  REMOVE_TEXT_COMMAND,
  type LexicalEditor,
  type LexicalNode,
} from "lexical";
import {
  $applyInlineCaretAction,
  $resolveInlineCaretActionPoint,
} from "@soeditor/core/surface";
import { inlineCaretMutationDomain } from "@soeditor/render-kernel";
import {
  selectionTouchesReadonlyDomInlineOwner,
  selectionUsesControlledDomInlineInput,
  type RegisteredDomInlineCaretPolicy,
} from "./inline-caret-access.js";
import { domInlineInputTargetMatchesSelection } from "./inline-caret-selection.js";
import {
  whileReassertingBoundary,
  clearAll,
  currentPresentationLease,
  type DomInlineCaretBoundaryLease,
  isBoundaryCaretLease,
  restoreBoundaryLease,
  type DomInlineCaretState,
} from "./inline-caret-lease-state.js";
import {
  $domTextNavigationOwner,
  selectionIsWholeOwnerNodeSelection,
} from "./inline-owner-navigation.js";

function handoffBoundaryLeaseToNativeInput(
  state: DomInlineCaretState,
  lease: DomInlineCaretBoundaryLease,
): boolean {
  if (inlineCaretMutationDomain(lease.action) !== "surrounding-flow") {
    clearAll(state);
    return false;
  }
  const restored = whileReassertingBoundary(state, () => {
    // This is the final Surface-owned write before native input begins.
    // Lexical 0.47 materializes an ElementPoint into its own composition
    // TextNode on compositionstart, including browser-specific start chars.
    // The DOM Surface must therefore synchronize both selection owners and
    // then release authority; it must not create a parallel composition
    // host or dispatch its own composition text.
    return restoreBoundaryLease(state.editor, state.policies, lease);
  });
  clearAll(state);
  return restored;
}

function handoffBoundaryLeaseToComposition(
  state: DomInlineCaretState,
  lease: DomInlineCaretBoundaryLease,
  event: CompositionEvent,
): boolean {
  if (inlineCaretMutationDomain(lease.action) !== "surrounding-flow") {
    clearAll(state);
    return false;
  }
  const restored = whileReassertingBoundary(state, () =>
    restoreBoundaryLease(state.editor, state.policies, lease),
  );
  if (!restored) {
    clearAll(state);
    return false;
  }

  // Prime Lexical's own composition command while the structural ElementPoint
  // is still authoritative. This matters when the inline owner is the final
  // or sole child of a block: by the time Lexical later derives selection
  // from native DOM during its ordinary root compositionstart listener, an
  // engine may already have normalized that boundary away. Dispatching the
  // public Lexical command here lets Lexical itself create the browser-
  // appropriate composition host/start character and composition key.
  //
  // The native event is still allowed to continue for browser/default/host
  // semantics. A BEFORE_CRITICAL command guard below consumes only Lexical's
  // second dispatch of this exact event, so extension command handlers and
  // Lexical's built-in composition handler run exactly once.
  const started = state.compositionDispatchGuard.prime(event, () =>
    state.editor.dispatchCommand(COMPOSITION_START_COMMAND, event),
  );
  clearAll(state);
  if (!started || !state.editor.isComposing()) {
    return false;
  }
  return true;
}

export function preventNativeMutation(event: Event): void {
  if (event.cancelable) event.preventDefault();
  event.stopImmediatePropagation();
}

function preventProtectedCaretMutation(
  state: DomInlineCaretState,
  event: Event,
): boolean {
  if (
    currentPresentationLease(state) === null &&
    !selectionTouchesReadonlyDomInlineOwner(state.editor, state.policies)
  ) {
    return false;
  }
  preventNativeMutation(event);
  return true;
}

export function onBeforeInput(
  state: DomInlineCaretState,
  event: InputEvent,
): void {
  if (
    selectionIsWholeOwnerNodeSelection(state.editor, state.policies) &&
    /^(?:insert|format)/u.test(event.inputType)
  ) {
    preventNativeMutation(event);
    return;
  }
  if (currentPresentationLease(state) !== null) {
    // Presentation text owns visual caret stops only. It is not Lexical
    // source, so text/IME/delete input must never mutate the canonical owner
    // boundary hidden behind the paint-only caret.
    preventNativeMutation(event);
    return;
  }
  if (selectionTouchesReadonlyDomInlineOwner(state.editor, state.policies)) {
    preventNativeMutation(event);
    return;
  }
  if (
    !event.isComposing &&
    !state.editor.isComposing() &&
    event.data !== null &&
    (event.inputType === "insertText" ||
      event.inputType === "insertReplacementText") &&
    selectionUsesControlledDomInlineInput(state.editor, state.policies)
  ) {
    // Browser-native fast paths otherwise mutate text without consulting
    // product constraints. The opt-in is source-owned, never DOM markup.
    preventNativeMutation(event);
    if (!domInputTargetMatchesSelection(state.editor, state.policies, event))
      return;
    state.editor.dispatchCommand(CONTROLLED_TEXT_INSERTION_COMMAND, event.data);
    return;
  }
  const lease = state.restingCaret;
  if (!isBoundaryCaretLease(lease)) return;
  if (!handoffBoundaryLeaseToNativeInput(state, lease)) {
    preventNativeMutation(event);
    return;
  }
  if (
    event.inputType === "insertReplacementText" &&
    !domInputTargetMatchesSelection(state.editor, state.policies, event)
  ) {
    preventNativeMutation(event);
    return;
  }
  // Plain boundary insertion keeps the established Lexical command bridge:
  // some hosts do not expose a complete native beforeinput implementation,
  // and products already validate CONTROLLED_TEXT_INSERTION_COMMAND before
  // mutation. Composition text deliberately does not use this path: after
  // compositionstart handoff Lexical owns its materialization/key/lifecycle.
  if (
    event.data !== null &&
    (event.inputType === "insertText" ||
      event.inputType === "insertReplacementText") &&
    state.editor.dispatchCommand(CONTROLLED_TEXT_INSERTION_COMMAND, event.data)
  ) {
    preventNativeMutation(event);
  }
}

export function onCompositionStart(
  state: DomInlineCaretState,
  event: CompositionEvent,
): void {
  if (selectionIsWholeOwnerNodeSelection(state.editor, state.policies)) {
    preventNativeMutation(event);
    return;
  }
  if (preventProtectedCaretMutation(state, event)) return;
  const lease = state.restingCaret;
  if (isBoundaryCaretLease(lease)) {
    if (!handoffBoundaryLeaseToComposition(state, lease, event)) {
      preventNativeMutation(event);
    }
    return;
  }
  clearAll(state);
}

export function onCompositionEnd(
  state: DomInlineCaretState,
  event: CompositionEvent,
): void {
  if (currentPresentationLease(state) !== null) {
    preventNativeMutation(event);
    return;
  }
  clearAll(state);
}

export function onPaste(
  state: DomInlineCaretState,
  event: ClipboardEvent,
): void {
  if (selectionIsWholeOwnerNodeSelection(state.editor, state.policies)) {
    preventNativeMutation(event);
    return;
  }
  if (preventProtectedCaretMutation(state, event)) return;
  const lease = state.restingCaret;
  if (
    isBoundaryCaretLease(lease) &&
    !handoffBoundaryLeaseToNativeInput(state, lease)
  ) {
    preventNativeMutation(event);
  }
}

export function onCut(state: DomInlineCaretState, event: ClipboardEvent): void {
  preventProtectedCaretMutation(state, event);
}

/**
 * Deletion inside a `contentNavigation: "text"` owner never leaves its
 * content (R16): a collapsed delete at a content edge is consumed, and a
 * word/line extension that escapes the owner is clamped to the content edge.
 *
 * Controlled sources (`textInput: "controlled"`) always extend natively and
 * delete through the product's REMOVE_TEXT policy. Uncontrolled editable
 * content keeps Lexical's own character deletion whenever text remains in the
 * deletion direction; Lexical's model-level extension would otherwise step
 * over the read-only shell into the surrounding flow.
 */
export function $handleDomInlineOwnerDeletion(
  editor: LexicalEditor,
  policies: ReadonlyMap<string, RegisteredDomInlineCaretPolicy>,
  backward: boolean,
  granularity: "character" | "word" | "lineboundary",
): boolean {
  if (!editor.isEditable() || editor.isComposing()) return false;
  const controlled = selectionUsesControlledDomInlineInput(editor, policies);
  const selection = $getSelection();
  if (!$isRangeSelection(selection)) return false;
  const owner = $domTextNavigationOwner(
    editor,
    policies,
    selection.anchor.getNode(),
  );
  if (
    owner === null ||
    $domTextNavigationOwner(editor, policies, selection.focus.getNode())
      ?.nodeKey !== owner.nodeKey
  )
    return false;
  if (!controlled) {
    if (!selection.isCollapsed()) return false;
    if (
      !$ownerContentContinues(
        owner.nodeKey,
        selection.anchor.getNode(),
        selection.anchor.type,
        selection.anchor.offset,
        backward,
      )
    )
      return true;
    if (granularity === "character") return false;
  }
  if (selection.isCollapsed()) {
    // Lexical/native geometry owns the range extension; the product's
    // REMOVE_TEXT policy owns deletion within the controlled source.
    selection.modify("extend", backward, granularity);
    if (
      $domTextNavigationOwner(editor, policies, selection.focus.getNode())
        ?.nodeKey !== owner.nodeKey
    ) {
      const edge = $resolveInlineCaretActionPoint(
        { ownerKey: owner.nodeKey, boundaryKey: owner.nodeKey },
        backward ? "content-first" : "content-last",
      );
      if (edge !== null) selection.focus.set(edge.key, edge.offset, edge.type);
    }
  }
  if (
    !selection.isCollapsed() &&
    !editor.dispatchCommand(REMOVE_TEXT_COMMAND, null)
  )
    selection.removeText();
  return true;
}

/** Whether owner content remains on the deletion side of a collapsed point. */
function $ownerContentContinues(
  ownerKey: string,
  pointNode: LexicalNode,
  pointType: "text" | "element",
  offset: number,
  backward: boolean,
): boolean {
  if (pointType === "text") {
    if (backward ? offset > 0 : offset < pointNode.getTextContentSize())
      return true;
  } else if ($isElementNode(pointNode)) {
    if (backward ? offset > 0 : offset < pointNode.getChildrenSize())
      return true;
  }
  let node: LexicalNode = pointNode;
  while (node.getKey() !== ownerKey) {
    if ((backward ? node.getPreviousSibling() : node.getNextSibling()) !== null)
      return true;
    const parent = node.getParent();
    // Not inside the owner after all: leave deletion to Lexical.
    if (parent === null) return true;
    node = parent;
  }
  return false;
}

/** Move a collapsed point in an empty controlled source to its content-first edge. */
export function $normalizeEmptyDomContentSelection(
  editor: LexicalEditor,
  policies: ReadonlyMap<string, RegisteredDomInlineCaretPolicy>,
): boolean {
  if (editor.isComposing()) return false;
  const selection = $getSelection();
  if (
    !$isRangeSelection(selection) ||
    !selection.isCollapsed() ||
    selection.anchor.type !== "text"
  )
    return false;
  const source = selection.anchor.getNode();
  if (!$isTextNode(source) || source.getTextContentSize() !== 0) return false;
  const owner = $domTextNavigationOwner(editor, policies, source);
  if (
    owner === null ||
    $getNodeByKey(owner.nodeKey)?.getTextContentSize() !== 0
  )
    return false;
  $applyInlineCaretAction(
    { ownerKey: owner.nodeKey, boundaryKey: owner.nodeKey },
    "content-first",
  );
  return true;
}

/** Keep policy lookup separate from the listener-free DOM range resolver. */
function domInputTargetMatchesSelection(
  editor: LexicalEditor,
  policies: ReadonlyMap<string, RegisteredDomInlineCaretPolicy>,
  event: InputEvent,
): boolean {
  return domInlineInputTargetMatchesSelection(editor, event, (node) => {
    const owner = $domTextNavigationOwner(editor, policies, node);
    return owner !== null &&
      $getNodeByKey(owner.nodeKey)?.getTextContentSize() === 0
      ? owner.nodeKey
      : null;
  });
}
