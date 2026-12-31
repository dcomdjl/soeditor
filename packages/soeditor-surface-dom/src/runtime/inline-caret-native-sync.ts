import {
  $getNodeByKey,
  $getSelection,
  $isElementNode,
  $isNodeSelection,
  $isRangeSelection,
  type EditorState,
  type LexicalEditor,
} from "lexical";
import type { RegisteredDomInlineCaretPolicy } from "./inline-caret-access.js";
import {
  positionDomInlineCaretBoundaryIndicator,
  positionDomInlinePresentationCaretIndicator,
} from "./inline-caret-indicator.js";
import {
  getDomInlineCaretOwnerTarget,
  hasDomInlineCaretOwnerTarget,
  SOEDITOR_INLINE_CARET_BOUNDARY_INDICATOR_ATTRIBUTE,
  SOEDITOR_INLINE_OWNER_SELECTED_ATTRIBUTE,
} from "./inline-caret-protocol.js";
import {
  domInlineCaretNativeBoundaryMatches,
  syncDomInlineCaretNativeBoundary,
} from "./inline-caret-selection.js";
import {
  hideBoundaryIndicator,
  releaseBoundaryAuthority,
  whileReassertingBoundary,
  currentPresentationLease,
  isBoundaryCaretLease,
  runDomInlineCaretPolicyCleanupCallbacks,
  throwDomInlineCaretPolicyCleanupErrors,
  applyCaretAction,
  lexicalSelectionMatchesBoundaryInRead,
  type DomInlineCaretState,
} from "./inline-caret-lease-state.js";
import { wholeOwnerRefForNode } from "./inline-owner-navigation.js";

const DOM_INLINE_OWNER_SELECTION_STYLE_ATTRIBUTE =
  "data-soeditor-dom-inline-owner-selection-style";

const DOM_INLINE_OWNER_SELECTION_CSS = `[${SOEDITOR_INLINE_OWNER_SELECTED_ATTRIBUTE}]{background-color:rgba(37,99,235,.28);box-decoration-break:clone;-webkit-box-decoration-break:clone;}`;

function ensureBoundaryIndicator(
  state: DomInlineCaretState,
  ownerDocument: Document,
): HTMLElement {
  state.boundaryIndicator ??=
    createDomInlineCaretBoundaryIndicator(ownerDocument);
  return state.boundaryIndicator;
}

export function clearOwnerSelectionPresentation(
  state: DomInlineCaretState,
): void {
  const elements = [...state.selectedOwnerElements];
  state.selectedOwnerElements.clear();
  throwDomInlineCaretPolicyCleanupErrors(
    runDomInlineCaretPolicyCleanupCallbacks(
      elements.map(
        (element) => () =>
          element.removeAttribute(SOEDITOR_INLINE_OWNER_SELECTED_ATTRIBUTE),
      ),
    ),
    "DOM inline caret owner-selection presentation cleanup failed",
  );
}

export function installOwnerSelectionStyle(
  state: DomInlineCaretState,
  editorRoot: HTMLElement | null,
): void {
  const previousStyle = state.ownerSelectionStyle;
  state.ownerSelectionStyle = null;
  previousStyle?.remove();
  if (editorRoot === null) return;
  const style = editorRoot.ownerDocument.createElement("style");
  style.setAttribute(DOM_INLINE_OWNER_SELECTION_STYLE_ATTRIBUTE, "");
  style.textContent = DOM_INLINE_OWNER_SELECTION_CSS;
  (editorRoot.ownerDocument.head ?? editorRoot.ownerDocument.body).append(
    style,
  );
  state.ownerSelectionStyle = style;
}

