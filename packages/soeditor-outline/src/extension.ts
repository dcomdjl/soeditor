import {
  configExtension,
  defineExtension,
  getExtensionDependencyFromEditor,
  safeCast,
} from "@lexical/extension";
import { COMMAND_PRIORITY_LOW, type LexicalEditor } from "lexical";

import {
  MOVE_OUTLINE_SECTION_COMMAND,
  NAVIGATE_OUTLINE_HEADING_COMMAND,
  REMOVE_OUTLINE_HEADING_COMMAND,
  RENAME_OUTLINE_HEADING_COMMAND,
  SET_OUTLINE_HEADING_LEVEL_COMMAND,
} from "./editing/commands.js";
import {
  $executeOutlineMoveSection,
  $executeOutlineNavigate,
  $executeOutlineRemoveHeading,
  $executeOutlineRename,
  $executeOutlineSetLevel,
} from "./editing/operations.js";
import {
  createOutlineRuntimeStore,
  type OutlineRuntimeStore,
} from "./headless/snapshot.js";
import {
  clampOutlineHeadingLevel,
  normalizeOutlineConfig,
} from "./model/sources.js";
import type {
  OutlineActionResult,
  OutlineConfig,
  OutlineHeadingLevel,
  OutlineLevelStepOptions,
  OutlineMoveDirection,
  OutlineMoveOptions,
  OutlineMovePosition,
  OutlineNavigationOptions,
  OutlineOutput,
  OutlineRemoveOptions,
  OutlineRenameOptions,
  OutlineSetLevelOptions,
  OutlineSource,
} from "./model/types.js";

const OUTLINE_EXTENSION_NAME = "@soeditor/outline";

const runtimeStores = new WeakMap<OutlineOutput, OutlineRuntimeStore>();

function createDisposedResult(key?: string): OutlineActionResult {
  return Object.freeze({
    status: "disposed",
    ...(key === undefined ? {} : { key }),
    reason: "@soeditor/outline extension is not attached or has been disposed.",
  });
}

