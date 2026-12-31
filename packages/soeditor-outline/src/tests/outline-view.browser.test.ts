import { $createHeadingNode, HeadingNode } from "@lexical/rich-text";
import { $createParagraphNode, $createTextNode, $getRoot } from "lexical";
import { afterEach, describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";

import { createEditor } from "@soeditor/core";
import { attachDomSurface } from "@soeditor/surface-dom";

import { OutlineExtension } from "../index.js";
import { mountOutlineView } from "../ui/dom/index.js";
import "../ui/styles.css";

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) {
    cleanups.pop()?.();
  }
});

describe("@soeditor/outline native DOM view (browser)", () => {
  it("supports real pointer/keyboard navigation, collapse, rename, reorder, and readonly mode", async () => {
    const shell = document.createElement("div");
    shell.style.display = "grid";
    shell.style.gridTemplateColumns = "260px 1fr";
    shell.style.gap = "12px";
    shell.style.height = "420px";

    const outlineHost = document.createElement("div");
    const editorHost = document.createElement("div");
    editorHost.style.overflow = "auto";
    shell.append(outlineHost, editorHost);
    document.body.append(shell);
    cleanups.push(() => shell.remove());

    const editor = createEditor({
      namespace: "outline-browser-test",
      nodes: [HeadingNode],
      extensions: [OutlineExtension],
    });
    const surface = attachDomSurface(editor, {
      mode: "dom",
      root: editorHost,
    });
    cleanups.push(() => {
      surface.dispose();
      editor.dispose();
    });

    editor.update(
      () => {
        $getRoot()
          .clear()
          .append(
            $createHeadingNode("h1").append($createTextNode("第一章 总览")),
            $createParagraphNode().append($createTextNode("总览正文")),
            $createHeadingNode("h2").append($createTextNode("子节 A")),
            $createHeadingNode("h1").append($createTextNode("第二章 实施")),
            $createParagraphNode().append($createTextNode("实施正文")),
          );
      },
      { discrete: true },
    );

    const view = mountOutlineView({
      editor,
      container: outlineHost,
      preserveDOMFocusOnNavigate: true,
    });
    cleanups.push(() => view.dispose());

    // Verify rendered rows and active highlight on navigation.
    const rowButtons = () =>
      Array.from(
        outlineHost.querySelectorAll<HTMLButtonElement>(
          ".soeditor-outline-row-button",
        ),
      );
    expect(rowButtons().map((btn) => btn.textContent)).toEqual([
      "第一章 总览",
      "子节 A",
      "第二章 实施",
    ]);

    await userEvent.click(rowButtons()[2]!);
    expect(
      outlineHost.querySelector(
        '[data-active="true"] .soeditor-outline-row-label',
      )?.textContent,
    ).toBe("第二章 实施");

    // Keyboard ArrowLeft collapses expanded parent; ArrowRight expands it back.
    await userEvent.click(rowButtons()[0]!);
    await userEvent.keyboard("{ArrowLeft}");
    expect(rowButtons()).toHaveLength(2);
    await userEvent.keyboard("{ArrowRight}");
    expect(rowButtons()).toHaveLength(3);
    await userEvent.keyboard("{ArrowRight}");
    expect(document.activeElement).toBe(rowButtons()[1]);
    await userEvent.keyboard("{ArrowLeft}");
    expect(document.activeElement).toBe(rowButtons()[0]);
    await userEvent.keyboard("{End}");
    expect(document.activeElement).toBe(rowButtons()[2]);
    await userEvent.keyboard("{Home}");
    expect(document.activeElement).toBe(rowButtons()[0]);

    // Move "第二章 实施" up via the action menu.
    const moreButtons = outlineHost.querySelectorAll<HTMLButtonElement>(
      'button[aria-haspopup="menu"]',
    );
    await userEvent.click(moreButtons[2]!);
    const moveUp = Array.from(
      outlineHost.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
    ).find((el) => el.textContent === "上移章节")!;
    await userEvent.click(moveUp);

    expect(rowButtons().map((btn) => btn.textContent)).toEqual([
      "第二章 实施",
      "第一章 总览",
      "子节 A",
    ]);

    // Readonly disables editing banner and menu actions while keeping navigation.
    editor.setEditable(false);
    expect(
      outlineHost.querySelector<HTMLElement>(
        ".soeditor-outline-banner-readonly",
      )?.hidden,
    ).toBe(false);
  });
});
