import { describe, expect, it } from "vitest";
import {
  buildEditorFromExtensions,
  configExtension,
  defineExtension,
} from "@lexical/extension";
import {
  $createLinkNode,
  $isLinkNode,
  AutoLinkNode,
  LinkNode,
  TOGGLE_LINK_COMMAND,
} from "@lexical/link";
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $nodesOfType,
} from "lexical";

import {
  createTestEditor,
  getCanvasNodeAdapterForTest,
  layoutEditorStateForTest,
  projectEditorStateForTest,
} from "@soeditor/testing";

import { LinkExtension } from "../extension.js";
import {
  UNWRAP_LINK_COMMAND,
  UPDATE_LINK_COMMAND,
} from "../editing/commands.js";
import { $getLinkSnapshot } from "../model/link-attributes.js";
import {
  DEFAULT_LINK_VISUAL_THEME,
  linkVisualThemeToDomCssVariables,
  normalizeLinkVisualTheme,
  type LinkVisualTheme,
} from "../presentation/visual-theme.js";
import * as publicApi from "../index.js";

describe("@soeditor/link", () => {
  it("composes the official LinkNode and contributes one Canvas adapter", () => {
    const editor = createTestEditor(LinkExtension);
    const adapter = getCanvasNodeAdapterForTest(editor, LinkNode);
    expect(editor.hasNodes([LinkNode])).toBe(true);
    expect(editor.hasNodes([AutoLinkNode])).toBe(false);
    expect(adapter?.id).toBe("@soeditor/link/LinkNode");

    expect(publicApi).not.toHaveProperty("AutoLinkNode");
    expect(publicApi).not.toHaveProperty("$createAutoLinkNode");
    expect(publicApi).not.toHaveProperty("$isAutoLinkNode");
    expect(publicApi).not.toHaveProperty("createLinkCanvasNodeAdapter");
    expect(publicApi).not.toHaveProperty("createLinkDomTheme");
    expect(publicApi).not.toHaveProperty("SOEDITOR_LINK_DOM_CLASS_NAME");
    expect(publicApi).not.toHaveProperty("SoeditorLinkExtension");
    expect(publicApi.DEFAULT_LINK_VISUAL_THEME).toBe(DEFAULT_LINK_VISUAL_THEME);
    expect(publicApi).not.toHaveProperty("normalizeLinkVisualTheme");
    expect(publicApi.linkVisualThemeToDomCssVariables).toBe(
      linkVisualThemeToDomCssVariables,
    );

    editor.dispose();
    expect(() => getCanvasNodeAdapterForTest(editor, LinkNode)).toThrow(
      /not configured with CanvasSurfaceExtension/i,
    );
  });

  it("remains a standard Lexical extension without the optional Canvas peer", () => {
    const RootExtension = defineExtension({
      name: "@soeditor/link/TestRoot",
      dependencies: [LinkExtension],
    });
    const editor = buildEditorFromExtensions(RootExtension);
    try {
      expect(editor.hasNodes([LinkNode])).toBe(true);
    } finally {
      editor.dispose();
    }
  });

  it("preserves inline children, source mapping and Canvas presentation", () => {
    const editor = createTestEditor(LinkExtension);
    let linkKey = "";
    let textKey = "";
    try {
      editor.update(
        () => {
          const root = $getRoot();
          root.clear();
          const paragraph = $createParagraphNode();
          const link = $createLinkNode("https://example.com/path");
          linkKey = link.getKey();
          const text = $createTextNode("example").toggleFormat("bold");
          textKey = text.getKey();
          link.append(text);
          paragraph.append($createTextNode("open "), link);
          root.append(paragraph);
        },
        { discrete: true },
      );

      const projection = projectEditorStateForTest(editor);
      const paragraph = projection.children[0];
      expect(paragraph).toMatchObject({ kind: "block" });
      if (paragraph?.kind !== "block") {
        throw new Error("expected block projection");
      }
      expect(paragraph.children[1]).toMatchObject({
        kind: "inline",
        key: linkKey,
        children: [{ kind: "text", key: textKey, text: "example" }],
      });
      expect(paragraph.children[1]).not.toHaveProperty("semantics");
      expect(paragraph.children[1]).not.toHaveProperty("url");

      const layout = layoutEditorStateForTest(editor);
      expect(layout.blocks[0]!.text).toBe("open example");
      const linkTextStyleLayers =
        layout.blocks[0]!.textRuns?.[1]?.textStyleLayers;
      expect(linkTextStyleLayers?.[0]).toMatchObject({
        color: "#2563eb",
        textDecorations: ["underline"],
        textDecorationColor: "#2563eb",
        textDecorationStyle: "solid",
        textDecorationThickness: 1,
      });
      expect(linkTextStyleLayers?.at(-1)).toMatchObject({
        fontWeight: "bold",
      });
      expect(layout.blocks[0]!.sourceRanges).toContainEqual(
        expect.objectContaining({
          key: textKey,
          type: "text",
          sourceStart: 0,
          sourceEnd: "example".length,
          mapping: "identity",
        }),
      );
    } finally {
      editor.dispose();
    }
  });

  it("uses the normalized visual theme as the Canvas color source", () => {
    const visualTheme = Object.freeze({
      ...DEFAULT_LINK_VISUAL_THEME,
      color: "#be123c",
      hoverColor: "#9f1239",
    });
    const editor = createTestEditor(
      configExtension(LinkExtension, { visualTheme }),
    );
    try {
      editor.update(
        () => {
          const link = $createLinkNode("https://example.com/theme");
          link.append($createTextNode("themed"));
          $getRoot().clear().append($createParagraphNode().append(link));
        },
        { discrete: true },
      );
      const paragraph = projectEditorStateForTest(editor).children[0];
      if (paragraph?.kind !== "block") {
        throw new Error("expected block projection");
      }
      expect(paragraph.children[0]).toMatchObject({
        kind: "inline",
        textStyle: {
          color: "#be123c",
          textDecorations: ["underline"],
          textDecorationColor: "#be123c",
          textDecorationStyle: "solid",
          textDecorationThickness: 1,
        },
      });
      expect(
        layoutEditorStateForTest(editor).blocks[0]!.textRuns?.[0]
          ?.textStyleLayers?.[0],
      ).toMatchObject({
        color: "#be123c",
        textDecorations: ["underline"],
        textDecorationColor: "#be123c",
        textDecorationStyle: "solid",
        textDecorationThickness: 1,
      });
    } finally {
      editor.dispose();
    }
  });

  it("uses the config snapshot taken before other extensions build", () => {
    const visualTheme = { ...DEFAULT_LINK_VISUAL_THEME };
    const MutatingExtension = defineExtension({
      name: "@soeditor/link/MutatingThemeTest",
      dependencies: [configExtension(LinkExtension, { visualTheme })],
      build() {
        visualTheme.color = "#be123c";
      },
    });
    const editor = createTestEditor(MutatingExtension);
    try {
      editor.update(
        () => {
          $getRoot()
            .clear()
            .append(
              $createParagraphNode().append(
                $createLinkNode("https://example.com").append(
                  $createTextNode("link"),
                ),
              ),
            );
        },
        { discrete: true },
      );
      const paragraph = projectEditorStateForTest(editor).children[0];
      expect(paragraph).toMatchObject({
        children: [{ textStyle: { color: DEFAULT_LINK_VISUAL_THEME.color } }],
      });
    } finally {
      editor.dispose();
    }
  });

  it("normalizes partial and full themes and maps every DOM variable", () => {
    const partial = normalizeLinkVisualTheme({ color: " #be123c " });
    expect(Object.isFrozen(partial)).toBe(true);
    expect(partial.color).toBe("#be123c");
    expect(partial.hoverSurface).toBe(DEFAULT_LINK_VISUAL_THEME.hoverSurface);

    const normalized = normalizeLinkVisualTheme({
      color: " #be123c ",
      hoverColor: "#9f1239",
      pressedColor: "#881337",
      hoverSurface: "rgba(190, 18, 60, 0.08)",
      pressedSurface: "rgba(190, 18, 60, 0.16)",
      focusSurface: "#fff1f2",
      focusRing: "rgb(190 18 60 / 20%)",
    });
    expect(Object.isFrozen(normalized)).toBe(true);
    expect(normalized.color).toBe("#be123c");
    expect(linkVisualThemeToDomCssVariables(normalized)).toEqual({
      "--soeditor-link-color": "#be123c",
      "--soeditor-link-hover-color": "#9f1239",
      "--soeditor-link-pressed-color": "#881337",
      "--soeditor-link-hover-surface": "rgba(190, 18, 60, 0.08)",
      "--soeditor-link-pressed-surface": "rgba(190, 18, 60, 0.16)",
      "--soeditor-link-focus-surface": "#fff1f2",
      "--soeditor-link-focus-ring": "rgb(190 18 60 / 20%)",
    });
    expect(() => normalizeLinkVisualTheme(null as never)).toThrow(
      /visualTheme must be a plain object/u,
    );
    expect(() =>
      normalizeLinkVisualTheme({
        ...normalized,
        color: "red\nblue",
      }),
    ).toThrow(/Canvas color token/i);
    expect(() =>
      normalizeLinkVisualTheme({
        ...normalized,
        color: "oklch(60% 0.2 250)",
      }),
    ).toThrow(/Canvas color token/i);
    expect(() =>
      normalizeLinkVisualTheme({
        hoverSurface: "var(--host-hover)",
      }),
    ).toThrow(/Canvas color token/i);
  });

  it("validates visualTheme descriptors before reading values", () => {
    const valid = { ...DEFAULT_LINK_VISUAL_THEME };
    const nullPrototype = Object.assign(Object.create(null), valid) as never;
    expect(normalizeLinkVisualTheme(nullPrototype)).toEqual(valid);

    let getterRead = false;
    const accessor = { ...valid };
    Object.defineProperty(accessor, "color", {
      enumerable: true,
      get() {
        getterRead = true;
        return "#000000";
      },
    });
    expect(() => normalizeLinkVisualTheme(accessor)).toThrow(
      /color must be an enumerable data property/u,
    );
    expect(getterRead).toBe(false);

    const nonEnumerable = { ...valid };
    Object.defineProperty(nonEnumerable, "focusRing", {
      enumerable: false,
      value: valid.focusRing,
    });
    expect(() => normalizeLinkVisualTheme(nonEnumerable)).toThrow(
      /focusRing must be an enumerable data property/u,
    );

    const symbolTheme = { ...valid } as LinkVisualTheme &
      Record<symbol, unknown>;
    Object.defineProperty(symbolTheme, Symbol("hidden"), {
      enumerable: true,
      value: "secret",
    });
    expect(() => normalizeLinkVisualTheme(symbolTheme)).toThrow(
      /unsupported property/u,
    );
    expect(() =>
      normalizeLinkVisualTheme({ ...valid, unknown: true } as never),
    ).toThrow(/unsupported property/u);
    expect(() =>
      normalizeLinkVisualTheme(
        Object.assign(Object.create({ inherited: true }), valid),
      ),
    ).toThrow(/must be a plain object/u);
  });

  it("rejects unsupported Canvas colors while building the editor", () => {
    expect(() =>
      createTestEditor(
        configExtension(LinkExtension, {
          visualTheme: {
            ...DEFAULT_LINK_VISUAL_THEME,
            color: "var(--product-link-color)",
          },
        }),
      ),
    ).toThrow(/Canvas color token/i);
  });

  it("keeps the official toggle command without inventing navigation semantics", () => {
    const editor = createTestEditor(LinkExtension);
    try {
      editor.update(
        () => {
          const root = $getRoot();
          root.clear();
          const paragraph = $createParagraphNode();
          const text = $createTextNode("hello");
          paragraph.append(text);
          root.append(paragraph);
          text.select(0, 5);
          editor.dispatchCommand(TOGGLE_LINK_COMMAND, "https://example.com");
        },
        { discrete: true },
      );
      editor.getEditorState().read(() => {
        expect($isLinkNode($nodesOfType(LinkNode)[0])).toBe(true);
      });

      editor.update(
        () => {
          const root = $getRoot();
          root.clear();
          const paragraph = $createParagraphNode();
          const link = $createLinkNode("javascript:alert(1)");
          link.append($createTextNode("unsafe"));
          paragraph.append(link);
          root.append(paragraph);
        },
        { discrete: true },
      );
      const projection = projectEditorStateForTest(editor);
      const paragraph = projection.children[0];
      if (paragraph?.kind !== "block") {
        throw new Error("expected block projection");
      }
      expect(paragraph.children[0]).toMatchObject({
        kind: "inline",
      });
      expect(paragraph.children[0]).not.toHaveProperty("semantics");
      expect(publicApi).not.toHaveProperty("sanitizeSemanticUrl");
    } finally {
      editor.dispose();
    }
  });

  it("keeps the official serialized LinkNode protocol unchanged", () => {
    const editor = createTestEditor(LinkExtension);
    try {
      editor.update(
        () => {
          const link = $createLinkNode("https://example.com/protocol", {
            rel: "noreferrer",
            target: "_blank",
            title: "Reference",
          });
          link.append($createTextNode("protocol"));
          $getRoot().clear().append($createParagraphNode().append(link));
        },
        { discrete: true },
      );

      const serialized = editor.getEditorState().toJSON();
      expect(serialized.root.children[0]).toMatchObject({
        children: [
          {
            type: "link",
            version: 1,
            url: "https://example.com/protocol",
            rel: "noreferrer",
            target: "_blank",
            title: "Reference",
            children: [{ type: "text", text: "protocol" }],
          },
        ],
      });
      editor.parseEditorState(serialized).read(() => {
        const links = $nodesOfType(LinkNode);
        expect(links).toHaveLength(1);
        expect(links[0]?.getURL()).toBe("https://example.com/protocol");
        expect(links[0]?.getTextContent()).toBe("protocol");
      });
    } finally {
      editor.dispose();
    }
  });

  it("enforces validateUrl, applies default attributes, projects transient Canvas chrome, and handles UPDATE/UNWRAP commands", () => {
    const editor = createTestEditor(
      configExtension(LinkExtension, {
        visualTheme: { color: "#0369a1" },
        validateUrl: (url) => url.startsWith("https://"),
        attributes: { target: "_blank", rel: "noopener noreferrer" },
      }),
    );
    try {
      let linkKey = "";
      editor.update(
        () => {
          const text = $createTextNode("secure");
          $getRoot().clear().append($createParagraphNode().append(text));
          text.select(0, text.getTextContentSize());
          expect(
            editor.dispatchCommand(TOGGLE_LINK_COMMAND, "http://insecure.test"),
          ).toBe(false);
          expect(
            editor.dispatchCommand(TOGGLE_LINK_COMMAND, "https://example.com"),
          ).toBe(true);
          linkKey = $nodesOfType(LinkNode)[0]!.getKey();
        },
        { discrete: true },
      );

      editor.read(() => {
        const link = $nodesOfType(LinkNode)[0]!;
        expect($getLinkSnapshot(link)).toEqual({
          url: "https://example.com",
          target: "_blank",
          rel: "noopener noreferrer",
          title: null,
        });
      });

      const paragraph = projectEditorStateForTest(editor).children[0];
      if (paragraph?.kind !== "block") {
        throw new Error("expected block");
      }
      expect(paragraph.children[0]).toMatchObject({
        kind: "inline",
        contentChromeGeometry: "tight",
        transientScope: "owner",
        contentTransientStyle: {
          hover: {
            background: {
              kind: "solid",
              color: DEFAULT_LINK_VISUAL_THEME.hoverSurface,
            },
            borderRadius: 3,
          },
          pressed: {
            background: {
              kind: "solid",
              color: DEFAULT_LINK_VISUAL_THEME.pressedSurface,
            },
            borderRadius: 3,
          },
        },
      });

      // Stale guard rejects mismatched expected URL; validateUrl rejects invalid URL
      editor.update(
        () => {
          expect(
            editor.dispatchCommand(UPDATE_LINK_COMMAND, {
              nodeKey: linkKey,
              url: "https://example.com/v2",
              expected: { url: "https://wrong.example" },
            }),
          ).toBe(false);
          expect(
            editor.dispatchCommand(UPDATE_LINK_COMMAND, {
              nodeKey: linkKey,
              url: "javascript:alert(1)",
            }),
          ).toBe(false);
          expect(
            editor.dispatchCommand(UPDATE_LINK_COMMAND, {
              nodeKey: linkKey,
              url: "https://example.com/v2",
              title: "Updated",
              expected: { url: "https://example.com" },
            }),
          ).toBe(true);
        },
        { discrete: true },
      );

      editor.setEditable(false);
      editor.update(
        () => {
          expect(
            editor.dispatchCommand(UNWRAP_LINK_COMMAND, { nodeKey: linkKey }),
          ).toBe(false);
        },
        { discrete: true },
      );

      editor.setEditable(true);
      editor.update(
        () => {
          expect(
            editor.dispatchCommand(UNWRAP_LINK_COMMAND, {
              nodeKey: linkKey,
              expected: { url: "https://example.com/v2", title: "Updated" },
            }),
          ).toBe(true);
        },
        { discrete: true },
      );

      editor.read(() => {
        expect($nodesOfType(LinkNode)).toHaveLength(0);
        expect($getRoot().getTextContent()).toBe("secure");
      });
    } finally {
      editor.dispose();
    }
  });
});