export function syncOwnerSelectionPresentation(
  state: DomInlineCaretState,
  editorState: EditorState,
): void {
  clearOwnerSelectionPresentation(state);
  state.editor.read(editorState, () => {
    const selection = $getSelection();
    if (!$isNodeSelection(selection)) return;
    for (const node of selection.getNodes()) {
      const owner = wholeOwnerRefForNode(
        state.editor,
        state.policies,
        node,
        true,
      );
      if (owner === null || state.root?.contains(owner.owner) !== true)
        continue;
      if (owner.contentActive) continue;
      owner.owner.setAttribute(SOEDITOR_INLINE_OWNER_SELECTED_ATTRIBUTE, "");
      state.selectedOwnerElements.add(owner.owner);
    }
  });
}

export function evaluatePresentationCaretIndicator(
  state: DomInlineCaretState,
  editorState: EditorState = state.editor.getEditorState(),
): boolean {
  const lease = currentPresentationLease(state, editorState);
  if (lease === null) return false;
  if (
    state.root === null ||
    !state.root.contains(state.root.ownerDocument.activeElement)
  ) {
    state.restingCaret = null;
    hideBoundaryIndicator(state);
    return true;
  }
  const indicator = ensureBoundaryIndicator(state, state.root.ownerDocument);
  if (
    !positionDomInlinePresentationCaretIndicator(
      indicator,
      lease.part,
      lease.localOffset,
      lease.affinity,
    )
  ) {
    // Geometry can be temporarily unavailable (detached layout tick, headless
    // DOM, hidden host). That affects only paint; the read-only presentation
    // caret lease remains semantically authoritative until a real selection,
    // input/navigation transition, root change, or policy cleanup replaces it.
    hideBoundaryIndicator(state);
    return true;
  }
  state.boundaryIndicatorAnchor = null;
  return true;
}

export function onViewportGeometryChange(state: DomInlineCaretState): void {
  if (state.boundaryIndicator === null) return;
  if (
    state.restingCaret !== null &&
    !isBoundaryCaretLease(state.restingCaret)
  ) {
    evaluatePresentationCaretIndicator(state);
    return;
  }
  const anchor = state.boundaryIndicatorAnchor;
  if (anchor === null) {
    return;
  }
  positionDomInlineCaretBoundaryIndicator(
    state.boundaryIndicator,
    anchor.owner,
    anchor.action,
  );
}

/**
 * Keep a paint-only caret indicator beside a registered inline owner while
 * the authoritative Lexical selection rests on that structural point and the
 * native selection does not represent it. Engines that render the caret at
 * the point keep painting it themselves; the indicator only covers the
 * residual gap where the native caret cannot be held or drawn beside a
 * non-editable run, mirroring the Canvas surface which always paints its own
 * caret from accepted geometry. The element never enters the Lexical root,
 * holds no selection state, and is removed with the runtime.
 */
export function evaluateBoundaryCaretIndicator(
  state: DomInlineCaretState,
  editor: LexicalEditor,
  editorState: EditorState,
): void {
  if (
    state.root === null ||
    !state.root.isConnected ||
    !editor.isEditable() ||
    !state.root.contains(state.root.ownerDocument.activeElement)
  ) {
    hideBoundaryIndicator(state);
    return;
  }
  if (
    state.restingCaret !== null &&
    !isBoundaryCaretLease(state.restingCaret)
  ) {
    evaluatePresentationCaretIndicator(state, editorState);
    return;
  }
  const activeBoundary = state.restingCaret;
  let desired: Readonly<{
    readonly owner: HTMLElement;
    readonly action: "owner-before" | "owner-after";
  }> | null = null;
  if (isBoundaryCaretLease(activeBoundary)) {
    let matches = false;
    editor.read(editorState, () => {
      matches = lexicalSelectionMatchesBoundaryInRead(
        editor,
        state.policies,
        activeBoundary,
      );
    });
    const boundaryElement = editor.getElementByKey(activeBoundary.boundaryKey);
    if (
      matches &&
      boundaryElement !== null &&
      state.root.contains(boundaryElement)
    ) {
      desired = Object.freeze({
        owner: boundaryElement,
        action: activeBoundary.action,
      });
    }
  }
  desired ??= editor.read(editorState, () =>
    boundaryIndicatorTarget(editor, state.policies),
  );
  if (
    desired === null ||
    domInlineCaretNativeBoundaryMatches(desired.owner, desired.action)
  ) {
    hideBoundaryIndicator(state);
    return;
  }
  const indicator = ensureBoundaryIndicator(state, state.root.ownerDocument);
  positionDomInlineCaretBoundaryIndicator(
    indicator,
    desired.owner,
    desired.action,
  );
  state.boundaryIndicatorAnchor = desired;
}

