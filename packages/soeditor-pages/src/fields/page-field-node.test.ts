// @vitest-environment happy-dom
// @vitest-environment-options {"settings":{"enableIframePageLoading":true}}

import { $generateNodesFromDOMViaExtension } from "@lexical/html";

import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $getSelection,
  $isElementNode,
  $setSelection,
  CLEAR_HISTORY_COMMAND,
  HISTORY_PUSH_TAG,
  REDO_COMMAND,
  UNDO_COMMAND,
} from "lexical";
import { afterEach, describe, expect, it } from "vitest";

import { createEditor } from "@soeditor/core";
import type { CanvasGraphicsProvider } from "@soeditor/surface-canvas";
import { CanvasSurfaceExtension } from "@soeditor/surface-canvas/extension";
import {
  attachTestSurface,
  createCanvasContextRecorder,
  createDeterministicCanvasGraphicsProvider,
} from "@soeditor/testing";
import { attachDomSurface } from "@soeditor/surface-dom";

import { INSERT_PAGE_FIELD_COMMAND } from "../commands.js";
import { PagesExtension } from "../extension.js";
import {
  $createPageFieldNode,
  $isPageFieldNode,
  PAGE_FIELD_ALIGNMENT_DOM_ATTRIBUTE,
  PAGE_FIELD_DOM_ATTRIBUTE,
  PAGE_FIELD_RESERVED_DIGITS_DOM_ATTRIBUTE,
  PageFieldNode,
} from "./page-field-node.js";
import {
  $createPageSectionNode,
  $getPageFooter,
  $getPageHeader,
  $isPageSectionNode,
} from "../document/page-section-node.js";

