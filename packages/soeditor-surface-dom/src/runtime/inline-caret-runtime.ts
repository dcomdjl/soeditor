import {
  COMMAND_PRIORITY_BEFORE_CRITICAL,
  COMMAND_PRIORITY_BEFORE_EDITOR,
  COMPOSITION_START_COMMAND,
  CLICK_COMMAND,
  DELETE_CHARACTER_COMMAND,
  DELETE_WORD_COMMAND,
  DELETE_LINE_COMMAND,
  KEY_ARROW_LEFT_COMMAND,
  KEY_ARROW_RIGHT_COMMAND,
  KEY_DOWN_COMMAND,
  SELECTION_CHANGE_COMMAND,
  type LexicalEditor,
} from "lexical";
import { INLINE_CARET_BOUNDARY_UPDATE_TAG } from "@soeditor/core/surface";
import {
  snapshotDomInlineCaretPolicy,
  type RegisteredDomInlineCaretPolicy,
} from "./inline-caret-access.js";
import {
  getDomInlineCaretOwnerTarget,
  type DomInlineCaretPolicy,
} from "./inline-caret-protocol.js";
import { syncDomInlineCaretNativeBoundary } from "./inline-caret-selection.js";
import { recordDomPointerCoordinates } from "./inline-caret-hit.js";
import {
  clearGesture,
  releaseBoundaryAuthority,
  clearCaretLeases,
  clearAll,
  BOUNDARY_REASSERT_BUDGET,
  isBoundaryCaretLease,
  runDomInlineCaretPolicyCleanupCallbacks,
  throwDomInlineCaretPolicyCleanupErrors,
  ownerBoundaryAvailable,
  lexicalSelectionMatchesBoundaryInRead,
  createDomInlineCaretState,
} from "./inline-caret-lease-state.js";
import {
  onMouseDown,
  onClick,
  onDragStart,
  onDocumentClickCapture,
  onDocumentClick,
  onDocumentPointerDown,
  onDocumentMouseDown,
} from "./inline-caret-pointer.js";
import {
  onOwnerArrowCommand,
  onKeyDown,
  $handleDomContentLineBoundaryKey,
} from "./inline-caret-keyboard.js";
import {
  onBeforeInput,
  onCompositionStart,
  onCompositionEnd,
  onPaste,
  onCut,
  $handleDomInlineOwnerDeletion,
  $normalizeEmptyDomContentSelection,
} from "./inline-caret-input.js";
import {
  clearOwnerSelectionPresentation,
  installOwnerSelectionStyle,
  syncOwnerSelectionPresentation,
  onViewportGeometryChange,
  evaluateBoundaryCaretIndicator,
  onWindowSelectionChange,
  boundaryIndicatorTarget,
} from "./inline-caret-native-sync.js";
import { nodeSelectionIsExactly } from "./inline-owner-navigation.js";

type DomRuntimeListener = readonly [
  target: EventTarget | null,
  type: string,
  listener: (event: never) => void,
  capture: boolean,
];

interface DomInlineCaretPolicyRuntime {
  readonly policies: Map<string, RegisteredDomInlineCaretPolicy>;
  clearPolicy(policyId: string): void;
  dispose(): void;
}

const policyRuntimes = new WeakMap<
  LexicalEditor,
  DomInlineCaretPolicyRuntime
>();

