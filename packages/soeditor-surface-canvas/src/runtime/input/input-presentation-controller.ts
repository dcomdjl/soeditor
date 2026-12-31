import type {
  CanvasNativeTextInputBackend,
  CanvasTextInputGeometrySnapshot,
} from "../interaction/native-text-input.js";
import type { CanvasAcceptedInputPresentation } from "./accepted-input-presentation.js";

interface CanvasInputPresentationControllerDeps {
  readonly caretElement: HTMLElement;
  /** Injected dependency; its native resources remain owned by the Surface. */
  readonly nativeTextInput: Pick<
    CanvasNativeTextInputBackend,
    "updateGeometry"
  >;
}

interface CanvasInputPresentationController {
  /**
   * Materialize one current accepted snapshot into both DOM consumers.
   * Returns false for stale, conflicting, invalid, or post-dispose input.
   */
  apply(snapshot: CanvasAcceptedInputPresentation): boolean;
  /** Clear accepted geometry without allowing an older publication to win. */
  clear(presentationSequence: number): boolean;
  /** Blink only changes visibility; it never recomputes or moves geometry. */
  setCaretVisible(visible: boolean): void;
  getCurrent(): CanvasAcceptedInputPresentation | null;
  /** Clears owned materialization state; injected resources are not disposed. */
  dispose(): void;
}

/**
 * Own the final DOM materialization of an already accepted input position.
 *
 * Scene/source resolution stays outside this owner. It only enforces monotonic
 * publication, sends one snapshot to the native backend, and mirrors the same
 * host-CSS rectangle onto the visible caret element.
 */
export function createCanvasInputPresentationController(
  deps: CanvasInputPresentationControllerDeps,
): CanvasInputPresentationController {
  let current: CanvasAcceptedInputPresentation | null = null;
  let latestSequence = -1;
  let caretVisible = false;
  let disposed = false;

  const syncCaretVisibility = (): void => {
    deps.caretElement.style.display =
      current?.visibleCaret === true && caretVisible ? "block" : "none";
  };

  const controller: CanvasInputPresentationController = {
    apply(snapshot: CanvasAcceptedInputPresentation): boolean {
      if (disposed || !isValidPresentationSequence(snapshot)) {
        return false;
      }
      const sequence = snapshot.authority.presentationSequence;
      if (sequence < latestSequence) {
        return false;
      }
      if (sequence === latestSequence) {
        // A publication sequence names one immutable snapshot. The same object
        // is idempotent; a different value with that sequence is conflicting.
        return current === snapshot;
      }

      deps.nativeTextInput.updateGeometry(nativeGeometryFor(snapshot));
      placeCaretGeometry(deps.caretElement, snapshot);
      latestSequence = sequence;
      current = snapshot;
      syncCaretVisibility();
      return true;
    },

    clear(presentationSequence: number): boolean {
      if (
        disposed ||
        !isSafeSequence(presentationSequence) ||
        presentationSequence < latestSequence
      ) {
        return false;
      }
      if (current === null && presentationSequence === latestSequence) {
        return true;
      }
      deps.nativeTextInput.updateGeometry(null);
      resetCaretGeometry(deps.caretElement);
      latestSequence = presentationSequence;
      current = null;
      syncCaretVisibility();
      return true;
    },

    setCaretVisible(visible: boolean): void {
      if (disposed || caretVisible === visible) {
        return;
      }
      caretVisible = visible;
      syncCaretVisibility();
    },

    getCurrent(): CanvasAcceptedInputPresentation | null {
      return current;
    },

    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      current = null;
      try {
        deps.nativeTextInput.updateGeometry(null);
      } finally {
        resetCaretGeometry(deps.caretElement);
        deps.caretElement.style.display = "none";
      }
    },
  };
  return Object.freeze(controller);
}

function nativeGeometryFor(
  snapshot: CanvasAcceptedInputPresentation,
): CanvasTextInputGeometrySnapshot {
  return Object.freeze({
    caretHostCssRect: snapshot.hostCssRect,
    caretClientCssRect: snapshot.clientCssRect,
    controlClientRect: snapshot.controlClientRect,
    selectionClientRect: snapshot.selectionClientRect,
  });
}

function placeCaretGeometry(
  element: HTMLElement,
  snapshot: CanvasAcceptedInputPresentation,
): void {
  const caret = snapshot.hostCssRect;
  element.style.left = `${caret.x}px`;
  element.style.top = `${caret.y}px`;
  element.style.width = `${Math.max(1, caret.width)}px`;
  element.style.height = `${Math.max(1, caret.height)}px`;
}

function resetCaretGeometry(element: HTMLElement): void {
  element.style.left = "0px";
  element.style.top = "0px";
  element.style.width = "1px";
  element.style.height = "1px";
}

function isValidPresentationSequence(
  snapshot: CanvasAcceptedInputPresentation,
): boolean {
  return isSafeSequence(snapshot.authority.presentationSequence);
}

function isSafeSequence(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}
