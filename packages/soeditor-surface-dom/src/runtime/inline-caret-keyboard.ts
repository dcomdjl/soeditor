import {
  $getSelection,
  $isRangeSelection,
  $setSelection,
  INSERT_LINE_BREAK_COMMAND,
  INSERT_PARAGRAPH_COMMAND,
  KEY_BACKSPACE_COMMAND,
  KEY_DELETE_COMMAND,
  KEY_DOWN_COMMAND,
  type LexicalEditor,
} from "lexical";
import {
  classifyInlineCaretKey,
  isPresentationInlineCaretAction,
} from "@soeditor/render-kernel";
import {
  selectionTouchesReadonlyDomInlineOwner,
  type RegisteredDomInlineCaretPolicy,
} from "./inline-caret-access.js";
import { adjacentDomInlineCaretHit } from "./inline-caret-hit.js";
import {
  getDomInlineCaretPartBoundaryTarget,
  SOEDITOR_INLINE_CARET_CONTENT_ATTRIBUTE,
} from "./inline-caret-protocol.js";
import {
  $moveDomInlineContentLineBoundary,
  stepDomInlineCaretPastAdjacentText,
  syncDomInlineCaretNativeBoundary,
  syncDomInlinePresentationNativeCaret,
} from "./inline-caret-selection.js";
import {
  hideBoundaryIndicator,
  releaseBoundaryAuthority,
  clearAll,
  currentPresentationLease,
  BOUNDARY_REASSERT_BUDGET,
  type DomInlineCaretPresentationLease,
  isBoundaryCaretLease,
  inlineCaretGraphemeContext,
  restoreBoundaryLease,
  applyCaretAction,
  type DomInlineCaretState,
} from "./inline-caret-lease-state.js";
import { preventNativeMutation } from "./inline-caret-input.js";
import { evaluatePresentationCaretIndicator } from "./inline-caret-native-sync.js";
import {
  currentWholeOwnerSelection,
  selectionIsWholeOwnerNodeSelection,
  $domTextNavigationOwner,
  $handleDomBlockOwnerArrow,
  $handleDomTextContentArrow,
  handleWholeOwnerArrow,
  type WholeOwnerArrowTransition,
} from "./inline-owner-navigation.js";

function commitPresentationNavigationHit(
  state: DomInlineCaretState,
  current: DomInlineCaretPresentationLease,
  hit: NonNullable<ReturnType<typeof adjacentDomInlineCaretHit>>,
): boolean {
  state.pendingClickLease = null;
  if (hit.action === "preserve") return true;
  const boundaryKey =
    getDomInlineCaretPartBoundaryTarget(hit.part)?.nodeKey ??
    current.target.nodeKey;
  const applied = applyCaretAction(
    state.editor,
    state.policies,
    current.target,
    current.owner,
    boundaryKey,
    hit.action,
  );
  if (!applied) return false;
  state.pendingNativeBoundary = null;
  if (isPresentationInlineCaretAction(hit.action)) {
    if (hit.affinity === undefined) return false;
    state.restingCaret = Object.freeze({
      action: hit.action,
      owner: current.owner,
      part: hit.part,
      partId: hit.partId,
      text: hit.part.textContent ?? "",
      textLength: hit.textLength,
      localOffset: hit.localOffset,
      affinity: hit.affinity,
      target: current.target,
      boundaryKey,
    });
    syncDomInlinePresentationNativeCaret(hit.part, hit.localOffset);
    evaluatePresentationCaretIndicator(state);
    return true;
  }
  state.restingCaret = null;
  hideBoundaryIndicator(state);
  if (hit.action === "owner-before" || hit.action === "owner-after") {
    const nextBoundary = Object.freeze({
      action: hit.action,
      owner: current.owner,
      target: current.target,
      boundaryKey,
    });
    state.restingCaret = nextBoundary;
    state.pendingNativeBoundary =
      hit.action === "owner-after"
        ? Object.freeze({
            lease: nextBoundary,
            reassertBudget: BOUNDARY_REASSERT_BUDGET,
          })
        : null;
    restoreBoundaryLease(state.editor, state.policies, nextBoundary);
  }
  return true;
}