/**
 * Register one product policy with the editor-owned inline caret runtime.
 *
 * Products decorate their active inline owners' parts with the Surface caret
 * protocol attributes, register the owner identity through
 * `setDomInlineCaretOwnerTarget`, and supply a live owner-access resolver.
 * Owner access separates identity/activity from source editability: readonly
 * owner content remains selectable while its outer structural boundaries
 * continue to belong to editable surrounding flow.
 * `mousedown` freezes the pre-gesture selection. The following `click`
 * commits at most one logical action; source-free decoration interiors
 * restore that frozen selection instead of accepting browser-specific
 * normalization. A short owner-boundary lease keeps subsequent text input at
 * the structural sibling point because browsers cannot retain that native
 * caret consistently beside `contenteditable=false` inline decoration.
 *
 * Hit windows mirror the Canvas hit-test seams: the first glyph's outer half
 * resolves the part's `start` action, the last glyph's inner half its `end`
 * action, and every other proven grapheme stop resolves the declared
 * `interior` action (default preserve). A source-free decoration whose click
 * cannot be resolved is still preserved and never falls through to the
 * browser's native caret placement, which would snap the caret into the
 * nearest editable content.
 *
 * The first policy creates the editor's single runtime. Later products join
 * the same policy registry instead of installing another listener graph. The
 * last registration cleanup releases the runtime. Policy ids are unique per
 * editor, and every owner target is routed only to the exact registered id it
 * carries in the DOM Surface-owned WeakMap.
 *
 * A press that resolves to no caret part but lands in the blank remainder of
 * a block whose only child is a registered inline owner (or in a gap inside
 * that owner) commits the owner boundary point through the same press->click
 * pipeline, because engines cannot derive a native caret candidate there.
 * While a press gesture or owner-boundary lease is live, engine
 * selectionchange events that merely snap the native caret into a registered
 * owner's editable interior are consumed and re-asserted (bounded) instead of
 * letting Lexical normalize the structural point into the nearest TextNode.
 * When the native caret cannot represent the resting structural point at all,
 * a paint-only boundary caret indicator beside the owner mirrors the Canvas
 * surface's own caret painting; it holds no selection and never enters the
 * Lexical root.
 *
 * Native text input is a handoff, not a second input engine. At a live
 * owner-before/owner-after lease the runtime synchronizes native + Lexical
 * selection once. Plain `insertText` / `insertReplacementText` may then use
 * Lexical's standard CONTROLLED_TEXT_INSERTION_COMMAND bridge so incomplete
 * beforeinput hosts keep the established validation path. `compositionstart`
 * is different: while the structural point is still authoritative the
 * runtime primes Lexical's own COMPOSITION_START_COMMAND, then releases the
 * lease; a one-event BEFORE_CRITICAL guard suppresses only Lexical's duplicate
 * command dispatch from the continuing native event. Lexical therefore still
 * owns the composition host/start character, composition key and browser-
 * specific lifecycle. Source-free presentation stops and source-backed
 * readonly owner content remain mutation-inert.
 *
 * This runtime does not recognize any product node type and never persists a
 * second selection; every committed action is written back to Lexical.
 */
export function registerDomInlineCaretPolicy(
  editor: LexicalEditor,
  policy: DomInlineCaretPolicy,
): () => void {
  const registeredPolicy = snapshotDomInlineCaretPolicy(policy);
  let runtime = policyRuntimes.get(editor);
  if (runtime?.policies.has(registeredPolicy.id) === true) {
    throw new Error(
      `Dom inline caret policy id is already registered: ${registeredPolicy.id}`,
    );
  }
  if (runtime === undefined) {
    runtime = createDomInlineCaretPolicyRuntime(editor);
    policyRuntimes.set(editor, runtime);
  }
  runtime.policies.set(registeredPolicy.id, registeredPolicy);

  let registered = true;
  return (): void => {
    if (!registered) return;
    registered = false;
    const current = policyRuntimes.get(editor);
    if (
      current !== runtime ||
      current.policies.get(registeredPolicy.id) !== registeredPolicy
    ) {
      return;
    }
    current.policies.delete(registeredPolicy.id);
    const releases: Array<() => void> = [
      () => current.clearPolicy(registeredPolicy.id),
    ];
    const releasesRuntime = current.policies.size === 0;
    if (releasesRuntime) {
      // Revoke discoverability before cleanup begins. A throwing DOM listener or
      // Lexical unregister callback must not leave a disposed runtime available
      // for a replacement policy registration.
      policyRuntimes.delete(editor);
      releases.push(() => current.dispose());
    }
    throwDomInlineCaretPolicyCleanupErrors(
      runDomInlineCaretPolicyCleanupCallbacks(releases),
      releasesRuntime
        ? "DOM inline caret policy and runtime cleanup failed"
        : "DOM inline caret policy cleanup failed",
    );
  };
}

/** Internal read-only registration view for the DOM Surface composition owner. */
export function getDomInlineCaretPolicies(
  editor: LexicalEditor,
): ReadonlyMap<string, RegisteredDomInlineCaretPolicy> | undefined {
  return policyRuntimes.get(editor)?.policies;
}

