// @vitest-environment happy-dom

import { $createLinkNode, $isLinkNode } from "@lexical/link";
import {
  $createParagraphNode,
  $createTextNode,
  $getNodeByKey,
  $getRoot,
} from "lexical";
import { configExtension, defineExtension } from "@lexical/extension";
import { afterEach, describe, expect, it } from "vitest";

import { createTestEditor, projectEditorStateForTest } from "@soeditor/testing";
import { attachDomSurface } from "@soeditor/surface-dom";
import { CanvasSurfaceExtension } from "@soeditor/surface-canvas/extension";

import { SOEDITOR_LINK_DOM_CLASS_NAME } from "../document/dom-theme.js";
import { LinkExtension } from "../extension.js";
import { DEFAULT_LINK_VISUAL_THEME } from "../presentation/visual-theme.js";
import { createLinkCanvasNodeAdapter } from "../canvas/link-canvas-node-adapter.js";

describe("@soeditor/link DOM", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()!();
    }
    document.body.replaceChildren();
  });

  it("keeps official anchor semantics and applies the package theme", async () => {
    const editor = createTestEditor(LinkExtension);
    cleanups.push(() => editor.dispose());
    let linkKey = "";
    editor.update(
      () => {
        const link = $createLinkNode("javascript:alert(1)", {
          rel: "noreferrer",
          target: "_blank",
          title: "Open reference",
        });
        linkKey = link.getKey();
        link.append($createTextNode("reference"));
        $getRoot().clear().append($createParagraphNode().append(link));
      },
      { discrete: true },
    );

    const root = document.createElement("div");
    document.body.appendChild(root);
    const surface = attachDomSurface(editor, { mode: "dom", root });
    cleanups.push(() => surface.dispose());
    await surface.ready;

    const anchor = root.querySelector<HTMLAnchorElement>("a");
    expect(anchor?.classList.contains(SOEDITOR_LINK_DOM_CLASS_NAME)).toBe(true);
    expect(anchor?.textContent).toBe("reference");
    expect(anchor?.getAttribute("href")).toBe("about:blank");
    expect(anchor?.getAttribute("rel")).toBe("noreferrer");
    expect(anchor?.getAttribute("target")).toBe("_blank");
    expect(anchor?.getAttribute("title")).toBe("Open reference");

    editor.update(
      () => {
        const link = $getNodeByKey(linkKey);
        if (!$isLinkNode(link)) {
          throw new Error("expected LinkNode");
        }
        link
          .setURL("https://example.com/updated")
          .setRel(null)
          .setTarget(null)
          .setTitle(null);
      },
      { discrete: true },
    );

    expect(anchor?.href).toBe("https://example.com/updated");
    expect(anchor?.hasAttribute("rel")).toBe(false);
    expect(anchor?.hasAttribute("target")).toBe(false);
    expect(anchor?.hasAttribute("title")).toBe(false);
    expect(anchor?.classList.contains(SOEDITOR_LINK_DOM_CLASS_NAME)).toBe(true);
  });

  it("applies one custom theme to the DOM root and Canvas projection, then restores it", async () => {
    const visualTheme = Object.freeze({
      color: "#be123c",
      hoverColor: "#9f1239",
      pressedColor: "#881337",
      hoverSurface: "rgba(190, 18, 60, 0.08)",
      pressedSurface: "rgba(190, 18, 60, 0.16)",
      focusSurface: "#fff1f2",
      focusRing: "rgb(190 18 60 / 20%)",
    });
    const editor = createTestEditor(
      configExtension(LinkExtension, { visualTheme }),
    );
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const link = $createLinkNode("https://example.com/theme");
        link.append($createTextNode("themed"));
        $getRoot().clear().append($createParagraphNode().append(link));
      },
      { discrete: true },
    );

    const root = document.createElement("div");
    root.style.setProperty("--soeditor-link-color", "#111827", "important");
    document.body.appendChild(root);
    const surface = attachDomSurface(editor, { mode: "dom", root });
    await surface.ready;

    expect(root.style.getPropertyValue("--soeditor-link-color")).toBe(
      visualTheme.color,
    );
    expect(root.style.getPropertyPriority("--soeditor-link-color")).toBe("");
    expect(root.style.getPropertyValue("--soeditor-link-hover-color")).toBe(
      visualTheme.hoverColor,
    );
    expect(root.style.getPropertyValue("--soeditor-link-pressed-color")).toBe(
      visualTheme.pressedColor,
    );
    expect(root.style.getPropertyValue("--soeditor-link-focus-surface")).toBe(
      visualTheme.focusSurface,
    );
    expect(root.style.getPropertyValue("--soeditor-link-focus-ring")).toBe(
      visualTheme.focusRing,
    );
    const paragraph = projectEditorStateForTest(editor).children[0];
    if (paragraph?.kind !== "block") {
      throw new Error("expected block projection");
    }
    expect(paragraph.children[0]).toMatchObject({
      kind: "inline",
      textStyle: {
        color: visualTheme.color,
        textDecorations: ["underline"],
        textDecorationColor: visualTheme.color,
        textDecorationStyle: "solid",
        textDecorationThickness: 1,
      },
    });

    surface.dispose();
    await surface.closed;
    expect(root.style.getPropertyValue("--soeditor-link-color")).toBe(
      "#111827",
    );
    expect(root.style.getPropertyPriority("--soeditor-link-color")).toBe(
      "important",
    );
    expect(root.style.getPropertyValue("--soeditor-link-hover-color")).toBe("");
    expect(root.style.getPropertyValue("--soeditor-link-focus-ring")).toBe("");
  });

  it("restores root variables when adapter registration fails and allows retry", () => {
    const root = document.createElement("div");
    root.style.setProperty("--soeditor-link-color", "#111827", "important");
    document.body.appendChild(root);
    const RegistrationProbe = defineExtension({
      ...LinkExtension,
      name: "@soeditor/link/RegistrationProbe",
      register(editor, config, state) {
        const canvas = state.getPeer<typeof CanvasSurfaceExtension>(
          CanvasSurfaceExtension.name,
        )!;
        const releaseConflict = canvas.output.registerNodeAdapter(
          createLinkCanvasNodeAdapter(state.getInitResult().visualTheme),
        );
        editor.setRootElement(root);
        try {
          expect(() => LinkExtension.register!(editor, config, state)).toThrow(
            /already has adapter/,
          );
          expect(root.style.getPropertyValue("--soeditor-link-color")).toBe(
            "#111827",
          );
          expect(root.style.getPropertyPriority("--soeditor-link-color")).toBe(
            "important",
          );
        } finally {
          releaseConflict();
        }
        return LinkExtension.register!(editor, config, state);
      },
    });
    const editor = createTestEditor(RegistrationProbe);
    try {
      expect(root.style.getPropertyValue("--soeditor-link-color")).toBe(
        DEFAULT_LINK_VISUAL_THEME.color,
      );
    } finally {
      editor.dispose();
    }
    expect(root.style.getPropertyValue("--soeditor-link-color")).toBe(
      "#111827",
    );
  });
});