// Product command policies run before the Surface's object-navigation
// fallback. Capture listeners must not preempt a source owner's Arrow rule.
export function onOwnerArrowCommand(
  state: DomInlineCaretState,
  event: KeyboardEvent,
): boolean {
  if (
    event.shiftKey ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    state.editor.isComposing()
  )
    return false;
  const commitTransition = (transition: WholeOwnerArrowTransition) => {
    clearAll(state);
    if (transition.kind === "select") {
      state.ownerSelectionLease = Object.freeze({
        owner: transition.owner.owner,
        target: transition.owner.target,
      });
      return;
    }
    state.ownerSelectionLease = null;
    const lease = Object.freeze({
      action:
        transition.edge === "before"
          ? ("owner-before" as const)
          : ("owner-after" as const),
      owner: transition.owner.owner,
      target: transition.owner.target,
      boundaryKey: transition.owner.nodeKey,
    });
    state.restingCaret = lease;
    state.pendingNativeBoundary = Object.freeze({
      lease,
      reassertBudget: BOUNDARY_REASSERT_BUDGET,
    });
    syncDomInlineCaretNativeBoundary(lease.owner, lease.action);
  };
  const arrowDirection =
    event.key === "ArrowLeft"
      ? ("left" as const)
      : event.key === "ArrowRight"
        ? ("right" as const)
        : null;
  if (
    arrowDirection !== null &&
    $handleDomBlockOwnerArrow(
      state.editor,
      state.policies,
      state.root,
      arrowDirection,
      commitTransition,
    )
  ) {
    event.preventDefault();
    return true;
  }
  const contentNavigation = $handleDomTextContentArrow(
    state.editor,
    state.policies,
    state.root,
    event,
  );
  if (contentNavigation !== null) return contentNavigation;
  if (
    (event.key === "ArrowLeft" || event.key === "ArrowRight") &&
    !event.shiftKey &&
    !event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    handleWholeOwnerArrow(
      state.editor,
      state.policies,
      state.root,
      event.target,
      event.key === "ArrowLeft" ? "left" : "right",
      commitTransition,
    )
  ) {
    event.preventDefault();
    return true;
  }
  return false;
}

