// @vitest-environment happy-dom

import {
  $createListItemNode,
  $createListNode,
  ListItemNode,
} from "@lexical/list";
import {
  $createParagraphNode,
  $createTextNode,
  $getNodeByKey,
  $getRoot,
} from "lexical";
import { configExtension } from "@lexical/extension";
import { afterEach, describe, expect, it } from "vitest";

import { attachTestSurface, createTestEditor } from "@soeditor/testing";

import { TOGGLE_CHECK_LIST_ITEM_COMMAND } from "../editing/commands.js";
import { ListExtension } from "../extension.js";
import type { ListVisualTheme } from "../presentation/visual-theme.js";

function stubCanvas2d(operations: string[] = []): () => void {
  const original = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function getContext(
    this: HTMLCanvasElement,
    id: string,
  ) {
    if (id !== "2d") {
      return null;
    }
    const context = {
      fillStyle: "",
      strokeStyle: "",
      lineWidth: 1,
      lineCap: "butt",
      lineJoin: "miter",
      globalAlpha: 1,
      shadowColor: "",
      shadowBlur: 0,
      shadowOffsetX: 0,
      shadowOffsetY: 0,
      setTransform() {},
      clearRect() {},
      fillRect() {},
      save() {},
      restore() {},
      beginPath() {
        operations.push("begin-path");
      },
      moveTo() {
        operations.push("move-to");
      },
      lineTo() {
        operations.push("line-to");
      },
      quadraticCurveTo() {
        operations.push("quadratic-curve-to");
      },
      closePath() {
        operations.push("close-path");
      },
      rect() {
        operations.push("rect");
      },
      roundRect() {
        operations.push("round-rect");
      },
      clip() {
        operations.push("clip");
      },
      fill() {
        operations.push(`fill:${String(context.fillStyle)}`);
      },
      stroke() {
        operations.push(
          `stroke:${String(context.strokeStyle)}:${context.lineWidth}`,
        );
      },
      setLineDash() {},
      drawImage() {},
    } as unknown as CanvasRenderingContext2D;
    return context;
  } as typeof HTMLCanvasElement.prototype.getContext;
  return () => {
    HTMLCanvasElement.prototype.getContext = original;
  };
}

function connectedContainer(): HTMLDivElement {
  const container = document.createElement("div");
  Object.defineProperty(container, "clientWidth", { value: 320 });
  Object.defineProperty(container, "clientHeight", { value: 240 });
  document.body.appendChild(container);
  return container;
}

