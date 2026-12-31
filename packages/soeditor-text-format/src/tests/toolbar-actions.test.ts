// @vitest-environment happy-dom
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $getSelection,
  type LexicalEditor,
} from "lexical";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createTestEditor } from "@soeditor/testing";
import {
  TextFormatExtension,
  REGISTER_TEXT_FORMAT_TOOLBAR_ACTION_COMMAND,
  REMOVE_TEXT_FORMAT_TOOLBAR_ACTION_COMMAND,
  registerTextFormatToolbarAction,
  type TextFormatToolbarAction,
} from "../index.js";
import { createTextFormatToolbarController } from "../plugins/selection-toolbar/controller.js";
import { createTextFormatToolbarActionRegistry } from "../editing/toolbar-actions.js";
import { mountTextFormatToolbarDOM } from "../ui/dom/toolbar.js";
import { runToolbarAction } from "@soeditor/toolbar/ui/dom";

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

function fixture() {
  const editor = createTestEditor(TextFormatExtension);
  const container = document.createElement("div");
  container.tabIndex = 0;
  document.body.append(container);
  container.focus();
  const controller = createTextFormatToolbarController(editor);
  cleanups.push(() => {
    controller.dispose();
    editor.dispose();
    container.remove();
  });
  const unmount = controller.mount({ container, surfaceMode: "canvas" });
  cleanups.push(unmount);
  const select = (start = 0, end = 6) =>
    editor.update(
      () => {
        const text = $getRoot().getAllTextNodes()[0]!;
        text.select(start, end);
      },
      { discrete: true },
    );
  editor.update(
    () => {
      const text = $createTextNode("source");
      $getRoot().clear().append($createParagraphNode().append(text));
      text.select(0, 6);
    },
    { discrete: true },
  );
  return { editor, container, controller, select };
}

function action(
  id: string,
  execute: (editor: LexicalEditor) => boolean = () => true,
): TextFormatToolbarAction {
  return { id, label: `Action ${id}`, execute };
}

