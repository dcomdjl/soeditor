// @vitest-environment happy-dom

import {
  $getRoot,
  $isElementNode,
  configExtension,
  type LexicalNode,
} from "lexical";
import { afterEach, describe, expect, it } from "vitest";

import { createEditor } from "@soeditor/core";
import type { CanvasProjectionContext } from "@soeditor/surface-canvas/extension";
import type { CanvasAtom, CanvasProjectionNode } from "@soeditor/testing";
import { attachDomSurface } from "@soeditor/surface-dom";

import { PagesExtension } from "../extension.js";
import { createPageFieldCanvasNodeAdapter } from "../surface/canvas/page-field-adapter.js";
import { $createPageFieldNode } from "../fields/page-field-node.js";
import {
  $createPageSectionNode,
  $getPageHeader,
} from "../document/page-section-node.js";
import {
  DEFAULT_PAGES_VISUAL_THEME,
  normalizePagesVisualTheme,
  toPagesDomCssVariables,
} from "./visual-theme.js";

describe("@soeditor/pages visual theme", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()!();
    }
    document.body.replaceChildren();
  });

  it("normalizes one immutable theme into public DOM variables", () => {
    const theme = normalizePagesVisualTheme({
      ...DEFAULT_PAGES_VISUAL_THEME,
      pageSurface: "#fffbeb",
      pageShadow: {
        color: "rgba(120, 53, 15, 0.2)",
        offsetX: 0,
        offsetY: 2,
        blurRadius: 8,
      },
      fieldForeground: "#78350f",
      fieldSurface: "#fef3c7",
      fieldRadius: 5,
      pageBreakColor: "#d97706",
    });

    expect(Object.isFrozen(theme)).toBe(true);
    expect(toPagesDomCssVariables(theme)).toEqual({
      "--soeditor-page-inactive-opacity": "0.6",
      "--soeditor-page-region-guide-color": "#64748b",
      "--soeditor-page-surface": "#fffbeb",
      "--soeditor-page-shadow": "0px 2px 8px 0px rgba(120, 53, 15, 0.2)",
      "--soeditor-page-border": "none",
      "--soeditor-page-border-width": "0px",
      "--soeditor-page-crop-mark-color": "#c0c0c0",
      "--soeditor-page-crop-mark-width": "1px",
      "--soeditor-page-crop-mark-length": "22px",
      "--soeditor-page-field-foreground": "#78350f",
      "--soeditor-page-field-surface": "#fef3c7",
      "--soeditor-page-field-radius": "5px",
      "--soeditor-page-break-color": "#d97706",
    });
    expect(Object.isFrozen(toPagesDomCssVariables(theme))).toBe(true);
  });

  it("normalizes a typed page border for both surfaces", () => {
    const theme = normalizePagesVisualTheme({
      ...DEFAULT_PAGES_VISUAL_THEME,
      pageBorder: { color: "#0f172a", width: 1.5 },
    });
    expect(theme.pageBorder).toEqual({ color: "#0f172a", width: 1.5 });
    expect(Object.isFrozen(theme.pageBorder)).toBe(true);
    expect(toPagesDomCssVariables(theme)).toMatchObject({
      "--soeditor-page-border": "1.5px solid #0f172a",
      "--soeditor-page-border-width": "1.5px",
    });
    expect(() =>
      normalizePagesVisualTheme({
        ...DEFAULT_PAGES_VISUAL_THEME,
        pageBorder: { color: "#0f172a", width: 0 },
      }),
    ).toThrow(/pageBorder\.width/u);
    expect(() =>
      normalizePagesVisualTheme({
        ...DEFAULT_PAGES_VISUAL_THEME,
        pageBorder: "1px solid red" as unknown as NonNullable<
          typeof DEFAULT_PAGES_VISUAL_THEME.pageBorder
        >,
      }),
    ).toThrow(/pageBorder/u);
  });

  it("publishes custom variables on each attached DOM editor root", async () => {
    const editor = createEditor({
      extensions: [
        configExtension(PagesExtension, {
          visualTheme: {
            ...DEFAULT_PAGES_VISUAL_THEME,
            pageSurface: "#fffbeb",
            fieldForeground: "#78350f",
            pageBreakColor: "#d97706",
          },
        }),
      ],
    });
    cleanups.push(() => editor.dispose());
    const root = document.createElement("div");
    document.body.appendChild(root);
    const surface = attachDomSurface(editor, { mode: "dom", root });
    cleanups.push(() => surface.dispose());

    await surface.ready;

    expect(root.style.getPropertyValue("--soeditor-page-surface")).toBe(
      "#fffbeb",
    );
    expect(
      root.style.getPropertyValue("--soeditor-page-field-foreground"),
    ).toBe("#78350f");
    expect(root.style.getPropertyValue("--soeditor-page-break-color")).toBe(
      "#d97706",
    );
  });

  it("uses the same field tokens in the typed Canvas atom paint contract", () => {
    const visualTheme = {
      ...DEFAULT_PAGES_VISUAL_THEME,
      fieldForeground: "#78350f",
      fieldSurface: "#fef3c7",
      fieldRadius: 5,
    };
    const adapter = createPageFieldCanvasNodeAdapter(visualTheme);
    const editor = createEditor({ extensions: [PagesExtension] });
    cleanups.push(() => editor.dispose());
    let projection: CanvasProjectionNode | undefined;

    editor.update(
      () => {
        const page = $createPageSectionNode();
        const header = $getPageHeader(page).getFirstChild();
        if (!$isElementNode(header)) {
          throw new Error("expected page header paragraph");
        }
        const field = $createPageFieldNode({ kind: "page-number" });
        header.append(field);
        $getRoot().clear().append(page);
        projection = adapter.project(field, {
          atom(
            node: LexicalNode,
            options: Omit<CanvasAtom, "kind" | "key"> = {},
          ) {
            return Object.freeze({
              kind: "atom" as const,
              key: node.getKey(),
              ...options,
            });
          },
        } as unknown as CanvasProjectionContext);
      },
      { discrete: true },
    );

    expect(projection).toMatchObject({
      kind: "atom",
      text: "8888",
      textStyle: {
        color: "#78350f",
        fontFeatures: [{ tag: "tnum", value: 1 }],
      },
      paintStyle: {
        background: { kind: "solid", color: "#fef3c7" },
        borderRadius: 5,
      },
    });
  });

  it("rejects invalid field geometry and unsafe CSS tokens", () => {
    expect(() =>
      normalizePagesVisualTheme(
        null as unknown as typeof DEFAULT_PAGES_VISUAL_THEME,
      ),
    ).toThrow(/visualTheme must be an object/u);
    expect(() =>
      normalizePagesVisualTheme({
        ...DEFAULT_PAGES_VISUAL_THEME,
        fieldRadius: Number.NaN,
      }),
    ).toThrow(/fieldRadius/u);
    expect(() =>
      normalizePagesVisualTheme({
        ...DEFAULT_PAGES_VISUAL_THEME,
        pageSurface: "hsl(45 100% 96%)",
      }),
    ).toThrow(/pageSurface/u);
    expect(() =>
      normalizePagesVisualTheme({
        ...DEFAULT_PAGES_VISUAL_THEME,
        pageShadow: "none\ncolor: red" as unknown as NonNullable<
          typeof DEFAULT_PAGES_VISUAL_THEME.pageShadow
        >,
      }),
    ).toThrow(/pageShadow/u);
  });
});
