// @vitest-environment happy-dom
import type { LexicalEditor } from "lexical";
import { describe, expect, it, vi } from "vitest";
import { registerImageDOMInteraction } from "../interaction/dom-interaction.js";
import { DEFAULT_IMAGE_CONFIG } from "../extension.js";

function fixture() {
  const root = document.createElement("div");
  const releaseRoot = vi.fn();
  const releaseUpdate = vi.fn();
  const releaseEditable = vi.fn();
  const editor = {
    read: vi.fn(() => null),
    registerRootListener: vi.fn((listener: (root: HTMLElement) => void) => {
      listener(root);
      return releaseRoot;
    }),
    registerUpdateListener: vi.fn(() => releaseUpdate),
    registerEditableListener: vi.fn(() => releaseEditable),
  };
  return {
    root,
    editor,
    releaseRoot,
    releaseUpdate,
    releaseEditable,
    register: () =>
      registerImageDOMInteraction(
        editor as unknown as LexicalEditor,
        DEFAULT_IMAGE_CONFIG,
      ),
  };
}

describe("image interaction acquisition", () => {
  it("rolls back earlier resources if a later listener registration fails and permits a fresh registration", () => {
    const f = fixture();
    const remove = vi.spyOn(f.root, "removeEventListener");
    f.editor.registerEditableListener.mockImplementationOnce(() => {
      throw new Error("registration failed");
    });
    expect(f.register).toThrow("registration failed");
    expect(f.releaseUpdate).toHaveBeenCalledOnce();
    expect(f.releaseRoot).toHaveBeenCalledOnce();
    expect(remove).not.toHaveBeenCalledWith(
      "pointerdown",
      expect.any(Function),
      true,
    );
    const cleanup = f.register();
    cleanup();
    expect(f.releaseRoot).toHaveBeenCalledTimes(2);
  });

  it("rejects duplicate ownership, releases every listener after cleanup failure, and isolates old cleanup", () => {
    const f = fixture();
    const oldCleanup = f.register();
    expect(f.register).toThrow(/already registered/u);
    f.releaseEditable.mockImplementationOnce(() => {
      throw new Error("release failed");
    });
    expect(oldCleanup).toThrow(/cleanup failed/u);
    expect(f.releaseRoot).toHaveBeenCalledOnce();
    expect(f.releaseUpdate).toHaveBeenCalledOnce();
    const cleanup = f.register();
    oldCleanup();
    expect(f.releaseRoot).toHaveBeenCalledOnce();
    cleanup();
    cleanup();
    expect(f.releaseRoot).toHaveBeenCalledTimes(2);
  });
});
