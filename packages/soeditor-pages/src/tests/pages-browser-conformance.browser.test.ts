import {
  $applyNodeReplacement,
  $createTextNode,
  $createParagraphNode,
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $isElementNode,
  $isRangeSelection,
  $isTextNode,
  $setSelection,
  CLEAR_HISTORY_COMMAND,
  configExtension,
  defineExtension,
  HISTORY_PUSH_TAG,
  UNDO_COMMAND,
  DecoratorNode,
  type EditorConfig,
  type LexicalEditor,
  type LexicalNode,
  type NodeKey,
} from "lexical";
import { afterEach, describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";

import { createEditor } from "@soeditor/core";
import {
  CanvasSurfaceExtension,
  CAPTURE_CANVAS_VIEW_COMMAND,
  type CanvasViewRaster,
} from "@soeditor/surface-canvas/extension";
import { attachDomSurface } from "@soeditor/surface-dom";
import {
  attachTestSurface,
  createDeterministicCanvasGraphicsProvider,
} from "@soeditor/testing";

import {
  $createPageSectionNode,
  $getPageFooter,
  $getPageHeader,
  $getPageTemplateFooter,
  $getPageTemplateHeader,
  $getPageStoryAddress,
  DEFAULT_PAGES_VISUAL_THEME,
  PagesExtension,
  EDIT_PAGE_REGION_COMMAND,
  EXIT_PAGE_REGION_COMMAND,
  getPagesSectionRegionMetrics,
  getPagesLayoutSummary,
  $isPageSectionNode,
} from "../index.js";
import { $isPageBreakNode } from "../pagination/page-break-node.js";
import "../styles.css";

const TEMPLATE_ID = "first";
const EDITING_ATTRIBUTE = "data-soeditor-page-region-editing";
const cleanups: Array<() => void | Promise<void>> = [];

class BrowserFocusableNode extends DecoratorNode<null> {
  $config() {
    return this.config("pages-browser-focusable", { extends: DecoratorNode });
  }

  static getType(): string {
    return "pages-browser-focusable";
  }

  static clone(node: BrowserFocusableNode): BrowserFocusableNode {
    return new BrowserFocusableNode(node.getKey());
  }

  constructor(key: NodeKey | undefined = undefined) {
    super(key);
  }

  createDOM(_config: EditorConfig): HTMLElement {
    const action = document.createElement("button");
    action.type = "button";
    action.tabIndex = 5;
    action.textContent = "template action";
    action.setAttribute("data-pages-browser-action", "");
    return action;
  }

  updateDOM(): false {
    return false;
  }

  decorate(): null {
    return null;
  }

  isInline(): true {
    return true;
  }
}

function $createBrowserFocusableNode(): BrowserFocusableNode {
  return $applyNodeReplacement(new BrowserFocusableNode());
}

const PagesDOMBrowserExtension = defineExtension({
  name: "@soeditor/pages/DOMBrowserConformance",
  dependencies: [PagesExtension],
  nodes: [BrowserFocusableNode],
});

afterEach(async () => {
  const errors: unknown[] = [];
  while (cleanups.length > 0) {
    try {
      await cleanups.pop()?.();
    } catch (error) {
      errors.push(error);
    }
  }
  document.body.replaceChildren();
  if (errors.length > 0) {
    throw new AggregateError(errors, "Pages browser fixture cleanup failed");
  }
});

describe("@soeditor/pages browser conformance", () => {
  // DOM never paginates, so header/footer growth only moves Canvas geometry.
  it.each(["canvas"] as const)(
    "grows and restores header/footer space from real Enter input on %s",
    async (mode) => {
      const extension = defineExtension({
        name: "@soeditor/pages/RegionGrowthBrowser",
        dependencies: [PagesExtension, CanvasSurfaceExtension],
      });
      const editor = createEditor({ extensions: [extension] });
      cleanups.push(() => editor.dispose());
      const keys = seedKeyboardStories(editor);
      const format = editor.read(() => {
        const node = $getNodeByKey(keys.sectionKey);
        if (!$isPageSectionNode(node)) throw new Error("missing section");
        return node.getPageFormat();
      });
      const container = document.createElement("div");
      container.style.cssText = "width:600px;height:550px";
      document.body.append(container);
      const graphicsProvider = createDeterministicCanvasGraphicsProvider();
      cleanups.push(() => graphicsProvider.dispose());
      const surface = attachTestSurface(editor, {
        mode,
        container,
        options: {
          width: 600,
          height: 550,
          padding: 0,
          graphicsProvider,
        },
      });
      cleanups.push(() => surface.dispose());
      await surface.ready;
      const metrics = () =>
        getPagesSectionRegionMetrics(editor, keys.sectionKey)!;
      const paper = requiredElement<HTMLCanvasElement>(
        container,
        `canvas[data-soeditor-canvas-target="page:${keys.sectionKey}:1"]`,
      );
      const top = paper.getBoundingClientRect().top;
      const before = metrics();
      await userEvent.dblClick(paper, { position: { x: 3, y: 3 } });
      expect(paper.getBoundingClientRect().top).toBeCloseTo(top);
      const label = () =>
        container.querySelector("[data-soeditor-canvas-target-labels] span");
      await expect.poll(() => label()?.textContent).toBe("页眉");
      await userEvent.keyboard("{Enter}{Enter}");
      await expect
        .poll(() => metrics().bodyTop!)
        .toBeGreaterThan(before.bodyTop!);
      expect(metrics().bodyBottom).toBe(before.bodyBottom);
      await userEvent.keyboard("{Backspace}{Backspace}");
      await expect.poll(() => metrics().bodyTop).toBe(before.bodyTop);
      editor.dispatchCommand(CLEAR_HISTORY_COMMAND, undefined);
      editor.read(() => undefined);
      editor.update(
        () => {
          const selection = $getSelection();
          if (selection !== null) $setSelection(selection.clone());
        },
        { discrete: true, tag: HISTORY_PUSH_TAG },
      );
      await userEvent.keyboard("{Enter}");
      await expect
        .poll(() => metrics().bodyTop!)
        .toBeGreaterThan(before.bodyTop!);
      editor.dispatchCommand(UNDO_COMMAND, undefined);
      await expect.poll(() => metrics().bodyTop).toBe(before.bodyTop);
      await userEvent.dblClick(paper, { position: { x: 3, y: 290 } });
      await expect.poll(() => label()?.textContent).toBe("页脚");
      await userEvent.keyboard("{Enter}{Enter}");
      await expect
        .poll(() => metrics().bodyBottom!)
        .toBeLessThan(before.bodyBottom!);
      expect(metrics().bodyTop).toBe(before.bodyTop);
      editor.read(() => {
        const section = $getNodeByKey(keys.sectionKey);
        expect($isPageSectionNode(section) && section.getPageFormat()).toEqual(
          format,
        );
      });
      expect(surface.getDiagnostics()).toEqual([]);
    },
  );

  it.each([1, 1.5])(
    "activates Canvas stories from native double clicks at zoom %s",
    async (zoom) => {
      const extension = defineExtension({
        name: "@soeditor/pages/CanvasDoubleClickBrowser",
        dependencies: [PagesExtension, CanvasSurfaceExtension],
      });
      const editor = createEditor({ extensions: [extension] });
      cleanups.push(() => editor.dispose());
      const keys = seedKeyboardStories(editor);
      editor.update(() => $getNodeByKey(keys.footerTextKey)?.remove(), {
        discrete: true,
      });
      const container = document.createElement("div");
      container.style.cssText = "width:600px;height:550px";
      document.body.append(container);
      const graphicsProvider = createDeterministicCanvasGraphicsProvider();
      cleanups.push(() => graphicsProvider.dispose());
      const surface = attachTestSurface(editor, {
        mode: "canvas",
        container,
        options: {
          width: 600,
          height: 550,
          padding: 0,
          zoom,
          graphicsProvider,
        },
      });
      cleanups.push(() => surface.dispose());
      await surface.ready;
      const canvas = requiredElement<HTMLCanvasElement>(
        container,
        `canvas[data-soeditor-canvas-target="page:${keys.sectionKey}:1"]`,
      );
      const canvasRect = canvas.getBoundingClientRect();
      const containerRect = container.getBoundingClientRect();
      for (const [x, y] of [
        [-5, 3],
        [365, 3],
        [-5, 150],
        [365, 150],
        [-5, 290],
        [365, 290],
        [180, 305],
      ] as const) {
        await userEvent.hover(canvas, {
          position: { x: 3 * zoom, y: 3 * zoom },
        });
        const position = {
          x: canvasRect.left - containerRect.left + x * zoom,
          y: canvasRect.top - containerRect.top + y * zoom,
        };
        await userEvent.hover(container, { position });
        expect(
          document.querySelector("[data-soeditor-canvas-activation-hint]"),
        ).toBeNull();
        await userEvent.dblClick(container, { position });
        expect(activeStory(editor)).toEqual({ kind: "body" });
      }
      await userEvent.hover(canvas, { position: { x: 3 * zoom, y: 3 * zoom } });
      await expect
        .poll(
          () =>
            document.querySelector("[data-soeditor-canvas-activation-hint]")
              ?.textContent,
        )
        .toBe("双击编辑页眉");
      await userEvent.dblClick(canvas, {
        position: { x: 3 * zoom, y: 3 * zoom },
      });
      expect(
        document.querySelector("[data-soeditor-canvas-activation-hint]"),
      ).toBeNull();
      expect(activeStory(editor)).toEqual({
        kind: "header",
        templateId: "default",
      });
      await userEvent.keyboard("H");
      editor.read(() =>
        expect($getNodeByKey(keys.headerTextKey)?.getTextContent()).toContain(
          "H",
        ),
      );
      await userEvent.hover(canvas, {
        position: { x: 70 * zoom, y: 90 * zoom },
      });
      await expect
        .poll(
          () =>
            document.querySelector("[data-soeditor-canvas-activation-hint]")
              ?.textContent,
        )
        .toBe("双击编辑正文");
      await userEvent.click(canvas, {
        position: { x: 70 * zoom, y: 90 * zoom },
      });
      expect(activeStory(editor)).toEqual({
        kind: "header",
        templateId: "default",
      });
      await userEvent.dblClick(canvas, {
        position: { x: 70 * zoom, y: 90 * zoom },
      });
      expect(activeStory(editor)).toEqual({ kind: "body" });
      await userEvent.hover(canvas, {
        position: { x: 3 * zoom, y: 290 * zoom },
      });
      await expect
        .poll(
          () =>
            document.querySelector("[data-soeditor-canvas-activation-hint]")
              ?.textContent,
        )
        .toBe("双击编辑页脚");
      await userEvent.dblClick(canvas, {
        position: { x: 3 * zoom, y: 290 * zoom },
      });
      expect(activeStory(editor)).toEqual({
        kind: "footer",
        templateId: "default",
      });
      await userEvent.keyboard("F");
      editor.read(() => {
        const selection = $getSelection();
        expect(
          $isRangeSelection(selection) &&
            selection.anchor.getNode().getTextContent(),
        ).toContain("F");
      });
      await userEvent.keyboard("{Escape}");
      expect(activeStory(editor)).toEqual({ kind: "body" });
      editor.setEditable(false);
      await userEvent.hover(canvas, { position: { x: 8 * zoom, y: 8 * zoom } });
      expect(
        document.querySelector("[data-soeditor-canvas-activation-hint]"),
      ).toBeNull();
      await userEvent.dblClick(canvas, {
        position: { x: 8 * zoom, y: 8 * zoom },
      });
      expect(activeStory(editor)).toEqual({ kind: "body" });
      expect(surface.getDiagnostics()).toEqual([]);
    },
  );

  it("captures every physical page independently of mounted rasters, zoom and scroll", async () => {
    const editor = createEditor({
      extensions: [PagesExtension, CanvasSurfaceExtension],
    });
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const section = $createPageSectionNode({
          format: {
            size: { width: 360, height: 280 },
            margins: { top: 50, bottom: 50, left: 20, right: 20 },
            headerDistance: 8,
            footerDistance: 8,
          },
        });
        section
          .clear()
          .append(
            ...Array.from({ length: 120 }, (_, i) =>
              $createParagraphNode().append($createTextNode("Row " + i)),
            ),
          );
        $getRoot().clear().append(section);
        section.selectStart();
      },
      { discrete: true },
    );
    const container = document.createElement("div");
    container.style.cssText = "width:420px;height:320px";
    document.body.append(container);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 420, height: 320, padding: 0 },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const before = editor.getEditorState();
    for (const zoom of [1, 1.25]) {
      surface.setZoom(zoom);
      await nextPaint();
      const summary = getPagesLayoutSummary(editor)!;
      const last = summary.pages.at(-1)!;
      for (const y of [0, last.y / 2, last.y]) {
        surface.setScrollOffset({ x: 0, y: y * zoom });
        await nextPaint();
        const offset = surface.getScrollOffset();
        const mounted = [...container.querySelectorAll("canvas")];
        expect(mounted.length).toBeLessThan(summary.pageCount);
        const pages = await surface.captureTargets();
        expect(pages.map((page) => page.targetId)).toEqual(
          summary.pages.map((page) => page.id),
        );
        expect(
          pages.every(
            (page) =>
              page.width === 360 &&
              page.height === 280 &&
              page.dataUrl.startsWith("data:image/png;base64,"),
          ),
        ).toBe(true);
        expect([...container.querySelectorAll("canvas")]).toEqual(mounted);
        expect(surface.getScrollOffset()).toEqual(offset);
        expect(editor.getEditorState()).toBe(before);
      }
    }
  });

  it("uses the clicked Canvas page template for toolbar entry and keeps body/header/footer exclusive", async () => {
    const extension = defineExtension({
      name: "@soeditor/pages/CanvasEditingBrowser",
      dependencies: [PagesExtension, CanvasSurfaceExtension],
    });
    const editor = createEditor({ extensions: [extension] });
    cleanups.push(() => editor.dispose());
    let sectionKey = "";
    editor.update(
      () => {
        const section = $createPageSectionNode({
          format: {
            size: { width: 360, height: 280 },
            margins: { top: 50, bottom: 50, left: 20, right: 20 },
            headerDistance: 8,
            footerDistance: 8,
          },
          templateOptions: { differentFirstPage: true },
        });
        sectionKey = section.getKey();
        section
          .clear()
          .append(
            ...Array.from({ length: 16 }, () =>
              $createParagraphNode().append($createTextNode("Body text")),
            ),
          );
        appendStoryText($getPageHeader(section), "Default header");
        appendStoryText(
          $getPageTemplateHeader(section, TEMPLATE_ID),
          "First header",
        );
        $getRoot().clear().append(section);
        section.selectStart();
      },
      { discrete: true },
    );
    const container = document.createElement("div");
    container.style.cssText = "width:420px;height:600px";
    document.body.append(container);
    const graphicsProvider = createDeterministicCanvasGraphicsProvider();
    cleanups.push(() => graphicsProvider.dispose());
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 420, height: 600, padding: 0, graphicsProvider },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const first = requiredElement<HTMLCanvasElement>(
      container,
      `canvas[data-soeditor-canvas-target="page:${sectionKey}:1"]`,
    );
    await userEvent.click(first, { position: { x: 40, y: 65 } });
    await nextPaint();
    editor.update(
      () =>
        expect(
          editor.dispatchCommand(EDIT_PAGE_REGION_COMMAND, {
            sectionKey,
            kind: "header",
          }),
        ).toBe(true),
      { discrete: true },
    );
    expect(activeStory(editor)).toEqual({
      kind: "header",
      templateId: TEMPLATE_ID,
    });
    await nextPaint();
    const livePixels = first.toDataURL();
    const beforeCapture = editor.getEditorState().toJSON();
    let captured: readonly CanvasViewRaster[] = [];
    expect(
      editor.dispatchCommand(CAPTURE_CANVAS_VIEW_COMMAND, {
        resolve: (rasters) => {
          captured = rasters;
        },
      }),
    ).toBe(true);
    expect(captured.length).toBeGreaterThan(0);
    expect(captured[0]!.dataUrl).not.toBe(livePixels);
    expect(first.toDataURL()).toBe(livePixels);
    expect(editor.getEditorState().toJSON()).toEqual(beforeCapture);

    await userEvent.click(first, { position: { x: 90, y: 100 } });
    expect(activeStory(editor)).toEqual({
      kind: "header",
      templateId: TEMPLATE_ID,
    });
    editor.update(
      () =>
        editor.dispatchCommand(EDIT_PAGE_REGION_COMMAND, {
          sectionKey,
          kind: "footer",
        }),
      { discrete: true },
    );
    expect(activeStory(editor)).toEqual({
      kind: "footer",
      templateId: TEMPLATE_ID,
    });
    editor.update(
      () => editor.dispatchCommand(EXIT_PAGE_REGION_COMMAND, undefined),
      { discrete: true },
    );
    expect(activeStory(editor)).toEqual({ kind: "body" });
    const second = requiredElement<HTMLCanvasElement>(
      container,
      `canvas[data-soeditor-canvas-target="page:${sectionKey}:2"]`,
    );
    await userEvent.click(second, { position: { x: 40, y: 65 } });
    await nextPaint();
    editor.update(
      () =>
        editor.dispatchCommand(EDIT_PAGE_REGION_COMMAND, {
          sectionKey,
          kind: "header",
        }),
      { discrete: true },
    );
    expect(activeStory(editor)).toEqual({
      kind: "header",
      templateId: "default",
    });
    expect(surface.getDiagnostics()).toEqual([]);
  });

  it("enters a DOM header on double click, restores the body on Escape and stays inert when read-only", async () => {
    const editor = createEditor({ extensions: [PagesExtension] });
    cleanups.push(() => editor.dispose());
    const keys = seedKeyboardStories(editor);
    const root = createDOMRoot();
    const surface = attachDomSurface(editor, { mode: "dom", root });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const headerStrip = requiredElement<HTMLElement>(
      root,
      "[data-soeditor-page-header]",
    );
    const body = requiredElement<HTMLElement>(
      root,
      "[data-soeditor-page-content]",
    );
    // Single click on inactive header stays inert (parity with Canvas).
    await userEvent.click(headerStrip, { position: { x: 24, y: 12 } });
    expect(activeStory(editor)).toEqual({ kind: "body" });

    // Double click enters header editing and dims body.
    await userEvent.dblClick(headerStrip, { position: { x: 24, y: 12 } });
    expect(activeStory(editor)).toEqual({
      kind: "header",
      templateId: "default",
    });
    editor.read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if (!$isRangeSelection(selection)) return;
      expect(selection.anchor.key).toBe(keys.headerTextKey);
    });
    expect(getComputedStyle(body).opacity).toBe("0.6");
    await userEvent.keyboard("{Escape}");
    editor.read(() =>
      expect($getSelection()).toMatchObject({
        anchor: { key: keys.bodyTextKey, offset: 4 },
        focus: { key: keys.bodyTextKey, offset: 4 },
      }),
    );
    editor.setEditable(false);
    expect(getComputedStyle(body).opacity).toBe("1");
    await userEvent.dblClick(headerStrip, { position: { x: 24, y: 12 } });
    expect(activeStory(editor)).toEqual({ kind: "body" });
  });

  it("renders real inactive DOM header/footer rich text while keeping inactive stories inert until double-clicked", async () => {
    const editor = createEditor({ extensions: [PagesDOMBrowserExtension] });
    cleanups.push(() => editor.dispose());
    seedDOMStories(editor);

    const root = createDOMRoot();
    const surface = attachDomSurface(editor, { mode: "dom", root });
    cleanups.push(async () => {
      surface.dispose();
      await surface.closed;
    });
    await surface.ready;

    const page = requiredElement<HTMLElement>(root, "[data-soeditor-page]");
    const body = requiredElement<HTMLElement>(
      page,
      ":scope > [data-soeditor-page-content]",
    );
    const slot = (name: string) =>
      requiredElement<HTMLElement>(
        page,
        `[data-soeditor-page-region-slot="${name}"]`,
      );
    const headerStrip = requiredElement<HTMLElement>(
      page,
      "[data-soeditor-page-header]",
    );
    const headerBar = requiredElement<HTMLElement>(
      page,
      "[data-soeditor-page-region-bar='header']",
    );

    expectRegionEditing(body, true);
    for (const name of [
      "header@default",
      "footer@default",
      "header@first",
      "footer@first",
    ]) {
      expectRegionEditing(slot(name), false);
    }
    // Default header/footer render real rich text in place when inactive;
    // secondary variants stay hidden until activated.
    expect(getComputedStyle(slot("header@default")).display).not.toBe("none");
    expect(getComputedStyle(slot("footer@default")).display).not.toBe("none");
    expect(getComputedStyle(slot("header@first")).display).toBe("none");
    expect(getComputedStyle(slot("footer@first")).display).toBe("none");

    const action = requiredElement<HTMLButtonElement>(
      slot("header@first"),
      "[data-pages-browser-action]",
    );
    expect(action.getAttribute("tabindex")).toBe("-1");

    // Double-clicking header activates it and reveals the variant bar.
    await userEvent.dblClick(headerStrip, { position: { x: 24, y: 12 } });
    expect(activeStory(editor)).toEqual({
      kind: "header",
      templateId: "default",
    });
    expect(
      [...headerBar.querySelectorAll("button")].map(
        (button) => button.textContent,
      ),
    ).toEqual(["页眉", "首页页眉", "关闭"]);
    expect(getComputedStyle(slot("header@default")).display).not.toBe("none");

    await userEvent.click(headerBar.querySelectorAll("button")[1]!);
    await nextPaint();
    expect(activeStory(editor)).toEqual({
      kind: "header",
      templateId: TEMPLATE_ID,
    });
    expectRegionEditing(slot("header@first"), true);
    expectRegionEditing(body, false);
    expectRegionEditing(slot("header@default"), false);
    expect(action.getAttribute("tabindex")).toBe("5");
    action.focus();
    expect(document.activeElement).toBe(action);

    // Single click on inactive body stays in header; double click exits to body.
    await userEvent.click(body, { position: { x: 8, y: 8 } });
    expect(activeStory(editor)).toEqual({
      kind: "header",
      templateId: TEMPLATE_ID,
    });
    await userEvent.dblClick(body, { position: { x: 8, y: 8 } });
    await nextPaint();
    expect(activeStory(editor)).toEqual({ kind: "body" });
    expectRegionEditing(body, true);
    expectRegionEditing(slot("header@first"), false);
    expect(action.getAttribute("tabindex")).toBe("-1");
  });

  it("inserts a PageBreak from trusted Control+Enter in body history and fails closed in header/footer", async () => {
    const editor = createEditor({ extensions: [PagesExtension] });
    cleanups.push(() => editor.dispose());
    const keys = seedKeyboardStories(editor);

    const root = createDOMRoot();
    const surface = attachDomSurface(editor, { mode: "dom", root });
    cleanups.push(async () => {
      surface.dispose();
      await surface.closed;
    });
    await surface.ready;

    const enterEvents: KeyboardEvent[] = [];
    const recordEnter = (event: KeyboardEvent): void => {
      if (event.key === "Enter") {
        enterEvents.push(event);
      }
    };
    document.addEventListener("keydown", recordEnter);
    cleanups.push(() => document.removeEventListener("keydown", recordEnter));

    await selectTextAndFocus(editor, root, keys.bodyTextKey, 4);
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

    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    expect(countPageBreaks(editor, keys.sectionKey)).toBe(1);
    expect(enterEvents.at(-1)).toMatchObject({
      isTrusted: true,
      ctrlKey: true,
      defaultPrevented: true,
    });

    expect(editor.dispatchCommand(UNDO_COMMAND, undefined)).toBe(true);
    editor.read(() => undefined);
    expect(countPageBreaks(editor, keys.sectionKey)).toBe(0);
    expect(
      editor.getEditorState().read(() => {
        const bodyText = $getNodeByKey(keys.bodyTextKey);
        if (!$isTextNode(bodyText)) {
          throw new Error("expected body text after undo");
        }
        return bodyText.getTextContent();
      }),
    ).toBe("body text");

    await selectTextAndFocus(editor, root, keys.headerTextKey, 14);
    expect(activeStory(editor)).toEqual({
      kind: "header",
      templateId: "default",
    });
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    expect(countPageBreaks(editor, keys.sectionKey)).toBe(0);

    await selectTextAndFocus(editor, root, keys.footerTextKey, 14);
    expect(activeStory(editor)).toEqual({
      kind: "footer",
      templateId: "default",
    });
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    expect(countPageBreaks(editor, keys.sectionKey)).toBe(0);
    expect(enterEvents).toHaveLength(3);
    expect(
      enterEvents.every(
        (event) => event.isTrusted && event.ctrlKey && event.defaultPrevented,
      ),
    ).toBe(true);
  });

  it.each([1.5, 1.6, 1.8, 2, 3])(
    "keeps A4 pages editable across a high-DPI seam at zoom %s",
    async (zoom) => {
      const original = Object.getOwnPropertyDescriptor(
        window,
        "devicePixelRatio",
      );
      Object.defineProperty(window, "devicePixelRatio", {
        configurable: true,
        value: 2,
      });
      cleanups.push(() => {
        if (original)
          Object.defineProperty(window, "devicePixelRatio", original);
        else Reflect.deleteProperty(window, "devicePixelRatio");
      });
      const editor = createEditor({
        extensions: [
          CanvasSurfaceExtension,
          configExtension(PagesExtension, {
            visualTheme: {
              ...DEFAULT_PAGES_VISUAL_THEME,
              pageBorder: { width: 4, color: "#e11d48" },
            },
          }),
        ],
      });
      cleanups.push(() => editor.dispose());
      editor.update(
        () => {
          const root = $getRoot().clear();
          for (const text of ["first", "second"]) {
            const section = $createPageSectionNode({ format: { size: "A4" } });
            section
              .getFirstChildOrThrow()
              .replace($createParagraphNode().append($createTextNode(text)));
            root.append(section);
          }
        },
        { discrete: true },
      );
      const container = document.createElement("div");
      container.style.cssText = "width:900px;height:600px";
      document.body.append(container);
      const graphicsProvider = createDeterministicCanvasGraphicsProvider();
      cleanups.push(() => graphicsProvider.dispose());
      const surface = attachTestSurface(editor, {
        mode: "canvas",
        container,
        options: { zoom, graphicsProvider },
      });
      cleanups.push(() => surface.dispose());
      await surface.ready;
      const host = container.firstElementChild as HTMLElement;
      const scroll = new Promise<void>((resolve) =>
        host.addEventListener("scroll", () => resolve(), { once: true }),
      );
      host.scrollTop = (host.scrollHeight - host.clientHeight) / 2;
      await scroll;
      await nextPaint();
      expect(surface.getDiagnostics()).toEqual([]);
      expect(surface.getCapabilities().editing).toBe("editable");
      expect(getPagesLayoutSummary(editor)?.pageCount).toBe(2);
      const canvases = Array.from(
        host.querySelectorAll<HTMLCanvasElement>(
          "canvas[data-soeditor-canvas-target]",
        ),
      );
      expect(
        new Set(canvases.map((c) => c.dataset.soeditorCanvasTarget)).size,
      ).toBe(2);
      expect(
        host.querySelectorAll("[data-soeditor-canvas-target-shadow]"),
      ).toHaveLength(2);
      expect(canvases.every((c) => c.style.boxShadow === "none")).toBe(true);
      const first = canvases[0]!;
      expect(first.width).toBeLessThanOrEqual(2048);
      expect(first.height).toBeLessThanOrEqual(2048);
      expect(readCanvasPixel(first, 1, Math.floor(first.height / 2))).toEqual([
        225, 29, 72, 255,
      ]);
      expect(
        readCanvasPixel(first, first.width - 1, Math.floor(first.height / 2)),
      ).toEqual([255, 255, 255, 255]);
      if (zoom === 2) {
        const before = editor.getEditorState();
        const pages = await surface.captureTargets();
        expect(pages.map((p) => p.targetId)).toEqual(
          getPagesLayoutSummary(editor)!.pages.map((p) => p.id),
        );
        const image = new Image();
        image.src = pages[0]!.dataUrl;
        await image.decode();
        expect([image.width, image.height]).toEqual([1588, 2246]);
        expect(editor.getEditorState()).toBe(before);
        // Cross a vertical tile seam before entering text in the second page.
        host.scrollLeft = host.scrollWidth - host.clientWidth;
        await nextPaint();
        const right = Array.from(
          host.querySelectorAll<HTMLCanvasElement>(
            "canvas[data-soeditor-canvas-target]",
          ),
        ).find(
          (c) =>
            c.dataset.soeditorCanvasTarget === pages[1]!.targetId &&
            Number.parseFloat(c.style.left) > 1000,
        )!;
        expect(readCanvasPixel(right, 0, 100)).toEqual([255, 255, 255, 255]);
        // A4 ends at a fractional device pixel. Test the fully covered
        // stroke and the antialiased outer edge separately.
        const last = readCanvasPixel(right, right.width - 1, 100);
        const coverage =
          1 - (Math.ceil(pages[1]!.width * 4) - pages[1]!.width * 4);
        expect(
          Math.abs(last[1]! - (255 - (255 - 29) * coverage)),
        ).toBeLessThanOrEqual(2);
        expect(readCanvasPixel(right, right.width - 2, 100)).toEqual([
          225, 29, 72, 255,
        ]);
        await userEvent.click(right, { position: { x: 60, y: 215 } });
        await userEvent.keyboard("X");
        expect(
          editor
            .getEditorState()
            .read(() => $getRoot().getLastChildOrThrow().getTextContent()),
        ).toContain("X");
        expect(surface.getDiagnostics()).toEqual([]);
      }
    },
  );

  it("paints PagesExtension pageBorder through the accepted Canvas target display list", async () => {
    const pageBorder = Object.freeze({ color: "#e11d48", width: 4 });
    const BrowserPagesExtension = configExtension(PagesExtension, {
      pageGap: 12,
      surfaceEdgeGap: 8,
      visualTheme: Object.freeze({
        ...DEFAULT_PAGES_VISUAL_THEME,
        pageShadow: null,
        pageBorder,
      }),
    });
    const editor = createEditor({
      extensions: [CanvasSurfaceExtension, BrowserPagesExtension],
    });
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const section = $createPageSectionNode({
          format: {
            size: { width: 160, height: 160 },
            margins: { top: 40, right: 16, bottom: 40, left: 16 },
            headerDistance: 8,
            footerDistance: 8,
          },
        });
        const paragraph = section.getFirstChild();
        if (!$isElementNode(paragraph)) {
          throw new Error("expected body paragraph");
        }
        paragraph.append($createTextNode("accepted page"));
        $getRoot().clear().append(section);
      },
      { discrete: true },
    );

    const container = document.createElement("div");
    container.style.cssText = "width:320px;height:220px;";
    document.body.append(container);
    const graphicsProvider = createDeterministicCanvasGraphicsProvider();
    cleanups.push(() => graphicsProvider.dispose());
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: {
        width: 320,
        height: 220,
        zoom: 1,
        padding: 0,
        background: "#d1d5db",
        graphicsProvider,
      },
    });
    cleanups.push(async () => {
      surface.dispose();
      await surface.closed;
    });
    await surface.ready;
    await nextPaint();

    expect(window.devicePixelRatio).toBe(1);
    expect(surface.getDiagnostics()).toEqual([]);
    const targets = container.querySelectorAll<HTMLCanvasElement>(
      '[data-soeditor-canvas-target-kind="page"]',
    );
    expect(targets).toHaveLength(1);
    const canvas = targets[0]!;
    expect(canvas.dataset.soeditorCanvasTargetLabel).toBe("Page 1");
    expect({ width: canvas.width, height: canvas.height }).toEqual({
      width: 160,
      height: 160,
    });
    expect(getComputedStyle(canvas).backgroundColor).toBe("rgba(0, 0, 0, 0)");
    expect(getComputedStyle(canvas).borderTopWidth).toBe("0px");

    const middleX = Math.floor(canvas.width / 2);
    const middleY = Math.floor(canvas.height / 2);
    const borderPixels = [
      readCanvasPixel(canvas, 1, middleY),
      readCanvasPixel(canvas, canvas.width - 2, middleY),
      readCanvasPixel(canvas, middleX, 1),
      readCanvasPixel(canvas, middleX, canvas.height - 2),
    ];
    expect(borderPixels).toEqual([
      [225, 29, 72, 255],
      [225, 29, 72, 255],
      [225, 29, 72, 255],
      [225, 29, 72, 255],
    ]);
    expect(readCanvasPixel(canvas, middleX, middleY)).toEqual([
      255, 255, 255, 255,
    ]);
  });
});

