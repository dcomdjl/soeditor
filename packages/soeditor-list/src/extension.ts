import { getExtensionDependencyFromEditor } from "@lexical/extension";
import type { LexicalEditor } from "lexical";
import {
  CheckListExtension,
  ListExtension as LexicalListExtension,
} from "@lexical/list";
import {
  configExtension,
  declarePeerDependency,
  defineExtension,
  safeCast,
} from "lexical";

import { CanvasSurfaceExtension } from "@soeditor/surface-canvas/extension";
import { registerEditorRootCssVariables } from "@soeditor/core/surface";

import {
  ListCanvasNodeAdapter,
  createListItemCanvasNodeAdapter,
} from "./canvas/list-canvas-node-adapters.js";
import { createListDomTheme } from "./document/dom-theme.js";
import { registerListCommands } from "./editing/commands.js";
import {
  type ListPresentationMetricsInput,
  type ListRenderPlan,
  createListRenderPlan,
  listRenderPlanToDomCssVariables,
  normalizeListPresentationMetrics,
} from "./presentation/render-plan.js";
import {
  DEFAULT_LIST_VISUAL_THEME,
  normalizeListVisualTheme,
  type ListVisualThemeInput,
} from "./presentation/visual-theme.js";

export interface ListConfig {
  readonly visualTheme?: ListVisualThemeInput;
  readonly metrics?: ListPresentationMetricsInput;
  readonly hasStrictIndent?: boolean;
  readonly shouldPreserveNumbering?: boolean;
  readonly disableTakeFocusOnClick?: boolean;
}

interface NormalizedListInit {
  readonly renderPlan: ListRenderPlan;
  readonly hasStrictIndent: boolean;
  readonly shouldPreserveNumbering: boolean;
  readonly disableTakeFocusOnClick: boolean;
}

function normalizeBooleanOption(
  value: boolean | undefined,
  fallback: boolean,
  name: string,
): boolean {
  if (value === undefined) return fallback;
  if (typeof value !== "boolean") {
    throw new TypeError(`@soeditor/list ${name} must be a boolean`);
  }
  return value;
}

function normalizeListConfig(config: ListConfig): NormalizedListInit {
  const theme = normalizeListVisualTheme(config.visualTheme);
  const metrics = normalizeListPresentationMetrics(config.metrics);
  return Object.freeze({
    renderPlan: createListRenderPlan(theme, metrics),
    hasStrictIndent: normalizeBooleanOption(
      config.hasStrictIndent,
      true,
      "hasStrictIndent",
    ),
    shouldPreserveNumbering: normalizeBooleanOption(
      config.shouldPreserveNumbering,
      true,
      "shouldPreserveNumbering",
    ),
    disableTakeFocusOnClick: normalizeBooleanOption(
      config.disableTakeFocusOnClick,
      false,
      "disableTakeFocusOnClick",
    ),
  });
}

export const ListExtension = defineExtension({
  name: "@soeditor/list",
  config: safeCast<ListConfig>({
    visualTheme: DEFAULT_LIST_VISUAL_THEME,
  }),
  dependencies: [
    configExtension(LexicalListExtension, {
      hasStrictIndent: true,
      shouldPreserveNumbering: true,
    }),
    CheckListExtension,
  ],
  peerDependencies: [
    declarePeerDependency<typeof CanvasSurfaceExtension>(
      CanvasSurfaceExtension.name,
    ),
  ],
  theme: createListDomTheme(),
  init(_editorConfig, config) {
    return normalizeListConfig(config);
  },
  build(_editor, _config, state): ListRenderPlan {
    return state.getInitResult().renderPlan;
  },
  register(editor, _config, state) {
    const canvas = state.getPeer<typeof CanvasSurfaceExtension>(
      CanvasSurfaceExtension.name,
    );
    const lexicalList = state.getDependency(LexicalListExtension).output;
    const lexicalCheckList = state.getDependency(CheckListExtension).output;
    const {
      renderPlan,
      hasStrictIndent,
      shouldPreserveNumbering,
      disableTakeFocusOnClick,
    } = state.getInitResult();
    // Acquired in order, released in reverse. A failure while acquiring rolls
    // back what was already taken; a failing cleanup never skips the others.
    const cleanups: Array<() => void> = [];
    const releaseAll = (): unknown[] => {
      const errors: unknown[] = [];
      for (const cleanup of cleanups.splice(0).reverse()) {
        try {
          cleanup();
        } catch (error) {
          errors.push(error);
        }
      }
      return errors;
    };
    try {
      const prevStrictIndent = lexicalList.hasStrictIndent.peek();
      if (prevStrictIndent !== hasStrictIndent) {
        lexicalList.hasStrictIndent.value = hasStrictIndent;
        cleanups.push(() => {
          lexicalList.hasStrictIndent.value = prevStrictIndent;
        });
      }
      const prevPreserveNumbering = lexicalList.shouldPreserveNumbering.peek();
      if (prevPreserveNumbering !== shouldPreserveNumbering) {
        lexicalList.shouldPreserveNumbering.value = shouldPreserveNumbering;
        cleanups.push(() => {
          lexicalList.shouldPreserveNumbering.value = prevPreserveNumbering;
        });
      }
      const prevDisableFocus = lexicalCheckList.disableTakeFocusOnClick.peek();
      if (prevDisableFocus !== disableTakeFocusOnClick) {
        lexicalCheckList.disableTakeFocusOnClick.value =
          disableTakeFocusOnClick;
        cleanups.push(() => {
          lexicalCheckList.disableTakeFocusOnClick.value = prevDisableFocus;
        });
      }
      cleanups.push(registerListCommands(editor));
      cleanups.push(
        registerEditorRootCssVariables(
          editor,
          listRenderPlanToDomCssVariables(renderPlan),
        ),
      );
      if (canvas !== undefined) {
        cleanups.push(canvas.output.registerNodeAdapter(ListCanvasNodeAdapter));
        cleanups.push(
          canvas.output.registerNodeAdapter(
            createListItemCanvasNodeAdapter(renderPlan),
          ),
        );
      }
    } catch (error) {
      const errors = [error, ...releaseAll()];
      throw errors.length === 1
        ? error
        : new AggregateError(errors, "@soeditor/list registration failed");
    }
    return () => {
      const errors = releaseAll();
      if (errors.length > 0) {
        throw new AggregateError(
          errors,
          "@soeditor/list registration cleanup failed",
        );
      }
    };
  },
});

/** The same immutable recipe used by this editor's DOM, Canvas, and export adapters. */
export function getListRenderPlan(editor: LexicalEditor): ListRenderPlan {
  return getExtensionDependencyFromEditor(editor, ListExtension).output;
}
