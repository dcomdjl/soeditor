import type { LexicalEditor } from "lexical";
import {
  createManagedSurfaceFailure,
  observeSurfaceOwnershipChain,
  type createSurfaceLifecycle,
} from "@soeditor/core/surface";
import type { createCanvasInteraction } from "../interaction/canvas-interaction.js";
import type { CompositionSession } from "../interaction/ime-composition.js";
import type { CanvasImeDebugLog } from "../interaction/ime-debug.js";
import { CANVAS_POINTER_SELECTION_UPDATE_TAG } from "../interaction/pointer-gesture.js";
import type { createCanvasEditorInvalidationState } from "../invalidation/canvas-editor-invalidation.js";
import type { CanvasRenderInvalidation } from "../paint-scheduler.js";
import { observeCanvasEnvironment } from "./canvas-environment-observer.js";
import { sortedDebugKeys } from "./canvas-surface-runtime-debug.js";
import type { CanvasSurfaceRuntimeState } from "./canvas-surface-runtime-state.js";
import type { CanvasViewportAuthority } from "./canvas-viewport-authority.js";

/**
 * Subscribe the Canvas Surface to Lexical updates/editability/root changes and
 * to host environment changes (DPR, resize, ownership). Every subscription is
 * released through the Surface lifecycle cleanup chain.
 */
export function observeCanvasSurfaceSources(deps: {
  readonly state: CanvasSurfaceRuntimeState;
  readonly lifecycle: ReturnType<typeof createSurfaceLifecycle>;
  readonly editor: LexicalEditor;
  readonly editorInvalidation: ReturnType<
    typeof createCanvasEditorInvalidationState
  >;
  readonly composition: CompositionSession;
  readonly viewportAuthority: CanvasViewportAuthority;
  readonly imeDebug: CanvasImeDebugLog | null;
  readonly ownerWindow: Window & typeof globalThis;
  readonly container: HTMLElement;
  readonly host: HTMLElement;
  readonly getInteraction: () => ReturnType<
    typeof createCanvasInteraction
  > | null;
  readonly schedule: (invalidation?: CanvasRenderInvalidation) => void;
  readonly retainHostOwnership: () => boolean;
}): void {
  const {
    state,
    lifecycle,
    editor,
    editorInvalidation,
    composition,
    viewportAuthority,
    imeDebug,
    ownerWindow,
    container,
    host,
    retainHostOwnership,
  } = deps;
  const interaction = deps.getInteraction;

  lifecycle.addCleanup(
    editor.registerUpdateListener((payload) => {
      const receipt = editorInvalidation.recordUpdate(
        payload,
        state.accepted !== null &&
          state.accepted.draft === null &&
          composition.getSnapshot().status !== "composing",
      );
      if (imeDebug !== null) {
        imeDebug("runtime.lexical-update", {
          updateRevision: receipt.updateRevision,
          rootOnlyDirty: receipt.rootOnlyDirty,
          tags: Object.freeze([...payload.tags].map(String).sort()),
          dirtyLeaves: sortedDebugKeys(payload.dirtyLeaves),
          dirtyElements: Object.freeze(
            [...payload.dirtyElements.entries()]
              .map(([key, intentional]) =>
                Object.freeze({ key, intentional: Boolean(intentional) }),
              )
              .sort((left, right) => left.key.localeCompare(right.key)),
          ),
        });
      }
      // setEditorState() (used by history and state replacement) reports a
      // full reconcile as a root-only dirty element. No descendant key can
      // safely identify reusable nested-flow units in that case.
      if (receipt.kind === "full-layout") {
        interaction()?.invalidatePointerGesture();
        deps.schedule();
        return;
      }
      if (receipt.kind === "selection-only") {
        interaction()?.invalidateResizeGesture();
        if (payload.tags.has(CANVAS_POINTER_SELECTION_UPDATE_TAG)) {
          interaction()?.acceptSelectionOnlyEditorState(payload.editorState);
        } else {
          interaction()?.invalidatePointerGesture();
        }
        deps.schedule("paint");
        return;
      }
      interaction()?.invalidatePointerGesture();
      deps.schedule();
    }),
  );
  lifecycle.addCleanup(
    editor.registerEditableListener((editable) => {
      if (!editable) {
        interaction()?.invalidatePointerGesture();
      }
      if (!editable && interaction()?.hasActiveCompositionLease() === true) {
        interaction()?.invalidateComposition();
      }
      deps.schedule();
    }),
  );
  lifecycle.addCleanup(
    editor.registerRootListener((rootElement) => {
      if (rootElement === null) {
        return;
      }
      lifecycle.fail(
        createManagedSurfaceFailure({
          diagnosticCode: "SURFACE_OWNERSHIP_LOST",
          stage: "ownership",
          safeMessage: "Canvas surface lost exclusive input ownership",
          cause: new Error(
            "Canvas surface lost exclusive input ownership because a Lexical DOM root was attached",
          ),
          capability: "surface-ownership",
        }),
      );
    }),
  );
  lifecycle.addCleanup(
    observeCanvasEnvironment({
      ownerWindow,
      onDevicePixelRatioChange() {
        interaction()?.invalidatePointerGesture();
        viewportAuthority.invalidate();
        deps.schedule();
      },
    }),
  );

  const ResizeObserverConstructor =
    ownerWindow.ResizeObserver ?? ResizeObserver;
  const resizeObserver = new ResizeObserverConstructor(() => {
    if (!viewportAuthority.refreshMeasuredViewport()) {
      return;
    }
    interaction()?.invalidatePointerGesture();
    deps.schedule();
  });
  resizeObserver.observe(container);
  resizeObserver.observe(host);
  lifecycle.addCleanup(() => resizeObserver.disconnect());

  const MutationObserverConstructor =
    ownerWindow.MutationObserver ?? MutationObserver;
  const ownershipObserver = new MutationObserverConstructor((records) => {
    if (ownershipChanged(records)) retainHostOwnership();
  });
  const ownershipChanged = observeSurfaceOwnershipChain(
    ownershipObserver,
    host,
  );
  lifecycle.addCleanup(() => ownershipObserver.disconnect());
}