export function onWindowSelectionChange(
  state: DomInlineCaretState,
  event: Event,
): void {
  const wholeOwnerLease =
    state.ownerSelectionLease ??
    (state.gesture?.kind === "owner-selection" ? state.gesture : null);
  if (
    wholeOwnerLease !== null &&
    state.root?.contains(wholeOwnerLease.owner) === true
  ) {
    stopDomEvent(event);
    return;
  }
  const pendingNative = state.pendingNativeBoundary;
  const lease = pendingNative?.lease ?? null;
  if (lease !== null && state.reassertingBoundary) {
    // WebKit may dispatch one selectionchange synchronously while the native
    // range is still being written. Consume that event while preserving the
    // boundary lease needed for its subsequent normalized selectionchange.
    stopDomEvent(event);
    return;
  }
  if (currentPresentationLease(state) !== null) {
    // The native range is only a visual mirror inside source-free DOM text.
    // Lexical remains anchored at the canonical owner boundary, so never let
    // the engine's selectionchange promote this DOM-only point to document
    // selection truth. A new pointerdown clears the lease before user-driven
    // native selection can begin elsewhere.
    stopDomEvent(event);
    return;
  }
  // Between mousedown and click the engine may snap its focus caret into
  // the nearest editable interior of any registered owner. That snap is not
  // a user selection: consume it so Lexical never adopts it ahead of the
  // click reconciliation that restores the frozen selection or commits the
  // resolved boundary action.
  if (
    lease === null &&
    (state.gesture !== null || state.inertClickFallback !== null) &&
    state.root !== null &&
    nativeSelectionInsideAnyRegisteredOwner(state.root)
  ) {
    stopDomEvent(event);
    return;
  }
  if (lease === null || !state.root?.contains(lease.owner)) {
    state.pendingNativeBoundary = null;
    return;
  }
  const boundaryElement = state.editor.getElementByKey(lease.boundaryKey);
  if (boundaryElement === null || !state.root.contains(boundaryElement)) {
    releaseBoundaryAuthority(state);
    return;
  }
  const nativeMatches = domInlineCaretNativeBoundaryMatches(
    boundaryElement,
    lease.action,
  );
  const lexicalMatches =
    state.reassertingBoundary ||
    state.editor.read("latest", () =>
      lexicalSelectionMatchesBoundaryInRead(
        state.editor,
        state.policies,
        lease,
      ),
    );
  if (!nativeMatches || !lexicalMatches) {
    // The engine moved its native caret off the structural point, usually
    // by normalizing it into the owner's nearest editable interior. While
    // the Lexical boundary is still authoritative and no user input has
    // intervened (pointerdown/input/composition release the lease first),
    // re-write both owners instead of surrendering the point to Lexical
    // normalization, up to a bounded budget for pathological engines.
    if (
      !nativeMatches &&
      lexicalMatches &&
      pendingNative !== null &&
      pendingNative.reassertBudget > 0 &&
      nativeSelectionInsideOwner(boundaryElement)
    ) {
      state.pendingNativeBoundary = Object.freeze({
        lease,
        reassertBudget: pendingNative.reassertBudget - 1,
      });
      stopDomEvent(event);
      whileReassertingBoundary(state, () => {
        syncDomInlineCaretNativeBoundary(boundaryElement, lease.action);
        if (
          !applyCaretAction(
            state.editor,
            state.policies,
            lease.target,
            lease.owner,
            lease.boundaryKey,
            lease.action,
          )
        ) {
          releaseBoundaryAuthority(state);
        }
      });
      return;
    }
    state.pendingNativeBoundary = null;
    return;
  }
  // `Range.setStartAfter()` queues a document selectionchange. Letting
  // Lexical observe that event normalizes an otherwise valid owner-after
  // ElementPoint back to the closest editable TextNode. Capture it at Window
  // before Lexical's document listener while the short-lived owner lease is
  // authoritative. Pointerdown/input/composition clear the lease before an
  // unrelated native selectionchange can be intercepted.
  stopDomEvent(event);
  if (state.reassertingBoundary) return;
  // Keep shielding duplicate selectionchange events emitted for the same
  // native range. Pointer/input/composition and a mismatching editor update
  // clear the lease before an unrelated selection can be intercepted.
  whileReassertingBoundary(state, () => {
    if (
      !applyCaretAction(
        state.editor,
        state.policies,
        lease.target,
        lease.owner,
        lease.boundaryKey,
        lease.action,
      )
    ) {
      releaseBoundaryAuthority(state);
    }
  });
}