function createOutlineOutput(store: OutlineRuntimeStore): OutlineOutput {
  const dispatchWithResult = (
    key: string | undefined,
    dispatch: (
      editor: LexicalEditor,
      onResult: (result: OutlineActionResult) => void,
    ) => boolean,
  ): OutlineActionResult => {
    const editor = store.getEditor();
    if (editor === null || store.isDisposed()) {
      return createDisposedResult(key);
    }
    let captured: OutlineActionResult | null = null;
    let handled = false;
    editor.update(
      () => {
        handled = dispatch(editor, (result) => {
          captured = result;
        });
      },
      { discrete: true },
    );
    if (captured !== null) {
      return captured;
    }
    return Object.freeze({
      status: handled ? "cancelled" : "unsupported",
      ...(key === undefined ? {} : { key }),
      reason: handled
        ? "Outline command was intercepted before completion."
        : "Outline command handler is not registered.",
    });
  };

  return Object.freeze({
    getSnapshot() {
      return store.getSnapshot();
    },
    getConfig() {
      return store.getConfig();
    },
    subscribe(listener: () => void) {
      return store.subscribe(listener);
    },
    registerSource(source: OutlineSource) {
      return store.registerSource(source);
    },
    navigateTo(key: string, options?: OutlineNavigationOptions) {
      return dispatchWithResult(key, (editor, onResult) =>
        editor.dispatchCommand(NAVIGATE_OUTLINE_HEADING_COMMAND, {
          key,
          ...(options?.placement === undefined
            ? {}
            : { placement: options.placement }),
          ...(options?.preserveDOMFocus === undefined
            ? {}
            : { preserveDOMFocus: options.preserveDOMFocus }),
          onResult,
        }),
      );
    },
    renameHeading(key: string, text: string, options?: OutlineRenameOptions) {
      return dispatchWithResult(key, (editor, onResult) =>
        editor.dispatchCommand(RENAME_OUTLINE_HEADING_COMMAND, {
          key,
          text,
          ...(options?.expectedText === undefined
            ? {}
            : { expectedText: options.expectedText }),
          ...(options?.preserveDOMFocus === undefined
            ? {}
            : { preserveDOMFocus: options.preserveDOMFocus }),
          onResult,
        }),
      );
    },
    setHeadingLevel(
      key: string,
      level: OutlineHeadingLevel,
      options?: OutlineSetLevelOptions,
    ) {
      return dispatchWithResult(key, (editor, onResult) =>
        editor.dispatchCommand(SET_OUTLINE_HEADING_LEVEL_COMMAND, {
          key,
          level,
          ...(options?.includeSubtree === undefined
            ? {}
            : { includeSubtree: options.includeSubtree }),
          ...(options?.expectedLevel === undefined
            ? {}
            : { expectedLevel: options.expectedLevel }),
          ...(options?.preserveDOMFocus === undefined
            ? {}
            : { preserveDOMFocus: options.preserveDOMFocus }),
          onResult,
        }),
      );
    },
    promoteHeading(key: string, options?: OutlineLevelStepOptions) {
      const editor = store.getEditor();
      if (editor === null || store.isDisposed()) {
        return createDisposedResult(key);
      }
      const entry = store
        .getSnapshot()
        .entries.find((candidate) => candidate.key === key);
      if (entry === undefined) {
        return Object.freeze({
          status: "not-found",
          key,
          reason: "Heading entry was not found in the current outline.",
        });
      }
      if (!entry.capabilities.setLevel) {
        return Object.freeze({
          status: "unsupported",
          key,
          reason: "This outline entry does not support level changes.",
        });
      }
      if (entry.level <= 1) {
        return Object.freeze({
          status: "noop",
          key,
          level: entry.level,
          reason: "Heading is already at level H1.",
        });
      }
      return this.setHeadingLevel(
        key,
        clampOutlineHeadingLevel(entry.level - 1),
        {
          expectedLevel: entry.level,
          ...(options?.includeSubtree === undefined
            ? {}
            : { includeSubtree: options.includeSubtree }),
          ...(options?.preserveDOMFocus === undefined
            ? {}
            : { preserveDOMFocus: options.preserveDOMFocus }),
        },
      );
    },
    demoteHeading(key: string, options?: OutlineLevelStepOptions) {
      const editor = store.getEditor();
      if (editor === null || store.isDisposed()) {
        return createDisposedResult(key);
      }
      const entry = store
        .getSnapshot()
        .entries.find((candidate) => candidate.key === key);
      if (entry === undefined) {
        return Object.freeze({
          status: "not-found",
          key,
          reason: "Heading entry was not found in the current outline.",
        });
      }
      if (!entry.capabilities.setLevel) {
        return Object.freeze({
          status: "unsupported",
          key,
          reason: "This outline entry does not support level changes.",
        });
      }
      if (entry.level >= 6) {
        return Object.freeze({
          status: "noop",
          key,
          level: entry.level,
          reason: "Heading is already at level H6.",
        });
      }
      return this.setHeadingLevel(
        key,
        clampOutlineHeadingLevel(entry.level + 1),
        {
          expectedLevel: entry.level,
          ...(options?.includeSubtree === undefined
            ? {}
            : { includeSubtree: options.includeSubtree }),
          ...(options?.preserveDOMFocus === undefined
            ? {}
            : { preserveDOMFocus: options.preserveDOMFocus }),
        },
      );
    },
    removeHeading(key: string, options?: OutlineRemoveOptions) {
      return dispatchWithResult(key, (editor, onResult) =>
        editor.dispatchCommand(REMOVE_OUTLINE_HEADING_COMMAND, {
          key,
          ...(options?.mode === undefined ? {} : { mode: options.mode }),
          ...(options?.expectedText === undefined
            ? {}
            : { expectedText: options.expectedText }),
          ...(options?.preserveDOMFocus === undefined
            ? {}
            : { preserveDOMFocus: options.preserveDOMFocus }),
          onResult,
        }),
      );
    },
    moveSection(
      sourceKey: string,
      targetKey: string,
      position: OutlineMovePosition,
      options?: OutlineMoveOptions,
    ) {
      return dispatchWithResult(sourceKey, (editor, onResult) =>
        editor.dispatchCommand(MOVE_OUTLINE_SECTION_COMMAND, {
          sourceKey,
          targetKey,
          position,
          ...(options?.preserveDOMFocus === undefined
            ? {}
            : { preserveDOMFocus: options.preserveDOMFocus }),
          onResult,
        }),
      );
    },
    moveSectionByStep(
      sourceKey: string,
      direction: OutlineMoveDirection,
      options?: OutlineMoveOptions,
    ) {
      return dispatchWithResult(sourceKey, (editor, onResult) =>
        editor.dispatchCommand(MOVE_OUTLINE_SECTION_COMMAND, {
          sourceKey,
          direction,
          ...(options?.preserveDOMFocus === undefined
            ? {}
            : { preserveDOMFocus: options.preserveDOMFocus }),
          onResult,
        }),
      );
    },
  });
}

