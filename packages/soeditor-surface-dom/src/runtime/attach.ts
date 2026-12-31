import {
  $getDOMTextNode,
  $getRoot,
  $getSelection,
  $addUpdateTag,
  $isRangeSelection,
  $setCompositionKey,
  $setSelection,
  COMMAND_PRIORITY_CRITICAL,
  COMPOSITION_START_COMMAND,
  COMPOSITION_END_COMMAND,
  COMPOSITION_START_TAG,
  COMPOSITION_END_TAG,
  INPUT_COMMAND,
  SKIP_DOM_SELECTION_TAG,
  SKIP_SCROLL_INTO_VIEW_TAG,
  getActiveElement,
  getDOMSelectionPoints,
  isSelectionWithinEditor,
  type EditorState,
  type LexicalEditor,
} from "lexical";

import {
  createManagedSurfaceFailure,
  createSurfaceLifecycle,
  ManagedSurfaceFailure,
  managedSurfaceDiagnostic,
  observeSurfaceOwnershipChain,
  type SurfaceCompositionPublisher,
  type SurfaceCompositionRange,
} from "@soeditor/core/surface";
import type { DomSurface } from "../types.js";
import { attachDomInlineAtomicBoundaryCaret } from "./inline-atomic-boundary-caret.js";
import { attachDomTransientSelectionOverlay } from "./transient-selection-overlay.js";
import { attachDomCaretDebug } from "./caret-debug.js";
import {
  attachDomLineHeightGrid,
  DOM_LINE_HEIGHT_GRID_ATTRIBUTE,
} from "./line-height-grid.js";
import {
  captureDomControlledComposition,
  rejectInvalidDomControlledComposition,
  isDomControlledCompositionCurrent,
  domControlledCompositionSourceChanged,
  DOM_CONTROLLED_COMPOSITION_UPDATE_TAG,
  type DomControlledCompositionReceipt,
} from "./controlled-composition.js";
import { getDomInlineCaretPolicies } from "./inline-caret-runtime.js";
import { canComposeDomInlineSelection } from "./inline-caret-access.js";

interface RootSnapshot {
  readonly attributes: ReadonlyMap<string, string | null>;
  readonly styles: ReadonlyMap<
    string,
    { readonly value: string; readonly priority: string }
  >;
}

type DomCompositionLifecycle =
  | { readonly status: "idle" }
  | {
      readonly status: "active";
      readonly range: SurfaceCompositionRange | null;
      readonly controlledSource: DomControlledCompositionReceipt | null;
    }
  | { readonly status: "revoked" };

interface DomCompositionCurrentnessReceipt {
  readonly editorState: EditorState;
  readonly range: SurfaceCompositionRange | null;
}

const DOM_COMPOSITION_IDLE: DomCompositionLifecycle = Object.freeze({
  status: "idle",
});
const DOM_COMPOSITION_REVOKED: DomCompositionLifecycle = Object.freeze({
  status: "revoked",
});

const OWNED_ATTRIBUTES = Object.freeze([
  DOM_LINE_HEIGHT_GRID_ATTRIBUTE,
  "aria-multiline",
  "aria-readonly",
  "class",
  "contenteditable",
  "data-lexical-editor",
  "role",
  "tabindex",
]);

const LEXICAL_ROOT_STYLES = Object.freeze([
  "user-select",
  "white-space",
  "word-break",
]);

/**
 * Inherited text-shaping declarations that keep browser line breaking on the
 * same glyph advances as SkParagraph, which never compresses adjacent
 * fullwidth punctuation or inserts CJK/Latin autospace. Engines without these
 * properties ignore them and already shape that way.
 */
const SURFACE_TEXT_SHAPING_ROOT_STYLES = Object.freeze([
  ["text-spacing-trim", "space-all"],
  ["text-autospace", "no-autospace"],
] as const);

const SNAPSHOT_ROOT_STYLES = Object.freeze([
  ...LEXICAL_ROOT_STYLES,
  ...SURFACE_TEXT_SHAPING_ROOT_STYLES.map(([name]) => name),
]);

/**
 * Attach Lexical's native contenteditable renderer as a managed Surface.
 * Lexical remains the only document, selection, command, and DOM reconciler;
 * Core owns root validation, lifecycle, accessibility defaults, the
 * product-neutral transient presentation of otherwise invisible empty-block
 * separators, native-caret fallback at a sole inline atom's structural
 * boundaries, and deterministic cleanup.
 */