describe("@soeditor/list Canvas marker integration", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()!();
    }
    document.body.replaceChildren();
  });

  it("toggles a checklist item through the real Canvas marker hit path", async () => {
    const paintOperations: string[] = [];
    cleanups.push(stubCanvas2d(paintOperations));
    const editor = createTestEditor(ListExtension);
    cleanups.push(() => editor.dispose());
    let itemKey = "";
    editor.update(
      () => {
        const item = $createListItemNode(false);
        itemKey = item.getKey();
        item.append($createTextNode("task"));
        $getRoot().clear().append($createListNode("check").append(item));
      },
      { discrete: true },
    );

    const container = connectedContainer();
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 320, height: 240 },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    expect(paintOperations).toContain("round-rect");
    expect(paintOperations).toContain("fill:#ffffff");
    expect(paintOperations).toContain("stroke:#cbd5e1:1");

    const canvas = container.querySelector("canvas");
    if (canvas === null) {
      throw new Error("expected Canvas surface");
    }

    editor.setEditable(false);
    canvas.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        clientX: 58,
        clientY: 30,
        pointerId: 1,
      }),
    );
    await new Promise<void>((resolve) => queueMicrotask(resolve));
    editor.getEditorState().read(() => {
      const item = $getNodeByKey(itemKey);
      expect(item).toBeInstanceOf(ListItemNode);
      expect((item as ListItemNode).getChecked()).toBe(false);
    });

    editor.setEditable(true);
    paintOperations.length = 0;
    // Default geometry: padding 24, line-height 24. The first-level list
    // Fixed marker occupies x=46..62 and y=24..48 with the deterministic stub.
    canvas.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        clientX: 58,
        clientY: 30,
        pointerId: 2,
      }),
    );
    await new Promise<void>((resolve) => queueMicrotask(resolve));
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => resolve()),
    );

    editor.getEditorState().read(() => {
      const item = $getNodeByKey(itemKey);
      expect(item).toBeInstanceOf(ListItemNode);
      expect((item as ListItemNode).getChecked()).toBe(true);
    });
    expect(paintOperations).toContain("fill:#2563eb");
    expect(paintOperations).toContain("stroke:#2563eb:1");
    expect(paintOperations).toContain("close-path");
    expect(paintOperations).toContain("fill:#ffffff");
  });

  it("paints a configured checklist theme before and after the guarded command", async () => {
    const paintOperations: string[] = [];
    cleanups.push(stubCanvas2d(paintOperations));
    const visualTheme: ListVisualTheme = {
      markerColor: "#334155",
      orderedMarkerFontWeight: 725,
      checkedTextColor: "#475569",
      checklist: {
        accent: "#7c3aed",
        foreground: "#f5f3ff",
        border: "#a78bfa",
        surface: "#faf5ff",
        hoverSurface: "#f3e8ff",
        focusSurface: "#ede9fe",
        focusRing: "rgba(124, 58, 237, 0.24)",
        hoverShadow: "rgba(124, 58, 237, 0.3)",
      },
    };
    const editor = createTestEditor(
      configExtension(ListExtension, { visualTheme }),
    );
    cleanups.push(() => editor.dispose());
    let itemKey = "";
    editor.update(
      () => {
        const item = $createListItemNode(false);
        itemKey = item.getKey();
        item.append($createTextNode("themed task"));
        $getRoot().clear().append($createListNode("check").append(item));
      },
      { discrete: true },
    );

    const container = connectedContainer();
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 320, height: 240 },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    expect(paintOperations).toContain("fill:#faf5ff");
    expect(paintOperations).toContain("stroke:#a78bfa:1");

    paintOperations.length = 0;
    let handled = false;
    editor.update(
      () => {
        handled = editor.dispatchCommand(TOGGLE_CHECK_LIST_ITEM_COMMAND, {
          nodeKey: itemKey,
          expectedChecked: false,
        });
      },
      { discrete: true },
    );
    expect(handled).toBe(true);
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => resolve()),
    );
    expect(paintOperations).toContain("fill:#7c3aed");
    expect(paintOperations).toContain("stroke:#7c3aed:1");
    expect(paintOperations).toContain("fill:#f5f3ff");
  });

  it("keeps a root boundary before ListNode as a structural insertion slot", async () => {
    cleanups.push(stubCanvas2d());
    const editor = createTestEditor(ListExtension);
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const item = $createListItemNode();
        item.append($createTextNode("item"));
        $getRoot()
          .clear()
          .append(
            $createParagraphNode().append($createTextNode("A")),
            $createListNode("bullet").append(item),
          )
          .select(1, 1);
      },
      { discrete: true },
    );

    const container = connectedContainer();
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 320, height: 240 },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const event = new InputEvent("beforeinput", {
      bubbles: true,
      cancelable: true,
      inputType: "insertText",
      data: "X",
    });
    container.querySelector("textarea")!.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    editor.getEditorState().read(() => {
      expect(
        $getRoot()
          .getChildren()
          .map((node) => node.getType()),
      ).toEqual(["paragraph", "paragraph", "list"]);
      expect(
        $getRoot()
          .getChildren()
          .map((node) => node.getTextContent()),
      ).toEqual(["A", "X", "item"]);
    });
  });

  it("falls structural IME back to insertion before ListNode without a draft host", async () => {
    cleanups.push(stubCanvas2d());
    const editor = createTestEditor(ListExtension);
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const item = $createListItemNode();
        item.append($createTextNode("item"));
        $getRoot()
          .clear()
          .append(
            $createParagraphNode().append($createTextNode("A")),
            $createListNode("bullet").append(item),
          )
          .select(1, 1);
      },
      { discrete: true },
    );

    const container = connectedContainer();
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 320, height: 240 },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const ime = container.querySelector("textarea")!;
    const compositionEvent = (
      type: "compositionstart" | "compositionupdate" | "compositionend",
      data: string,
    ): CompositionEvent => {
      const event = new CompositionEvent(type);
      Object.defineProperty(event, "data", { value: data });
      return event;
    };
    const before = JSON.stringify(editor.getEditorState().toJSON());

    ime.dispatchEvent(compositionEvent("compositionstart", ""));
    ime.dispatchEvent(compositionEvent("compositionupdate", "中"));
    expect(JSON.stringify(editor.getEditorState().toJSON())).toBe(before);
    ime.dispatchEvent(compositionEvent("compositionend", "中"));

    editor.getEditorState().read(() => {
      expect(
        $getRoot()
          .getChildren()
          .map((node) => node.getType()),
      ).toEqual(["paragraph", "paragraph", "list"]);
      expect(
        $getRoot()
          .getChildren()
          .map((node) => node.getTextContent()),
      ).toEqual(["A", "中", "item"]);
    });

    const tail = new InputEvent("beforeinput", {
      bubbles: true,
      cancelable: true,
      inputType: "insertText",
      data: "中",
    });
    ime.dispatchEvent(tail);
    expect(tail.defaultPrevented).toBe(true);
    editor.getEditorState().read(() => {
      expect(
        $getRoot()
          .getChildren()
          .map((node) => node.getTextContent()),
      ).toEqual(["A", "中", "item"]);
    });
  });
});
