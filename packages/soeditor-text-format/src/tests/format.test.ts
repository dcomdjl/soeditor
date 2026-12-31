// @vitest-environment happy-dom
import {
  $createParagraphNode,
  $createTextNode,
  $createRangeSelection,
  $getRoot,
  $getSelection,
  $setSelection,
  $isRangeSelection,
  $getNodeByKey,
  $isElementNode,
  $isTextNode,
  COMMAND_PRIORITY_CRITICAL,
  SET_TEXT_FORMAT_COMMAND,
  UNDO_COMMAND,
  REDO_COMMAND,
  HISTORY_PUSH_TAG,
} from "lexical";
import { describe, expect, it } from "vitest";
import { createTestEditor } from "@soeditor/testing";
import { $getTextFormatSnapshot, toggleTextFormat } from "../editing/format.js";
import { createTextFormatToolbarController } from "../plugins/selection-toolbar/controller.js";
import { mountTextFormatToolbarDOM } from "../ui/dom/toolbar.js";
import { TextFormatExtension } from "../extension.js";

function fixture(readonly = false) {
  const editor = createTestEditor(TextFormatExtension);
  if (readonly) {
    editor.registerCommand(
      SET_TEXT_FORMAT_COMMAND,
      () => true,
      COMMAND_PRIORITY_CRITICAL,
    );
  }
  const keys: string[] = [];
  editor.update(
    () => {
      const a = $createTextNode("alpha").toggleFormat("bold");
      const b = $createTextNode("beta").toggleFormat("italic");
      const c = $createTextNode("gamma");
      keys.push(a.getKey(), b.getKey(), c.getKey());
      $getRoot()
        .clear()
        .append(
          $createParagraphNode().append(a, b),
          $createParagraphNode().append(c),
        );
    },
    { discrete: true, tag: HISTORY_PUSH_TAG },
  );
  const select = (start = 0, end = 5, backward = false, last = 2) =>
    editor.update(
      () => {
        const selection = $createRangeSelection();
        selection.anchor.set(
          keys[backward ? last : 0]!,
          backward ? end : start,
          "text",
        );
        selection.focus.set(
          keys[backward ? 0 : last]!,
          backward ? start : end,
          "text",
        );
        $setSelection(selection);
      },
      { discrete: true },
    );
  const read = () => editor.getEditorState().read($getTextFormatSnapshot);
  const container = document.createElement("div");
  container.tabIndex = 0;
  document.body.append(container);
  container.focus();
  const controller = createTextFormatToolbarController(editor);
  const release = controller.mount({
    container,
    surfaceMode: "canvas",
    canFormatSelection: () => !readonly,
  });
  return {
    editor,
    keys,
    select,
    read,
    container,
    controller,
    dispose() {
      release();
      controller.dispose();
      editor.dispose();
      container.remove();
    },
  };
}

