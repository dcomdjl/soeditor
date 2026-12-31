import { ListExtension as LexicalListExtension } from "@lexical/list";
import { describe, expect, it, vi } from "vitest";

import { createEditor } from "@soeditor/core";
import { ListExtension } from "../extension.js";
import { createListRenderPlan } from "../presentation/render-plan.js";
import { DEFAULT_LIST_VISUAL_THEME } from "../presentation/visual-theme.js";

describe("List Extension cleanup", () => {
  it("releases every resource after an adapter cleanup fails and makes old cleanup inert", () => {
    const editor = createEditor({ extensions: [LexicalListExtension] });
    const plan = createListRenderPlan(DEFAULT_LIST_VISUAL_THEME);
    const failure = new Error("adapter cleanup failed");
    const releaseAdapter = vi.fn(() => {
      throw failure;
    });
    const state = {
      getInitResult: () => ({
        renderPlan: plan,
        hasStrictIndent: true,
        shouldPreserveNumbering: true,
        disableTakeFocusOnClick: false,
      }),
      getDependency: () => ({
        output: {
          hasStrictIndent: { peek: () => true, value: true },
          shouldPreserveNumbering: { peek: () => true, value: true },
          disableTakeFocusOnClick: { peek: () => false, value: false },
        },
      }),
      getPeer: () => ({
        output: { registerNodeAdapter: () => releaseAdapter },
      }),
    } as unknown as Parameters<NonNullable<typeof ListExtension.register>>[2];
    try {
      const release = ListExtension.register!(
        editor,
        { visualTheme: DEFAULT_LIST_VISUAL_THEME },
        state,
      );
      let cleanupError: unknown;
      try {
        release();
      } catch (error) {
        cleanupError = error;
      }
      expect(cleanupError).toBeInstanceOf(AggregateError);
      expect((cleanupError as AggregateError).errors).toEqual([
        failure,
        failure,
      ]);
      expect(releaseAdapter).toHaveBeenCalledTimes(2);
      expect(() => release()).not.toThrow();
    } finally {
      editor.dispose();
    }
  });
});
