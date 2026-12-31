// @vitest-environment happy-dom

import { $createHeadingNode, HeadingNode } from "@lexical/rich-text";
import { $createParagraphNode, $createTextNode, $getRoot } from "lexical";
import { describe, expect, it, vi } from "vitest";

import { createEditor } from "@soeditor/core";

import { OutlineExtension } from "../index.js";
import { createOutlineController } from "../plugins/outline/index.js";
import { mountOutlineView } from "../ui/dom/index.js";

function setupEditor() {
  const editor = createEditor({
    namespace: "outline-dom-view-test",
    nodes: [HeadingNode],
    extensions: [OutlineExtension],
  });
  editor.update(
    () => {
      $getRoot()
        .clear()
        .append(
          $createHeadingNode("h1").append($createTextNode("第一章 引言")),
          $createParagraphNode().append($createTextNode("正文内容")),
          $createHeadingNode("h2").append($createTextNode("背景介绍")),
          $createHeadingNode("h1").append($createTextNode("第二章 实现")),
        );
    },
    { discrete: true },
  );
  return editor;
}

describe("@soeditor/outline/ui/dom default view", () => {
  it("validates mount preconditions and preserves external controller ownership", () => {
    const editor = setupEditor();
    const disconnected = document.createElement("div");
    expect(() => mountOutlineView({ editor, container: disconnected })).toThrow(
      /connected/,
    );

    const container = document.createElement("div");
    document.body.append(container);

    const controller = createOutlineController(editor);
    const unmountController = controller.mount();

    const view = mountOutlineView({ controller, container });
    expect(() => mountOutlineView({ controller, container })).toThrow(
      /already mounted/,
    );

    expect(container.querySelectorAll('[role="treeitem"]')).toHaveLength(3);

    // Disposing the view must not dispose an externally owned controller.
    view.dispose();
    view.dispose(); // idempotent
    expect(controller.getState().disposed).toBe(false);
    expect(controller.getState().mounted).toBe(true);
    expect(container.children).toHaveLength(0);

    unmountController();
    controller.dispose();
    container.remove();
    editor.dispose();
  });

  it("supports search highlighting, keyboard tree navigation, inline rename, menu actions, and Escape focus restore", () => {
    const editor = setupEditor();
    const triggerButton = document.createElement("button");
    triggerButton.textContent = "打开大纲";
    document.body.append(triggerButton);
    triggerButton.focus();

    const container = document.createElement("div");
    document.body.append(container);
    const onClose = vi.fn();

    const view = mountOutlineView({
      editor,
      container,
      onClose,
      preserveDOMFocusOnNavigate: true,
    });

    // Search filters rows and highlights matched substring with <mark>.
    const searchInput = container.querySelector<HTMLInputElement>(
      ".soeditor-outline-search-input",
    )!;
    searchInput.value = "背景";
    searchInput.dispatchEvent(new Event("input", { bubbles: true }));
    expect(container.querySelectorAll('[role="treeitem"]')).toHaveLength(2);
    expect(
      container.querySelector("mark.soeditor-outline-match")?.textContent,
    ).toBe("背景");

    // Clear filter restores all 3 rows.
    container
      .querySelector<HTMLButtonElement>(".soeditor-outline-search-clear")!
      .click();
    expect(container.querySelectorAll('[role="treeitem"]')).toHaveLength(3);

    // Keyboard ArrowDown & F2 inline rename.
    view.focus();
    const tree = container.querySelector<HTMLElement>('[role="tree"]')!;
    tree.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
    );
    expect(view.controller.getState().focusedKey).toBe(
      view.controller.getState().viewModel.rows[1]?.key,
    );

    tree.dispatchEvent(
      new KeyboardEvent("keydown", { key: "F2", bubbles: true }),
    );
    const renameInput = container.querySelector<HTMLInputElement>(
      ".soeditor-outline-rename-input",
    )!;
    expect(renameInput).not.toBeNull();
    renameInput.value = "背景与目标";
    renameInput.dispatchEvent(new Event("input", { bubbles: true }));
    renameInput.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
    expect(view.controller.getState().snapshot.entries[1]?.text).toBe(
      "背景与目标",
    );

    // Open action menu and remove heading ("从大纲移除").
    const moreButtons = container.querySelectorAll<HTMLButtonElement>(
      'button[aria-haspopup="menu"]',
    );
    moreButtons[1]!.click();
    const menuItems = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
    );
    const removeItem = menuItems.find(
      (item) => item.textContent === "从大纲移除",
    );
    expect(removeItem).toBeDefined();
    removeItem!.click();
    expect(view.controller.getState().snapshot.entries).toHaveLength(2);

    // Escape closes panel and restores previous focus.
    view.focus();
    view.element.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(triggerButton);

    triggerButton.remove();
    container.remove();
    editor.dispose();
  });
});
