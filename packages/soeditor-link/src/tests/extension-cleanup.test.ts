import { LinkExtension as LexicalLinkExtension } from "@lexical/link";
import { describe, expect, it, vi } from "vitest";

import { createEditor } from "@soeditor/core";
import { LinkExtension } from "../extension.js";
import { DEFAULT_LINK_VISUAL_THEME } from "../presentation/visual-theme.js";

describe("Link Extension cleanup", () => {
  it("releases every resource after an adapter cleanup fails and makes old cleanup inert", () => {
    const editor = createEditor({ extensions: [LexicalLinkExtension] });
    const failure = new Error("adapter cleanup failed");
    const releaseAdapter = vi.fn(() => {
      throw failure;
    });
    const state = {
      getInitResult: () => ({
        visualTheme: DEFAULT_LINK_VISUAL_THEME,
        validateUrl: undefined,
        attributes: undefined,
      }),
      getDependency: () => ({
        output: {
          validateUrl: { peek: () => undefined, value: undefined },
          attributes: { peek: () => undefined, value: undefined },
        },
      }),
      getPeer: () => ({
        output: { registerNodeAdapter: () => releaseAdapter },
      }),
    } as unknown as Parameters<NonNullable<typeof LinkExtension.register>>[2];
    try {
      const release = LinkExtension.register!(
        editor,
        { visualTheme: DEFAULT_LINK_VISUAL_THEME },
        state,
      );
      let cleanupError: unknown;
      try {
        release();
      } catch (error) {
        cleanupError = error;
      }
      expect(cleanupError).toBeInstanceOf(AggregateError);
      expect((cleanupError as AggregateError).errors).toEqual([failure]);
      expect(releaseAdapter).toHaveBeenCalledTimes(1);
      expect(() => release()).not.toThrow();
    } finally {
      editor.dispose();
    }
  });
});