function createDOMRoot(): HTMLDivElement {
  const root = document.createElement("div");
  root.style.cssText = "width:420px;min-height:360px;";
  document.body.append(root);
  return root;
}

function seedDOMStories(editor: LexicalEditor): void {
  editor.update(
    () => {
      const section = $createPageSectionNode({
        format: {
          size: { width: 360, height: 300 },
          margins: { top: 40, right: 20, bottom: 40, left: 20 },
          headerDistance: 8,
          footerDistance: 8,
        },
        templateOptions: { differentFirstPage: true },
      });
      const bodyText = appendStoryText(section, "body story");
      appendStoryText($getPageHeader(section), "default header");
      appendStoryText($getPageFooter(section), "default footer");
      appendStoryText(
        $getPageTemplateHeader(section, TEMPLATE_ID),
        "first-page header",
      );
      const templateHeader = $getPageTemplateHeader(section, TEMPLATE_ID);
      const templateHeaderParagraph = templateHeader.getFirstChild();
      if (!$isElementNode(templateHeaderParagraph)) {
        throw new Error("expected first-page header paragraph");
      }
      templateHeaderParagraph.append($createBrowserFocusableNode());
      appendStoryText(
        $getPageTemplateFooter(section, TEMPLATE_ID),
        "first-page footer",
      );
      $getRoot().clear().append(section);
      bodyText.selectEnd();
    },
    { discrete: true },
  );
}

