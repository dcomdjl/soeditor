import type { CanvasNativeTextInputBackend } from "../interaction/native-text-input.js";

/** One synchronous focus transfer, including reentrant Lexical focus commands. */
export function createCanvasInputFocusHandoff(deps: {
  readonly host: HTMLElement;
  readonly textInput: Pick<CanvasNativeTextInputBackend, "focus">;
  /** Establish Surface readiness before the host can publish a focus command. */
  readonly prepareSurface: () => boolean;
  /** Commit final selection and materialize its current accepted geometry. */
  readonly prepareInput: (initializeSelection: boolean) => boolean;
}): { focus(initializeSelection?: boolean): void } {
  let transferring = false;
  let initializeRequested = false;

  return Object.freeze({
    focus(initializeSelection = false): void {
      initializeRequested ||= initializeSelection;
      if (transferring) {
        // A focus command may request focus again before finishing its update.
        // Only the outer transfer can expose the command's final point to IME.
        return;
      }
      transferring = true;
      try {
        if (!deps.prepareSurface()) return;
        deps.host.focus({ preventScroll: true });
        if (!deps.prepareInput(initializeRequested)) return;
        deps.textInput.focus({ preventScroll: true });
      } finally {
        initializeRequested = false;
        transferring = false;
      }
    },
  });
}
