// @vitest-environment happy-dom

import { $getRoot } from "lexical";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createEditor } from "@soeditor/core";
import { attachDomSurface } from "@soeditor/surface-dom";
import { $createPageSectionNode } from "../../document/page-section-node.js";
import { PagesExtension } from "../../extension.js";
import { createPagesController } from "../../plugins/pages/controller.js";
import { mountPagesHeaderFooterBar } from "./header-footer-bar.js";

describe("mountPagesHeaderFooterBar (default DOM UI)", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()!();
    }
    document.body.replaceChildren();
  });

  it("mounts inline Google-Docs controls on DOM surface and cleans up cleanly", async () => {
    const editor = createEditor({ extensions: [PagesExtension] });
    const surfaceRoot = document.createElement("div");
    const overlayRoot = document.createElement("div");
    document.body.append(surfaceRoot, overlayRoot);

    const surface = attachDomSurface(editor, {
      mode: "dom",
      root: surfaceRoot,
    });
    cleanups.push(
      () => surface.dispose(),
      () => editor.dispose(),
    );
    await surface.ready;

    editor.update(
      () => {
        const section = $createPageSectionNode();
        $getRoot().clear().append(section);
        section.selectStart();
      },
      { discrete: true },
    );

    const controller = createPagesController(editor);
    const unmountController = controller.mount();
    const focusSpy = vi.fn();
    const unmountBar = mountPagesHeaderFooterBar({
      controller,
      editor,
      container: surfaceRoot,
      overlayContainer: overlayRoot,
      surfaceMode: "dom",
      onRequestFocusEditor: focusSpy,
    });
    cleanups.push(() => {
      unmountBar();
      unmountController();
      controller.dispose();
    });

    expect(surfaceRoot.getAttribute("data-soeditor-page-external-bar")).toBe(
      "true",
    );
    const bar = overlayRoot.querySelector<HTMLElement>(
      "[data-soeditor-pages-hf-bar]",
    )!;
    expect(bar).not.toBeNull();
    expect(bar.hidden).toBe(true);

    // Enter header -> inline bar becomes visible with Different First Page toggle.
    expect(controller.enterRegion("header")).toEqual({ ok: true });
    expect(bar.hidden).toBe(false);
    expect(bar.textContent).toContain("页眉");

    const checkbox = bar.querySelector<HTMLInputElement>(
      'input[type="checkbox"]',
    )!;
    expect(checkbox).not.toBeNull();
    expect(checkbox.checked).toBe(false);
    checkbox.checked = true;
    checkbox.dispatchEvent(new Event("change", { bubbles: true }));
    expect(
      controller.getSnapshot()?.activeSection?.templateOptions
        .differentFirstPage,
    ).toBe(true);

    // Clicking Close exits header and requests editor focus.
    const closeBtn = bar.querySelector<HTMLButtonElement>(
      ".soeditor-pages-hf-close",
    )!;
    closeBtn.click();
    expect(controller.getSnapshot()?.activeRegion.kind).toBe("body");
    expect(bar.hidden).toBe(true);
    expect(focusSpy).toHaveBeenCalledTimes(1);

    // Cleanup removes DOM node and restores root attribute.
    unmountBar();
    expect(
      overlayRoot.querySelector("[data-soeditor-pages-hf-bar]"),
    ).toBeNull();
    expect(surfaceRoot.hasAttribute("data-soeditor-page-external-bar")).toBe(
      false,
    );
  });
});