function seedKeyboardStories(editor: LexicalEditor): Readonly<{
  sectionKey: string;
  bodyTextKey: string;
  headerTextKey: string;
  footerTextKey: string;
}> {
  let sectionKey = "";
  let bodyTextKey = "";
  let headerTextKey = "";
  let footerTextKey = "";
  editor.update(
    () => {
      const section = $createPageSectionNode({
        format: {
          size: { width: 360, height: 300 },
          margins: { top: 40, right: 20, bottom: 40, left: 20 },
          headerDistance: 8,
          footerDistance: 8,
        },
      });
      const bodyText = appendStoryText(section, "body text");
      const headerText = appendStoryText(
        $getPageHeader(section),
        "default header",
      );
      const footerText = appendStoryText(
        $getPageFooter(section),
        "default footer",
      );
      sectionKey = section.getKey();
      bodyTextKey = bodyText.getKey();
      headerTextKey = headerText.getKey();
      footerTextKey = footerText.getKey();
      $getRoot().clear().append(section);
      bodyText.select(4, 4);
    },
    { discrete: true },
  );
  return Object.freeze({
    sectionKey,
    bodyTextKey,
    headerTextKey,
    footerTextKey,
  });
}

function appendStoryText(
  owner: LexicalNode & { getFirstChild(): LexicalNode | null },
  text: string,
) {
  const paragraph = owner.getFirstChild();
  if (!$isElementNode(paragraph)) {
    throw new Error("expected canonical story paragraph");
  }
  const textNode = $createTextNode(text);
  paragraph.append(textNode);
  return textNode;
}