export function attachDomSurface(
  editor: LexicalEditor,
  root: HTMLElement,
  composition: SurfaceCompositionPublisher,
  reportTerminalFailure: (error: unknown) => void,
): DomSurface {
  if (root === null || typeof root !== "object") {
    throw new TypeError("DOM root must be an HTMLElement");
  }
  const doc = root.ownerDocument;
  const ownerWindow = doc.defaultView;
  if (ownerWindow === null || !(root instanceof ownerWindow.HTMLElement)) {
    throw new TypeError("DOM root must be an HTMLElement");
  }
  if (!root.isConnected) {
    throw new Error("DOM root must be connected to the document");
  }
  if (root.childNodes.length > 0) {
    throw new Error("DOM root must be empty");
  }
  if (editor.getRootElement() !== null) {
    throw new Error("Lexical editor already has a root element");
  }

  const lifecycle = createSurfaceLifecycle({
    onFailure: reportTerminalFailure,
  });
  const snapshot = captureRootSnapshot(root);
  let ownsRoot = false;
  let transitioningRoot = false;
  let unregisterRoot: (() => void) | null = null;
  let unregisterEditable: (() => void) | null = null;
  let ownershipObserver: MutationObserver | null = null;
  let compositionSession: DomCompositionLifecycle = DOM_COMPOSITION_IDLE;

  const clearPublishedComposition = (
    nextLifecycle: DomCompositionLifecycle = DOM_COMPOSITION_IDLE,
  ): void => {
    compositionSession = nextLifecycle;
    composition.publish(null);
  };

  const clearLexicalCompositionWithoutCommit = (): void => {
    if (!editor.isComposing()) {
      return;
    }
    // Lexical owns native DOM reconciliation and its composition key. Clear
    // that key through Lexical's update API, preserving whatever native text
    // Lexical has already reconciled into EditorState. Do not synthesize a
    // compositionend event: that would actively read and commit an unresolved
    // native DOM preedit. Skipping DOM selection also prevents this boundary
    // update from stealing focus back into the root.
    editor.update(() => $setCompositionKey(null), {
      discrete: true,
      tag: SKIP_DOM_SELECTION_TAG,
    });
  };

  const revokePublishedComposition = (): void => {
    const shouldRevoke =
      compositionSession.status === "active" ||
      compositionSession.status === "revoked" ||
      editor.isComposing();
    clearPublishedComposition(
      shouldRevoke ? DOM_COMPOSITION_REVOKED : DOM_COMPOSITION_IDLE,
    );
  };

  const cancelDomComposition = (): void => {
    revokePublishedComposition();
    clearLexicalCompositionWithoutCommit();
  };

  const onCompositionStart = (event: CompositionEvent): void => {
    const policies = getDomInlineCaretPolicies(editor);
    if (
      policies !== undefined &&
      !canComposeDomInlineSelection(editor, policies)
    ) {
      clearPublishedComposition(DOM_COMPOSITION_REVOKED);
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    if (compositionSession.status === "revoked" && editor.isComposing()) {
      // A new native start supersedes a previously revoked session whose
      // Lexical cleanup may have been deferred by an editable listener.
      clearLexicalCompositionWithoutCommit();
    }
    const receipt = captureDomCompositionCurrentnessReceipt(editor);
    const session: DomCompositionLifecycle = Object.freeze({
      status: "active",
      range: receipt.range,
      controlledSource: captureDomControlledComposition(
        editor,
        receipt.editorState,
      ),
    });
    compositionSession = session;
    composition.publish({
      preedit: typeof event.data === "string" ? event.data : "",
      range: session.range,
    });
    if (!isDomCompositionAuthorityCurrent(session, receipt)) {
      // The editor-lifetime observer is synchronous by contract. If it moved
      // focus, disabled editing, disposed the Surface, or committed a different
      // EditorState/selection while handling the snapshot, this native event no
      // longer owns composition authority. Revoke the public receipt before
      // blocking Lexical's bubble listener so no stale composing state survives.
      revokePublishedComposition();
      event.stopImmediatePropagation();
    }
  };
  const onCompositionUpdate = (event: CompositionEvent): void => {
    const session = compositionSession;
    if (session.status !== "active") {
      // A focus/editability/ownership boundary revoked the previous native
      // session. Ignore delayed or orphaned updates until a new start receipt.
      return;
    }
    // Lexical may have legitimately materialized the native composition host,
    // composition key, and selection while the preceding compositionstart
    // continued through its root listener. Freeze currentness immediately
    // before this publication rather than comparing updates with the start
    // receipt. Only observer-side changes made during this synchronous publish
    // invalidate the native continuation.
    const receipt = captureDomCompositionCurrentnessReceipt(editor);
    composition.publish({
      preedit: typeof event.data === "string" ? event.data : "",
      range: session.range,
    });
    if (!isDomCompositionAuthorityCurrent(session, receipt)) {
      cancelDomComposition();
      event.stopImmediatePropagation();
    }
  };
  const onCompositionEnd = (event: CompositionEvent): void => {
    const session = compositionSession;
    const wasRevoked = compositionSession.status === "revoked";
    const rejected =
      session.status === "active" &&
      session.controlledSource !== null &&
      rejectInvalidDomControlledComposition(
        editor,
        session.controlledSource,
        event.data,
      );
    // A normally active native event continues to Lexical, which alone commits
    // the completed preedit. Core only retires the cross-Surface snapshot.
    clearPublishedComposition(
      wasRevoked || rejected ? DOM_COMPOSITION_REVOKED : DOM_COMPOSITION_IDLE,
    );
    if (wasRevoked || rejected) {
      // A late end from a fail-closed native session must not reach Lexical's
      // composition-end handler, which would read unresolved DOM preedit.
      event.stopImmediatePropagation();
      if (wasRevoked) restoreRevokedCompositionText(editor);
    }
  };
  const onCompositionInput = (event: InputEvent): void => {
    const session = compositionSession;
    const compositionInput =
      event.isComposing ||
      event.inputType === "insertCompositionText" ||
      event.inputType === "insertFromComposition" ||
      event.inputType === "deleteCompositionText";
    if (session.status === "revoked" && compositionInput) {
      event.stopImmediatePropagation();
      restoreRevokedCompositionText(editor);
      return;
    }
    if (
      session.status === "active" &&
      session.controlledSource !== null &&
      !isDomControlledCompositionCurrent(editor, session.controlledSource)
    ) {
      cancelDomComposition();
      event.stopImmediatePropagation();
    }
  };
  const onRootBlur = (event: FocusEvent): void => {
    if (event.target === root) {
      cancelDomComposition();
    }
  };
  const onRootFocusOut = (event: FocusEvent): void => {
    if (!isComposedDescendant(root, event.relatedTarget, ownerWindow)) {
      cancelDomComposition();
    }
  };
  const onWindowBlur = (): void => cancelDomComposition();

  const isDomCompositionAuthorityCurrent = (
    session: DomCompositionLifecycle,
    receipt: DomCompositionCurrentnessReceipt,
  ): boolean =>
    session.status === "active" &&
    compositionSession === session &&
    lifecycle.canInteract() &&
    ownsRoot &&
    root.isConnected &&
    editor.getRootElement() === root &&
    editor.isEditable() &&
    isDomCompositionCurrentnessReceiptCurrent(editor, receipt);

  const setAccessibilityState = (editable: boolean): void => {
    root.setAttribute("contenteditable", editable ? "true" : "false");
    root.setAttribute("aria-readonly", editable ? "false" : "true");
    if (!root.hasAttribute("role")) {
      root.setAttribute("role", "textbox");
    }
    if (!root.hasAttribute("aria-multiline")) {
      root.setAttribute("aria-multiline", "true");
    }
    if (!root.hasAttribute("tabindex")) {
      root.setAttribute("tabindex", "0");
    }
  };

  const hasRootOwnership = (): boolean =>
    root.ownerDocument === doc &&
    root.isConnected &&
    editor.getRootElement() === root;

  const failIfOwnershipWasLost = (): boolean => {
    if (!ownsRoot || transitioningRoot || hasRootOwnership()) {
      return false;
    }
    lifecycle.fail(
      createManagedSurfaceFailure({
        diagnosticCode: "SURFACE_OWNERSHIP_LOST",
        stage: "ownership",
        safeMessage: "DOM surface lost ownership of its connected Lexical root",
        cause: new Error(
          "DOM surface lost ownership of its connected Lexical root",
        ),
      }),
    );
    return true;
  };

  const assertOwnedAndUsable = (): void => {
    lifecycle.assertUsable();
    if (failIfOwnershipWasLost()) {
      lifecycle.assertUsable();
    }
  };

  // Keep cleanup stages independent so one hostile/unexpected unregister
  // failure cannot skip root detachment or the consumer snapshot restore.
  lifecycle.addCleanup(() => restoreRootSnapshot(root, snapshot));
  lifecycle.addCleanup(() => composition.dispose());
  lifecycle.addCleanup(() => {
    root.removeEventListener("compositionstart", onCompositionStart, true);
    root.removeEventListener("compositionupdate", onCompositionUpdate, true);
    root.removeEventListener("compositionend", onCompositionEnd, true);
    root.removeEventListener("input", onCompositionInput, true);
    root.removeEventListener("blur", onRootBlur, true);
    root.removeEventListener("focusout", onRootFocusOut, true);
    ownerWindow.removeEventListener("blur", onWindowBlur);
  });
  lifecycle.addCleanup(() => {
    if (ownsRoot && editor.getRootElement() === root) {
      transitioningRoot = true;
      try {
        editor.setRootElement(null);
      } finally {
        transitioningRoot = false;
        ownsRoot = false;
      }
    } else {
      ownsRoot = false;
    }
  });
  // Revoke the editor-lifetime activity snapshot and Lexical's native
  // composition receipt before root detachment resets DOM ownership.
  lifecycle.addCleanup(cancelDomComposition);
  lifecycle.addCleanup(() => {
    const observer = ownershipObserver;
    ownershipObserver = null;
    observer?.disconnect();
  });
  lifecycle.addCleanup(() => {
    const unregister = unregisterEditable;
    unregisterEditable = null;
    unregister?.();
  });
  lifecycle.addCleanup(() => {
    const unregister = unregisterRoot;
    unregisterRoot = null;
    unregister?.();
  });

  try {
    const markNativeCompositionInput = (): boolean => {
      if (compositionSession.status === "active")
        $addUpdateTag(DOM_CONTROLLED_COMPOSITION_UPDATE_TAG);
      return false;
    };
    lifecycle.addCleanup(
      editor.registerCommand(
        COMPOSITION_START_COMMAND,
        markNativeCompositionInput,
        COMMAND_PRIORITY_CRITICAL,
      ),
    );
    lifecycle.addCleanup(
      editor.registerCommand(
        INPUT_COMMAND,
        markNativeCompositionInput,
        COMMAND_PRIORITY_CRITICAL,
      ),
    );
    lifecycle.addCleanup(
      editor.registerCommand(
        COMPOSITION_END_COMMAND,
        (event) => {
          const session = compositionSession;
          if (session.status === "revoked") return true;
          if (session.status !== "active" || session.controlledSource === null)
            return false;
          const rejected = rejectInvalidDomControlledComposition(
            editor,
            session.controlledSource,
            event.data,
          );
          clearPublishedComposition(
            rejected ? DOM_COMPOSITION_REVOKED : DOM_COMPOSITION_IDLE,
          );
          return rejected;
        },
        COMMAND_PRIORITY_CRITICAL,
      ),
    );
    lifecycle.addCleanup(
      editor.registerUpdateListener(
        ({ editorState, prevEditorState, tags }) => {
          const session = compositionSession;
          if (
            session.status !== "active" ||
            session.controlledSource === null ||
            tags.has(DOM_CONTROLLED_COMPOSITION_UPDATE_TAG) ||
            tags.has(COMPOSITION_START_TAG) ||
            tags.has(COMPOSITION_END_TAG)
          )
            return;
          if (
            domControlledCompositionSourceChanged(
              prevEditorState,
              editorState,
              session.controlledSource,
            ) ||
            !isDomControlledCompositionCurrent(editor, session.controlledSource)
          )
            cancelDomComposition();
        },
      ),
    );
    setAccessibilityState(editor.isEditable());
    unregisterEditable = editor.registerEditableListener((editable) => {
      if (ownsRoot && editor.getRootElement() === root) {
        if (!editable) {
          revokePublishedComposition();
          // Lexical intentionally invokes editable listeners while it is in
          // update-enqueuing mode. An editor.update issued here is queued with
          // no enclosing commit, so retire the public receipt synchronously
          // and clear Lexical's key immediately after the listener returns.
          ownerWindow.queueMicrotask(() => {
            if (
              compositionSession.status === "revoked" &&
              lifecycle.canInteract() &&
              ownsRoot &&
              editor.getRootElement() === root
            ) {
              clearLexicalCompositionWithoutCommit();
            }
          });
        }
        setAccessibilityState(editable);
      }
    });
    unregisterRoot = editor.registerRootListener((nextRoot) => {
      if (
        ownsRoot &&
        !transitioningRoot &&
        nextRoot !== root &&
        lifecycle.getState() !== "failed" &&
        lifecycle.getState() !== "disposed"
      ) {
        lifecycle.fail(
          createManagedSurfaceFailure({
            diagnosticCode: "SURFACE_OWNERSHIP_LOST",
            stage: "ownership",
            safeMessage: "DOM surface lost ownership of its Lexical root",
            cause: new Error("DOM surface lost ownership of its Lexical root"),
          }),
        );
      }
    });

    transitioningRoot = true;
    ownsRoot = true;
    try {
      editor.setRootElement(root);
    } finally {
      transitioningRoot = false;
    }
    for (const [name, value] of SURFACE_TEXT_SHAPING_ROOT_STYLES) {
      root.style.setProperty(name, value);
    }
    root.setAttribute(DOM_LINE_HEIGHT_GRID_ATTRIBUTE, "");
    lifecycle.addCleanup(attachDomLineHeightGrid(root));
    const transientSelectionOverlay = attachDomTransientSelectionOverlay(
      editor,
      root,
    );
    lifecycle.addCleanup(() => transientSelectionOverlay.dispose());
    const inlineAtomicBoundaryCaret = attachDomInlineAtomicBoundaryCaret(
      editor,
      root,
    );
    lifecycle.addCleanup(() => inlineAtomicBoundaryCaret.dispose());
    const caretDebug = attachDomCaretDebug(editor, root);
    lifecycle.addCleanup(() => caretDebug.dispose());
    root.addEventListener("compositionstart", onCompositionStart, true);
    root.addEventListener("compositionupdate", onCompositionUpdate, true);
    root.addEventListener("compositionend", onCompositionEnd, true);
    root.addEventListener("input", onCompositionInput, true);
    root.addEventListener("blur", onRootBlur, true);
    root.addEventListener("focusout", onRootFocusOut, true);
    ownerWindow.addEventListener("blur", onWindowBlur);

    const MutationObserverConstructor =
      ownerWindow.MutationObserver ?? MutationObserver;
    ownershipObserver = new MutationObserverConstructor((records) => {
      if (ownershipObserver !== null && ownershipChanged(records))
        failIfOwnershipWasLost();
    });
    const ownershipChanged = observeSurfaceOwnershipChain(
      ownershipObserver,
      root,
    );

    if (!hasRootOwnership()) {
      throw new Error("DOM surface could not retain its Lexical root");
    }
    lifecycle.markReady();

    return {
      kind: "dom",
      ready: lifecycle.ready,
      closed: lifecycle.closed,

      focus(): void {
        assertOwnedAndUsable();
        root.focus({ preventScroll: true });
        editor.focus();
      },

      blur(): void {
        assertOwnedAndUsable();
        cancelDomComposition();
        editor.blur();
      },

      getDiagnostics() {
        if (lifecycle.getState() === "disposed") {
          lifecycle.assertUsable();
        }
        if (lifecycle.getState() !== "failed") {
          failIfOwnershipWasLost();
        }
        const failure = lifecycle.getFailure();
        return failure === null
          ? Object.freeze([])
          : Object.freeze([
              managedSurfaceDiagnostic(lifecycle.getPrimaryFailure()),
            ]);
      },

      dispose(): void {
        lifecycle.dispose();
      },
    };
  } catch (error) {
    void lifecycle.ready.catch(() => {});
    lifecycle.fail(
      error instanceof ManagedSurfaceFailure
        ? error
        : createManagedSurfaceFailure({
            diagnosticCode: "SURFACE_ATTACH_FAILED",
            stage: "attach",
            safeMessage: "DOM surface attachment failed",
            cause: error,
          }),
    );
    throw error;
  }
}

function isComposedDescendant(
  root: HTMLElement,
  candidate: EventTarget | null,
  ownerWindow: Window,
): boolean {
  const NodeConstructor = ownerWindow.document.defaultView?.Node;
  const ShadowRootConstructor = ownerWindow.document.defaultView?.ShadowRoot;
  if (
    NodeConstructor === undefined ||
    ShadowRootConstructor === undefined ||
    !(candidate instanceof NodeConstructor)
  ) {
    return false;
  }
  let current: Node = candidate;
  while (true) {
    if (current === root || root.contains(current)) {
      return true;
    }
    const scope = current.getRootNode();
    if (!(scope instanceof ShadowRootConstructor)) {
      return false;
    }
    current = scope.host;
  }
}

function captureDomCompositionCurrentnessReceipt(
  editor: LexicalEditor,
): DomCompositionCurrentnessReceipt {
  const editorState = editor.getEditorState();
  return Object.freeze({
    editorState,
    range: readDomCompositionRange(editorState),
  });
}

function isDomCompositionCurrentnessReceiptCurrent(
  editor: LexicalEditor,
  receipt: DomCompositionCurrentnessReceipt,
): boolean {
  const editorState = editor.getEditorState();
  return (
    editorState === receipt.editorState &&
    equalDomCompositionRanges(
      readDomCompositionRange(editorState),
      receipt.range,
    )
  );
}

function readDomCompositionRange(
  editorState: EditorState,
): SurfaceCompositionRange | null {
  return editorState.read(() => {
    const selection = $getSelection();
    if (!$isRangeSelection(selection)) {
      return null;
    }
    return Object.freeze({
      anchor: Object.freeze({
        key: selection.anchor.key,
        offset: selection.anchor.offset,
        type: selection.anchor.type,
      }),
      focus: Object.freeze({
        key: selection.focus.key,
        offset: selection.focus.offset,
        type: selection.focus.type,
      }),
    });
  });
}

function equalDomCompositionRanges(
  left: SurfaceCompositionRange | null,
  right: SurfaceCompositionRange | null,
): boolean {
  return (
    left === right ||
    (left !== null &&
      right !== null &&
      equalDomCompositionPoints(left.anchor, right.anchor) &&
      equalDomCompositionPoints(left.focus, right.focus))
  );
}

function equalDomCompositionPoints(
  left: SurfaceCompositionRange["anchor"],
  right: SurfaceCompositionRange["anchor"],
): boolean {
  return (
    left.key === right.key &&
    left.offset === right.offset &&
    left.type === right.type
  );
}

function captureRootSnapshot(root: HTMLElement): RootSnapshot {
  return {
    attributes: new Map(
      OWNED_ATTRIBUTES.map((name) => [name, root.getAttribute(name)]),
    ),
    styles: new Map(
      SNAPSHOT_ROOT_STYLES.map((name) => [
        name,
        {
          value: root.style.getPropertyValue(name),
          priority: root.style.getPropertyPriority(name),
        },
      ]),
    ),
  };
}

function restoreRootSnapshot(root: HTMLElement, snapshot: RootSnapshot): void {
  for (const [name, value] of snapshot.attributes) {
    if (value === null) {
      root.removeAttribute(name);
    } else {
      root.setAttribute(name, value);
    }
  }
  for (const [name, style] of snapshot.styles) {
    if (style.value.length === 0) {
      root.style.removeProperty(name);
    } else {
      root.style.setProperty(name, style.value, style.priority);
    }
  }
}

/**
 * Revert non-cancelable preedit before Lexical's observer can adopt it.
 * The live DOM corresponds to the last committed state. Repair only its text
 * slots, leaving wrappers, structural reconciliation and pending edits to Lexical.
 */
function restoreRevokedCompositionText(editor: LexicalEditor): void {
  const root = editor.getRootElement();
  if (root === null) return;
  editor.read("latest", () => {
    for (const node of $getRoot().getAllTextNodes()) {
      const element = editor.getElementByKey(node.getKey());
      if (element === null) continue;
      const text = $getDOMTextNode(node, element);
      const expected = node.getTextContent();
      if (text !== null && text.nodeValue !== expected)
        text.nodeValue = expected;
    }
  });

  // Replacing native text also moves its DOM range. Discard only a stale
  // range retained in this editor after focus has already left.
  let syncSelection = false;
  const native = root.ownerDocument.getSelection();
  if (native?.rangeCount === 1) {
    const { anchorNode, focusNode } = getDOMSelectionPoints(native, root);
    if (isSelectionWithinEditor(editor, anchorNode, focusNode)) {
      if (root.contains(getActiveElement(root))) syncSelection = true;
      else native.removeRange(native.getRangeAt(0));
    }
  }
  // Even an identical string can replace the DOM Text and move its range.
  // Keep any pending host edit and let Lexical consume child replacements
  // in this commit, before a later observer callback can steal focus.
  const selection = editor.read(
    "pending",
    () => $getSelection()?.clone() ?? null,
  );
  editor.update(() => $setSelection(selection), {
    discrete: true,
    tag: syncSelection ? SKIP_SCROLL_INTO_VIEW_TAG : SKIP_DOM_SELECTION_TAG,
  });
}
