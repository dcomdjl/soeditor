// @vitest-environment happy-dom
// @vitest-environment-options {"settings":{"enableIframePageLoading":true}}

import { $generateNodesFromDOMViaExtension } from "@lexical/html";

import {
  $createParagraphNode,
  $createTextNode,
  $getSelection,
  $getRoot,
  $isElementNode,
  $isLineBreakNode,
  CLEAR_HISTORY_COMMAND,
  HISTORY_PUSH_TAG,
  KEY_ENTER_COMMAND,
  REDO_COMMAND,
  $setSelection,
  UNDO_COMMAND,
} from "lexical";
import { afterEach, describe, expect, it } from "vitest";

import { createEditor } from "@soeditor/core";
import { attachDomSurface } from "@soeditor/surface-dom";
import {
  TableExtension,
  $createTableNodeWithDimensions,
  $isTableCellNode,
  $isTableNode,
  $isTableRowNode,
} from "@lexical/table";

import { INSERT_PAGE_BREAK_COMMAND } from "../commands.js";
import { PagesExtension } from "../extension.js";
import {
  $createPageBreakNode,
  $isPageBreakNode,
  PAGE_BREAK_DOM_ATTRIBUTE,
  PageBreakNode,
} from "./page-break-node.js";
import {
  $createPageSectionNode,
  $getPageHeader,
  $isPageSectionNode,
} from "../document/page-section-node.js";