async function selectTextAndFocus(
  editor: LexicalEditor,
  root: HTMLElement,
  textKey: string,
  offset: number,
): Promise<void> {
  editor.update(
    () => {
      const text = $getNodeByKey(textKey);
      if (!$isTextNode(text)) {
        throw new Error(`expected text node ${textKey}`);
      }
      text.select(offset, offset);
    },
    { discrete: true },
  );
  root.focus();
  await nextPaint();
}

function activeStory(
  editor: LexicalEditor,
): Readonly<{ kind: "body" | "header" | "footer"; templateId?: string }> {
  return editor.getEditorState().read(() => {
    const selection = $getSelection();
    if (!$isRangeSelection(selection)) {
      throw new Error("expected RangeSelection");
    }
    const story = $getPageStoryAddress(selection.anchor.getNode());
    if (story === null) {
      throw new Error("expected selection inside a Pages story");
    }
    return story.kind === "body"
      ? Object.freeze({ kind: "body" as const })
      : Object.freeze({ kind: story.kind, templateId: story.templateId });
  });
}

function selectionSignature(editor: LexicalEditor): Readonly<{
  anchor: Readonly<{ key: string; offset: number; type: string }>;
  focus: Readonly<{ key: string; offset: number; type: string }>;
}> {
  return editor.getEditorState().read(() => {
    const selection = $getSelection();
    if (!$isRangeSelection(selection)) {
      throw new Error("expected RangeSelection");
    }
    return Object.freeze({
      anchor: Object.freeze({
        key: selection.anchor.key,
        offset: selection.anchor.offset,
        type: selection.anchor.type,
      }),
      focus: Object.freeze({
        key: selection.focus.key,
        offset: selection.focus.offset,
        type: selection.focus.type,
      }),
    });
  });
}