function registerExtensionRuntime(
  editor: LexicalEditor,
  store: OutlineRuntimeStore,
): () => void {
  const cleanups: Array<() => void> = [];
  const rollback = (cause?: unknown): void => {
    const errors: unknown[] = cause === undefined ? [] : [cause];
    for (const cleanup of cleanups.reverse()) {
      try {
        cleanup();
      } catch (cleanupError) {
        errors.push(cleanupError);
      }
    }
    if (cause !== undefined) {
      if (errors.length > 1) {
        throw new AggregateError(
          errors,
          "@soeditor/outline registration rollback failed",
        );
      }
      throw cause;
    }
    if (errors.length > 0) {
      throw new AggregateError(errors, "@soeditor/outline cleanup failed");
    }
  };

  try {
    cleanups.push(store.attach(editor));
    cleanups.push(
      editor.registerCommand(
        NAVIGATE_OUTLINE_HEADING_COMMAND,
        (payload) => {
          const result = $executeOutlineNavigate(
            store.getSources(),
            payload.key,
            {
              ...(payload.placement === undefined
                ? {}
                : { placement: payload.placement }),
              ...(payload.preserveDOMFocus === undefined
                ? {}
                : { preserveDOMFocus: payload.preserveDOMFocus }),
            },
          );
          payload.onResult?.(result);
          return true;
        },
        COMMAND_PRIORITY_LOW,
      ),
    );
    cleanups.push(
      editor.registerCommand(
        RENAME_OUTLINE_HEADING_COMMAND,
        (payload) => {
          const result = $executeOutlineRename(
            editor,
            payload.key,
            payload.text,
            {
              ...(payload.expectedText === undefined
                ? {}
                : { expectedText: payload.expectedText }),
              ...(payload.preserveDOMFocus === undefined
                ? {}
                : { preserveDOMFocus: payload.preserveDOMFocus }),
            },
          );
          payload.onResult?.(result);
          return true;
        },
        COMMAND_PRIORITY_LOW,
      ),
    );
    cleanups.push(
      editor.registerCommand(
        SET_OUTLINE_HEADING_LEVEL_COMMAND,
        (payload) => {
          const result = $executeOutlineSetLevel(
            editor,
            payload.key,
            payload.level,
            {
              ...(payload.includeSubtree === undefined
                ? {}
                : { includeSubtree: payload.includeSubtree }),
              ...(payload.expectedLevel === undefined
                ? {}
                : { expectedLevel: payload.expectedLevel }),
              ...(payload.preserveDOMFocus === undefined
                ? {}
                : { preserveDOMFocus: payload.preserveDOMFocus }),
            },
          );
          payload.onResult?.(result);
          return true;
        },
        COMMAND_PRIORITY_LOW,
      ),
    );
    cleanups.push(
      editor.registerCommand(
        REMOVE_OUTLINE_HEADING_COMMAND,
        (payload) => {
          const result = $executeOutlineRemoveHeading(
            editor,
            store.getSources(),
            payload.key,
            {
              ...(payload.mode === undefined ? {} : { mode: payload.mode }),
              ...(payload.expectedText === undefined
                ? {}
                : { expectedText: payload.expectedText }),
              ...(payload.preserveDOMFocus === undefined
                ? {}
                : { preserveDOMFocus: payload.preserveDOMFocus }),
            },
          );
          payload.onResult?.(result);
          return true;
        },
        COMMAND_PRIORITY_LOW,
      ),
    );
    cleanups.push(
      editor.registerCommand(
        MOVE_OUTLINE_SECTION_COMMAND,
        (payload) => {
          const result = $executeOutlineMoveSection(
            editor,
            store.getSources(),
            store.getSnapshot().entries,
            {
              sourceKey: payload.sourceKey,
              ...(payload.targetKey === undefined
                ? {}
                : { targetKey: payload.targetKey }),
              ...(payload.position === undefined
                ? {}
                : { position: payload.position }),
              ...(payload.direction === undefined
                ? {}
                : { direction: payload.direction }),
              ...(payload.preserveDOMFocus === undefined
                ? {}
                : { preserveDOMFocus: payload.preserveDOMFocus }),
            },
          );
          payload.onResult?.(result);
          return true;
        },
        COMMAND_PRIORITY_LOW,
      ),
    );
  } catch (error) {
    rollback(error);
  }

  let active = true;
  return () => {
    if (!active) {
      return;
    }
    active = false;
    rollback();
  };
}

export const OutlineExtension = defineExtension({
  name: OUTLINE_EXTENSION_NAME,
  config: safeCast<OutlineConfig>({}),
  init(_editorConfig, config) {
    return normalizeOutlineConfig(config);
  },
  build(_editor, config): OutlineOutput {
    const normalized = normalizeOutlineConfig(config);
    const store = createOutlineRuntimeStore(
      normalized.resolved,
      normalized.sources,
    );
    const output = createOutlineOutput(store);
    runtimeStores.set(output, store);
    return output;
  },
  register(editor, _config, state) {
    const output = state.getOutput();
    const store = runtimeStores.get(output);
    if (store === undefined) {
      throw new Error("@soeditor/outline is missing its runtime store");
    }
    const cleanup = registerExtensionRuntime(editor, store);
    return () => {
      try {
        cleanup();
      } finally {
        runtimeStores.delete(output);
      }
    };
  },
});

export function createOutlineExtension(config: OutlineConfig = {}) {
  normalizeOutlineConfig(config);
  return configExtension(OutlineExtension, config);
}

export function getOutlineOutput(editor: LexicalEditor): OutlineOutput {
  return getExtensionDependencyFromEditor(editor, OutlineExtension).output;
}