describe("PageBreakNode", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()!();
    }
    document.body.replaceChildren();
  });

  it("round-trips as an inline Lexical hard boundary and renders in DOM", async () => {
    const editor = createEditor({ extensions: [PagesExtension] });
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const page = $createPageSectionNode();
        const paragraph = page.getFirstChild();
        if (!$isElementNode(paragraph)) {
          throw new Error("expected PageSectionNode paragraph");
        }
        paragraph.append(
          $createTextNode("before"),
          $createPageBreakNode(),
          $createTextNode("after"),
        );
        $getRoot().clear().append(page);
      },
      { discrete: true },
    );

    const json = editor.getEditorState().toJSON();
    const serializedParagraph = (
      json.root.children[0] as unknown as {
        readonly children: readonly {
          readonly children?: readonly { readonly type: string }[];
        }[];
      }
    ).children[0];
    expect(serializedParagraph?.children?.map((node) => node.type)).toEqual([
      "text",
      "page-break",
      "text",
    ]);

    const restored = createEditor({ extensions: [PagesExtension] });
    cleanups.push(() => restored.dispose());
    restored.setEditorState(restored.parseEditorState(json));
    restored.getEditorState().read(() => {
      const page = $getRoot().getFirstChild();
      if (!$isPageSectionNode(page)) {
        throw new Error("expected restored PageSectionNode");
      }
      const paragraph = page.getFirstChild();
      if (!$isElementNode(paragraph)) {
        throw new Error("expected restored body paragraph");
      }
      const boundary = paragraph.getChildAtIndex(1);
      expect(boundary).toBeInstanceOf(PageBreakNode);
      expect($isPageBreakNode(boundary)).toBe(true);
      expect($isLineBreakNode(boundary)).toBe(true);
      expect(page.getTextContent()).toBe("before\nafter");
    });

    const root = document.createElement("div");
    document.body.appendChild(root);
    const surface = attachDomSurface(restored, { mode: "dom", root });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    expect(root.querySelector(`[${PAGE_BREAK_DOM_ATTRIBUTE}]`)).not.toBeNull();
  });

  it("imports page-break markers from detached and foreign-realm DOM", () => {
    const editor = createEditor({ extensions: [PagesExtension] });
    const iframe = document.createElement("iframe");
    document.body.appendChild(iframe);
    const foreignDocument = iframe.contentDocument;
    if (foreignDocument === null) {
      throw new Error("expected iframe document");
    }
    expect(iframe.contentWindow).not.toBe(window);
    cleanups.push(
      () => iframe.remove(),
      () => editor.dispose(),
    );
    const detachedDocument = document.implementation.createHTMLDocument("");
    expect(detachedDocument.defaultView).toBeNull();
    const elements = [
      detachedDocument.createElement("br"),
      foreignDocument.createElement("br"),
    ];

    editor.update(
      () => {
        for (const element of elements) {
          element.setAttribute(PAGE_BREAK_DOM_ATTRIBUTE, "");
          const source = element.ownerDocument;
          const paragraph = source.createElement("p");
          paragraph.append(element);
          source.body.append(paragraph);
          const importedRoot = $generateNodesFromDOMViaExtension(source)[0];
          const imported = $isElementNode(importedRoot)
            ? importedRoot.getFirstDescendant()
            : importedRoot;
          expect($isPageBreakNode(imported)).toBe(true);
        }
      },
      { discrete: true },
    );
  });

  it("inserts through commands and shares normal undo/redo history", () => {
    const editor = createEditor({ extensions: [PagesExtension] });
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const page = $createPageSectionNode();
        const paragraph = page.getFirstChild();
        if (!$isElementNode(paragraph)) {
          throw new Error("expected PageSectionNode paragraph");
        }
        const text = $createTextNode("beforeafter");
        paragraph.append(text);
        $getRoot().clear().append(page);
        text.select(6, 6);
      },
      { discrete: true },
    );
    editor.dispatchCommand(CLEAR_HISTORY_COMMAND, undefined);
    editor.read(() => undefined);
    editor.update(
      () => {
        const selection = $getSelection();
        if (selection !== null) {
          $setSelection(selection.clone());
        }
      },
      { discrete: true, tag: HISTORY_PUSH_TAG },
    );

    expect(editor.dispatchCommand(INSERT_PAGE_BREAK_COMMAND, undefined)).toBe(
      true,
    );
    expect(editor.read(() => $getRoot().getTextContent())).toBe(
      "before\nafter",
    );
    expect(editor.dispatchCommand(UNDO_COMMAND, undefined)).toBe(true);
    editor.read(() => undefined);
    expect(editor.read(() => $getRoot().getTextContent())).toBe("beforeafter");
    expect(editor.dispatchCommand(REDO_COMMAND, undefined)).toBe(true);
    editor.read(() => undefined);
    expect(editor.read(() => $getRoot().getTextContent())).toBe(
      "before\nafter",
    );
  });

  it("inserts inside a nested structural cell for Core boundary resolution", () => {
    const editor = createEditor({
      extensions: [PagesExtension, TableExtension],
    });
    cleanups.push(() => editor.dispose());
    let paragraphKey = "";
    editor.update(
      () => {
        const page = $createPageSectionNode();
        const table = $createTableNodeWithDimensions(2, 1, false);
        const row = table.getFirstChild();
        if (!$isTableRowNode(row)) {
          throw new Error("expected first table row");
        }
        const cell = row.getFirstChild();
        if (!$isTableCellNode(cell)) {
          throw new Error("expected first table cell");
        }
        const paragraph = cell.getFirstChild();
        if (!$isElementNode(paragraph)) {
          throw new Error("expected first cell paragraph");
        }
        paragraphKey = paragraph.getKey();
        const text = $createTextNode("nested body");
        paragraph.clear().append(text);
        page.clear().append(table);
        $getRoot().clear().append(page);
        text.selectEnd();
      },
      { discrete: true },
    );

    expect(editor.dispatchCommand(INSERT_PAGE_BREAK_COMMAND, undefined)).toBe(
      true,
    );
    editor.read(() => undefined);
    editor.getEditorState().read(() => {
      const page = $getRoot().getFirstChild();
      if (!$isPageSectionNode(page)) {
        throw new Error("expected PageSectionNode");
      }
      const table = page.getFirstChild();
      if (!$isTableNode(table)) {
        throw new Error("expected table");
      }
      const row = table.getFirstChild();
      if (!$isTableRowNode(row)) {
        throw new Error("expected table row");
      }
      const cell = row.getFirstChild();
      if (!$isTableCellNode(cell)) {
        throw new Error("expected table cell");
      }
      const paragraph = cell.getFirstChild();
      expect(paragraph?.getKey()).toBe(paragraphKey);
      expect(
        $isElementNode(paragraph) &&
          paragraph.getChildren().some($isPageBreakNode),
      ).toBe(true);
    });
  });

  it("maps Ctrl/Cmd+Enter only inside a PageSectionNode body", () => {
    const editor = createEditor({ extensions: [PagesExtension] });
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const page = $createPageSectionNode();
        const paragraph = page.getFirstChild();
        if (!$isElementNode(paragraph)) {
          throw new Error("expected PageSectionNode paragraph");
        }
        const text = $createTextNode("body");
        paragraph.append(text);
        $getRoot().clear().append(page);
        text.selectEnd();
      },
      { discrete: true },
    );
    const shortcut = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "Enter",
      ctrlKey: true,
    });
    expect(editor.dispatchCommand(KEY_ENTER_COMMAND, shortcut)).toBe(true);
    expect(shortcut.defaultPrevented).toBe(true);
    expect(editor.read(() => $getRoot().getTextContent())).toBe("body\n");

    editor.update(
      () => {
        const page = $getRoot().getFirstChild();
        if (!$isPageSectionNode(page)) {
          throw new Error("expected PageSectionNode");
        }
        const header = $getPageHeader(page).getFirstChild();
        if (!$isElementNode(header)) {
          throw new Error("expected header paragraph");
        }
        const text = $createTextNode("header");
        header.append(text);
        text.selectEnd();
      },
      { discrete: true },
    );
    const headerShortcut = new KeyboardEvent("keydown", {
      cancelable: true,
      key: "Enter",
      metaKey: true,
    });
    expect(editor.dispatchCommand(KEY_ENTER_COMMAND, headerShortcut)).toBe(
      true,
    );
    expect(headerShortcut.defaultPrevented).toBe(true);
    editor.getEditorState().read(() => {
      const page = $getRoot().getFirstChild();
      if (!$isPageSectionNode(page)) {
        throw new Error("expected PageSectionNode");
      }
      const header = $getPageHeader(page).getFirstChild();
      if (!$isElementNode(header)) {
        throw new Error("expected header paragraph");
      }
      expect(header.getChildren().some($isPageBreakNode)).toBe(false);
      expect(header.getTextContent()).toBe("header");
    });
  });

  it("fails closed when direct edits place a page break outside PageSectionNode body", () => {
    const editor = createEditor({ extensions: [PagesExtension] });
    cleanups.push(() => editor.dispose());

    expect(() =>
      editor.update(
        () => {
          $getRoot()
            .clear()
            .append($createParagraphNode().append($createPageBreakNode()));
        },
        { discrete: true },
      ),
    ).toThrowError(
      "PageBreakNode must be inline content inside a PageSectionNode body",
    );
  });
});
