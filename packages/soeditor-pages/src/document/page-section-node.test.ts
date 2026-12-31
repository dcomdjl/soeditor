// @vitest-environment happy-dom

import {
  $createRangeSelection,
  $createParagraphNode,
  $createTextNode,
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $getSlotFrame,
  $getSlotHost,
  $getSlotNames,
  $isElementNode,
  $isParagraphNode,
  $isRangeSelection,
  $isTextNode,
  $setSlot,
  $setSelection,
  CLEAR_HISTORY_COMMAND,
  HISTORY_PUSH_TAG,
  type SerializedEditorState,
  UNDO_COMMAND,
} from "lexical";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createEditor } from "@soeditor/core";
import type { CanvasGraphicsProvider } from "@soeditor/surface-canvas";
import { CanvasSurfaceExtension } from "@soeditor/surface-canvas/extension";
import {
  attachTestSurface,
  createCanvasContextRecorder,
  createDeterministicCanvasGraphicsProvider,
} from "@soeditor/testing";
import { attachDomSurface } from "@soeditor/surface-dom";

import { $setBlockPaginationPolicy } from "../pagination/block-pagination-policy.js";
import { PagesExtension } from "../extension.js";
import {
  $createPageBreakNode,
  $isPageBreakNode,
} from "../pagination/page-break-node.js";
import {
  $createPageSectionNode,
  $getPageFooter,
  $getPageHeader,
  $isPageSectionNode,
  PAGE_FOOTER_SLOT,
  PAGE_HEADER_SLOT,
  PageSectionNode,
} from "./page-section-node.js";
import {
  $createPageRegionNode,
  $isPageRegionNode,
} from "./page-region-node.js";

function createCanvasPagesEditor() {
  return createEditor({ extensions: [CanvasSurfaceExtension, PagesExtension] });
}