export function stopDomEvent(event: Event): void {
  event.stopImmediatePropagation();
  event.stopPropagation();
}

/** Paint-only caret element; it never enters the Lexical root. */
function createDomInlineCaretBoundaryIndicator(
  ownerDocument: Document,
): HTMLElement {
  const indicator = ownerDocument.createElement("div");
  indicator.setAttribute(
    SOEDITOR_INLINE_CARET_BOUNDARY_INDICATOR_ATTRIBUTE,
    "",
  );
  indicator.setAttribute("aria-hidden", "true");
  indicator.style.position = "fixed";
  indicator.style.width = "1px";
  indicator.style.pointerEvents = "none";
  ownerDocument.body.append(indicator);
  return indicator;
}

function nativeSelectionInsideOwner(owner: HTMLElement): boolean {
  const selection = owner.ownerDocument.getSelection();
  const node = selection?.anchorNode ?? null;
  if (node === null) return false;
  let current: Node | null = node;
  while (current !== null) {
    if (current === owner) return true;
    current = current.parentNode;
  }
  return false;
}

function nativeSelectionInsideAnyRegisteredOwner(
  editorRoot: HTMLElement,
): boolean {
  const selection = editorRoot.ownerDocument.getSelection();
  const node = selection?.anchorNode ?? null;
  if (node === null) return false;
  let current: Node | null = node;
  while (current !== null && current !== editorRoot) {
    if (
      current.nodeType === 1 &&
      hasDomInlineCaretOwnerTarget(current as HTMLElement)
    ) {
      return true;
    }
    current = current.parentNode;
  }
  return false;
}

/**
 * Resolve the registered owner adjacent to a collapsed element selection, if
 * any. Must run inside an active read/update context.
 */
export function boundaryIndicatorTarget(
  editor: LexicalEditor,
  policies: ReadonlyMap<string, RegisteredDomInlineCaretPolicy>,
): Readonly<{
  owner: HTMLElement;
  action: "owner-before" | "owner-after";
}> | null {
  const selection = $getSelection();
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) return null;
  const anchor = selection.anchor;
  const focus = selection.focus;
  if (
    anchor.type !== "element" ||
    focus.type !== "element" ||
    anchor.key !== focus.key ||
    anchor.offset !== focus.offset
  ) {
    return null;
  }
  const parent = $getNodeByKey(anchor.key);
  if (!$isElementNode(parent)) return null;
  for (const [index, action] of [
    [anchor.offset, "owner-before"],
    [anchor.offset - 1, "owner-after"],
  ] as const) {
    if (index < 0 || index >= parent.getChildrenSize()) continue;
    const child = parent.getChildAtIndex(index);
    if (child === null || !child.isAttached()) continue;
    const ownerElement = editor.getElementByKey(child.getKey());
    if (ownerElement === null || !hasDomInlineCaretOwnerTarget(ownerElement))
      continue;
    const caretTarget = getDomInlineCaretOwnerTarget(ownerElement)!;
    if (!policies.has(caretTarget.policyId)) continue;
    return { owner: ownerElement, action };
  }
  return null;
}