function countPageBreaks(editor: LexicalEditor, sectionKey: string): number {
  return editor.getEditorState().read(() => {
    const section = $getNodeByKey(sectionKey);
    if (!$isElementNode(section)) {
      throw new Error("expected live PageSectionNode");
    }
    let count = 0;
    const visit = (node: LexicalNode): void => {
      if ($isPageBreakNode(node)) {
        count += 1;
      }
      if ($isElementNode(node)) {
        for (const child of node.getChildren()) {
          visit(child);
        }
      }
    };
    visit(section);
    return count;
  });
}

function expectRegionEditing(element: HTMLElement, editing: boolean): void {
  expect(element.getAttribute(EDITING_ATTRIBUTE)).toBe(String(editing));
  expect(element.getAttribute("contenteditable")).toBe(
    editing ? null : "false",
  );
}

function readCanvasPixel(
  canvas: HTMLCanvasElement,
  x: number,
  y: number,
): readonly [number, number, number, number] {
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (context === null) {
    throw new Error("expected Canvas2D context");
  }
  const pixel = context.getImageData(x, y, 1, 1).data;
  return [pixel[0]!, pixel[1]!, pixel[2]!, pixel[3]!];
}

function requiredElement<T extends Element>(
  root: ParentNode,
  selector: string,
): T {
  const element = root.querySelector<T>(selector);
  if (element === null) {
    throw new Error(`expected element ${selector}`);
  }
  return element;
}

async function nextPaint(): Promise<void> {
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}