describe("PageSectionNode", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()!();
    }
    document.body.replaceChildren();
  });

  it("owns continuous body children and isolated rich-text header/footer slots", () => {
    const editor = createEditor({ extensions: [PagesExtension] });
    cleanups.push(() => editor.dispose());
    let pageKey = "";
    let headerKey = "";
    let footerKey = "";

    editor.update(
      () => {
        const page = $createPageSectionNode();
        pageKey = page.getKey();
        const header = $getPageHeader(page);
        const footer = $getPageFooter(page);
        headerKey = header.getKey();
        footerKey = footer.getKey();
        const bodyParagraph = page.getFirstChild();
        const headerParagraph = header.getFirstChild();
        const footerParagraph = footer.getFirstChild();
        if (
          !$isElementNode(bodyParagraph) ||
          !$isElementNode(headerParagraph) ||
          !$isElementNode(footerParagraph)
        ) {
          throw new Error("expected canonical rich-text roots");
        }
        bodyParagraph.append($createTextNode("document body"));
        headerParagraph.append(
          $createTextNode("rich header").toggleFormat("bold"),
        );
        footerParagraph.append(
          $createTextNode("rich footer").toggleFormat("italic"),
        );
        header.append(
          $createParagraphNode().append($createTextNode("second header block")),
        );
        $getRoot().clear().append(page);
      },
      { discrete: true },
    );

    editor.getEditorState().read(() => {
      const page = $getNodeByKey(pageKey);
      const header = $getNodeByKey(headerKey);
      const footer = $getNodeByKey(footerKey);
      expect($isPageSectionNode(page)).toBe(true);
      expect($isPageRegionNode(header)).toBe(true);
      expect($isPageRegionNode(footer)).toBe(true);
      if (
        !$isPageSectionNode(page) ||
        !$isPageRegionNode(header) ||
        !$isPageRegionNode(footer)
      ) {
        throw new Error("expected PageSectionNode structure");
      }
      expect(page.getChildrenSize()).toBe(1);
      expect(page.isShadowRoot()).toBe(true);
      expect(page.getTextContent()).toContain("document body");
      expect(header.getParent()).toBeNull();
      expect(footer.getParent()).toBeNull();
      expect($getSlotHost(header)?.getKey()).toBe(pageKey);
      expect($getSlotHost(footer)?.getKey()).toBe(pageKey);
      expect($getSlotNames(page).sort()).toEqual([
        "footer@default",
        "footer@even",
        "footer@first",
        "header@default",
        "header@even",
        "header@first",
      ]);
      expect(header.getChildrenSize()).toBe(2);
    });
  });

  it("round-trips Page NodeState and slot subtrees through one EditorState", () => {
    const source = createEditor({ extensions: [PagesExtension] });
    cleanups.push(() => source.dispose());
    source.update(
      () => {
        const page = $createPageSectionNode({
          sectionStart: "even",
          columns: { count: 2, gap: 18 },
          format: {
            size: "Letter",
            orientation: "landscape",
            margins: { top: 72, right: 80, bottom: 72, left: 80 },
            headerDistance: 36,
            footerDistance: 36,
          },
        });
        const body = page.getFirstChild();
        const header = $getPageHeader(page).getFirstChild();
        const footer = $getPageFooter(page).getFirstChild();
        if (
          !$isElementNode(body) ||
          !$isElementNode(header) ||
          !$isElementNode(footer)
        ) {
          throw new Error("expected canonical PageSectionNode paragraphs");
        }
        body.append($createTextNode("body"));
        header.append($createTextNode("header"));
        footer.append($createTextNode("footer"));
        $getRoot().clear().append(page);
      },
      { discrete: true },
    );
    const json = source.getEditorState().toJSON();
    const serializedPage = json.root
      .children[0] as SerializedEditorState["root"] & {
      readonly $?: {
        readonly pageFormat?: unknown;
        readonly pageColumns?: unknown;
        readonly pageSectionStart?: unknown;
      };
      readonly $slots?: Record<string, unknown>;
    };
    expect(serializedPage.$?.pageFormat).toBeDefined();
    expect(serializedPage.$?.pageColumns).toEqual({ count: 2, gap: 18 });
    expect(serializedPage.$?.pageSectionStart).toBe("even");
    expect(Object.keys(serializedPage.$slots ?? {}).sort()).toEqual([
      "footer@default",
      "footer@even",
      "footer@first",
      "header@default",
      "header@even",
      "header@first",
    ]);

    const restored = createEditor({ extensions: [PagesExtension] });
    cleanups.push(() => restored.dispose());
    restored.setEditorState(restored.parseEditorState(json));

    restored.getEditorState().read(() => {
      const page = $getRoot().getFirstChild();
      expect(page).toBeInstanceOf(PageSectionNode);
      if (!$isPageSectionNode(page)) {
        throw new Error("expected restored PageSectionNode");
      }
      expect(page.getPageFormat()).toMatchObject({
        size: { width: 1056, height: 816 },
        margins: { top: 72, right: 80, bottom: 72, left: 80 },
        headerDistance: 36,
        footerDistance: 36,
      });
      expect(page.getSectionStart()).toBe("even");
      expect(page.getPageColumns()).toEqual({ count: 2, gap: 18 });
      expect(page.getChildren().map((node) => node.getTextContent())).toEqual([
        "body",
      ]);
      expect($getPageHeader(page).getTextContent()).toBe("header");
      expect($getPageFooter(page).getTextContent()).toBe("footer");
    });
  });

  it("garbage-collects header and footer subtrees with their PageSectionNode", () => {
    const editor = createEditor({ extensions: [PagesExtension] });
    cleanups.push(() => editor.dispose());
    let pageKey = "";
    let headerKey = "";
    let footerKey = "";
    editor.update(
      () => {
        const page = $createPageSectionNode();
        pageKey = page.getKey();
        headerKey = $getPageHeader(page).getKey();
        footerKey = $getPageFooter(page).getKey();
        $getRoot().clear().append(page);
      },
      { discrete: true },
    );
    editor.update(
      () => {
        const page = $getNodeByKey(pageKey);
        page?.replace($createParagraphNode());
      },
      { discrete: true },
    );

    editor.getEditorState().read(() => {
      expect($getNodeByKey(pageKey)).toBeNull();
      expect($getNodeByKey(headerKey)).toBeNull();
      expect($getNodeByKey(footerKey)).toBeNull();
    });
  });

  it("records body, header and Page NodeState in the same history transaction", () => {
    const editor = createEditor({ extensions: [PagesExtension] });
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const page = $createPageSectionNode();
        const body = page.getFirstDescendant();
        const header = $getPageHeader(page).getFirstDescendant();
        if (!$isElementNode(body) || !$isElementNode(header)) {
          throw new Error("expected canonical PageSectionNode paragraphs");
        }
        body.append($createTextNode("body-before"));
        header.append($createTextNode("header-before"));
        $getRoot().clear().append(page);
        body.selectEnd();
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
    editor.update(
      () => {
        const page = $getRoot().getFirstChild();
        if (!$isPageSectionNode(page)) {
          throw new Error("expected PageSectionNode");
        }
        const bodyText = page.getFirstDescendant();
        const headerText = $getPageHeader(page).getFirstDescendant();
        if (!$isTextNode(bodyText) || !$isTextNode(headerText)) {
          throw new Error("expected PageSectionNode text");
        }
        bodyText.setTextContent("body-after");
        headerText.setTextContent("header-after");
        page.setPageFormat({ size: "Letter" });
        page.setPageColumns({ count: 2, gap: 16 });
        page.setSectionStart("odd");
      },
      { discrete: true },
    );

    expect(editor.dispatchCommand(UNDO_COMMAND, undefined)).toBe(true);
    editor.read(() => undefined);
    editor.getEditorState().read(() => {
      const page = $getRoot().getFirstChild();
      if (!$isPageSectionNode(page)) {
        throw new Error("expected PageSectionNode after undo");
      }
      expect(page.getChildren()[0]?.getTextContent()).toBe("body-before");
      expect($getPageHeader(page).getTextContent()).toBe("header-before");
      expect(page.getPageFormat().size).toEqual(
        expect.objectContaining({
          width: expect.closeTo(793.7008, 3),
          height: expect.closeTo(1122.5197, 3),
        }),
      );
      expect(page.getSectionStart()).toBe("next");
      expect(page.getPageColumns()).toEqual({ count: 1, gap: 24 });
    });
  });

  it("normalizes direct inline body and region content into block roots", () => {
    const editor = createEditor({ extensions: [PagesExtension] });
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const page = $createPageSectionNode();
        page.clear().append($createTextNode("body inline"));
        const header = $getPageHeader(page);
        header.clear().append($createTextNode("header inline"));
        $getRoot().clear().append(page);
      },
      { discrete: true },
    );

    editor.getEditorState().read(() => {
      const page = $getRoot().getFirstChild();
      if (!$isPageSectionNode(page)) {
        throw new Error("expected PageSectionNode");
      }
      const body = page.getFirstChild();
      const header = $getPageHeader(page).getFirstChild();
      expect($isParagraphNode(body)).toBe(true);
      expect($isParagraphNode(header)).toBe(true);
      expect(body?.getTextContent()).toBe("body inline");
      expect(header?.getTextContent()).toBe("header inline");
    });
  });

  it("rejects mixed paged and ordinary Root children from direct edits and parsed JSON", () => {
    const direct = createEditor({ extensions: [PagesExtension] });
    cleanups.push(() => direct.dispose());
    expect(() =>
      direct.update(
        () => {
          $getRoot()
            .clear()
            .append($createPageSectionNode(), $createParagraphNode());
        },
        { discrete: true },
      ),
    ).toThrowError(
      "Lexical RootNode cannot mix PageSectionNode with ordinary top-level blocks",
    );

    const pagedSource = createEditor({ extensions: [PagesExtension] });
    const continuousSource = createEditor({ extensions: [PagesExtension] });
    const restored = createEditor({ extensions: [PagesExtension] });
    cleanups.push(
      () => pagedSource.dispose(),
      () => continuousSource.dispose(),
      () => restored.dispose(),
    );
    pagedSource.update(
      () => {
        $getRoot().clear().append($createPageSectionNode());
      },
      { discrete: true },
    );
    continuousSource.update(
      () => {
        $getRoot().clear().append($createParagraphNode());
      },
      { discrete: true },
    );
    const pagedJSON = pagedSource.getEditorState().toJSON();
    const continuousJSON = continuousSource.getEditorState().toJSON();
    const mixedJSON: SerializedEditorState = {
      ...pagedJSON,
      root: {
        ...pagedJSON.root,
        children: [...pagedJSON.root.children, ...continuousJSON.root.children],
      },
    };

    expect(() =>
      restored.setEditorState(restored.parseEditorState(mixedJSON)),
    ).toThrowError(
      "Lexical RootNode cannot mix PageSectionNode with ordinary top-level blocks",
    );
  });

  it("rejects PageRegionNode outside PageSection header/footer slots", () => {
    const detachedRegion = createEditor({ extensions: [PagesExtension] });
    cleanups.push(() => detachedRegion.dispose());
    expect(() =>
      detachedRegion.update(
        () => {
          $getRoot().clear().append($createPageRegionNode());
        },
        { discrete: true },
      ),
    ).toThrowError(
      "PageRegionNode must belong to a PageSectionNode header or footer named slot",
    );

    const wrongSlot = createEditor({ extensions: [PagesExtension] });
    cleanups.push(() => wrongSlot.dispose());
    expect(() =>
      wrongSlot.update(
        () => {
          const page = $createPageSectionNode();
          $setSlot(
            page,
            "foreign" as typeof PAGE_HEADER_SLOT,
            $createPageRegionNode(),
          );
          $getRoot().clear().append(page);
        },
        { discrete: true },
      ),
    ).toThrowError(/has unsupported slot foreign/u);
  });

  it("rejects PageSectionNode used as another node's named-slot resource", () => {
    const editor = createEditor({ extensions: [PagesExtension] });
    cleanups.push(() => editor.dispose());
    expect(() =>
      editor.update(
        () => {
          const page = $createPageSectionNode();
          const host = $createParagraphNode();
          page.append(host);
          $setSlot(
            host,
            "foreign" as typeof PAGE_HEADER_SLOT,
            $createPageSectionNode(),
          );
          $getRoot().clear().append(page);
        },
        { discrete: true },
      ),
    ).toThrowError(
      "PageSectionNode must be a direct child of the Lexical RootNode and cannot be a named-slot resource",
    );
  });

  it("keeps a programmatic range selection inside one rich-text slot", () => {
    const editor = createEditor({ extensions: [PagesExtension] });
    cleanups.push(() => editor.dispose());
    let headerTextKey = "";
    let bodyTextKey = "";
    let headerKey = "";
    editor.update(
      () => {
        const page = $createPageSectionNode();
        const header = $getPageHeader(page);
        headerKey = header.getKey();
        const headerParagraph = header.getFirstChild();
        const bodyParagraph = page.getFirstChild();
        if (
          !$isElementNode(headerParagraph) ||
          !$isElementNode(bodyParagraph)
        ) {
          throw new Error("expected canonical PageSectionNode paragraphs");
        }
        const headerText = $createTextNode("header");
        const bodyText = $createTextNode("body");
        headerTextKey = headerText.getKey();
        bodyTextKey = bodyText.getKey();
        headerParagraph.append(headerText);
        bodyParagraph.append(bodyText);
        $getRoot().clear().append(page);
      },
      { discrete: true },
    );
    editor.update(
      () => {
        const selection = $createRangeSelection();
        selection.anchor.set(headerTextKey, 1, "text");
        selection.focus.set(bodyTextKey, 2, "text");
        $setSelection(selection);
      },
      { discrete: true },
    );

    editor.getEditorState().read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if (!$isRangeSelection(selection)) {
        throw new Error("expected range selection");
      }
      expect($getSlotFrame(selection.anchor.getNode())?.getKey()).toBe(
        headerKey,
      );
      expect($getSlotFrame(selection.focus.getNode())?.getKey()).toBe(
        headerKey,
      );
    });
  });

  it("mounts body and header/footer variants into one continuous DOM section", async () => {
    const editor = createEditor({ extensions: [PagesExtension] });
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const page = $createPageSectionNode({
          sectionStart: "odd",
          columns: { count: 2, gap: 24 },
          templateOptions: { differentFirstPage: true },
          format: {
            size: { width: 640, height: 900 },
            margins: { top: 80, right: 64, bottom: 80, left: 64 },
            headerDistance: 32,
            footerDistance: 32,
          },
        });
        const body = page.getFirstChild();
        const header = $getPageHeader(page).getFirstChild();
        const footer = $getPageFooter(page).getFirstChild();
        if (
          !$isElementNode(body) ||
          !$isElementNode(header) ||
          !$isElementNode(footer)
        ) {
          throw new Error("expected canonical PageSectionNode paragraphs");
        }
        body.append($createTextNode("body"));
        header.append($createTextNode("header"));
        footer.append($createTextNode("footer"));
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
    const strip = (kind: "header" | "footer") =>
      pageDOM.querySelector<HTMLElement>(
        `:scope > [data-soeditor-page-${kind}]`,
      )!;
    const slot = (name: string) =>
      pageDOM.querySelector<HTMLElement>(
        `[data-soeditor-page-region-slot='${name}']`,
      )!;
    const bar = (kind: "header" | "footer") =>
      strip(kind).querySelector<HTMLElement>(
        "[data-soeditor-page-region-bar]",
      )!;
    const click = (element: Element) => {
      element.dispatchEvent(
        new MouseEvent("mousedown", { bubbles: true, cancelable: true }),
      );
      element.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true }),
      );
    };
    const contentDOM = pageDOM.querySelector<HTMLElement>(
      ":scope > [data-soeditor-page-content]",
    )!;

    // Continuous view: text-area width, body at the column measure, no
    // physical page height.
    expect(pageDOM.style.getPropertyValue("--soeditor-page-text-width")).toBe(
      "512px",
    );
    expect(pageDOM.style.getPropertyValue("--soeditor-page-body-width")).toBe(
      "244px",
    );
    expect(pageDOM.style.getPropertyValue("--soeditor-page-height")).toBe("");
    expect(pageDOM.dataset.soeditorPageSectionStart).toBe("odd");
    expect(
      pageDOM.querySelector("[data-soeditor-page-section-marker]")?.textContent,
    ).toBe("分节符（奇数页） · 640 × 900 px · 2 栏");
    expect(contentDOM.textContent).toBe("body");
    expect(slot("header@default").textContent).toBe("header");
    expect(slot("footer@default").textContent).toBe("footer");
    expect(contentDOM.getAttribute("contenteditable")).toBeNull();
    expect(contentDOM.dataset.soeditorPageRegionEditing).toBe("true");
    for (const name of ["header@default", "header@first", "footer@even"]) {
      expect(slot(name).getAttribute("contenteditable")).toBe("false");
      expect(slot(name).dataset.soeditorPageRegionEditing).toBe("false");
    }
    // Inactive strips render real rich-text default variant in place and hide the guide bar.
    expect(strip("header").dataset.soeditorPageRegionExpanded).toBe("false");
    expect(slot("header@default").dataset.soeditorPageRegionVisible).toBe(
      "true",
    );
    expect(slot("header@first").dataset.soeditorPageRegionVisible).toBe(
      "false",
    );
    expect(bar("header").textContent).toBe("");
    expect(bar("footer").textContent).toBe("");

    // Double-clicking an inactive header enters the default variant (parity with Canvas).
    slot("header@default").dispatchEvent(
      new MouseEvent("dblclick", { bubbles: true, cancelable: true }),
    );
    editor.getEditorState().read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if ($isRangeSelection(selection)) {
        expect($getSlotFrame(selection.focus.getNode())?.getTextContent()).toBe(
          "header",
        );
      }
    });
    expect(strip("header").dataset.soeditorPageRegionExpanded).toBe("true");
    expect(contentDOM.getAttribute("contenteditable")).toBe("false");
    expect(slot("header@default").getAttribute("contenteditable")).toBeNull();
    expect(slot("header@default").dataset.soeditorPageRegionEditing).toBe(
      "true",
    );
    // Expanded strip offers enabled variant tabs plus a close action.
    expect(
      [...bar("header").querySelectorAll("button")].map(
        (button) => button.textContent,
      ),
    ).toEqual(["页眉", "首页页眉", "关闭"]);

    // A variant tab switches the editable story.
    click(bar("header").querySelectorAll("button")[1]!);
    expect(slot("header@default").dataset.soeditorPageRegionEditing).toBe(
      "false",
    );
    expect(slot("header@first").dataset.soeditorPageRegionEditing).toBe("true");

    // Double-clicking the inactive body returns to it.
    contentDOM.dispatchEvent(
      new MouseEvent("dblclick", { bubbles: true, cancelable: true }),
    );
    expect(contentDOM.getAttribute("contenteditable")).toBeNull();
    expect(contentDOM.dataset.soeditorPageRegionEditing).toBe("true");
    expect(strip("header").dataset.soeditorPageRegionExpanded).toBe("false");
    expect(slot("header@first").getAttribute("contenteditable")).toBe("false");

    // Double-click footer strip, then use its close action.
    slot("footer@default").dispatchEvent(
      new MouseEvent("dblclick", { bubbles: true, cancelable: true }),
    );
    expect(slot("footer@default").dataset.soeditorPageRegionEditing).toBe(
      "true",
    );
    click(
      bar("footer").querySelector("[data-soeditor-page-region-action='exit']")!,
    );
    expect(contentDOM.dataset.soeditorPageRegionEditing).toBe("true");
    expect(strip("footer").dataset.soeditorPageRegionExpanded).toBe("false");

    editor.update(
      () => {
        const page = $getRoot().getFirstChild();
        if (!$isPageSectionNode(page)) {
          throw new Error("expected PageSectionNode");
        }
        page.setPageFormat({
          size: { width: 700, height: 960 },
          margins: { top: 84, right: 60, bottom: 84, left: 60 },
          headerDistance: 30,
          footerDistance: 30,
        });
        page.setPageColumns({ count: 1, gap: 12 });
        page.setSectionStart("even");
      },
      { discrete: true },
    );
    expect(pageDOM.style.getPropertyValue("--soeditor-page-text-width")).toBe(
      "580px",
    );
    expect(pageDOM.style.getPropertyValue("--soeditor-page-body-width")).toBe(
      "580px",
    );
    expect(pageDOM.dataset.soeditorPageSectionStart).toBe("even");
    expect(
      pageDOM.querySelector("[data-soeditor-page-section-marker]")?.textContent,
    ).toBe("分节符（偶数页） · 700 × 960 px");
  });

  it("derives virtual physical pages and edits body/header through page-local Canvas hit routing", async () => {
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

    const editor = createCanvasPagesEditor();
    cleanups.push(() => editor.dispose());
    let headerKey = "";
    let footerKey = "";
    editor.update(
      () => {
        const page = $createPageSectionNode({
          format: {
            size: { width: 320, height: 240 },
            margins: { top: 30, right: 20, bottom: 30, left: 20 },
            headerDistance: 8,
            footerDistance: 8,
          },
        });
        const firstBody = page.getFirstChild();
        const header = $getPageHeader(page);
        const headerParagraph = header.getFirstChild();
        const footerParagraph = $getPageFooter(page).getFirstChild();
        if (
          !$isElementNode(firstBody) ||
          !$isElementNode(headerParagraph) ||
          !$isElementNode(footerParagraph)
        ) {
          throw new Error("expected PageSectionNode rich-text roots");
        }
        headerKey = header.getKey();
        footerKey = $getPageFooter(page).getKey();
        firstBody.append($createTextNode("body-0"));
        for (let index = 1; index < 1_200; index += 1) {
          page.append(
            $createParagraphNode().append($createTextNode(`body-${index}`)),
          );
        }
        headerParagraph.append($createTextNode("header"));
        footerParagraph.append($createTextNode("footer"));
        $getRoot().clear().append(page);
      },
      { discrete: true },
    );
    const container = document.createElement("div");
    Object.defineProperty(container, "clientWidth", { value: 640 });
    Object.defineProperty(container, "clientHeight", { value: 480 });
    document.body.appendChild(container);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: {
        width: 640,
        height: 480,
        graphicsProvider: graphics.provider,
      },
    });
    cleanups.push(() => surface.dispose());

    await expect(surface.ready).resolves.toBeUndefined();
    expect(surface.getCapabilities()).toMatchObject({
      editing: "editable",
      ime: "text",
    });
    const canvases = [...container.querySelectorAll("canvas")];
    expect(canvases.length).toBeGreaterThan(1);
    // 1,200 blocks derive more than 200 physical pages, while the viewport-
    // backed Canvas pool materializes only the visible overscan window.
    expect(canvases.length).toBeLessThan(8);
    expect(
      canvases.every(
        (canvas) => canvas.dataset.soeditorCanvasTargetKind === "page",
      ),
    ).toBe(true);
    expect(
      new Set(canvases.map((canvas) => canvas.dataset.soeditorCanvasTarget))
        .size,
    ).toBe(canvases.length);
    expect(
      canvases.every(
        (canvas) =>
          canvas.style.background === "transparent" &&
          canvas.style.boxShadow === "0px 1px 4px 0px rgba(15, 23, 42, 0.16)",
      ),
    ).toBe(true);
    const canvasHost = container.firstElementChild as HTMLDivElement;

    const firstCanvas = canvases[0]!;
    firstCanvas.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        clientX: 28,
        clientY: 42,
        pointerId: 1,
      }),
    );
    editor.getEditorState().read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if ($isRangeSelection(selection)) {
        expect($getSlotFrame(selection.focus.getNode())).toBeNull();
      }
    });
    canvasHost.dispatchEvent(
      new PointerEvent("pointermove", {
        bubbles: true,
        cancelable: true,
        clientX: 188,
        clientY: 306,
        pointerId: 1,
      }),
    );
    editor.getEditorState().read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if ($isRangeSelection(selection)) {
        expect(selection.isCollapsed()).toBe(false);
      }
    });
    canvasHost.dispatchEvent(
      new PointerEvent("pointerup", {
        bubbles: true,
        cancelable: true,
        pointerId: 1,
      }),
    );

    firstCanvas.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        clientX: 28,
        clientY: 14,
        pointerId: 2,
        detail: 1,
      }),
    );
    editor.getEditorState().read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if ($isRangeSelection(selection)) {
        expect($getSlotFrame(selection.focus.getNode())).toBeNull();
      }
    });
    firstCanvas.dispatchEvent(
      new MouseEvent("dblclick", {
        bubbles: true,
        cancelable: true,
        clientX: 28,
        clientY: 14,
        detail: 2,
      }),
    );
    firstCanvas.dispatchEvent(
      new PointerEvent("pointerup", {
        bubbles: true,
        cancelable: true,
        pointerId: 3,
      }),
    );
    const ime = container.querySelector("textarea");
    expect(ime).not.toBeNull();
    ime!.dispatchEvent(
      new InputEvent("beforeinput", {
        bubbles: true,
        cancelable: true,
        inputType: "insertText",
        data: "X",
      }),
    );
    editor.read(() => undefined);
    editor.getEditorState().read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if ($isRangeSelection(selection)) {
        expect($getSlotFrame(selection.focus.getNode())?.getKey()).toBe(
          headerKey,
        );
      }
      const page = $getRoot().getFirstChild();
      if (!$isPageSectionNode(page)) {
        throw new Error("expected PageSectionNode");
      }
      expect($getPageHeader(page).getTextContent()).toContain("X");
    });

    firstCanvas.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        clientX: 28,
        clientY: 220,
        pointerId: 4,
        detail: 1,
      }),
    );
    editor.getEditorState().read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if ($isRangeSelection(selection)) {
        expect($getSlotFrame(selection.focus.getNode())?.getKey()).toBe(
          headerKey,
        );
      }
    });
    firstCanvas.dispatchEvent(
      new MouseEvent("dblclick", {
        bubbles: true,
        cancelable: true,
        clientX: 28,
        clientY: 220,
        detail: 2,
      }),
    );
    editor.getEditorState().read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if ($isRangeSelection(selection)) {
        expect($getSlotFrame(selection.focus.getNode())?.getKey()).toBe(
          footerKey,
        );
      }
    });
    firstCanvas.dispatchEvent(
      new PointerEvent("pointerup", {
        bubbles: true,
        cancelable: true,
        pointerId: 5,
      }),
    );

    firstCanvas.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        clientX: 28,
        clientY: 42,
        pointerId: 6,
        detail: 1,
      }),
    );
    editor.getEditorState().read(() => {
      const selection = $getSelection();
      if ($isRangeSelection(selection)) {
        expect($getSlotFrame(selection.focus.getNode())?.getKey()).toBe(
          footerKey,
        );
      }
    });
    firstCanvas.dispatchEvent(
      new MouseEvent("dblclick", {
        bubbles: true,
        cancelable: true,
        clientX: 28,
        clientY: 42,
        detail: 2,
      }),
    );
    editor.getEditorState().read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if ($isRangeSelection(selection)) {
        expect($getSlotFrame(selection.focus.getNode())).toBeNull();
      }
    });

    surface.getCapabilities();
    recorder.reset();
    graphics.createdParagraphTexts.length = 0;
    graphics.paintedParagraphTexts.length = 0;
    editor.update(
      () => {
        const page = $getRoot().getFirstChild();
        if (!$isPageSectionNode(page)) {
          throw new Error("expected PageSectionNode");
        }
        const farParagraph = page.getChildAtIndex(1_000);
        if (!$isElementNode(farParagraph)) {
          throw new Error("expected far body paragraph");
        }
        const text = farParagraph.getFirstDescendant();
        if (!$isTextNode(text)) {
          throw new Error("expected far body text");
        }
        text.setTextContent("BODY-1000");
      },
      { discrete: true },
    );
    surface.getCapabilities();
    expect(graphics.createdParagraphTexts).toContain("BODY-1000");
    expect(graphics.createdParagraphTexts).not.toContain("body-0");
    // Same-height text on an offscreen page updates only its nested layout
    // unit and page target; visible page backing remains untouched.
    expect(graphics.paintedParagraphTexts).toEqual([]);

    const targetIdsBeforeScroll = new Set(
      [...container.querySelectorAll("canvas")].map(
        (target) => target.dataset.soeditorCanvasTarget,
      ),
    );
    recorder.reset();
    graphics.createdParagraphTexts.length = 0;
    graphics.paintedParagraphTexts.length = 0;
    canvasHost.scrollTop = 55_000;
    canvasHost.dispatchEvent(new Event("scroll"));
    const targetIdsAfterScroll = new Set(
      [...container.querySelectorAll("canvas")].map(
        (target) => target.dataset.soeditorCanvasTarget,
      ),
    );
    expect(targetIdsAfterScroll).not.toEqual(targetIdsBeforeScroll);
    expect(container.querySelectorAll("canvas").length).toBeLessThan(8);
    const visiblePageNumbers = [
      ...container.querySelectorAll<HTMLCanvasElement>("canvas"),
    ]
      .map((target) => target.dataset.soeditorCanvasTargetLabel ?? "")
      .map((label) => Number(/^Page (\d+)/.exec(label)?.[1] ?? 0));
    expect(Math.max(...visiblePageNumbers)).toBeGreaterThan(200);
    expect(graphics.createdParagraphTexts).toEqual([]);
    expect(graphics.paintedParagraphTexts.length).toBeGreaterThan(0);
  }, 15_000); // 1,200 blocks / 200+ pages can exceed Vitest's 5s default under workspace-parallel load.

  it("accepts forced body, header and footer overflow as clipped Canvas placements", async () => {
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    const recorder = createCanvasContextRecorder();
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

    const editor = createCanvasPagesEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const page = $createPageSectionNode({
          format: {
            size: { width: 140, height: 60 },
            margins: { top: 20, right: 20, bottom: 20, left: 20 },
            headerDistance: 4,
            footerDistance: 4,
          },
        });
        const body = page.getFirstChild();
        const header = $getPageHeader(page).getFirstChild();
        const footer = $getPageFooter(page).getFirstChild();
        if (
          !$isElementNode(body) ||
          !$isElementNode(header) ||
          !$isElementNode(footer)
        ) {
          throw new Error("expected PageSectionNode rich-text roots");
        }
        body.append($createTextNode("body"));
        header.append($createTextNode("header"));
        footer.append($createTextNode("footer"));
        $getRoot().clear().append(page);
      },
      { discrete: true },
    );

    const container = document.createElement("div");
    Object.defineProperty(container, "clientWidth", { value: 220 });
    Object.defineProperty(container, "clientHeight", { value: 160 });
    document.body.appendChild(container);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 220, height: 160 },
    });
    cleanups.push(() => surface.dispose());

    await expect(surface.ready).resolves.toBeUndefined();
    surface.getCapabilities();
    expect(container.querySelectorAll("canvas")).toHaveLength(1);
    expect(
      surface
        .getDiagnostics()
        .filter((diagnostic) => diagnostic.code === "COMPOSER_DIAGNOSTIC")
        .map((diagnostic) => diagnostic.diagnosticCode),
    ).toEqual([
      "PAGE_LINE_OVERFLOW",
      "PAGE_HEADER_OVERFLOW",
      "PAGE_FOOTER_OVERFLOW",
    ]);
    const begin = vi.fn();
    expect(() => surface.renderTargets(begin)).toThrow(/output integrity/i);
    expect(begin).not.toHaveBeenCalled();
    await expect(surface.captureTargets()).rejects.toThrow(/output integrity/i);
    expect(
      surface.getDiagnostics().every((d) => d.outputIntegrity === "incomplete"),
    ).toBe(true);
    expect(
      surface
        .getDiagnostics()
        .some((diagnostic) => diagnostic.code === "SURFACE_FAILED"),
    ).toBe(false);
  });

  it("keeps a Pages-enabled document continuous until PageSectionNode activates the provider", async () => {
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    const recorder = createCanvasContextRecorder();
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

    const editor = createCanvasPagesEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append($createParagraphNode().append($createTextNode("continuous")));
      },
      { discrete: true },
    );
    const container = document.createElement("div");
    Object.defineProperty(container, "clientWidth", { value: 480 });
    Object.defineProperty(container, "clientHeight", { value: 360 });
    document.body.appendChild(container);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 480, height: 360 },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;

    expect(container.querySelectorAll("canvas")).toHaveLength(1);
    const continuousHost = container.firstElementChild as HTMLDivElement;
    // An exact-fit continuous plan must not let Canvas/overlay rounding create
    // scrollbars that feed a different client size back into Core layout.
    expect(continuousHost.style.overflowX).toBe("hidden");
    expect(continuousHost.style.overflowY).toBe("hidden");
    expect(
      container.querySelector("canvas")?.dataset.soeditorCanvasTargetKind,
    ).toBe("continuous");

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
        for (let index = 0; index < 20; index += 1) {
          page.append(
            $createParagraphNode().append($createTextNode(`page-${index}`)),
          );
        }
        $getRoot().clear().append(page);
      },
      { discrete: true },
    );
    surface.getCapabilities();
    expect(container.querySelectorAll("canvas").length).toBeGreaterThan(1);
    expect(
      [...container.querySelectorAll("canvas")].every(
        (target) => target.dataset.soeditorCanvasTargetKind === "page",
      ),
    ).toBe(true);

    editor.update(
      () => {
        $getRoot()
          .clear()
          .append($createParagraphNode().append($createTextNode("flow again")));
      },
      { discrete: true },
    );
    surface.getCapabilities();
    expect(container.querySelectorAll("canvas")).toHaveLength(1);
    expect(
      container.querySelector("canvas")?.dataset.soeditorCanvasTargetKind,
    ).toBe("continuous");
  });

  it("replans physical pages when a body block policy changes", async () => {
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    const recorder = createCanvasContextRecorder();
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

    const editor = createCanvasPagesEditor();
    cleanups.push(() => editor.dispose());
    let secondParagraphKey = "";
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
        const first = page.getFirstChild();
        if (!$isElementNode(first)) {
          throw new Error("expected canonical PageSectionNode paragraph");
        }
        first.append($createTextNode("first"));
        const second = $createParagraphNode().append($createTextNode("second"));
        secondParagraphKey = second.getKey();
        page.append(
          second,
          $createParagraphNode().append($createTextNode("third")),
        );
        $getRoot().clear().append(page);
      },
      { discrete: true },
    );
    const container = document.createElement("div");
    Object.defineProperty(container, "clientWidth", { value: 480 });
    Object.defineProperty(container, "clientHeight", { value: 420 });
    document.body.appendChild(container);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 480, height: 420 },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;

    expect(container.querySelectorAll("canvas")).toHaveLength(1);
    editor.update(
      () => {
        const paragraph = $getNodeByKey(secondParagraphKey);
        if (!$isElementNode(paragraph)) {
          throw new Error("expected second body paragraph");
        }
        $setBlockPaginationPolicy(paragraph, { breakBefore: true });
      },
      { discrete: true },
    );
    surface.getCapabilities();
    expect(container.querySelectorAll("canvas")).toHaveLength(2);

    editor.update(
      () => {
        const paragraph = $getNodeByKey(secondParagraphKey);
        if (!$isElementNode(paragraph)) {
          throw new Error("expected second body paragraph");
        }
        $setBlockPaginationPolicy(paragraph, {});
      },
      { discrete: true },
    );
    surface.getCapabilities();
    expect(container.querySelectorAll("canvas")).toHaveLength(1);
  });

  it("materializes and removes a parity blank page from PageSectionNode section state", async () => {
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    const recorder = createCanvasContextRecorder();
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

    const editor = createCanvasPagesEditor();
    cleanups.push(() => editor.dispose());
    let secondPageKey = "";
    editor.update(
      () => {
        const format = {
          size: { width: 260, height: 180 },
          margins: { top: 24, right: 20, bottom: 24, left: 20 },
          headerDistance: 6,
          footerDistance: 6,
        } as const;
        const first = $createPageSectionNode({ format });
        const firstParagraph = first.getFirstChild();
        if (!$isElementNode(firstParagraph)) {
          throw new Error("expected first section paragraph");
        }
        firstParagraph.append($createTextNode("first section"));
        const second = $createPageSectionNode({
          format,
          sectionStart: "odd",
        });
        secondPageKey = second.getKey();
        const secondParagraph = second.getFirstChild();
        if (!$isElementNode(secondParagraph)) {
          throw new Error("expected second section paragraph");
        }
        secondParagraph.append($createTextNode("second section"));
        $getRoot().clear().append(first, second);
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
      options: { width: 480, height: 700 },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;

    expect(container.querySelectorAll("canvas")).toHaveLength(3);
    expect(
      [...container.querySelectorAll("canvas")].map(
        (canvas) => canvas.dataset.soeditorCanvasTargetLabel,
      ),
    ).toEqual(["Page 1", "Page 2 (blank)", "Page 3"]);

    editor.update(
      () => {
        const second = $getNodeByKey(secondPageKey);
        if (!$isPageSectionNode(second)) {
          throw new Error("expected second PageSectionNode");
        }
        second.setSectionStart("even");
      },
      { discrete: true },
    );
    surface.getCapabilities();
    expect(container.querySelectorAll("canvas")).toHaveLength(2);
    expect(
      [...container.querySelectorAll("canvas")].map(
        (canvas) => canvas.dataset.soeditorCanvasTargetLabel,
      ),
    ).toEqual(["Page 1", "Page 2"]);
  });

  it("replans Canvas pages from a persistent inline PageBreakNode", async () => {
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    const recorder = createCanvasContextRecorder();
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

    const editor = createCanvasPagesEditor();
    cleanups.push(() => editor.dispose());
    let pageBreakKey = "";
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
        const paragraph = page.getFirstChild();
        if (!$isElementNode(paragraph)) {
          throw new Error("expected PageSectionNode paragraph");
        }
        const boundary = $createPageBreakNode();
        pageBreakKey = boundary.getKey();
        paragraph.append(
          $createTextNode("before"),
          boundary,
          $createTextNode("after"),
        );
        $getRoot().clear().append(page);
      },
      { discrete: true },
    );
    const container = document.createElement("div");
    Object.defineProperty(container, "clientWidth", { value: 480 });
    Object.defineProperty(container, "clientHeight", { value: 420 });
    document.body.appendChild(container);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 480, height: 420 },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;

    expect(container.querySelectorAll("canvas")).toHaveLength(2);
    editor.update(
      () => {
        const boundary = $getNodeByKey(pageBreakKey);
        if (!$isPageBreakNode(boundary)) {
          throw new Error("expected PageBreakNode");
        }
        boundary.remove();
      },
      { discrete: true },
    );
    surface.getCapabilities();
    expect(container.querySelectorAll("canvas")).toHaveLength(1);
  });

  it("fails and releases a paged Surface when lazy page backing paint throws", async () => {
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    let failPaint = false;
    HTMLCanvasElement.prototype.getContext = function getContext(
      this: HTMLCanvasElement,
      id: string,
    ) {
      if (id !== "2d") return null;
      const context = createCanvasContextRecorder()
        .context as unknown as CanvasRenderingContext2D;
      context.drawImage = () => {
        if (failPaint) throw new Error("lazy page paint failed");
      };
      return context;
    } as typeof HTMLCanvasElement.prototype.getContext;
    cleanups.push(() => {
      HTMLCanvasElement.prototype.getContext = originalGetContext;
    });

    const editor = createCanvasPagesEditor();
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
        for (let index = 0; index < 60; index += 1) {
          page.append(
            $createParagraphNode().append($createTextNode(`block-${index}`)),
          );
        }
        $getRoot().clear().append(page);
      },
      { discrete: true },
    );
    const container = document.createElement("div");
    Object.defineProperty(container, "clientWidth", { value: 480 });
    Object.defineProperty(container, "clientHeight", { value: 360 });
    document.body.appendChild(container);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 480, height: 360 },
    });
    await surface.ready;

    failPaint = true;
    const host = container.firstElementChild as HTMLDivElement;
    host.scrollTop = 4_000;
    host.dispatchEvent(new Event("scroll"));
    await surface.closed;

    expect(container.childNodes).toHaveLength(0);
    expect(surface.getDiagnostics()).toMatchObject([
      {
        code: "SURFACE_FAILED",
        message: "Canvas surface painting failed",
        diagnosticCode: "SURFACE_RENDER_FAILED",
        stage: "paint",
        capability: "canvas-raster-paint",
      },
    ]);
  });
});

function createTrackedGraphicsProvider(): {
  readonly provider: CanvasGraphicsProvider;
  readonly createdParagraphTexts: string[];
  readonly paintedParagraphTexts: string[];
} {
  const base = createDeterministicCanvasGraphicsProvider();
  const createdParagraphTexts: string[] = [];
  const paintedParagraphTexts: string[] = [];
  const provider: CanvasGraphicsProvider = Object.freeze({
    fontRevision: base.fontRevision,
    get disposed(): boolean {
      return base.disposed;
    },
    createParagraph(
      input: Parameters<CanvasGraphicsProvider["createParagraph"]>[0],
    ) {
      createdParagraphTexts.push(input.text);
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
  return { provider, createdParagraphTexts, paintedParagraphTexts };
}