describe("PageFieldNode", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()!();
    }
    document.body.replaceChildren();
  });

  it("round-trips field expressions and exposes tokens in logical DOM", async () => {
    const source = createEditor({ extensions: [PagesExtension] });
    cleanups.push(() => source.dispose());
    source.update(
      () => {
        const page = $createPageSectionNode();
        const header = $getPageHeader(page).getFirstChild();
        const footer = $getPageFooter(page).getFirstChild();
        if (!$isElementNode(header) || !$isElementNode(footer)) {
          throw new Error("expected page regions");
        }
        header.append(
          $createPageFieldNode({
            kind: "page-number",
            reservedDigits: 6,
            alignment: "center",
          }),
        );
        footer.append($createPageFieldNode({ kind: "total-pages" }));
        $getRoot().clear().append(page);
      },
      { discrete: true },
    );
    const json = source.getEditorState().toJSON();
    const restored = createEditor({ extensions: [PagesExtension] });
    cleanups.push(() => restored.dispose());
    restored.setEditorState(restored.parseEditorState(json));

    restored.getEditorState().read(() => {
      const page = $getRoot().getFirstChild();
      if (!$isPageSectionNode(page)) {
        throw new Error("expected restored PageSectionNode");
      }
      const current = $getPageHeader(page).getFirstDescendant();
      const total = $getPageFooter(page).getFirstDescendant();
      expect(current).toBeInstanceOf(PageFieldNode);
      expect(total).toBeInstanceOf(PageFieldNode);
      if (!$isPageFieldNode(current) || !$isPageFieldNode(total)) {
        throw new Error("expected restored page fields");
      }
      expect(current.getDefinition()).toEqual({
        kind: "page-number",
        reservedDigits: 6,
        alignment: "center",
        numberFormat: "inherit",
      });
      expect(total.getDefinition()).toEqual({
        kind: "total-pages",
        reservedDigits: 4,
        alignment: "end",
        numberFormat: "inherit",
      });
      expect(current.getTextContent()).toBe("{PAGE}");
      expect(total.getTextContent()).toBe("{NUMPAGES}");
    });

    const root = document.createElement("div");
    document.body.appendChild(root);
    const surface = attachDomSurface(restored, { mode: "dom", root });
    cleanups.push(() => surface.dispose());
    await surface.ready;

    const fields = root.querySelectorAll<HTMLElement>(
      `[${PAGE_FIELD_DOM_ATTRIBUTE}]`,
    );
    expect(fields).toHaveLength(2);
    expect(fields[0]?.dataset.soeditorPageField).toBe("page-number");
    expect(fields[0]?.dataset.soeditorPageFieldReservedDigits).toBe("6");
    expect(fields[0]?.dataset.soeditorPageFieldAlignment).toBe("center");
    // DOM never paginates: fields show a semantic label (CSS-painted) rather
    // than an expression or number.
    expect(fields[0]?.textContent).toBe("");
    expect(fields[0]?.getAttribute("aria-label")).toBe("页码");
    expect(fields[1]?.getAttribute("aria-label")).toBe("总页数");
  });

  it("inserts only in page regions and shares normal undo/redo history", () => {
    const editor = createEditor({ extensions: [PagesExtension] });
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const page = $createPageSectionNode();
        const body = page.getFirstChild();
        const header = $getPageHeader(page).getFirstChild();
        if (!$isElementNode(body) || !$isElementNode(header)) {
          throw new Error("expected PageSectionNode paragraphs");
        }
        body.append($createTextNode("body"));
        const headerText = $createTextNode("header ");
        header.append(headerText);
        $getRoot().clear().append(page);
        headerText.selectEnd();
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

    expect(
      editor.dispatchCommand(INSERT_PAGE_FIELD_COMMAND, {
        kind: "page-number",
        reservedDigits: 5,
      }),
    ).toBe(true);
    expect(
      editor.read(() => {
        const page = $getRoot().getFirstChild();
        return $isPageSectionNode(page)
          ? $getPageHeader(page).getTextContent()
          : "missing";
      }),
    ).toBe("header {PAGE}");
    expect(editor.dispatchCommand(UNDO_COMMAND, undefined)).toBe(true);
    editor.read(() => undefined);
    expect(
      editor.read(() => {
        const page = $getRoot().getFirstChild();
        return $isPageSectionNode(page)
          ? $getPageHeader(page).getTextContent()
          : "missing";
      }),
    ).toBe("header ");
    expect(editor.dispatchCommand(REDO_COMMAND, undefined)).toBe(true);
    editor.read(() => undefined);
    expect(
      editor.read(() => {
        const page = $getRoot().getFirstChild();
        return $isPageSectionNode(page)
          ? $getPageHeader(page).getTextContent()
          : "missing";
      }),
    ).toBe("header {PAGE}");

    editor.update(
      () => {
        const page = $getRoot().getFirstChild();
        if (!$isPageSectionNode(page)) {
          throw new Error("expected PageSectionNode");
        }
        page.getFirstDescendant()?.selectEnd();
      },
      { discrete: true },
    );
    expect(
      editor.dispatchCommand(INSERT_PAGE_FIELD_COMMAND, {
        kind: "total-pages",
      }),
    ).toBe(false);
  });

  it("rejects incomplete serialized page field definitions", () => {
    const editor = createEditor({ extensions: [PagesExtension] });
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        expect(() =>
          PageFieldNode.importJSON({
            type: "page-field",
            version: 1,
            kind: "page-number",
          }),
        ).toThrow(/reservedDigits/);
        expect(() =>
          PageFieldNode.importJSON({
            type: "page-field",
            version: 1,
            kind: "page-number",
            reservedDigits: 4,
          }),
        ).toThrow(/alignment/);
      },
      { discrete: true },
    );
  });

  it("imports the field expression from DOM attributes, not rendered text", () => {
    const editor = createEditor({ extensions: [PagesExtension] });
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const element = document.createElement("span");
        element.setAttribute(PAGE_FIELD_DOM_ATTRIBUTE, "total-pages");
        element.setAttribute(PAGE_FIELD_RESERVED_DIGITS_DOM_ATTRIBUTE, "7");
        element.setAttribute(PAGE_FIELD_ALIGNMENT_DOM_ATTRIBUTE, "start");
        element.textContent = "999";
        const source = document.implementation.createHTMLDocument("");
        source.body.append(element);
        const importedRoot = $generateNodesFromDOMViaExtension(source)[0];
        const imported = $isElementNode(importedRoot)
          ? importedRoot.getFirstDescendant()
          : importedRoot;
        if (!$isPageFieldNode(imported)) {
          throw new Error("expected imported PageFieldNode");
        }
        const page = $createPageSectionNode();
        const header = $getPageHeader(page).getFirstChild();
        if (!$isElementNode(header)) {
          throw new Error("expected header paragraph");
        }
        header.append(imported);
        $getRoot().clear().append(page);
      },
      { discrete: true },
    );

    editor.getEditorState().read(() => {
      const page = $getRoot().getFirstChild();
      if (!$isPageSectionNode(page)) {
        throw new Error("expected PageSectionNode");
      }
      const field = $getPageHeader(page).getFirstDescendant();
      if (!$isPageFieldNode(field)) {
        throw new Error("expected imported page field");
      }
      expect(field.getDefinition()).toEqual({
        kind: "total-pages",
        reservedDigits: 7,
        alignment: "start",
        numberFormat: "inherit",
      });
      expect(field.getTextContent()).toBe("{NUMPAGES}");
    });
  });

  it("imports field expressions from detached and foreign-realm DOM", () => {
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
      detachedDocument.createElement("span"),
      foreignDocument.createElement("span"),
    ];

    editor.update(
      () => {
        for (const element of elements) {
          element.setAttribute(PAGE_FIELD_DOM_ATTRIBUTE, "page-number");
          element.setAttribute(PAGE_FIELD_RESERVED_DIGITS_DOM_ATTRIBUTE, "8");
          element.setAttribute(PAGE_FIELD_ALIGNMENT_DOM_ATTRIBUTE, "center");
          element.textContent = "rendered value is not the expression";
          const source = element.ownerDocument;
          source.body.append(element);
          const importedRoot = $generateNodesFromDOMViaExtension(source)[0];
          const imported = $isElementNode(importedRoot)
            ? importedRoot.getFirstDescendant()
            : importedRoot;
          if (!$isPageFieldNode(imported)) {
            throw new Error("expected imported PageFieldNode");
          }
          expect(imported.getDefinition()).toEqual({
            kind: "page-number",
            reservedDigits: 8,
            alignment: "center",
            numberFormat: "inherit",
          });
        }
      },
      { discrete: true },
    );
  });

  it("fails closed when a field is placed in body or continuous content", () => {
    const editor = createEditor({ extensions: [PagesExtension] });
    cleanups.push(() => editor.dispose());
    expect(() =>
      editor.update(
        () => {
          const page = $createPageSectionNode();
          const body = page.getFirstChild();
          if (!$isElementNode(body)) {
            throw new Error("expected body paragraph");
          }
          body.append($createPageFieldNode({ kind: "page-number" }));
          $getRoot().clear().append(page);
        },
        { discrete: true },
      ),
    ).toThrowError(
      "PageFieldNode must be inline content inside a PageSectionNode header or footer",
    );

    const continuous = createEditor({ extensions: [PagesExtension] });
    cleanups.push(() => continuous.dispose());
    expect(() =>
      continuous.update(
        () => {
          $getRoot()
            .clear()
            .append(
              $createParagraphNode().append(
                $createPageFieldNode({ kind: "total-pages" }),
              ),
            );
        },
        { discrete: true },
      ),
    ).toThrowError(
      "PageFieldNode must be inline content inside a PageSectionNode header or footer",
    );
  });

  it("paints page-local values and updates total pages after repagination", async () => {
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    const recorder = createCanvasContextRecorder();
    const graphics = createTrackedGraphicsProvider();
    cleanups.push(() => graphics.provider.dispose());
    HTMLCanvasElement.prototype.getContext = function getContext(
      this: HTMLCanvasElement,
      id: string,
    ) {
      return id === "2d"
        ? (recorder.context as unknown as CanvasRenderingContext2D)
        : null;
    } as typeof HTMLCanvasElement.prototype.getContext;
    cleanups.push(() => {
      HTMLCanvasElement.prototype.getContext = originalGetContext;
    });

    const editor = createEditor({
      extensions: [CanvasSurfaceExtension, PagesExtension],
    });
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const page = $createPageSectionNode({
          format: {
            size: { width: 260, height: 180 },
            margins: { top: 24, right: 20, bottom: 24, left: 20 },
            headerDistance: 6,
            footerDistance: 6,
          },
        });
        page.clear();
        for (let index = 0; index < 9; index += 1) {
          page.append(
            $createParagraphNode().append($createTextNode(`block-${index}`)),
          );
        }
        const header = $getPageHeader(page).getFirstChild();
        if (!$isElementNode(header)) {
          throw new Error("expected header paragraph");
        }
        header.append(
          $createPageFieldNode({ kind: "page-number" }),
          $createTextNode(" / "),
          $createPageFieldNode({ kind: "total-pages" }),
        );
        $getRoot().clear().append(page);
      },
      { discrete: true },
    );
    const container = document.createElement("div");
    Object.defineProperty(container, "clientWidth", { value: 480 });
    Object.defineProperty(container, "clientHeight", { value: 700 });
    document.body.appendChild(container);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: {
        width: 480,
        height: 700,
        graphicsProvider: graphics.provider,
      },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;

    expect(container.querySelectorAll("canvas")).toHaveLength(3);
    expect(graphics.paintedParagraphTexts.includes("8888")).toBe(false);
    expect(
      graphics.paragraphInputs.some(
        (input) =>
          input.text === "8888" &&
          input.baseStyle.fontFeatures?.some(
            (feature) => feature.tag === "tnum" && feature.value === 1,
          ),
      ),
    ).toBe(true);
    const replacementInputs = graphics.paragraphInputs.filter(
      (input) => input.text === "1" || input.text === "3",
    );
    expect(replacementInputs.length).toBeGreaterThan(0);
    expect(
      replacementInputs.every((input) =>
        input.baseStyle.fontFeatures?.some(
          (feature) => feature.tag === "tnum" && feature.value === 1,
        ),
      ),
    ).toBe(true);
    expect(
      graphics.paintedParagraphTexts.filter((text) => text === "1"),
    ).toHaveLength(1);
    expect(
      graphics.paintedParagraphTexts.filter((text) => text === "2"),
    ).toHaveLength(1);
    expect(
      graphics.paintedParagraphTexts.filter((text) => text === "3"),
    ).toHaveLength(4);

    recorder.reset();
    graphics.paintedParagraphTexts.length = 0;
    editor.update(
      () => {
        const page = $getRoot().getFirstChild();
        if (!$isPageSectionNode(page)) {
          throw new Error("expected PageSectionNode");
        }
        page
          .clear()
          .append(
            $createParagraphNode().append($createTextNode("one-page-body")),
          );
      },
      { discrete: true },
    );
    surface.getCapabilities();

    expect(container.querySelectorAll("canvas")).toHaveLength(1);
    expect(
      graphics.paintedParagraphTexts.filter((text) => text === "1"),
    ).toHaveLength(2);
    expect(graphics.paintedParagraphTexts.includes("3")).toBe(false);
  });
});