export function createDomInlineCaretPolicyRuntime(
  editor: LexicalEditor,
): DomInlineCaretPolicyRuntime {
  const state = createDomInlineCaretState(editor);
  // Stable listener identities: registration and cleanup share these bound handlers.
  const bound = {
    clearAll: (): void => clearAll(state),
    clearOwnerSelectionPresentation: (): void =>
      clearOwnerSelectionPresentation(state),
    onOwnerArrowCommand: (event: KeyboardEvent): boolean =>
      onOwnerArrowCommand(state, event),
    onMouseDown: (event: MouseEvent): void => onMouseDown(state, event),
    onClick: (event: MouseEvent): void => onClick(state, event),
    onDragStart: (): void => onDragStart(state),
    clearGesture: (): void => clearGesture(state),
    onBeforeInput: (event: InputEvent): void => onBeforeInput(state, event),
    onKeyDown: (event: KeyboardEvent): void => onKeyDown(state, event),
    onCompositionStart: (event: CompositionEvent): void =>
      onCompositionStart(state, event),
    onCompositionEnd: (event: CompositionEvent): void =>
      onCompositionEnd(state, event),
    onPaste: (event: ClipboardEvent): void => onPaste(state, event),
    onCut: (event: ClipboardEvent): void => onCut(state, event),
    onDocumentClick: (event: MouseEvent): void => onDocumentClick(state, event),
    onDocumentClickCapture: (event: MouseEvent): void =>
      onDocumentClickCapture(state, event),
    onDocumentPointerDown: (): void => onDocumentPointerDown(state),
    onDocumentMouseDown: (event: MouseEvent): void =>
      onDocumentMouseDown(state, event),
    onViewportGeometryChange: (): void => onViewportGeometryChange(state),
    onWindowSelectionChange: (event: Event): void =>
      onWindowSelectionChange(state, event),
  };
  const onFocusOut = (event: FocusEvent): void => {
    const next = event.relatedTarget;
    const ownerNode = state.root?.ownerDocument.defaultView?.Node;
    if (
      ownerNode === undefined ||
      !(next instanceof ownerNode) ||
      state.root === null ||
      !state.root.contains(next)
    ) {
      clearAll(state);
    }
  };
  const onWindowBlur = (): void => clearAll(state);
  const onVisibilityChange = (): void => {
    if (state.root?.ownerDocument.visibilityState === "hidden") clearAll(state);
  };
  let unregisterRoot = (): void => {};
  let unregisterSelectionLease = (): void => {};
  let unregisterCompositionPrimeGuard = (): void => {};
  let unregisterArrowLeft = (): void => {};
  let unregisterArrowRight = (): void => {};
  const unregisterControlledDeletions: Array<() => void> = [];
  let unregisterEmptyContentSelection = (): void => {};
  let unregisterEmptyContentKeySelection = (): void => {};
  let unregisterOwnerClick = (): void => {};
  let unregisterLineBoundary = (): void => {};
  const releaseRuntimeResources = (): readonly unknown[] => {
    const mountedRoot = state.root;
    const selectionStyle = state.ownerSelectionStyle;
    // Revoke runtime-visible state before invoking any foreign Lexical or DOM
    // cleanup. Every callback below is then best-effort and cannot leave the
    // runtime looking active merely because an earlier release threw.
    state.root = null;
    state.ownerSelectionStyle = null;
    state.policies.clear();
    return runDomInlineCaretPolicyCleanupCallbacks([
      () => removeListeners(mountedRoot),
      unregisterCompositionPrimeGuard,
      unregisterArrowLeft,
      unregisterArrowRight,
      ...unregisterControlledDeletions,
      unregisterEmptyContentSelection,
      unregisterEmptyContentKeySelection,
      unregisterOwnerClick,
      unregisterLineBoundary,
      unregisterSelectionLease,
      unregisterRoot,
      bound.clearAll,
      bound.clearOwnerSelectionPresentation,
      () => selectionStyle?.remove(),
    ]);
  };
  try {
    for (const [command, granularity] of [
      [DELETE_CHARACTER_COMMAND, "character"],
      [DELETE_WORD_COMMAND, "word"],
      [DELETE_LINE_COMMAND, "lineboundary"],
    ] as const) {
      unregisterControlledDeletions.push(
        editor.registerCommand(
          command,
          (backward) =>
            state.root !== null &&
            $handleDomInlineOwnerDeletion(
              editor,
              state.policies,
              backward,
              granularity,
            ),
          COMMAND_PRIORITY_BEFORE_EDITOR,
        ),
      );
    }
    unregisterLineBoundary = editor.registerCommand(
      KEY_DOWN_COMMAND,
      (event) =>
        state.root !== null &&
        $handleDomContentLineBoundaryKey(editor, state.policies, event),
      COMMAND_PRIORITY_BEFORE_EDITOR,
    );
    unregisterOwnerClick = editor.registerCommand(
      CLICK_COMMAND,
      (event) => {
        if (!state.committedOwnerClicks.has(event)) return false;
        state.committedOwnerClicks.delete(event);
        // The same captured click already committed its object-selection
        // intent. DOM propagation still reaches semantic control activation;
        // RichText's generic click fallback must not clear that selection.
        return true;
      },
      COMMAND_PRIORITY_BEFORE_EDITOR,
    );
    unregisterCompositionPrimeGuard = editor.registerCommand(
      COMPOSITION_START_COMMAND,
      (event) => state.compositionDispatchGuard.consumeDuplicate(event),
      COMMAND_PRIORITY_BEFORE_CRITICAL,
    );
    unregisterArrowLeft = editor.registerCommand(
      KEY_ARROW_LEFT_COMMAND,
      bound.onOwnerArrowCommand,
      COMMAND_PRIORITY_BEFORE_EDITOR,
    );
    unregisterArrowRight = editor.registerCommand(
      KEY_ARROW_RIGHT_COMMAND,
      bound.onOwnerArrowCommand,
      COMMAND_PRIORITY_BEFORE_EDITOR,
    );
    unregisterRoot = editor.registerRootListener((nextRoot, previousRoot) => {
      removeListeners(previousRoot);
      clearOwnerSelectionPresentation(state);
      state.root = nextRoot;
      clearAll(state);
      installOwnerSelectionStyle(state, nextRoot);
      addListeners(nextRoot);
      syncOwnerSelectionPresentation(state, editor.getEditorState());
    });
    unregisterEmptyContentSelection = editor.registerCommand(
      SELECTION_CHANGE_COMMAND,
      () =>
        state.root !== null &&
        $normalizeEmptyDomContentSelection(editor, state.policies),
      COMMAND_PRIORITY_BEFORE_CRITICAL,
    );
    // Lexical re-reads the DOM selection before dispatching key commands
    // without a SELECTION_CHANGE_COMMAND, so the empty-content caret can reach
    // key policies as a point inside the empty TextNode. Restore the same
    // canonical element point first; the key itself stays unhandled here.
    unregisterEmptyContentKeySelection = editor.registerCommand(
      KEY_DOWN_COMMAND,
      () => {
        if (state.root !== null)
          $normalizeEmptyDomContentSelection(editor, state.policies);
        return false;
      },
      COMMAND_PRIORITY_BEFORE_CRITICAL,
    );
    unregisterSelectionLease = editor.registerUpdateListener(
      ({ editorState, tags }) => {
        const ownerSelectionAuthority =
          state.ownerSelectionLease ??
          (state.gesture?.kind === "owner-selection" ? state.gesture : null);
        if (ownerSelectionAuthority !== null) {
          if (
            !nodeSelectionIsExactly(
              editorState,
              ownerSelectionAuthority.target.nodeKey,
            )
          ) {
            if (
              state.ownerSelectionLease?.target.nodeKey ===
              ownerSelectionAuthority.target.nodeKey
            ) {
              state.ownerSelectionLease = null;
            }
            if (
              state.gesture?.kind === "owner-selection" &&
              state.gesture.target.nodeKey ===
                ownerSelectionAuthority.target.nodeKey
            ) {
              state.gesture = null;
            }
          }
        }
        const lease = state.restingCaret;
        if (isBoundaryCaretLease(lease) && !state.reassertingBoundary) {
          let matches = false;
          editor.read(editorState, () => {
            matches = lexicalSelectionMatchesBoundaryInRead(
              editor,
              state.policies,
              lease,
            );
          });
          if (!matches) {
            releaseBoundaryAuthority(state);
            state.pendingClickLease = null;
          }
        }
        if (
          tags.has(INLINE_CARET_BOUNDARY_UPDATE_TAG) &&
          state.restingCaret === null &&
          !editor.isComposing()
        ) {
          const candidate = editor.read(editorState, () =>
            boundaryIndicatorTarget(editor, state.policies),
          );
          const target =
            candidate === null
              ? null
              : getDomInlineCaretOwnerTarget(candidate.owner);
          if (
            candidate !== null &&
            target !== null &&
            ownerBoundaryAvailable(editor, state.policies, {
              owner: candidate.owner,
              target,
            })
          ) {
            const next = Object.freeze({
              ...candidate,
              target,
              boundaryKey: target.nodeKey,
            });
            state.restingCaret = next;
            state.pendingNativeBoundary = Object.freeze({
              lease: next,
              reassertBudget: BOUNDARY_REASSERT_BUDGET,
            });
            syncDomInlineCaretNativeBoundary(candidate.owner, candidate.action);
          }
        }
        syncOwnerSelectionPresentation(state, editorState);
        evaluateBoundaryCaretIndicator(state, editor, editorState);
      },
    );
  } catch (error) {
    const cleanupErrors = releaseRuntimeResources();
    if (cleanupErrors.length > 0) {
      throw new AggregateError(
        [error, ...cleanupErrors],
        "DOM inline caret runtime initialization and cleanup failed",
        { cause: error },
      );
    }
    throw error;
  }

  let disposed = false;

  return {
    policies: state.policies,
    clearPolicy(policyId: string): void {
      if (state.gesture?.target.policyId === policyId) state.gesture = null;
      if (state.inertClickFallback?.target.policyId === policyId) {
        state.inertClickFallback = null;
      }
      if (
        state.restingCaret?.target.policyId === policyId ||
        state.ownerSelectionLease?.target.policyId === policyId ||
        state.pendingClickLease?.target.policyId === policyId ||
        state.pendingNativeBoundary?.lease.target.policyId === policyId
      ) {
        clearCaretLeases(state);
        state.ownerSelectionLease = null;
      }
      syncOwnerSelectionPresentation(state, editor.getEditorState());
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      throwDomInlineCaretPolicyCleanupErrors(
        releaseRuntimeResources(),
        "DOM inline caret runtime cleanup failed",
      );
    },
  };

  // Registration and cleanup share one ordered table so they cannot drift.
  function runtimeListeners(
    element: HTMLElement,
  ): readonly DomRuntimeListener[] {
    const ownerDocument = element.ownerDocument;
    const ownerWindow = ownerDocument.defaultView;
    return [
      [element, "mousedown", bound.onMouseDown, true],
      [element, "click", bound.onClick, true],
      [element, "dragstart", bound.onDragStart, true],
      [element, "pointercancel", bound.clearGesture, true],
      [element, "beforeinput", bound.onBeforeInput, true],
      [element, "keydown", bound.onKeyDown, true],
      [element, "compositionstart", bound.onCompositionStart, true],
      [element, "compositionend", bound.onCompositionEnd, true],
      [element, "paste", bound.onPaste, true],
      [element, "cut", bound.onCut, true],
      [element, "focusout", onFocusOut, true],
      [ownerDocument, "click", bound.onDocumentClick, false],
      [ownerDocument, "click", bound.onDocumentClickCapture, true],
      [ownerDocument, "pointerdown", recordDomPointerCoordinates, true],
      [ownerDocument, "pointerup", recordDomPointerCoordinates, true],
      [ownerDocument, "pointerdown", bound.onDocumentPointerDown, true],
      [ownerDocument, "mousedown", bound.onDocumentMouseDown, true],
      [ownerDocument, "visibilitychange", onVisibilityChange, false],
      [ownerWindow, "blur", onWindowBlur, false],
      [ownerWindow, "scroll", bound.onViewportGeometryChange, true],
      [ownerWindow, "resize", bound.onViewportGeometryChange, false],
      [ownerWindow, "selectionchange", bound.onWindowSelectionChange, true],
    ];
  }

  function addListeners(element: HTMLElement | null): void {
    if (element === null) return;
    for (const [target, type, listener, capture] of runtimeListeners(element)) {
      target?.addEventListener(type, listener as EventListener, capture);
    }
  }

  function removeListeners(element: HTMLElement | null): void {
    if (element === null) return;
    throwDomInlineCaretPolicyCleanupErrors(
      runDomInlineCaretPolicyCleanupCallbacks(
        runtimeListeners(element).map(
          ([target, type, listener, capture]) =>
            () =>
              target?.removeEventListener(
                type,
                listener as EventListener,
                capture,
              ),
        ),
      ),
      "DOM inline caret listener cleanup failed",
    );
  }
}