describe("text format selection contracts", () => {
  it("rolls back a failed mount and registers only one listener on the next mount", () => {
    const f = fixture();
    try {
      f.select();
      f.controller.unmount();
      expect(() =>
        f.controller.mount({
          container: f.container,
          surfaceMode: "canvas",
          canFormatSelection: () => {
            throw new Error("host admission failed");
          },
        }),
      ).toThrow("host admission failed");
      let calls = 0;
      f.controller.mount({
        container: f.container,
        surfaceMode: "canvas",
        canFormatSelection: () => {
          calls++;
          return true;
        },
      });
      calls = 0;
      f.select(1, 3);
      expect(calls).toBe(1);
    } finally {
      f.dispose();
    }
  });
  it.each([false, true])(
    "aggregates exact source slices across paragraphs (backward=%s)",
    (backward) => {
      const f = fixture();
      try {
        f.select(2, 3, backward);
        expect(f.read()).toEqual({
          bold: "mixed",
          italic: "mixed",
          underline: "off",
        });
        expect(toggleTextFormat(f.editor, "bold")).toBe(true);
        expect(f.read()?.bold).toBe("on");
        f.editor.getEditorState().read(() => {
          const root = $getRoot();
          expect(root.getTextContent()).toBe("alphabeta\n\ngamma");
          expect(
            $isRangeSelection($getSelection()) && $getSelection()!.isBackward(),
          ).toBe(backward);
          const first = root.getFirstChildOrThrow();
          const last = root.getLastChildOrThrow();
          const firstText = $isElementNode(first)
            ? first.getFirstChild()
            : null;
          const lastText = $isElementNode(last) ? last.getLastChild() : null;
          expect($isTextNode(firstText) && firstText.hasFormat("bold")).toBe(
            true,
          );
          expect($isTextNode(lastText) && lastText.hasFormat("bold")).toBe(
            false,
          );
        });
        expect(toggleTextFormat(f.editor, "bold")).toBe(true);
        expect(f.read()?.bold).toBe("off");
        expect(f.read()?.italic).toBe("mixed");
      } finally {
        f.dispose();
      }
    },
  );

  it("ignores unselected endpoint contacts, including reverse selection", () => {
    const f = fixture();
    try {
      for (const backward of [false, true]) {
        f.select(5, 4, backward, 1);
        expect(f.read()).toEqual({
          bold: "off",
          italic: "on",
          underline: "off",
        });
      }
    } finally {
      f.dispose();
    }
  });

  it("supports the permanent toolbar's collapsed typing format without showing the floating toolbar", () => {
    const f = fixture();
    try {
      f.editor.update(
        () => {
          const node = $getNodeByKey(f.keys[2]!);
          if ($isTextNode(node)) node.select(2, 2);
        },
        { discrete: true },
      );
      expect(f.controller.getSnapshot()).toBeNull();
      expect(toggleTextFormat(f.editor, "underline")).toBe(true);
      expect(f.read()?.underline).toBe("on");
    } finally {
      f.dispose();
    }
  });

  it("retains selection for successive formats and gives each action one undo step", async () => {
    const f = fixture();
    try {
      f.select();
      for (const format of ["bold", "italic", "underline"] as const) {
        expect(
          f.controller.commit(format, f.controller.getSnapshot()!.sessionId),
        ).toEqual({ status: "committed" });
        expect(f.controller.getSnapshot()?.formats[format]).toBe("on");
      }
      f.editor.dispatchCommand(UNDO_COMMAND, undefined);
      await Promise.resolve();
      expect(f.read()).toEqual({ bold: "on", italic: "on", underline: "off" });
      f.editor.dispatchCommand(REDO_COMMAND, undefined);
      await Promise.resolve();
      expect(f.read()?.underline).toBe("on");
    } finally {
      f.dispose();
    }
  });

  it("rejects old sessions and does not revive an Escape dismissal on unrelated updates", () => {
    const f = fixture();
    try {
      f.select();
      const session = f.controller.getSnapshot()!.sessionId;
      f.select(1, 2);
      expect(f.controller.commit("bold", session)).toEqual({
        status: "rejected",
        reason: "stale-selection",
      });
      f.controller.close();
      f.editor.update(
        () => {
          const node = $getNodeByKey(f.keys[1]!);
          if ($isTextNode(node)) node.setStyle("color:red");
        },
        { discrete: true },
      );
      expect(f.controller.getSnapshot()).toBeNull();
      f.select(2, 2);
      expect(f.controller.getSnapshot()).not.toBeNull();
    } finally {
      f.dispose();
    }
  });

  it("uses the product admission rule and rejects a command consumed by readonly policy", () => {
    const f = fixture(true);
    try {
      f.select();
      expect(f.controller.getSnapshot()?.canFormat).toBe(false);
      const before = f.editor.getEditorState().toJSON();
      expect(
        f.controller.commit("bold", f.controller.getSnapshot()!.sessionId),
      ).toEqual({ status: "rejected", reason: "unavailable" });
      expect(toggleTextFormat(f.editor, "bold")).toBe(false);
      expect(f.editor.getEditorState().toJSON()).toEqual(before);
    } finally {
      f.dispose();
    }
  });

  it("renders mixed/disabled states without React and cleans independent subscriptions and mounts", () => {
    const f = fixture();
    const overlay = document.createElement("div");
    document.body.append(overlay);
    const releaseUI = mountTextFormatToolbarDOM({
      controller: f.controller,
      container: f.container,
      overlayRoot: overlay,
      onFocusEditor: () => f.container.focus(),
    });
    try {
      f.select();
      expect(
        overlay
          .querySelector('[data-format="bold"]')
          ?.getAttribute("aria-pressed"),
      ).toBe("mixed");
      f.editor.setEditable(false);
      expect(overlay.querySelector<HTMLButtonElement>("button")?.disabled).toBe(
        true,
      );
      expect(() =>
        f.controller.mount({ container: f.container, surfaceMode: "canvas" }),
      ).toThrow("already mounted");
      f.controller.unmount();
      expect(overlay.childElementCount).toBe(0);
      const release = f.controller.mount({
        container: f.container,
        surfaceMode: "canvas",
      });
      f.controller.unmount();
      release();
      f.controller.dispose();
      expect(() => f.controller.subscribe(() => {})).toThrow("disposed");
    } finally {
      releaseUI();
      overlay.remove();
      f.dispose();
    }
  });
});