function createTrackedGraphicsProvider(): {
  readonly provider: CanvasGraphicsProvider;
  readonly paintedParagraphTexts: string[];
  readonly paragraphInputs: readonly TrackedParagraphInput[];
} {
  const base = createDeterministicCanvasGraphicsProvider();
  const paintedParagraphTexts: string[] = [];
  const paragraphInputs: TrackedParagraphInput[] = [];
  const provider: CanvasGraphicsProvider = Object.freeze({
    fontRevision: base.fontRevision,
    get disposed(): boolean {
      return base.disposed;
    },
    createParagraph(
      input: Parameters<CanvasGraphicsProvider["createParagraph"]>[0],
    ) {
      paragraphInputs.push(input);
      const paragraph = base.createParagraph(input);
      return new Proxy(paragraph, {
        get(target, property) {
          if (property === "paint") {
            return (...args: Parameters<typeof target.paint>): void => {
              paintedParagraphTexts.push(input.text);
              target.paint(...args);
            };
          }
          const value = Reflect.get(target, property, target);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
    },
    createRasterSurface(
      canvas: Parameters<CanvasGraphicsProvider["createRasterSurface"]>[0],
      width: number,
      height: number,
    ) {
      return base.createRasterSurface(canvas, width, height);
    },
    dispose(): void {
      base.dispose();
    },
    [Symbol.dispose](): void {
      base.dispose();
    },
  });
  return { provider, paintedParagraphTexts, paragraphInputs };
}

type TrackedParagraphInput = Parameters<
  CanvasGraphicsProvider["createParagraph"]
>[0];
