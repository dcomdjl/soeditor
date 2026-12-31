// @vitest-environment happy-dom

import {
  $createListItemNode,
  $createListNode,
  $isListItemNode,
  type ListType,
} from "@lexical/list";
import { $createTextNode, $getNodeByKey, $getRoot } from "lexical";
import { configExtension } from "@lexical/extension";
import { afterEach, describe, expect, it } from "vitest";

import { createTestEditor, layoutEditorStateForTest } from "@soeditor/testing";
import { attachDomSurface } from "@soeditor/surface-dom";

import { SOEDITOR_LIST_DOM_CLASS_NAMES } from "../document/dom-theme.js";
import { ListExtension } from "../extension.js";
import type { ListVisualTheme } from "../presentation/visual-theme.js";

describe("@soeditor/list DOM", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()!();
    }
    document.body.replaceChildren();
  });

  it("uses the official total list depth for mixed nesting beyond six levels", async () => {
    const editor = createTestEditor(ListExtension);
    cleanups.push(() => editor.dispose());
    const types: readonly ListType[] = [
      "number",
      "bullet",
      "check",
      "bullet",
      "number",
      "bullet",
      "bullet",
      "bullet",
    ];
    const listKeys: string[] = [];
    editor.update(
      () => {
        const lists = types.map((type, depth) => {
          const list = $createListNode(type).append(
            $createListItemNode().append($createTextNode(`depth ${depth + 1}`)),
          );
          listKeys.push(list.getKey());
          return list;
        });
        for (let depth = 1; depth < lists.length; depth++) {
          lists[depth - 1]!.append($createListItemNode().append(lists[depth]!));
        }
        $getRoot().clear().append(lists[0]!);
      },
      { discrete: true },
    );

    const root = document.createElement("div");
    document.body.appendChild(root);
    const surface = attachDomSurface(editor, { mode: "dom", root });
    cleanups.push(() => surface.dispose());
    await surface.ready;

    for (const [depth, key] of listKeys.entries()) {
      if (types[depth] !== "number") {
        expect(
          editor.getElementByKey(key)?.classList.contains(`ul${depth % 3}`),
        ).toBe(true);
      }
    }
    expect(
      layoutEditorStateForTest(editor).blocks.map(
        (block) => block.marker?.text,
      ),
    ).toEqual(["1.", "◦", "☐", "•", "1.", "▪", "•", "◦"]);

    const movedKey = listKeys[7]!;
    editor.update(
      () => {
        $getRoot().append($getNodeByKey(movedKey)!);
      },
      { discrete: true },
    );
    const moved = editor.getElementByKey(movedKey)!;
    expect(moved.classList.contains("ul0")).toBe(true);
    expect(moved.classList.contains("ul1")).toBe(false);
    expect(layoutEditorStateForTest(editor).blocks.at(-1)?.marker?.text).toBe(
      "•",
    );
  });

  it("keeps official list/checklist semantics and updates visual state classes", async () => {
    const editor = createTestEditor(ListExtension);
    cleanups.push(() => editor.dispose());
    let itemKey = "";
    editor.update(
      () => {
        const item = $createListItemNode(false);
        itemKey = item.getKey();
        item.append($createTextNode("task"));
        const wrapper = $createListItemNode().append(
          $createListNode("bullet").append(
            $createListItemNode().append($createTextNode("nested")),
          ),
        );
        $getRoot()
          .clear()
          .append($createListNode("check").append(item, wrapper));
      },
      { discrete: true },
    );

    const root = document.createElement("div");
    document.body.appendChild(root);
    const surface = attachDomSurface(editor, { mode: "dom", root });
    cleanups.push(() => surface.dispose());
    await surface.ready;

    const checklist = root.querySelector("ul");
    expect(
      checklist?.classList.contains(SOEDITOR_LIST_DOM_CLASS_NAMES.checklist),
    ).toBe(true);
    const items = root.querySelectorAll("li");
    const item = items[0];
    const wrapper = items[1];
    expect(item?.getAttribute("role")).toBe("checkbox");
    expect(item?.getAttribute("tabindex")).toBe("-1");
    expect(item?.getAttribute("aria-checked")).toBe("false");
    expect(
      item?.classList.contains(SOEDITOR_LIST_DOM_CLASS_NAMES.itemUnchecked),
    ).toBe(true);
    expect(
      wrapper?.classList.contains(SOEDITOR_LIST_DOM_CLASS_NAMES.nestedItem),
    ).toBe(true);
    expect(wrapper?.hasAttribute("role")).toBe(false);
    expect(wrapper?.hasAttribute("aria-checked")).toBe(false);

    item?.focus();
    const space = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      code: "Space",
      key: " ",
    });
    item?.dispatchEvent(space);
    await new Promise<void>((resolve) => queueMicrotask(resolve));

    expect(space.defaultPrevented).toBe(true);
    expect(item?.getAttribute("aria-checked")).toBe("true");
    expect(
      item?.classList.contains(SOEDITOR_LIST_DOM_CLASS_NAMES.itemChecked),
    ).toBe(true);
    expect(
      item?.classList.contains(SOEDITOR_LIST_DOM_CLASS_NAMES.itemUnchecked),
    ).toBe(false);
    editor.getEditorState().read(() => {
      const node = $getNodeByKey(itemKey);
      expect($isListItemNode(node) && node.getChecked()).toBe(true);
    });

    editor.setEditable(false);
    expect(root.getAttribute("contenteditable")).toBe("false");
    const readonlySpace = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      code: "Space",
      key: " ",
    });
    item?.dispatchEvent(readonlySpace);
    await new Promise<void>((resolve) => queueMicrotask(resolve));

    expect(readonlySpace.defaultPrevented).toBe(false);
    expect(item?.getAttribute("role")).toBe("checkbox");
    expect(item?.getAttribute("aria-checked")).toBe("true");
    editor.getEditorState().read(() => {
      const node = $getNodeByKey(itemKey);
      expect($isListItemNode(node) && node.getChecked()).toBe(true);
    });
  });

  it("applies a configured theme to each DOM root and restores prior inline variables on detach", async () => {
    const visualTheme: ListVisualTheme = {
      markerColor: "#334155",
      orderedMarkerFontWeight: 725,
      checkedTextColor: "#475569",
      checklist: {
        accent: "#7c3aed",
        foreground: "#f5f3ff",
        border: "#a78bfa",
        surface: "#faf5ff",
        hoverSurface: "#f3e8ff",
        focusSurface: "#ede9fe",
        focusRing: "rgba(124, 58, 237, 0.24)",
        hoverShadow: "rgba(124, 58, 237, 0.3)",
      },
    };
    const editor = createTestEditor(
      configExtension(ListExtension, { visualTheme }),
    );
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append(
            $createListNode("check").append(
              $createListItemNode(false).append($createTextNode("task")),
            ),
          );
      },
      { discrete: true },
    );

    const first = document.createElement("div");
    first.style.setProperty(
      "--soeditor-list-accent-color",
      "#111827",
      "important",
    );
    document.body.appendChild(first);
    const firstSurface = attachDomSurface(editor, {
      mode: "dom",
      root: first,
    });
    await firstSurface.ready;
    expect(first.style.getPropertyValue("--soeditor-list-accent-color")).toBe(
      "#7c3aed",
    );
    expect(
      first.style.getPropertyPriority("--soeditor-list-accent-color"),
    ).toBe("");
    expect(
      first.style.getPropertyValue("--soeditor-list-ordered-marker-weight"),
    ).toBe("725");
    expect(
      first.style.getPropertyValue("--soeditor-list-hover-shadow-color"),
    ).toBe("rgba(124, 58, 237, 0.3)");

    firstSurface.dispose();
    expect(first.style.getPropertyValue("--soeditor-list-accent-color")).toBe(
      "#111827",
    );
    expect(
      first.style.getPropertyPriority("--soeditor-list-accent-color"),
    ).toBe("important");
    expect(
      first.style.getPropertyValue("--soeditor-list-ordered-marker-weight"),
    ).toBe("");

    const second = document.createElement("div");
    document.body.appendChild(second);
    const secondSurface = attachDomSurface(editor, {
      mode: "dom",
      root: second,
    });
    cleanups.push(() => secondSurface.dispose());
    await secondSurface.ready;
    expect(second.style.getPropertyValue("--soeditor-list-accent-color")).toBe(
      "#7c3aed",
    );
    expect(
      second.style.getPropertyValue("--soeditor-list-accent-foreground-color"),
    ).toBe("#f5f3ff");
  });
});
