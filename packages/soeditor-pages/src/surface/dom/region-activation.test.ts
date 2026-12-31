// @vitest-environment happy-dom

import {
  $createTextNode,
  $getRoot,
  $isElementNode,
  setDOMUnmanaged,
} from "lexical";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createEditor } from "@soeditor/core";
import { attachDomSurface } from "@soeditor/surface-dom";

import { PagesExtension } from "../../extension.js";
import {
  $createPageSectionNode,
  $getPageHeader,
} from "../../document/page-section-node.js";
import { $createPageFieldNode } from "../../fields/page-field-node.js";

describe("DOM page-region activation", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()!();
    }
    document.body.replaceChildren();
  });

  async function mount() {
    const editor = createEditor({ extensions: [PagesExtension] });
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const page = $createPageSectionNode();
        const body = page.getFirstChild();
        const header = $getPageHeader(page).getFirstChild();
        if (!$isElementNode(body) || !$isElementNode(header)) {
          throw new Error("expected canonical page paragraphs");
        }
        body.append($createTextNode("body"));
        header.append($createTextNode("header"));
        $getRoot().clear().append(page);
        body.selectEnd();
      },
      { discrete: true },
    );
    const root = document.createElement("div");
    document.body.appendChild(root);
    const surface = attachDomSurface(editor, { mode: "dom", root });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const pageDOM = root.querySelector<HTMLElement>("[data-soeditor-page]")!;
    return {
      editor,
      headerSlot: pageDOM.querySelector<HTMLElement>(
        "[data-soeditor-page-region-slot='header@default']",
      )!,
      headerBar: pageDOM.querySelector<HTMLElement>(
        "[data-soeditor-page-region-bar='header']",
      )!,
      contentDOM: pageDOM.querySelector<HTMLElement>(
        ":scope > [data-soeditor-page-content]",
      )!,
    };
  }

  it("blocks focus and native control input until the story is activated", async () => {
    const { editor, headerSlot, headerBar, contentDOM } = await mount();

    const button = document.createElement("button");
    button.type = "button";
    button.tabIndex = 3;
    button.textContent = "inactive action";
    // A native control can be mounted by a decorator after the initial DOM
    // reconciliation. Like decorator DOM, it is declared unmanaged so Lexical's
    // mutation observer keeps it; any subsequent editor lifecycle sync must
    // still remove it from the inactive story's tab order.
    setDOMUnmanaged(button);
    headerSlot.append(button);

    editor.setEditable(false);
    editor.setEditable(true);
    expect(button.getAttribute("tabindex")).toBe("-1");

    const clickListener = vi.fn();
    const keyListener = vi.fn();
    const beforeInputListener = vi.fn();
    button.addEventListener("click", clickListener);
    button.addEventListener("keydown", keyListener);
    button.addEventListener("beforeinput", beforeInputListener);

    button.focus();
    expect(document.activeElement).not.toBe(button);

    const keydown = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "Enter",
    });
    button.dispatchEvent(keydown);
    expect(keydown.defaultPrevented).toBe(true);
    expect(keyListener).not.toHaveBeenCalled();

    const beforeInput = new InputEvent("beforeinput", {
      bubbles: true,
      cancelable: true,
      inputType: "insertText",
      data: "x",
    });
    button.dispatchEvent(beforeInput);
    expect(beforeInput.defaultPrevented).toBe(true);
    expect(beforeInputListener).not.toHaveBeenCalled();

    const inactiveClick = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
    });
    button.dispatchEvent(inactiveClick);
    expect(inactiveClick.defaultPrevented).toBe(true);
    expect(clickListener).not.toHaveBeenCalled();

    // Double-clicking the header slot enters header editing and restores the control.
    headerSlot.dispatchEvent(
      new MouseEvent("dblclick", { bubbles: true, cancelable: true }),
    );
    expect(headerSlot.dataset.soeditorPageRegionEditing).toBe("true");
    expect(button.getAttribute("tabindex")).toBe("3");

    const activeClick = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
    });
    button.dispatchEvent(activeClick);
    expect(activeClick.defaultPrevented).toBe(false);
    expect(clickListener).toHaveBeenCalledTimes(1);

    contentDOM.dispatchEvent(
      new MouseEvent("dblclick", { bubbles: true, cancelable: true }),
    );
    expect(contentDOM.dataset.soeditorPageRegionEditing).toBe("true");
    expect(button.getAttribute("tabindex")).toBe("-1");
  });

  it("blocks single-clicks on inactive body and restores body on double-click", async () => {
    const { headerSlot, contentDOM } = await mount();
    headerSlot.dispatchEvent(
      new MouseEvent("dblclick", { bubbles: true, cancelable: true }),
    );
    expect(contentDOM.dataset.soeditorPageRegionEditing).toBe("false");

    const bodyClick = vi.fn();
    contentDOM.addEventListener("click", bodyClick);
    const mousedown = new MouseEvent("mousedown", {
      bubbles: true,
      cancelable: true,
    });
    contentDOM.dispatchEvent(mousedown);
    expect(mousedown.defaultPrevented).toBe(true);
    expect(contentDOM.dataset.soeditorPageRegionEditing).toBe("false");
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    contentDOM.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(bodyClick).not.toHaveBeenCalled();

    // Double-clicking the inactive body returns to body editing.
    contentDOM.dispatchEvent(
      new MouseEvent("dblclick", { bubbles: true, cancelable: true }),
    );
    expect(contentDOM.dataset.soeditorPageRegionEditing).toBe("true");

    // Later clicks inside the now-active body are ordinary.
    contentDOM.dispatchEvent(
      new MouseEvent("mousedown", { bubbles: true, cancelable: true }),
    );
    const ordinary = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
    });
    contentDOM.dispatchEvent(ordinary);
    expect(ordinary.defaultPrevented).toBe(false);
    expect(bodyClick).toHaveBeenCalledTimes(1);
  });

  it("renders real rich-text header content in place even when inactive", async () => {
    const { editor, headerSlot } = await mount();
    editor.update(
      () => {
        const page = $getRoot().getFirstChildOrThrow();
        const header = $getPageHeader(
          page as Parameters<typeof $getPageHeader>[0],
        ).getFirstChild();
        if (!$isElementNode(header))
          throw new Error("expected header paragraph");
        header.append(
          $createTextNode(" 第 "),
          $createPageFieldNode({ kind: "page-number" }),
          $createTextNode(" 页"),
        );
      },
      { discrete: true },
    );
    expect(headerSlot.dataset.soeditorPageRegionVisible).toBe("true");
    expect(headerSlot.dataset.soeditorPageRegionEditing).toBe("false");
    expect(
      headerSlot.querySelector('[data-soeditor-page-field="page-number"]'),
    ).not.toBeNull();
    expect(headerSlot.textContent).toContain("第 ");
    expect(headerSlot.textContent).toContain(" 页");
  });
});
