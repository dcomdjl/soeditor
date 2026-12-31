import {
  declarePeerDependency,
  defineExtension,
  getExtensionDependencyFromEditor,
  safeCast,
} from "@lexical/extension";
import type { LexicalEditor } from "lexical";

import { CanvasSurfaceExtension } from "@soeditor/surface-canvas/extension";

import {
  createSearchController,
  type SearchController,
} from "./headless/controller.js";
import type { SearchOutput } from "./model/types.js";
import { assertSearchPlainRecord } from "./model/validation.js";
import { createCanvasSearchRangeSource } from "./presentation/canvas.js";
import { registerDomSearchPresentation } from "./presentation/dom.js";
import {
  DEFAULT_SEARCH_VISUAL_THEME,
  normalizeSearchVisualTheme,
  type SearchVisualTheme,
} from "./presentation/visual-theme.js";

export interface SearchConfig {
  readonly maxMatches: number;
  readonly visualTheme: SearchVisualTheme;
}

export const DEFAULT_SEARCH_CONFIG: SearchConfig = Object.freeze({
  maxMatches: 2_000,
  visualTheme: DEFAULT_SEARCH_VISUAL_THEME,
});

const controllers = new WeakMap<SearchOutput, SearchController>();

export const SearchExtension = defineExtension({
  name: "@soeditor/search",
  config: safeCast<SearchConfig>(DEFAULT_SEARCH_CONFIG),
  peerDependencies: [
    declarePeerDependency<typeof CanvasSurfaceExtension>(
      CanvasSurfaceExtension.name,
    ),
  ],
  init(_editorConfig, config) {
    return normalizeSearchConfig(config);
  },
  build(): SearchOutput {
    const controller = createSearchController();
    controllers.set(controller.output, controller);
    return controller.output;
  },
  register(editor, _config, state) {
    const output = state.getOutput();
    const controller = controllers.get(output);
    if (controller === undefined) {
      throw new Error("@soeditor/search is missing its output controller");
    }
    const normalized = state.getInitResult();
    const canvas = state.getPeer<typeof CanvasSurfaceExtension>(
      CanvasSurfaceExtension.name,
    );
    const cleanups: (() => void)[] = [];
    try {
      cleanups.push(controller.attach(editor, normalized.maxMatches));
      cleanups.push(
        registerDomSearchPresentation(editor, output, normalized.visualTheme),
      );
      if (canvas !== undefined) {
        cleanups.push(
          canvas.output.registerTransientRangeOverlaySource(
            createCanvasSearchRangeSource(output, normalized.visualTheme),
          ),
        );
      }
    } catch (error) {
      controllers.delete(output);
      const cleanupErrors = releaseAll(cleanups);
      if (cleanupErrors.length > 0) {
        throw new AggregateError(
          [error, ...cleanupErrors],
          "@soeditor/search registration and rollback failed",
        );
      }
      throw error;
    }
    let active = true;
    return () => {
      if (!active) {
        return;
      }
      active = false;
      const cleanupErrors = releaseAll(cleanups);
      try {
        throwCleanupErrors(cleanupErrors, "@soeditor/search cleanup failed");
      } finally {
        controllers.delete(output);
      }
    };
  },
});

export function getSearchOutput(editor: LexicalEditor): SearchOutput {
  return getExtensionDependencyFromEditor(editor, SearchExtension).output;
}

function normalizeSearchConfig(config: SearchConfig): SearchConfig {
  assertSearchPlainRecord(config, "config", ["maxMatches", "visualTheme"]);
  if (
    !Number.isSafeInteger(config.maxMatches) ||
    config.maxMatches < 1 ||
    config.maxMatches > 50_000
  ) {
    throw new TypeError(
      "@soeditor/search maxMatches must be a safe integer between 1 and 50000",
    );
  }
  return Object.freeze({
    maxMatches: config.maxMatches,
    visualTheme: normalizeSearchVisualTheme(config.visualTheme),
  });
}

function releaseAll(cleanups: readonly (() => void)[]): readonly unknown[] {
  const errors: unknown[] = [];
  for (let index = cleanups.length - 1; index >= 0; index -= 1) {
    try {
      cleanups[index]!();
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