export function onKeyDown(
  state: DomInlineCaretState,
  event: KeyboardEvent,
): void {
  const selectedOwner = currentWholeOwnerSelection(
    state.editor,
    state.policies,
  );
  if (
    (selectedOwner?.contentActive === true ||
      selectedOwner?.keyCommand === true) &&
    state.editor.dispatchCommand(KEY_DOWN_COMMAND, event)
  ) {
    preventNativeMutation(event);
    return;
  }
  const presentation = currentPresentationLease(state);
  const lease = state.restingCaret;
  const boundaryLease = isBoundaryCaretLease(lease) ? lease : null;
  const decision = classifyInlineCaretKey(
    {
      key: event.key,
      shiftKey: event.shiftKey,
      altKey: event.altKey,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      altGraph: event.getModifierState("AltGraph"),
    },
    {
      presentation: presentation !== null,
      ownerSelected: selectionIsWholeOwnerNodeSelection(
        state.editor,
        state.policies,
      ),
      readonlyTouched: selectionTouchesReadonlyDomInlineOwner(
        state.editor,
        state.policies,
      ),
      boundaryLease: boundaryLease !== null,
    },
  );
  switch (decision) {
    case "pass":
      // Modifier-only keys do not move the insertion point. A boundary lease
      // stays until input, navigation, focus or a real selection change
      // consumes it; otherwise Shift before an uppercase character loses the
      // outer point.
      return;
    case "release-and-pass":
      clearAll(state);
      // The native caret sits on the presentation stop while the logical
      // selection stays canonical. Lexical re-reads the DOM selection for
      // selection keys (Tab, navigation) before handling them, so write the
      // logical point back to the DOM first.
      if (presentation !== null) restoreNativeSelection(state.editor);
      return;
    case "consume":
      // Source-free presentation is collapsed/read-only. Unsupported
      // navigation and all mutation keys stay on the current visual caret
      // rather than leaking the hidden canonical boundary to the browser.
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    case "walk-presentation": {
      if (presentation === null) return;
      const next = adjacentDomInlineCaretHit(
        presentation.owner,
        presentation.part,
        presentation.localOffset,
        presentation.affinity,
        event.key === "ArrowLeft" ? "left" : "right",
        inlineCaretGraphemeContext(
          state.editor,
          presentation.target,
          presentation.owner,
        ),
      );
      // A live presentation lease owns horizontal navigation even when the
      // next physical stop cannot be proven (for example a grapheme cluster
      // crossing a source-free part seam). Preserve the current visual stop
      // instead of leaking the hidden canonical owner boundary to native
      // browser/Lexical arrow handling.
      if (next !== null)
        commitPresentationNavigationHit(state, presentation, next);
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    case "block-mutation":
      preventNativeMutation(event);
      return;
    case "restore-and-dispatch":
      if (
        boundaryLease === null ||
        !restoreBoundaryLease(state.editor, state.policies, boundaryLease)
      )
        return;
      releaseBoundaryAuthority(state);
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.key === "Enter")
        state.editor.dispatchCommand(
          event.shiftKey ? INSERT_LINE_BREAK_COMMAND : INSERT_PARAGRAPH_COMMAND,
          undefined,
        );
      else
        state.editor.dispatchCommand(
          event.key === "Backspace"
            ? KEY_BACKSPACE_COMMAND
            : KEY_DELETE_COMMAND,
          event,
        );
      return;
    case "restore-and-release":
      // The engine moves the caret for navigation/Tab; releasing only the
      // persistent lease would leave the pending native lease to re-assert
      // the boundary against the user's own navigation.
      if (boundaryLease === null) return;
      restoreBoundaryLease(state.editor, state.policies, boundaryLease);
      releaseBoundaryAuthority(state);
      if (
        !event.shiftKey &&
        !event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        stepDomInlineCaretPastAdjacentText(
          boundaryLease.owner,
          boundaryLease.action,
          event.key,
        )
      ) {
        // The step is this key's whole movement. Later Arrow handlers would
        // read the stepped caret and move again, which skips a one-grapheme
        // neighbour (for example the "，" between two owners).
        event.preventDefault();
        event.stopImmediatePropagation();
      }
      return;
    case "restore":
      // Clipboard events and text input consume the established source
      // boundary themselves; native selection may normalize into the field
      // before paste/cut/input reaches its actual mutation handler.
      if (boundaryLease !== null)
        restoreBoundaryLease(state.editor, state.policies, boundaryLease);
      return;
  }
}

/** contentNavigation=text Home/End through the native glyph line boundary. */
export function $handleDomContentLineBoundaryKey(
  editor: LexicalEditor,
  policies: ReadonlyMap<string, RegisteredDomInlineCaretPolicy>,
  event: KeyboardEvent,
): boolean {
  if (
    editor.isComposing() ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    (event.key !== "Home" && event.key !== "End")
  )
    return false;
  const selection = $getSelection();
  if (!$isRangeSelection(selection)) return false;
  const owner = $domTextNavigationOwner(
    editor,
    policies,
    selection.focus.getNode(),
  );
  if (owner === null) return false;
  event.preventDefault();
  const content = owner.owner.querySelector<HTMLElement>(
    `[${SOEDITOR_INLINE_CARET_CONTENT_ATTRIBUTE}]`,
  );
  if (content !== null)
    $moveDomInlineContentLineBoundary(
      owner.nodeKey,
      content,
      event.key === "Home" ? "start" : "end",
      event.shiftKey,
    );
  return true;
}

/**
 * Re-applies the committed logical selection to the native DOM selection.
 * The selection is read from the committed state: inside a keydown update
 * Lexical would resolve `$getSelection()` from the DOM it is meant to fix.
 */
function restoreNativeSelection(editor: LexicalEditor): void {
  const logical = editor.read("latest", () => $getSelection()?.clone() ?? null);
  if (logical === null) return;
  editor.update(() => $setSelection(logical), { discrete: true });
}
