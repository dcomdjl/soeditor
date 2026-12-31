import type { LexicalEditorWithDispose } from "@lexical/extension";
import type { LexicalEditor } from "lexical";

interface EditorDisposeBridgeState {
  readonly cleanupBatches: Array<readonly (() => void)[]>;
  readonly upstreamDispose: () => void;
  disposed: boolean;
}

const editorDisposeBridges = new WeakMap<
  LexicalEditorWithDispose,
  EditorDisposeBridgeState
>();

/**
 * Compatibility boundary around Lexical editor disposal.
 *
 * Current Lexical Extension teardown can stop at the first throwing cleanup.
 * Core must synchronously revoke Surface/Canvas resources even when a foreign
 * extension cleanup throws, so this bridge runs Core-owned pre-cleanups before
 * delegating to the captured upstream editor disposal and aggregates failures.
 *
 * This is intentionally the only production module allowed to replace
 * `editor.dispose` / `Symbol.dispose`. It owns no feature lifecycle itself and
 * must disappear once the upstream disposal contract guarantees exception-safe
 * continuation across extension cleanups.
 */
export function installExceptionSafeEditorDisposeBridge(
  editor: LexicalEditor,
  corePreCleanups: readonly (() => void)[],
): void {
  const disposableEditor = editor as LexicalEditorWithDispose;
  const cleanups = Object.freeze([...corePreCleanups]);
  const installed = editorDisposeBridges.get(disposableEditor);
  if (installed !== undefined) {
    if (installed.disposed) {
      throwCleanupErrors(runCleanups(cleanups), "Editor cleanup failed");
      return;
    }
    installed.cleanupBatches.push(cleanups);
    return;
  }

  const state: EditorDisposeBridgeState = {
    cleanupBatches: [cleanups],
    upstreamDispose: disposableEditor.dispose.bind(disposableEditor),
    disposed: false,
  };

  const dispose = (): void => {
    if (state.disposed) {
      return;
    }
    state.disposed = true;
    const errors: unknown[] = [];
    for (let index = state.cleanupBatches.length - 1; index >= 0; index -= 1) {
      errors.push(...runCleanups(state.cleanupBatches[index]!));
    }
    errors.push(...runCleanups([state.upstreamDispose]));
    throwCleanupErrors(errors, "Editor cleanup failed");
  };

  Object.defineProperty(disposableEditor, "dispose", {
    configurable: true,
    writable: true,
    value: dispose,
  });
  Object.defineProperty(disposableEditor, Symbol.dispose, {
    configurable: true,
    writable: true,
    value: dispose,
  });
  editorDisposeBridges.set(disposableEditor, state);
}

function runCleanups(cleanups: readonly (() => void)[]): unknown[] {
  const errors: unknown[] = [];
  for (const cleanup of cleanups) {
    try {
      cleanup();
    } catch (error) {
      errors.push(error);
    }
  }
  return errors;
}

function throwCleanupErrors(errors: readonly unknown[], message: string): void {
  if (errors.length === 1) {
    throw errors[0];
  }
  if (errors.length > 1) {
    throw new AggregateError(errors, message);
  }
}