describe("selection toolbar action contributions", () => {
  it("registers transient public-command actions in insertion order without document fields", () => {
    const f = fixture();
    const before = f.editor.getEditorState().toJSON();
    const first = action("first");
    const second = { ...action("second"), icon: "✎" };
    expect(
      f.editor.dispatchCommand(REGISTER_TEXT_FORMAT_TOOLBAR_ACTION_COMMAND, {
        action: first,
      }),
    ).toBe(true);
    const release = registerTextFormatToolbarAction(f.editor, second);
    cleanups.push(release);
    expect(f.controller.getSnapshot()?.actions).toEqual([
      { id: "first", label: "Action first", enabled: true, focus: "preserve" },
      {
        id: "second",
        label: "Action second",
        icon: "✎",
        enabled: true,
        focus: "preserve",
      },
    ]);
    expect(f.editor.getEditorState().toJSON()).toEqual(before);
    release();
    expect(f.controller.getSnapshot()?.actions.map(({ id }) => id)).toEqual([
      "first",
    ]);
  });

  it("rejects duplicate IDs and protects a replacement from an obsolete owner's cleanup", () => {
    const f = fixture();
    const first = action("shared");
    const releaseFirst = registerTextFormatToolbarAction(f.editor, first);
    expect(
      f.editor.dispatchCommand(REMOVE_TEXT_FORMAT_TOOLBAR_ACTION_COMMAND, {
        id: "missing",
        owner: first,
      }),
    ).toBe(false);
    expect(() =>
      registerTextFormatToolbarAction(f.editor, action("shared")),
    ).toThrow(/duplicate/);
    expect(
      f.editor.dispatchCommand(REMOVE_TEXT_FORMAT_TOOLBAR_ACTION_COMMAND, {
        id: "shared",
        owner: { ...first },
      }),
    ).toBe(false);
    expect(
      f.editor.dispatchCommand(REMOVE_TEXT_FORMAT_TOOLBAR_ACTION_COMMAND, {
        id: "shared",
        owner: first,
      }),
    ).toBe(true);
    const second = action("shared");
    const releaseSecond = registerTextFormatToolbarAction(f.editor, second);
    releaseFirst();
    releaseFirst();
    expect(f.controller.getSnapshot()?.actions.map(({ id }) => id)).toEqual([
      "shared",
    ]);
    releaseSecond();
    expect(f.controller.getSnapshot()?.actions).toEqual([]);
  });

  it("rejects stale selections and registry sessions before running the callback", () => {
    const f = fixture();
    const execute = vi.fn(() => true);
    registerTextFormatToolbarAction(f.editor, action("host", execute));
    const selectedSession = f.controller.getSnapshot()!.sessionId;
    f.select(1, 4);
    expect(f.controller.runAction("host", selectedSession)).toEqual({
      status: "rejected",
      reason: "stale-selection",
    });
    const registeredSession = f.controller.getSnapshot()!.sessionId;
    registerTextFormatToolbarAction(f.editor, action("another"));
    expect(f.controller.runAction("host", registeredSession)).toEqual({
      status: "rejected",
      reason: "stale-selection",
    });
    expect(execute).not.toHaveBeenCalled();
    expect(
      f.controller.runAction("host", f.controller.getSnapshot()!.sessionId),
    ).toEqual({ status: "executed", focus: "preserve" });
    expect(execute).toHaveBeenCalledWith(f.editor);
  });

  it("rechecks current admission and composition while allowing readonly review actions", () => {
    const f = fixture();
    let enabled = true;
    const execute = vi.fn(() => true);
    registerTextFormatToolbarAction(f.editor, {
      ...action("review", execute),
      allowReadonly: true,
      isEnabled: () => {
        expect($getSelection()?.getTextContent()).toBe("source");
        return enabled;
      },
    });
    registerTextFormatToolbarAction(f.editor, action("editing"));
    f.editor.setEditable(false);
    expect(f.controller.getSnapshot()?.canFormat).toBe(false);
    expect(
      f.controller.getSnapshot()?.actions.map(({ enabled }) => enabled),
    ).toEqual([true, false]);
    expect(
      f.controller.runAction("review", f.controller.getSnapshot()!.sessionId)
        .status,
    ).toBe("executed");
    expect(
      f.controller.runAction("editing", f.controller.getSnapshot()!.sessionId),
    ).toEqual({ status: "rejected", reason: "unavailable" });
    enabled = false;
    expect(
      f.controller.runAction("review", f.controller.getSnapshot()!.sessionId),
    ).toEqual({ status: "rejected", reason: "unavailable" });
    enabled = true;
    const composing = vi.spyOn(f.editor, "isComposing").mockReturnValue(true);
    expect(
      f.controller.runAction("review", f.controller.getSnapshot()!.sessionId),
    ).toEqual({ status: "rejected", reason: "unavailable" });
    composing.mockRestore();
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("runs host callbacks outside a Lexical context and rejects removed or closed actions", () => {
    const f = fixture();
    const release = registerTextFormatToolbarAction(
      f.editor,
      action("host", (editor) => {
        editor.update(
          () => expect($getSelection()?.getTextContent()).toBe("source"),
          { discrete: true },
        );
        return true;
      }),
    );
    const session = f.controller.getSnapshot()!.sessionId;
    f.editor.read(() =>
      expect(() => f.controller.runAction("host", session)).toThrow(
        /outside a Lexical/,
      ),
    );
    expect(f.controller.runAction("host", session).status).toBe("executed");
    release();
    expect(
      f.controller.runAction("host", f.controller.getSnapshot()!.sessionId),
    ).toEqual({ status: "rejected", reason: "unavailable" });
    f.controller.close();
    expect(f.controller.runAction("host", session)).toEqual({
      status: "rejected",
      reason: "stale-selection",
    });
  });

  it("does not execute or enqueue a host callback from an editor commit observer", async () => {
    const f = fixture();
    const execute = vi.fn(() => true);
    registerTextFormatToolbarAction(f.editor, action("host", execute));
    const results: unknown[] = [];
    const release = f.editor.registerUpdateListener(() => {
      const snapshot = f.controller.getSnapshot();
      if (snapshot !== null)
        results.push(f.controller.runAction("host", snapshot.sessionId));
    });
    cleanups.push(release);
    f.select(1, 3);
    await Promise.resolve();
    expect(execute).not.toHaveBeenCalled();
    expect(results).toEqual([{ status: "rejected", reason: "unavailable" }]);
  });

  it("renders appended actions in the default view and gives readonly actions a keyboard tab stop", () => {
    const f = fixture();
    const execute = vi.fn(() => true);
    registerTextFormatToolbarAction(f.editor, {
      ...action("review", execute),
      allowReadonly: true,
    });
    const overlay = document.createElement("div");
    document.body.append(overlay);
    const releaseUI = mountTextFormatToolbarDOM({
      controller: f.controller,
      container: f.container,
      overlayRoot: overlay,
      onFocusEditor: () => f.container.focus(),
    });
    cleanups.push(() => {
      releaseUI();
      overlay.remove();
    });
    expect(
      [...overlay.querySelectorAll("button")].map(
        (button) => button.dataset.format ?? button.dataset.action,
      ),
    ).toEqual(["bold", "italic", "underline", "review"]);
    f.editor.setEditable(false);
    const button = overlay.querySelector<HTMLButtonElement>(
      '[data-action="review"]',
    )!;
    expect(button.disabled).toBe(false);
    expect(button.tabIndex).toBe(0);
    button.click();
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("preserves ordinary action keyboard focus and permits deliberate focus handoff", () => {
    const toolbar = document.createElement("div");
    const button = document.createElement("button");
    const editor = document.createElement("div");
    editor.tabIndex = 0;
    const card = document.createElement("textarea");
    toolbar.append(button);
    document.body.append(toolbar, editor, card);
    cleanups.push(() => {
      toolbar.remove();
      editor.remove();
      card.remove();
    });
    button.focus();
    runToolbarAction(toolbar, () => editor.focus());
    expect(document.activeElement).toBe(button);
    runToolbarAction(toolbar, () => card.focus(), {
      restoreFocus: false,
    });
    expect(document.activeElement).toBe(card);
  });

  it("keeps editor-owned contributions across Surface controller remounts and rejects invalid registration", () => {
    const f = fixture();
    const release = registerTextFormatToolbarAction(
      f.editor,
      action("persistent"),
    );
    expect(
      f.editor.dispatchCommand(REGISTER_TEXT_FORMAT_TOOLBAR_ACTION_COMMAND, {
        action: {
          ...action("invalid"),
          execute: undefined,
        } as unknown as TextFormatToolbarAction,
      }),
    ).toBe(false);
    f.controller.unmount();
    expect(f.controller.getSnapshot()).toBeNull();
    cleanups.push(
      f.controller.mount({ container: f.container, surfaceMode: "canvas" }),
    );
    expect(f.controller.getSnapshot()?.actions.map(({ id }) => id)).toEqual([
      "persistent",
    ]);
    f.controller.dispose();
    f.editor.dispose();
    expect(() => release()).not.toThrow();
    expect(
      f.editor.dispatchCommand(REGISTER_TEXT_FORMAT_TOOLBAR_ACTION_COMMAND, {
        action: action("late"),
      }),
    ).toBe(false);
  });

  it("releases acquired commands if registry registration fails midway", () => {
    const f = fixture();
    const register = f.editor.registerCommand.bind(f.editor);
    const released: number[] = [];
    const failure = new Error("registration failed");
    let count = 0;
    const spy = vi
      .spyOn(f.editor, "registerCommand")
      .mockImplementation((command, listener, priority) => {
        if (++count === 2) throw failure;
        const cleanup = register(command, listener, priority);
        return () => {
          released.push(1);
          cleanup();
        };
      });
    try {
      expect(() =>
        createTextFormatToolbarActionRegistry().register(f.editor),
      ).toThrow(failure);
      expect(released).toEqual([1]);
    } finally {
      spy.mockRestore();
    }
  });
});
