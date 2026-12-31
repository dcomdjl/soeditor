import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildEditorFromExtensions,
  $createHorizontalRuleNode,
  $isHorizontalRuleNode,
  HorizontalRuleNode,
  defineExtension,
  getExtensionDependencyFromEditor,
} from "@lexical/extension";
import {
  $createLineBreakNode,
  $createNodeSelection,
  $createParagraphNode,
  $createRangeSelection,
  $createTextNode,
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $isNodeSelection,
  $isRangeSelection,
  $isTextNode,
  $setSelection,
  BLUR_COMMAND,
  CLEAR_HISTORY_COMMAND,
  COMMAND_PRIORITY_HIGH,
  CONTROLLED_TEXT_INSERTION_COMMAND,
  DELETE_CHARACTER_COMMAND,
  DELETE_WORD_COMMAND,
  FOCUS_COMMAND,
  HISTORY_PUSH_TAG,
  INSERT_LINE_BREAK_COMMAND,
  INSERT_PARAGRAPH_COMMAND,
  KEY_BACKSPACE_COMMAND,
  KEY_ARROW_DOWN_COMMAND,
  KEY_ARROW_RIGHT_COMMAND,
  KEY_DELETE_COMMAND,
  KEY_ENTER_COMMAND,
  KEY_ESCAPE_COMMAND,
  REMOVE_TEXT_COMMAND,
  type LexicalEditor,
  type LexicalNode,
} from "lexical";

import { SurfaceBridgeExtension } from "@soeditor/core";
import { createCanvasTestEditor as createEditor } from "../testing.js";
import { defineCanvasNodeAdapter } from "../extension/canvas-node-adapter.js";
import { CanvasSurfaceExtension } from "../extension/canvas-surface-extension.js";
import { attachTestSurface } from "../testing.js";
import type { CanvasNodeAdapter } from "./projection/types.js";
import { connectedContainer, stubCanvas2d } from "./dom.test-support.js";

function registerCanvasNodeAdapter<TNode extends LexicalNode>(
  editor: LexicalEditor,
  adapter: CanvasNodeAdapter<TNode>,
): () => void {
  return getExtensionDependencyFromEditor(
    editor,
    CanvasSurfaceExtension,
  ).output.registerNodeAdapter(adapter);
}

const KeyboardAtomAdapter = defineCanvasNodeAdapter({
  id: "fixture/KeyboardHorizontalRule",
  node: HorizontalRuleNode,
  editing: "atomic",
  project(node, context) {
    return context.atom(node, { text: "HR", width: 48, height: 32 });
  },
});

const PointerToneAtomAdapter = defineCanvasNodeAdapter({
  id: "fixture/PointerToneHorizontalRule",
  node: HorizontalRuleNode,
  editing: "atomic",
  project(node, context) {
    return context.atom(node, {
      visual: [
        {
          kind: "text",
          text: "HR",
          width: 48,
          height: 32,
          paintStyle: { background: { kind: "solid", color: "#111111" } },
          transientStyle: {
            hover: { background: { kind: "solid", color: "#123456" } },
            pressed: { background: { kind: "solid", color: "#654321" } },
          },
        },
      ],
    });
  },
});

const KeyboardAtomExtension = defineExtension({
  name: "fixture/KeyboardHorizontalRule",
  nodes: [HorizontalRuleNode],
});

function recordFillRects(paintedRects: PaintedRect[]): object {
  return {
    fillRect(
      this: { fillStyle: string },
      _x: number,
      _y: number,
      width: number,
      height: number,
    ) {
      paintedRects.push({ fillStyle: this.fillStyle, width, height });
    },
  };
}

interface PaintedRect {
  readonly fillStyle: string;
  readonly width: number;
  readonly height: number;
}

function key(
  target: HTMLElement,
  value: string,
  shiftKey = false,
): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    bubbles: true,
    cancelable: true,
    key: value,
    shiftKey,
  });
  target.dispatchEvent(event);
  return event;
}

function modifiedKey(
  target: HTMLElement,
  value: string,
  modifiers: Pick<KeyboardEventInit, "ctrlKey" | "metaKey" | "shiftKey">,
): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    bubbles: true,
    cancelable: true,
    key: value,
    ...modifiers,
  });
  target.dispatchEvent(event);
  return event;
}

function beforeInput(
  ime: HTMLTextAreaElement,
  inputType: string,
  data: string | null = null,
): InputEvent {
  const event = new InputEvent("beforeinput", {
    bubbles: true,
    cancelable: true,
    inputType,
    data,
  });
  ime.dispatchEvent(event);
  return event;
}

function compositionEvent(
  type: "compositionstart" | "compositionupdate" | "compositionend",
  data: string,
): CompositionEvent {
  const event = new CompositionEvent(type);
  Object.defineProperty(event, "data", { value: data });
  return event;
}

describe("Canvas headless keyboard bridge", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()!();
    }
    document.body.replaceChildren();
  });

  it("preserves empty document JSON while preparing a focused insertion point for the first input", async () => {
    cleanups.push(stubCanvas2d());
    const editor = buildEditorFromExtensions(
      SurfaceBridgeExtension,
      CanvasSurfaceExtension,
    );
    cleanups.push(() => editor.dispose());
    cleanups.push(
      editor.registerCommand(
        CONTROLLED_TEXT_INSERTION_COMMAND,
        (payload) => {
          const selection = $getSelection();
          if (typeof payload !== "string" || !$isRangeSelection(selection)) {
            return false;
          }
          selection.insertText(payload);
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
    );
    editor.getEditorState().read(() => {
      expect($getRoot().isEmpty()).toBe(true);
      expect($getSelection()).toBeNull();
    });

    const container = connectedContainer(80);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 80, padding: 0 },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;

    const beforeFocusState = editor.getEditorState();
    const beforeFocus = JSON.stringify(beforeFocusState.toJSON());
    beforeFocusState.read(() => {
      expect($getRoot().getChildrenSize()).toBe(1);
      expect($getRoot().getTextContent()).toBe("");
      expect($getSelection()).toBeNull();
    });
    surface.focus();
    editor.getEditorState().read(() => {
      expect($getRoot().getChildrenSize()).toBe(1);
      expect($getRoot().getTextContent()).toBe("");
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if ($isRangeSelection(selection)) {
        expect(selection.isCollapsed()).toBe(true);
        expect(selection.focus).toMatchObject({
          key: $getRoot().getFirstChild()!.getKey(),
          offset: 0,
          type: "element",
        });
      }
    });
    expect(JSON.stringify(editor.getEditorState().toJSON())).toBe(beforeFocus);
    expect(
      container.querySelector("textarea")!.dataset.soeditorTextInputGeometry,
    ).toBe("accepted");

    const event = beforeInput(
      container.querySelector("textarea")!,
      "insertText",
      "A",
    );
    expect(event.defaultPrevented).toBe(true);
    expect(
      editor.getEditorState().read(() => $getRoot().getTextContent()),
    ).toBe("A");
    editor.getEditorState().read(() => {
      expect($getRoot().getChildrenSize()).toBe(1);
      expect($getRoot().getFirstChild()?.getType()).toBe("paragraph");
      expect($isRangeSelection($getSelection())).toBe(true);
    });
  });

  it("keeps empty document JSON unchanged until composition commits text", async () => {
    cleanups.push(stubCanvas2d());
    const editor = buildEditorFromExtensions(
      SurfaceBridgeExtension,
      CanvasSurfaceExtension,
    );
    cleanups.push(() => editor.dispose());
    cleanups.push(
      editor.registerCommand(
        CONTROLLED_TEXT_INSERTION_COMMAND,
        (payload) => {
          const selection = $getSelection();
          if (typeof payload !== "string" || !$isRangeSelection(selection)) {
            return false;
          }
          selection.insertText(payload);
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
    );
    const container = connectedContainer(80);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 80, padding: 0 },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const ime = container.querySelector("textarea")!;

    surface.focus();
    const beforeComposition = JSON.stringify(editor.getEditorState().toJSON());
    ime.dispatchEvent(compositionEvent("compositionstart", ""));
    editor.getEditorState().read(() => {
      expect($getRoot().getChildrenSize()).toBe(1);
      expect($getRoot().getTextContent()).toBe("");
    });
    expect(JSON.stringify(editor.getEditorState().toJSON())).toBe(
      beforeComposition,
    );
    ime.dispatchEvent(compositionEvent("compositionend", "中"));

    editor.getEditorState().read(() => {
      expect($getRoot().getChildrenSize()).toBe(1);
      expect($getRoot().getFirstChild()?.getType()).toBe("paragraph");
      expect($getRoot().getTextContent()).toBe("中");
      expect($isRangeSelection($getSelection())).toBe(true);
    });
  });

  it("fails closed for direct input against an unmappable standard selection", async () => {
    cleanups.push(stubCanvas2d());
    const editor = createEditor({ extensions: [KeyboardAtomExtension] });
    cleanups.push(() => editor.dispose());
    cleanups.push(registerCanvasNodeAdapter(editor, KeyboardAtomAdapter));
    editor.update(
      () => {
        const first = $createHorizontalRuleNode();
        const last = $createHorizontalRuleNode();
        $getRoot()
          .clear()
          .append(
            first,
            $createParagraphNode().append($createTextNode("middle")),
            last,
          );
        const selection = $createNodeSelection();
        selection.add(first.getKey());
        selection.add(last.getKey());
        $setSelection(selection);
      },
      { discrete: true },
    );
    const before = JSON.stringify(editor.getEditorState().toJSON());
    const container = connectedContainer(320);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 320, padding: 0 },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const ime = container.querySelector("textarea")!;

    ime.value = "X";
    const direct = new InputEvent("input", {
      bubbles: true,
      cancelable: true,
      data: "X",
      inputType: "insertText",
    });
    ime.dispatchEvent(direct);
    expect(direct.defaultPrevented).toBe(true);
    expect(ime.value).toBe("");
    expect(JSON.stringify(editor.getEditorState().toJSON())).toBe(before);

    expect(beforeInput(ime, "insertText", "Y").defaultPrevented).toBe(true);
    expect(JSON.stringify(editor.getEditorState().toJSON())).toBe(before);
  });

  it.each([false, true])(
    "completes an unconsumed Enter through the standard structural command (shift: %s)",
    async (shiftKey) => {
      cleanups.push(stubCanvas2d());
      const editor = createEditor();
      cleanups.push(() => editor.dispose());
      editor.update(
        () => {
          const text = $createTextNode("A");
          $getRoot().clear().append($createParagraphNode().append(text));
          text.selectEnd();
        },
        { discrete: true },
      );
      const container = connectedContainer(160);
      const surface = attachTestSurface(editor, {
        mode: "canvas",
        container,
        options: {
          width: 160,
          padding: 0,
          textStyle: { heightMultiplier: 20 / 16 },
          blockGap: 0,
        },
      });
      cleanups.push(() => surface.dispose());
      await surface.ready;
      surface.focus();
      const nativeDispatch = editor.dispatchCommand.bind(editor);
      const dispatched: unknown[] = [];
      const dispatchSpy = vi
        .spyOn(editor, "dispatchCommand")
        .mockImplementation((command, payload) => {
          dispatched.push(command);
          // An upstream key handler can deliberately defer to the platform.
          // A Canvas textarea is a transport, so its default newline must not
          // decide the Lexical paragraph-vs-line-break operation.
          return command === KEY_ENTER_COMMAND
            ? false
            : nativeDispatch(command, payload);
        });
      cleanups.push(() => dispatchSpy.mockRestore());

      const event = key(
        container.firstElementChild as HTMLElement,
        "Enter",
        shiftKey,
      );

      expect(event.defaultPrevented).toBe(true);
      expect(
        dispatched.filter((command) => command === KEY_ENTER_COMMAND),
      ).toHaveLength(1);
      expect(
        dispatched.filter(
          (command) =>
            command ===
            (shiftKey ? INSERT_LINE_BREAK_COMMAND : INSERT_PARAGRAPH_COMMAND),
        ),
      ).toHaveLength(1);
      editor.getEditorState().read(() => {
        expect($getRoot().getChildrenSize()).toBe(shiftKey ? 1 : 2);
        expect($getRoot().getFirstChild()?.getTextContent()).toBe(
          shiftKey ? "A\n" : "A",
        );
      });
      const textarea = container.querySelector("textarea")!;
      expect(textarea.dataset.soeditorTextInputGeometry).toBe("accepted");
      expect(textarea.style.top).toBe("20px");
      expect(textarea.style.height).toBe("20px");
    },
  );

  it("does not fall through Enter after a declining key handler changes its accepted source", async () => {
    cleanups.push(stubCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const text = $createTextNode("A");
        $getRoot().clear().append($createParagraphNode().append(text));
        text.selectEnd();
      },
      { discrete: true },
    );
    const container = connectedContainer(160);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: {
        width: 160,
        padding: 0,
        textStyle: { heightMultiplier: 20 / 16 },
      },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const nativeDispatch = editor.dispatchCommand.bind(editor);
    let structuralDispatches = 0;
    const dispatchSpy = vi
      .spyOn(editor, "dispatchCommand")
      .mockImplementation((command, payload) => {
        if (command === KEY_ENTER_COMMAND) {
          const text = $getRoot().getFirstDescendant();
          if (!$isTextNode(text)) throw new Error("Expected text source");
          text.setTextContent("A!");
          text.selectEnd();
          return false;
        }
        if (
          command === INSERT_PARAGRAPH_COMMAND ||
          command === INSERT_LINE_BREAK_COMMAND
        ) {
          structuralDispatches += 1;
        }
        return nativeDispatch(command, payload);
      });
    cleanups.push(() => dispatchSpy.mockRestore());

    const event = key(container.firstElementChild as HTMLElement, "Enter");

    expect(event.defaultPrevented).toBe(true);
    expect(structuralDispatches).toBe(0);
    expect(
      editor.getEditorState().read(() => $getRoot().getTextContent()),
    ).toBe("A!");
    expect(
      editor.getEditorState().read(() => $getRoot().getChildrenSize()),
    ).toBe(1);
  });

  it("preserves a product Enter handler's first refusal", async () => {
    cleanups.push(stubCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const text = $createTextNode("A");
        $getRoot().clear().append($createParagraphNode().append(text));
        text.selectEnd();
      },
      { discrete: true },
    );
    const consume = vi.fn(() => true);
    cleanups.push(
      editor.registerCommand(KEY_ENTER_COMMAND, consume, COMMAND_PRIORITY_HIGH),
    );
    const container = connectedContainer(80);
    const surface = attachTestSurface(editor, { mode: "canvas", container });
    cleanups.push(() => surface.dispose());
    await surface.ready;

    expect(
      key(container.firstElementChild as HTMLElement, "Enter").defaultPrevented,
    ).toBe(true);
    expect(consume).toHaveBeenCalledOnce();
    expect(
      editor.getEditorState().read(() => $getRoot().getTextContent()),
    ).toBe("A");
    expect(
      editor.getEditorState().read(() => $getRoot().getChildrenSize()),
    ).toBe(1);
  });

  it.each(["insertParagraph", "insertLineBreak"])(
    "publishes the accepted input geometry before a handled %s event returns",
    async (inputType) => {
      cleanups.push(stubCanvas2d());
      const editor = createEditor();
      cleanups.push(() => editor.dispose());
      editor.update(
        () => {
          const text = $createTextNode("A");
          $getRoot().clear().append($createParagraphNode().append(text));
          text.selectEnd();
        },
        { discrete: true },
      );
      const container = connectedContainer(160);
      const surface = attachTestSurface(editor, {
        mode: "canvas",
        container,
        options: {
          width: 160,
          padding: 0,
          textStyle: { heightMultiplier: 20 / 16 },
          blockGap: 0,
        },
      });
      cleanups.push(() => surface.dispose());
      await surface.ready;
      surface.focus();
      const textarea = container.querySelector("textarea")!;

      expect(beforeInput(textarea, inputType).defaultPrevented).toBe(true);

      expect(textarea.dataset.soeditorTextInputGeometry).toBe("accepted");
      expect(textarea.style.top).toBe("20px");
      expect(textarea.style.height).toBe("20px");
      const caret = container.querySelector<HTMLElement>(
        "[data-soeditor-caret-overlay]",
      )!;
      expect(caret.style.display).toBe("block");
      expect(caret.style.top).toBe(textarea.style.top);
    },
  );

  it("routes Escape through KEY_ESCAPE_COMMAND and releases Surface focus like DOM", async () => {
    cleanups.push(stubCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const text = $createTextNode("abc");
        $getRoot().clear().append($createParagraphNode().append(text));
        text.select(1, 1);
      },
      { discrete: true },
    );
    let consumeEscape = false;
    const escape = vi.fn(() => consumeEscape);
    const focusEvents: string[] = [];
    cleanups.push(
      editor.registerCommand(KEY_ESCAPE_COMMAND, escape, COMMAND_PRIORITY_HIGH),
      editor.registerCommand(
        FOCUS_COMMAND,
        () => {
          focusEvents.push("focus");
          return false;
        },
        COMMAND_PRIORITY_HIGH,
      ),
      editor.registerCommand(
        BLUR_COMMAND,
        () => {
          focusEvents.push("blur");
          return false;
        },
        COMMAND_PRIORITY_HIGH,
      ),
    );
    const container = connectedContainer(160);
    const surface = attachTestSurface(editor, { mode: "canvas", container });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const host = container.firstElementChild as HTMLElement;
    const textarea = container.querySelector("textarea")!;
    const caret = container.querySelector<HTMLElement>(
      "[data-soeditor-caret-overlay]",
    )!;
    const nextFrame = () =>
      new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    const readFocusOffset = () =>
      editor.getEditorState().read(() => {
        const selection = $getSelection();
        return $isRangeSelection(selection) ? selection.focus.offset : null;
      });

    surface.focus();
    await nextFrame();
    expect(document.activeElement).toBe(textarea);
    expect(caret.style.display).toBe("block");
    focusEvents.length = 0;

    // IME composition owns Escape: neither DOM nor Canvas dispatches it.
    const composing = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "Escape",
      isComposing: true,
    });
    textarea.dispatchEvent(composing);
    expect(escape).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(textarea);

    // A product handler's first refusal keeps focus (DOM: RichText never runs).
    consumeEscape = true;
    expect(key(textarea, "Escape").defaultPrevented).toBe(false);
    expect(escape).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(textarea);
    expect(focusEvents).toEqual([]);

    // Lexical RichText's default consumes a RangeSelection Escape; Canvas
    // releases its native input focus exactly where DOM blurs the root.
    consumeEscape = false;
    expect(key(textarea, "Escape").defaultPrevented).toBe(false);
    expect(escape).toHaveBeenCalledTimes(2);
    expect(host.contains(document.activeElement)).toBe(false);
    expect(focusEvents).toEqual(["blur"]);
    await nextFrame();
    expect(caret.style.display).not.toBe("block");
    expect(readFocusOffset()).toBe(1);

    surface.focus();
    await nextFrame();
    expect(document.activeElement).toBe(textarea);
    expect(focusEvents).toEqual(["blur", "focus"]);
    expect(caret.style.display).toBe("block");
    key(textarea, "ArrowRight");
    expect(readFocusOffset()).toBe(2);
  });

  it("lets headless key deletion handlers participate before exact Canvas fallback", async () => {
    cleanups.push(stubCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    let consumeBackspace = true;
    let consumeDelete = true;
    let backspaceCalls = 0;
    let deleteCalls = 0;
    cleanups.push(
      editor.registerCommand(
        KEY_BACKSPACE_COMMAND,
        () => {
          backspaceCalls += 1;
          return consumeBackspace;
        },
        COMMAND_PRIORITY_HIGH,
      ),
    );
    cleanups.push(
      editor.registerCommand(
        KEY_DELETE_COMMAND,
        () => {
          deleteCalls += 1;
          return consumeDelete;
        },
        COMMAND_PRIORITY_HIGH,
      ),
    );
    const reset = (offset: number): void => {
      editor.update(
        () => {
          const text = $createTextNode("AB");
          $getRoot().clear().append($createParagraphNode().append(text));
          text.select(offset, offset);
        },
        { discrete: true },
      );
    };
    reset(2);
    const container = connectedContainer(320);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 320, padding: 0 },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const host = container.firstElementChild as HTMLElement;

    expect(key(host, "Backspace").defaultPrevented).toBe(true);
    expect(backspaceCalls).toBe(1);
    expect(editor.read(() => $getRoot().getTextContent())).toBe("AB");
    consumeBackspace = false;
    expect(key(host, "Backspace").defaultPrevented).toBe(true);
    expect(backspaceCalls).toBe(2);
    expect(editor.read(() => $getRoot().getTextContent())).toBe("A");

    reset(0);
    expect(key(host, "Delete").defaultPrevented).toBe(true);
    expect(deleteCalls).toBe(1);
    expect(editor.read(() => $getRoot().getTextContent())).toBe("AB");
    consumeDelete = false;
    expect(key(host, "Delete").defaultPrevented).toBe(true);
    expect(deleteCalls).toBe(2);
    expect(editor.read(() => $getRoot().getTextContent())).toBe("B");
  });

  it.each([
    ["key", "Backspace"],
    ["key", "Delete"],
    ["delete-command", "Backspace"],
    ["delete-command", "Delete"],
  ] as const)(
    "continues %s %s from an unhandled policy's new accepted caret",
    async (stage, keyName) => {
      cleanups.push(stubCanvas2d());
      const editor = createEditor();
      cleanups.push(() => editor.dispose());
      let textKey = "";
      editor.update(
        () => {
          const text = $createTextNode("ABCD");
          textKey = text.getKey();
          $getRoot().clear().append($createParagraphNode().append(text));
          text.select(
            keyName === "Backspace" ? 4 : 0,
            keyName === "Backspace" ? 4 : 0,
          );
        },
        { discrete: true },
      );
      let calls = 0;
      const move = (): boolean => {
        calls += 1;
        const text = $getNodeByKey(textKey);
        if (!$isTextNode(text)) throw new Error("missing text");
        text.select(2, 2);
        return false;
      };
      cleanups.push(
        stage === "delete-command"
          ? editor.registerCommand(
              DELETE_CHARACTER_COMMAND,
              move,
              COMMAND_PRIORITY_HIGH,
            )
          : editor.registerCommand(
              keyName === "Backspace"
                ? KEY_BACKSPACE_COMMAND
                : KEY_DELETE_COMMAND,
              move,
              COMMAND_PRIORITY_HIGH,
            ),
      );
      const container = connectedContainer(320);
      const surface = attachTestSurface(editor, {
        mode: "canvas",
        container,
        options: { width: 320, padding: 0 },
      });
      cleanups.push(() => surface.dispose());
      await surface.ready;
      expect(
        key(container.firstElementChild as HTMLElement, keyName)
          .defaultPrevented,
      ).toBe(true);
      expect(editor.read(() => $getRoot().getTextContent())).toBe(
        keyName === "Backspace" ? "ACD" : "ABD",
      );
      expect(calls).toBe(1);
    },
  );

  it.each(["source", "geometry", "readonly", "surface"] as const)(
    "stops key deletion when an unhandled policy changes %s authority",
    async (change) => {
      cleanups.push(stubCanvas2d());
      const editor = createEditor();
      cleanups.push(() => editor.dispose());
      let textKey = "";
      editor.update(
        () => {
          const text = $createTextNode("ABCD");
          textKey = text.getKey();
          $getRoot().clear().append($createParagraphNode().append(text));
          text.selectEnd();
        },
        { discrete: true },
      );
      const container = connectedContainer(320);
      const surface = attachTestSurface(editor, {
        mode: "canvas",
        container,
        options: { width: 320, padding: 0 },
      });
      cleanups.push(() => surface.dispose());
      await surface.ready;
      cleanups.push(
        editor.registerCommand(
          KEY_BACKSPACE_COMMAND,
          () => {
            if (change === "source") {
              const text = $getNodeByKey(textKey);
              if (!$isTextNode(text)) throw new Error("missing text");
              text.setTextContent("changed");
            }
            if (change === "geometry") surface.setZoom(1.5);
            if (change === "readonly") editor.setEditable(false);
            if (change === "surface") surface.dispose();
            return false;
          },
          COMMAND_PRIORITY_HIGH,
        ),
      );
      expect(
        key(container.firstElementChild as HTMLElement, "Backspace")
          .defaultPrevented,
      ).toBe(true);
      expect(editor.read(() => $getRoot().getTextContent())).toBe(
        change === "source" ? "changed" : "ABCD",
      );
    },
  );

  it.each([
    ["character", "backward"],
    ["character", "forward"],
    ["word", "backward"],
    ["word", "forward"],
  ] as const)(
    "runs beforeinput %s %s policies once before accepted deletion",
    async (granularity, direction) => {
      cleanups.push(stubCanvas2d());
      const editor = createEditor();
      cleanups.push(() => editor.dispose());
      let textKey = "";
      editor.update(
        () => {
          const text = $createTextNode("ABCD");
          textKey = text.getKey();
          $getRoot().clear().append($createParagraphNode().append(text));
          text.select(
            direction === "backward" ? 4 : 0,
            direction === "backward" ? 4 : 0,
          );
        },
        { discrete: true },
      );
      let calls = 0;
      cleanups.push(
        editor.registerCommand(
          granularity === "word"
            ? DELETE_WORD_COMMAND
            : DELETE_CHARACTER_COMMAND,
          () => {
            calls += 1;
            const text = $getNodeByKey(textKey);
            if (!$isTextNode(text)) throw new Error("missing text");
            text.select(2, 2);
            return false;
          },
          COMMAND_PRIORITY_HIGH,
        ),
      );
      const container = connectedContainer(320);
      const surface = attachTestSurface(editor, {
        mode: "canvas",
        container,
        options: { width: 320, padding: 0 },
      });
      cleanups.push(() => surface.dispose());
      await surface.ready;
      const inputType =
        granularity === "word"
          ? direction === "backward"
            ? "deleteWordBackward"
            : "deleteWordForward"
          : direction === "backward"
            ? "deleteContentBackward"
            : "deleteContentForward";
      expect(
        beforeInput(container.querySelector("textarea")!, inputType)
          .defaultPrevented,
      ).toBe(true);
      expect(editor.read(() => $getRoot().getTextContent())).toBe(
        granularity === "word"
          ? direction === "backward"
            ? "CD"
            : "AB"
          : direction === "backward"
            ? "ACD"
            : "ABD",
      );
      expect(calls).toBe(1);
    },
  );

  it("does not apply beforeinput geometry after a deletion policy changes source", async () => {
    cleanups.push(stubCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    let textKey = "";
    editor.update(
      () => {
        const text = $createTextNode("ABCD");
        textKey = text.getKey();
        $getRoot().clear().append($createParagraphNode().append(text));
        text.selectEnd();
      },
      { discrete: true },
    );
    cleanups.push(
      editor.registerCommand(
        DELETE_CHARACTER_COMMAND,
        () => {
          const text = $getNodeByKey(textKey);
          if (!$isTextNode(text)) throw new Error("missing text");
          text.setTextContent("changed");
          return false;
        },
        COMMAND_PRIORITY_HIGH,
      ),
    );
    const container = connectedContainer(320);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 320, padding: 0 },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    expect(
      beforeInput(container.querySelector("textarea")!, "deleteContentBackward")
        .defaultPrevented,
    ).toBe(true);
    expect(editor.read(() => $getRoot().getTextContent())).toBe("changed");
  });

  it.each(["keyboard", "beforeinput"] as const)(
    "keeps %s structural continuation on Lexical after one deletion policy",
    async (input) => {
      cleanups.push(stubCanvas2d());
      const editor = createEditor();
      cleanups.push(() => editor.dispose());
      let secondKey = "";
      editor.update(
        () => {
          const second = $createTextNode("CD");
          secondKey = second.getKey();
          $getRoot()
            .clear()
            .append(
              $createParagraphNode().append($createTextNode("AB")),
              $createParagraphNode().append(second),
            );
          second.selectEnd();
        },
        { discrete: true },
      );
      let calls = 0;
      cleanups.push(
        editor.registerCommand(
          DELETE_CHARACTER_COMMAND,
          () => {
            calls += 1;
            const second = $getNodeByKey(secondKey);
            if (!$isTextNode(second)) throw new Error("missing text");
            second.selectStart();
            return false;
          },
          COMMAND_PRIORITY_HIGH,
        ),
      );
      const container = connectedContainer(320);
      const surface = attachTestSurface(editor, {
        mode: "canvas",
        container,
        options: { width: 320, padding: 0 },
      });
      cleanups.push(() => surface.dispose());
      await surface.ready;
      if (input === "keyboard")
        expect(
          key(container.firstElementChild as HTMLElement, "Backspace")
            .defaultPrevented,
        ).toBe(true);
      else
        expect(
          beforeInput(
            container.querySelector("textarea")!,
            "deleteContentBackward",
          ).defaultPrevented,
        ).toBe(true);
      expect(editor.read(() => $getRoot().getChildrenSize())).toBe(1);
      expect(editor.read(() => $getRoot().getTextContent())).toBe("ABCD");
      expect(calls).toBe(1);
    },
  );

  it("turns a top-level input exception into one terminal Surface failure", async () => {
    cleanups.push(stubCanvas2d());
    const failure = new Error("fixture command failure");
    const onSurfaceError = vi.fn();
    const editor = createEditor({
      onError(error) {
        throw error;
      },
    });
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const text = $createTextNode("A");
        $getRoot().clear().append($createParagraphNode().append(text));
        text.selectEnd();
      },
      { discrete: true },
    );
    cleanups.push(
      editor.registerCommand(
        CONTROLLED_TEXT_INSERTION_COMMAND,
        () => {
          throw failure;
        },
        COMMAND_PRIORITY_HIGH,
      ),
    );
    const container = connectedContainer(80);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 80, padding: 0, onError: onSurfaceError },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const ime = container.querySelector("textarea")!;

    const event = beforeInput(ime, "insertText", "X");
    expect(event.defaultPrevented).toBe(true);
    await surface.closed;
    expect(surface.getDiagnostics()).toEqual([
      expect.objectContaining({
        code: "SURFACE_FAILED",
        message: "Canvas surface interaction failed",
        diagnosticCode: "SURFACE_INTERACTION_FAILED",
        stage: "interaction",
        capability: "canvas-input",
      }),
    ]);
    expect(onSurfaceError).toHaveBeenCalledOnce();
    const reportedFailure = onSurfaceError.mock.calls[0]?.[0];
    expect(reportedFailure).toMatchObject({
      name: "ManagedSurfaceFailure",
      message: "Canvas surface interaction failed",
      diagnosticCode: "SURFACE_INTERACTION_FAILED",
      stage: "interaction",
      cause: failure,
    });
    expect(() => surface.refresh()).toThrow("failed state");
  });

  it("routes platform undo and redo shortcuts through Lexical history", async () => {
    cleanups.push(stubCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const text = $createTextNode("A");
        $getRoot().clear().append($createParagraphNode().append(text));
        text.selectEnd();
      },
      { discrete: true },
    );
    const container = connectedContainer(80);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 80, padding: 0 },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const host = container.firstElementChild as HTMLElement;
    const ime = container.querySelector("textarea")!;

    expect(beforeInput(ime, "insertText", "B").defaultPrevented).toBe(true);
    expect(editor.read(() => $getRoot().getTextContent())).toBe("AB");

    expect(modifiedKey(host, "z", { ctrlKey: true }).defaultPrevented).toBe(
      true,
    );
    expect(editor.read(() => $getRoot().getTextContent())).toBe("A");

    expect(modifiedKey(host, "y", { ctrlKey: true }).defaultPrevented).toBe(
      true,
    );
    expect(editor.read(() => $getRoot().getTextContent())).toBe("AB");

    expect(modifiedKey(host, "z", { metaKey: true }).defaultPrevented).toBe(
      true,
    );
    expect(editor.read(() => $getRoot().getTextContent())).toBe("A");

    expect(
      modifiedKey(host, "z", { metaKey: true, shiftKey: true })
        .defaultPrevented,
    ).toBe(true);
    expect(editor.read(() => $getRoot().getTextContent())).toBe("AB");
  });

  it("falls back to formal geometry after observable Lexical arrow commands", async () => {
    cleanups.push(stubCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    let firstKey = "";
    let secondKey = "";
    editor.update(
      () => {
        const first = $createTextNode("abcdefghijk");
        const tail = $createTextNode("lm");
        const second = $createTextNode("QR");
        firstKey = first.getKey();
        secondKey = second.getKey();
        $getRoot()
          .clear()
          .append(
            $createParagraphNode().append(first, $createLineBreakNode(), tail),
            $createParagraphNode().append(second),
          );
        first.select(2, 2);
      },
      { discrete: true },
    );
    let downCommands = 0;
    cleanups.push(
      editor.registerCommand(
        KEY_ARROW_DOWN_COMMAND,
        () => {
          downCommands += 1;
          return false;
        },
        COMMAND_PRIORITY_HIGH,
      ),
    );
    let interceptRight = false;
    cleanups.push(
      editor.registerCommand(
        KEY_ARROW_RIGHT_COMMAND,
        () => interceptRight,
        COMMAND_PRIORITY_HIGH,
      ),
    );

    const container = connectedContainer(80);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: {
        width: 80,
        padding: 0,
        textStyle: { heightMultiplier: 20 / 16 },
      },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const host = container.firstElementChild as HTMLElement;

    key(host, "ArrowDown", true);
    key(host, "ArrowDown", true);
    key(host, "ArrowDown", true);
    expect(downCommands).toBe(3);
    editor.getEditorState().read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if ($isRangeSelection(selection)) {
        expect(selection.anchor).toMatchObject({ key: firstKey, offset: 2 });
        expect(selection.focus).toMatchObject({ key: secondKey, offset: 2 });
      }
    });

    editor.update(
      () => {
        const second = $getRoot().getLastDescendant();
        if ($isTextNode(second)) {
          second.select(1, 1);
        }
      },
      { discrete: true },
    );
    interceptRight = true;
    key(host, "ArrowRight");
    editor.getEditorState().read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if ($isRangeSelection(selection)) {
        expect(selection.focus).toMatchObject({ key: secondKey, offset: 1 });
      }
      expect($getRoot().getTextContent()).toContain("lm");
    });
  });

  it("drops the vertical x lease after an external selection update", async () => {
    cleanups.push(stubCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    let textKey = "";
    editor.update(
      () => {
        const text = $createTextNode("abcdefghijklmno");
        textKey = text.getKey();
        $getRoot().clear().append($createParagraphNode().append(text));
        text.select(8, 8);
      },
      { discrete: true },
    );
    const container = connectedContainer(80);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 80, padding: 0 },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const host = container.firstElementChild as HTMLElement;

    key(host, "ArrowDown");
    editor.update(
      () => {
        const text = $getNodeByKey(textKey);
        if ($isTextNode(text)) {
          text.select(1, 1);
        }
      },
      { discrete: true },
    );
    key(host, "ArrowDown");
    editor.getEditorState().read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if ($isRangeSelection(selection)) {
        expect(selection.focus).toMatchObject({ key: textKey, offset: 11 });
      }
    });
  });

  it("drops the vertical x lease after geometry reflow", async () => {
    cleanups.push(stubCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    let textKey = "";
    editor.update(
      () => {
        const text = $createTextNode("x".repeat(45));
        textKey = text.getKey();
        $getRoot().clear().append($createParagraphNode().append(text));
        text.select(5, 5);
      },
      { discrete: true },
    );
    const container = connectedContainer(160);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 160, padding: 0 },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const host = container.firstElementChild as HTMLElement;

    key(host, "ArrowDown");
    editor.getEditorState().read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if ($isRangeSelection(selection)) {
        expect(selection.focus).toMatchObject({ key: textKey, offset: 25 });
      }
    });
    surface.setZoom(1.5);
    surface.refresh();
    key(host, "ArrowDown");
    editor.getEditorState().read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if ($isRangeSelection(selection)) {
        expect(selection.focus).toMatchObject({ key: textKey, offset: 38 });
      }
    });
  });

  it("deletes graphemes, words, and block boundaries from beforeinput ranges", async () => {
    cleanups.push(stubCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    const family = "👨‍👩‍👧‍👦";
    editor.update(
      () => {
        const text = $createTextNode(`A${family}B`);
        $getRoot().clear().append($createParagraphNode().append(text));
        text.select(1 + family.length, 1 + family.length);
      },
      { discrete: true },
    );
    const container = connectedContainer(320);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 320, padding: 0 },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const ime = container.querySelector("textarea")!;

    expect(beforeInput(ime, "deleteContentBackward").defaultPrevented).toBe(
      true,
    );
    expect(
      editor.getEditorState().read(() => $getRoot().getTextContent()),
    ).toBe("AB");

    editor.update(
      () => {
        const text = $createTextNode("one two");
        $getRoot().clear().append($createParagraphNode().append(text));
        text.selectEnd();
      },
      { discrete: true },
    );
    expect(beforeInput(ime, "deleteWordBackward").defaultPrevented).toBe(true);
    expect(
      editor.getEditorState().read(() => $getRoot().getTextContent()),
    ).toBe("one ");

    editor.update(
      () => {
        const text = $createTextNode("XY");
        $getRoot().clear().append($createParagraphNode().append(text));
        text.selectEnd();
      },
      { discrete: true },
    );
    expect(key(ime, "Backspace").defaultPrevented).toBe(true);
    expect(
      editor.getEditorState().read(() => $getRoot().getTextContent()),
    ).toBe("X");

    editor.update(
      () => {
        const first = $createTextNode("AB");
        const second = $createTextNode("CD");
        $getRoot()
          .clear()
          .append(
            $createParagraphNode().append(first),
            $createParagraphNode().append(second),
          );
        second.select(0, 0);
      },
      { discrete: true },
    );
    expect(beforeInput(ime, "deleteContentBackward").defaultPrevented).toBe(
      true,
    );
    editor.getEditorState().read(() => {
      expect($getRoot().getTextContent()).toBe("ABCD");
      expect($getRoot().getChildrenSize()).toBe(1);
    });
  });

  it("keeps collapsed structural deletion on Lexical's block command path", async () => {
    cleanups.push(stubCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    let currentParagraphKey = "";
    let removeTextCalls = 0;
    cleanups.push(
      editor.registerCommand(
        REMOVE_TEXT_COMMAND,
        () => {
          removeTextCalls += 1;
          return false;
        },
        COMMAND_PRIORITY_HIGH,
      ),
    );
    const reset = (): void => {
      editor.update(
        () => {
          const current = $createParagraphNode().append($createTextNode("AB"));
          currentParagraphKey = current.getKey();
          $getRoot().clear().append($createParagraphNode(), current);
          const selection = $createRangeSelection();
          selection.anchor.set(currentParagraphKey, 0, "element");
          selection.focus.set(currentParagraphKey, 0, "element");
          $setSelection(selection);
        },
        { discrete: true },
      );
    };
    const expectEmptyPredecessorRemoved = (): void => {
      editor.getEditorState().read(() => {
        expect($getRoot().getChildrenSize()).toBe(1);
        expect($getRoot().getFirstChildOrThrow().getKey()).toBe(
          currentParagraphKey,
        );
        expect($getRoot().getTextContent()).toBe("AB");
        const selection = $getSelection();
        expect($isRangeSelection(selection)).toBe(true);
        if ($isRangeSelection(selection)) {
          expect(selection.anchor).toMatchObject({
            key: currentParagraphKey,
            offset: 0,
            type: "element",
          });
          expect(selection.isCollapsed()).toBe(true);
        }
      });
    };

    reset();
    const container = connectedContainer(320);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 320, padding: 0 },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const host = container.firstElementChild as HTMLElement;
    const ime = container.querySelector("textarea")!;

    expect(key(host, "Backspace").defaultPrevented).toBe(true);
    expectEmptyPredecessorRemoved();
    expect(removeTextCalls).toBe(0);

    reset();
    surface.refresh();
    expect(beforeInput(ime, "deleteContentBackward").defaultPrevented).toBe(
      true,
    );
    expectEmptyPredecessorRemoved();
    expect(removeTextCalls).toBe(0);
  });

  it("routes an exact visual range through the standard remove-text command", async () => {
    cleanups.push(stubCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    let textKey = "";
    editor.update(
      () => {
        const text = $createTextNode("AB");
        textKey = text.getKey();
        $getRoot().clear().append($createParagraphNode().append(text));
        const selection = text.select(2, 2);
        selection.setFormat(1);
        selection.setStyle("color: red");
      },
      { discrete: true },
    );
    let observedRange: { readonly start: number; readonly end: number } | null =
      null;
    cleanups.push(
      editor.registerCommand(
        REMOVE_TEXT_COMMAND,
        () => {
          const selection = $getSelection();
          if (
            !$isRangeSelection(selection) ||
            selection.anchor.key !== selection.focus.key
          ) {
            return false;
          }
          observedRange = {
            start: Math.min(selection.anchor.offset, selection.focus.offset),
            end: Math.max(selection.anchor.offset, selection.focus.offset),
          };
          return false;
        },
        COMMAND_PRIORITY_HIGH,
      ),
    );

    const container = connectedContainer(320);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 320, padding: 0 },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const host = container.firstElementChild as HTMLElement;
    const ime = container.querySelector("textarea")!;

    expect(key(host, "Backspace").defaultPrevented).toBe(true);
    expect(observedRange).toEqual({ start: 1, end: 2 });
    editor.getEditorState().read(() => {
      expect($getRoot().getTextContent()).toBe("A");
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if ($isRangeSelection(selection)) {
        expect(selection.focus).toMatchObject({ key: textKey, offset: 1 });
        expect(selection.format).toBe(1);
        expect(selection.style).toBe("color: red");
      }
    });

    expect(beforeInput(ime, "insertText", "X").defaultPrevented).toBe(true);
    editor.getEditorState().read(() => {
      expect($getRoot().getTextContent()).toBe("AX");
      const inserted = $getRoot()
        .getAllTextNodes()
        .find((text) => text.getTextContent().includes("X"));
      expect(inserted?.getFormat()).toBe(1);
      expect(inserted?.getStyle()).toBe("color: red");
    });
  });

  it("does not swallow plain input after cancelling a composition with unknown data", async () => {
    cleanups.push(stubCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const text = $createTextNode("A");
        $getRoot().clear().append($createParagraphNode().append(text));
        text.selectEnd();
      },
      { discrete: true },
    );
    const container = connectedContainer(80);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 80, padding: 0 },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const ime = container.querySelector("textarea")!;
    const canvas = container.querySelector("canvas")!;

    ime.dispatchEvent(new CompositionEvent("compositionstart"));
    canvas.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        clientX: 20,
        clientY: 10,
        pointerId: 1,
      }),
    );
    const event = beforeInput(ime, "insertText", "!");

    expect(event.defaultPrevented).toBe(true);
    expect(
      editor.getEditorState().read(() => $getRoot().getTextContent()),
    ).toBe("A!");
  });

  it("repaints formal geometry before resolving a pointer that cancels a draft", async () => {
    cleanups.push(stubCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const text = $createTextNode("A");
        $getRoot().clear().append($createParagraphNode().append(text));
        text.selectEnd();
      },
      { discrete: true },
    );
    const container = connectedContainer(80);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: {
        width: 80,
        height: 20,
        padding: 0,
        textStyle: { heightMultiplier: 20 / 16 },
      },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const ime = container.querySelector("textarea")!;
    const canvas = container.querySelector("canvas")!;

    ime.dispatchEvent(compositionEvent("compositionstart", ""));
    ime.dispatchEvent(
      compositionEvent(
        "compositionupdate",
        "a composition draft long enough to wrap",
      ),
    );
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => resolve()),
    );
    const draftHeight = Number.parseFloat(canvas.style.height);
    expect(draftHeight).toBeGreaterThan(20);

    canvas.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        clientX: 8,
        clientY: 10,
        pointerId: 2,
      }),
    );

    expect(Number.parseFloat(canvas.style.height)).toBeLessThan(draftHeight);
  });

  it("repaints hover and pressed atom tones without changing canvas geometry", async () => {
    const paintedRects: PaintedRect[] = [];
    cleanups.push(stubCanvas2d(recordFillRects(paintedRects)));
    const editor = createEditor({ extensions: [KeyboardAtomExtension] });
    cleanups.push(() => editor.dispose());
    cleanups.push(registerCanvasNodeAdapter(editor, PointerToneAtomAdapter));
    editor.update(
      () => {
        $getRoot().clear().append($createHorizontalRuleNode());
      },
      { discrete: true },
    );
    const container = connectedContainer(320);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 320, padding: 0 },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const canvas = container.querySelector("canvas")!;
    const initialGeometry = {
      width: canvas.style.width,
      height: canvas.style.height,
    };

    paintedRects.length = 0;
    canvas.dispatchEvent(
      new PointerEvent("pointermove", {
        bubbles: true,
        cancelable: true,
        clientX: 8,
        clientY: 8,
        pointerId: 1,
      }),
    );
    surface.refresh();
    expect(paintedRects).toContainEqual({
      fillStyle: "#123456",
      width: 48,
      height: 32,
    });

    paintedRects.length = 0;
    canvas.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        clientX: 8,
        clientY: 8,
        pointerId: 1,
      }),
    );
    surface.refresh();
    expect(paintedRects).toContainEqual({
      fillStyle: "#654321",
      width: 48,
      height: 32,
    });
    expect({
      width: canvas.style.width,
      height: canvas.style.height,
    }).toEqual(initialGeometry);
  });

  it("cancels a drag when an external EditorState replaces its selection lease", async () => {
    cleanups.push(stubCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const text = $createTextNode("abcdefghij");
        $getRoot().clear().append($createParagraphNode().append(text));
        text.select(0, 0);
      },
      { discrete: true },
    );
    const container = connectedContainer(80);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 80, padding: 0 },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const canvas = container.querySelector("canvas")!;

    canvas.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        clientX: 8,
        clientY: 10,
        pointerId: 1,
      }),
    );
    editor.update(
      () => {
        const text = $getRoot().getFirstDescendant();
        if ($isTextNode(text)) {
          text.select(0, 0);
        }
      },
      { discrete: true },
    );
    canvas.dispatchEvent(
      new PointerEvent("pointermove", {
        bubbles: true,
        cancelable: true,
        clientX: 64,
        clientY: 10,
        pointerId: 1,
      }),
    );

    editor.getEditorState().read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if ($isRangeSelection(selection)) {
        expect(selection.isCollapsed()).toBe(true);
        expect(selection.focus.offset).toBe(0);
      }
    });
  });

  it("renews a drag only across pointer-owned selection updates", async () => {
    cleanups.push(stubCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const text = $createTextNode("abcdefghij");
        $getRoot().clear().append($createParagraphNode().append(text));
        text.select(0, 0);
      },
      { discrete: true },
    );
    const container = connectedContainer(80);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 80, padding: 0 },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const canvas = container.querySelector("canvas")!;

    canvas.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        clientX: 8,
        clientY: 10,
        pointerId: 2,
      }),
    );
    for (const clientX of [32, 64]) {
      canvas.dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          cancelable: true,
          clientX,
          clientY: 10,
          pointerId: 2,
        }),
      );
    }

    editor.getEditorState().read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if ($isRangeSelection(selection)) {
        expect(selection.isCollapsed()).toBe(false);
        expect(selection.focus.offset).toBe(8);
      }
    });
  });

  it("cancels a drag before accepting a full EditorState replacement", async () => {
    cleanups.push(stubCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const text = $createTextNode("abcdefghij");
        $getRoot().clear().append($createParagraphNode().append(text));
        text.select(0, 0);
      },
      { discrete: true },
    );
    const replacement = editor.parseEditorState(
      editor.getEditorState().toJSON(),
      () => {
        const text = $getRoot().getFirstDescendant();
        if ($isTextNode(text)) {
          text.select(0, 0);
        }
      },
    );
    const container = connectedContainer(80);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 80, padding: 0 },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const canvas = container.querySelector("canvas")!;

    canvas.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        clientX: 8,
        clientY: 10,
        pointerId: 3,
      }),
    );
    editor.setEditorState(replacement);
    canvas.dispatchEvent(
      new PointerEvent("pointermove", {
        bubbles: true,
        cancelable: true,
        clientX: 64,
        clientY: 10,
        pointerId: 3,
      }),
    );

    editor.getEditorState().read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if ($isRangeSelection(selection)) {
        expect(selection.isCollapsed()).toBe(true);
        expect(selection.focus.offset).toBe(0);
      }
    });
  });

  it("cancels the active pointer owner before composition starts", async () => {
    cleanups.push(stubCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const text = $createTextNode("abcdefghij");
        $getRoot().clear().append($createParagraphNode().append(text));
        text.select(0, 0);
      },
      { discrete: true },
    );
    const container = connectedContainer(80);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 80, padding: 0 },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const canvas = container.querySelector("canvas")!;
    const ime = container.querySelector("textarea")!;

    canvas.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        clientX: 8,
        clientY: 10,
        pointerId: 4,
      }),
    );
    ime.dispatchEvent(compositionEvent("compositionstart", ""));
    canvas.dispatchEvent(
      new PointerEvent("pointermove", {
        bubbles: true,
        cancelable: true,
        clientX: 64,
        clientY: 10,
        pointerId: 4,
      }),
    );
    editor.getEditorState().read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      expect(selection?.isCollapsed()).toBe(true);
    });

    ime.dispatchEvent(compositionEvent("compositionend", ""));
    canvas.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        clientX: 64,
        clientY: 10,
        pointerId: 5,
      }),
    );
    canvas.dispatchEvent(
      new PointerEvent("pointermove", {
        bubbles: true,
        cancelable: true,
        clientX: 8,
        clientY: 10,
        pointerId: 5,
      }),
    );
    editor.getEditorState().read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      expect(selection?.isCollapsed()).toBe(false);
    });
  });

  it("canonicalizes external root boundaries for every standard input path", async () => {
    cleanups.push(stubCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    let secondKey = "";
    let observedControlledSelection:
      | { key: string; offset: number; format: number; style: string }
      | undefined;
    let consumeInput = false;
    cleanups.push(
      editor.registerCommand(
        CONTROLLED_TEXT_INSERTION_COMMAND,
        () => {
          const selection = $getSelection();
          if ($isRangeSelection(selection)) {
            observedControlledSelection = {
              key: selection.focus.key,
              offset: selection.focus.offset,
              format: selection.format,
              style: selection.style,
            };
          }
          return consumeInput;
        },
        COMMAND_PRIORITY_HIGH,
      ),
    );
    cleanups.push(
      editor.registerCommand(
        INSERT_LINE_BREAK_COMMAND,
        () => consumeInput,
        COMMAND_PRIORITY_HIGH,
      ),
      editor.registerCommand(
        INSERT_PARAGRAPH_COMMAND,
        () => consumeInput,
        COMMAND_PRIORITY_HIGH,
      ),
      editor.registerCommand(
        KEY_ENTER_COMMAND,
        () => consumeInput,
        COMMAND_PRIORITY_HIGH,
      ),
    );
    const resetDocument = (
      rootOffset: number,
      secondText: string = "B",
      formatted = false,
    ): void => {
      editor.update(
        () => {
          const secondParagraph = $createParagraphNode();
          if (secondText.length > 0) {
            const second = $createTextNode(secondText);
            secondKey = second.getKey();
            if (formatted) {
              second.setFormat("bold");
              second.setStyle("color: red");
            }
            secondParagraph.append(second);
          } else {
            secondKey = secondParagraph.getKey();
          }
          $getRoot()
            .clear()
            .append(
              $createParagraphNode().append($createTextNode("A")),
              secondParagraph,
            )
            .select(rootOffset, rootOffset);
        },
        { discrete: true },
      );
      observedControlledSelection = undefined;
    };
    resetDocument(1, "B", true);
    const container = connectedContainer(320);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 320, padding: 0 },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const ime = container.querySelector("textarea")!;
    const host = container.firstElementChild as HTMLElement;

    expect(beforeInput(ime, "insertText", "X").defaultPrevented).toBe(true);
    expect(observedControlledSelection).toEqual({
      key: secondKey,
      offset: 0,
      format: 1,
      style: "color: red",
    });
    editor.getEditorState().read(() => {
      expect(
        $getRoot()
          .getChildren()
          .map((node) => node.getTextContent()),
      ).toEqual(["A", "XB"]);
      const inserted = $getRoot()
        .getAllTextNodes()
        .find((node) => node.getTextContent().includes("X"));
      expect(inserted?.getFormat()).toBe(1);
      expect(inserted?.getStyle()).toBe("color: red");
    });

    resetDocument(1, "B", true);
    ime.dispatchEvent(compositionEvent("compositionstart", ""));
    ime.dispatchEvent(compositionEvent("compositionend", "中"));
    expect(observedControlledSelection).toMatchObject({
      key: secondKey,
      offset: 0,
      format: 1,
      style: "color: red",
    });
    editor.getEditorState().read(() => {
      expect(
        $getRoot()
          .getChildren()
          .map((node) => node.getTextContent()),
      ).toEqual(["A", "中B"]);
    });

    resetDocument(1);
    expect(beforeInput(ime, "insertLineBreak").defaultPrevented).toBe(true);
    editor.getEditorState().read(() => {
      expect(
        $getRoot()
          .getChildren()
          .map((node) => node.getTextContent()),
      ).toEqual(["A", "\nB"]);
    });

    resetDocument(1);
    expect(beforeInput(ime, "insertParagraph").defaultPrevented).toBe(true);
    editor.getEditorState().read(() => {
      expect(
        $getRoot()
          .getChildren()
          .map((node) => node.getTextContent()),
      ).toEqual(["A", "", "B"]);
    });

    resetDocument(1);
    expect(key(host, "Enter").defaultPrevented).toBe(true);
    editor.getEditorState().read(() => {
      expect(
        $getRoot()
          .getChildren()
          .map((node) => node.getTextContent()),
      ).toEqual(["A", "", "B"]);
    });

    resetDocument(2);
    expect(beforeInput(ime, "insertText", "Z").defaultPrevented).toBe(true);
    editor.getEditorState().read(() => {
      expect(
        $getRoot()
          .getChildren()
          .map((node) => node.getTextContent()),
      ).toEqual(["A", "B", "Z"]);
    });

    resetDocument(1, "");
    expect(beforeInput(ime, "insertText", "E").defaultPrevented).toBe(true);
    editor.getEditorState().read(() => {
      expect(
        $getRoot()
          .getChildren()
          .map((node) => node.getTextContent()),
      ).toEqual(["A", "E"]);
    });

    for (const dispatchBlocked of [
      () => beforeInput(ime, "insertText", "Q"),
      () => beforeInput(ime, "insertLineBreak"),
      () => beforeInput(ime, "insertParagraph"),
      () => key(host, "Enter"),
    ]) {
      resetDocument(1);
      consumeInput = true;
      const before = JSON.stringify(editor.getEditorState().toJSON());
      expect(dispatchBlocked().defaultPrevented).toBe(true);
      expect(JSON.stringify(editor.getEditorState().toJSON())).toBe(before);
      editor.getEditorState().read(() => {
        const selection = $getSelection();
        expect($isRangeSelection(selection)).toBe(true);
        if ($isRangeSelection(selection)) {
          expect(selection.anchor).toMatchObject({
            key: "root",
            offset: 1,
            type: "element",
          });
          expect(selection.focus).toMatchObject({
            key: "root",
            offset: 1,
            type: "element",
          });
        }
      });
      consumeInput = false;
    }

    resetDocument(1);
    consumeInput = true;
    const beforeConsumedComposition = JSON.stringify(
      editor.getEditorState().toJSON(),
    );
    ime.dispatchEvent(compositionEvent("compositionstart", ""));
    ime.dispatchEvent(compositionEvent("compositionend", "中"));
    expect(JSON.stringify(editor.getEditorState().toJSON())).toBe(
      beforeConsumedComposition,
    );
    editor.getEditorState().read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if ($isRangeSelection(selection)) {
        expect(selection.anchor).toMatchObject({
          key: "root",
          offset: 1,
          type: "element",
        });
        expect(selection.focus).toMatchObject({
          key: "root",
          offset: 1,
          type: "element",
        });
      }
    });
    const consumedCompositionTail = beforeInput(ime, "insertText", "中");
    expect(consumedCompositionTail.defaultPrevented).toBe(true);
    expect(JSON.stringify(editor.getEditorState().toJSON())).toBe(
      beforeConsumedComposition,
    );
    consumeInput = false;
    await Promise.resolve();
    expect(beforeInput(ime, "insertText", "R").defaultPrevented).toBe(true);
    editor.getEditorState().read(() => {
      expect(
        $getRoot()
          .getChildren()
          .map((node) => node.getTextContent()),
      ).toEqual(["A", "RB"]);
    });

    resetDocument(2);
    ime.dispatchEvent(compositionEvent("compositionstart", ""));
    ime.value = "末";
    ime.dispatchEvent(
      new InputEvent("input", {
        bubbles: true,
        inputType: "insertCompositionText",
        data: "末",
        isComposing: true,
      }),
    );
    expect(ime.value).toBe("末");
    editor.getEditorState().read(() => {
      expect(
        $getRoot()
          .getChildren()
          .map((node) => node.getTextContent()),
      ).toEqual(["A", "B"]);
    });
    const rootEndComposition = new CompositionEvent("compositionend");
    Object.defineProperty(rootEndComposition, "data", { value: null });
    ime.dispatchEvent(rootEndComposition);
    editor.getEditorState().read(() => {
      expect(
        $getRoot()
          .getChildren()
          .map((node) => node.getTextContent()),
      ).toEqual(["A", "B", "末"]);
    });
    const rootEndTail = beforeInput(ime, "insertText", "末");
    expect(rootEndTail.defaultPrevented).toBe(true);
    editor.getEditorState().read(() => {
      expect(
        $getRoot()
          .getChildren()
          .map((node) => node.getTextContent()),
      ).toEqual(["A", "B", "末"]);
    });

    resetDocument(2);
    ime.dispatchEvent(compositionEvent("compositionstart", ""));
    editor.update(
      () => {
        $getRoot().getFirstDescendant()?.selectEnd();
      },
      { discrete: true },
    );
    ime.dispatchEvent(compositionEvent("compositionend", "失效"));
    editor.getEditorState().read(() => {
      expect(
        $getRoot()
          .getChildren()
          .map((node) => node.getTextContent()),
      ).toEqual(["A", "B"]);
    });
    const staleRootEndTail = beforeInput(ime, "insertText", "失效");
    expect(staleRootEndTail.defaultPrevented).toBe(true);
    editor.getEditorState().read(() => {
      expect(
        $getRoot()
          .getChildren()
          .map((node) => node.getTextContent()),
      ).toEqual(["A", "B"]);
    });
  });

  it("preserves active bold/style attributes through pointer, arrow, IME, and delete", async () => {
    cleanups.push(stubCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    let textKey = "";
    const resetDocument = (offset: number): void => {
      editor.update(
        () => {
          const text = $createTextNode("AB");
          textKey = text.getKey();
          text.setFormat("bold");
          text.setStyle("color: red");
          $getRoot().clear().append($createParagraphNode().append(text));
          text.select(offset, offset);
        },
        { discrete: true },
      );
    };
    resetDocument(0);
    const container = connectedContainer(320);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 320, padding: 0 },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const ime = container.querySelector("textarea")!;
    const canvas = container.querySelector("canvas")!;
    const host = container.firstElementChild as HTMLElement;
    const pointAt = (x: number): void => {
      canvas.dispatchEvent(
        new PointerEvent("pointerdown", {
          bubbles: true,
          cancelable: true,
          clientX: x,
          clientY: 10,
          pointerId: 1,
        }),
      );
    };
    const expectStyledText = (value: string): void => {
      editor.getEditorState().read(() => {
        expect($getRoot().getTextContent()).toBe(value);
        const text = $getRoot().getAllTextNodes()[0];
        expect(text?.getFormat()).toBe(1);
        expect(text?.getStyle()).toBe("color: red");
      });
    };

    pointAt(8);
    expect(beforeInput(ime, "insertText", "X").defaultPrevented).toBe(true);
    expectStyledText("AXB");

    resetDocument(0);
    pointAt(8);
    ime.dispatchEvent(compositionEvent("compositionstart", ""));
    ime.dispatchEvent(compositionEvent("compositionend", "中"));
    expectStyledText("A中B");

    resetDocument(0);
    expect(key(host, "ArrowRight").defaultPrevented).toBe(true);
    expect(beforeInput(ime, "insertText", "Y").defaultPrevented).toBe(true);
    expectStyledText("AYB");

    resetDocument(0);
    pointAt(16);
    expect(key(host, "Backspace").defaultPrevented).toBe(true);
    editor.getEditorState().read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if ($isRangeSelection(selection)) {
        expect(selection.focus).toMatchObject({ key: textKey, offset: 1 });
        expect(selection.format).toBe(1);
        expect(selection.style).toBe("color: red");
      }
    });
    expect(beforeInput(ime, "insertText", "X").defaultPrevented).toBe(true);
    expectStyledText("AX");
  });

  it("materializes atomic root boundaries only for committed plain input", async () => {
    cleanups.push(stubCanvas2d());
    const editor = createEditor({ extensions: [KeyboardAtomExtension] });
    cleanups.push(() => editor.dispose());
    cleanups.push(registerCanvasNodeAdapter(editor, KeyboardAtomAdapter));
    let consumeTextInsertion = false;
    cleanups.push(
      editor.registerCommand(
        CONTROLLED_TEXT_INSERTION_COMMAND,
        () => consumeTextInsertion,
        COMMAND_PRIORITY_HIGH,
      ),
    );
    const resetDocument = (rootOffset: number): void => {
      editor.update(
        () => {
          $getRoot()
            .clear()
            .append(
              $createParagraphNode().append($createTextNode("A")),
              $createHorizontalRuleNode(),
              $createParagraphNode().append($createTextNode("B")),
            )
            .select(rootOffset, rootOffset);
        },
        { discrete: true },
      );
    };
    resetDocument(1);
    const container = connectedContainer(320);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 320, padding: 0 },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const documentBeforeBrowsing = JSON.stringify(
      editor.getEditorState().toJSON(),
    );

    surface.focus();
    container.querySelector("canvas")!.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        clientX: 8,
        clientY: 30,
        pointerId: 1,
      }),
    );
    expect(JSON.stringify(editor.getEditorState().toJSON())).toBe(
      documentBeforeBrowsing,
    );

    resetDocument(1);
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
    const ime = container.querySelector("textarea")!;
    expect(beforeInput(ime, "insertText", "X").defaultPrevented).toBe(true);
    editor.getEditorState().read(() => {
      expect(
        $getRoot()
          .getChildren()
          .map((node) => node.getType()),
      ).toEqual(["paragraph", "paragraph", "horizontalrule", "paragraph"]);
      expect($getRoot().getTextContent().replaceAll("\n", "")).toBe("AXB");
    });
    const inserted = editor.getEditorState().toJSON().root
      .children[1] as unknown as {
      children: Array<Record<string, unknown>>;
    };
    expect(inserted.children).toEqual([
      expect.objectContaining({ mode: "normal", text: "X", type: "text" }),
    ]);
    expect(beforeInput(ime, "historyUndo").defaultPrevented).toBe(true);
    editor.getEditorState().read(() => {
      expect(
        $getRoot()
          .getChildren()
          .map((node) => node.getType()),
      ).toEqual(["paragraph", "horizontalrule", "paragraph"]);
      expect($getRoot().getTextContent().replaceAll("\n", "")).toBe("AB");
    });

    resetDocument(2);
    expect(beforeInput(ime, "insertText", "Y").defaultPrevented).toBe(true);
    editor.getEditorState().read(() => {
      expect(
        $getRoot()
          .getChildren()
          .map((node) => node.getType()),
      ).toEqual(["paragraph", "horizontalrule", "paragraph"]);
      expect($getRoot().getTextContent().replaceAll("\n", "")).toBe("AYB");
      expect($getRoot().getChildAtIndex(2)?.getTextContent()).toBe("YB");
    });

    resetDocument(1);
    const beforeConsumedInsertion = JSON.stringify(
      editor.getEditorState().toJSON(),
    );
    consumeTextInsertion = true;
    expect(beforeInput(ime, "insertText", "Z").defaultPrevented).toBe(true);
    expect(JSON.stringify(editor.getEditorState().toJSON())).toBe(
      beforeConsumedInsertion,
    );
    editor.getEditorState().read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if ($isRangeSelection(selection)) {
        expect(selection.anchor).toMatchObject({
          key: "root",
          offset: 1,
          type: "element",
        });
        expect(selection.focus).toMatchObject({
          key: "root",
          offset: 1,
          type: "element",
        });
      }
    });
  });

  it("navigates continuously through a structural atom and deletes it as one unit", async () => {
    const paintedRects: PaintedRect[] = [];
    cleanups.push(stubCanvas2d(recordFillRects(paintedRects)));
    const editor = createEditor({ extensions: [KeyboardAtomExtension] });
    cleanups.push(() => editor.dispose());
    cleanups.push(registerCanvasNodeAdapter(editor, KeyboardAtomAdapter));
    let firstKey = "";
    let secondKey = "";
    let firstParagraphKey = "";
    let secondParagraphKey = "";
    const resetDocument = (
      select: "first-end" | "second-start",
      formattedSecond = false,
    ): void => {
      editor.update(
        () => {
          const first = $createTextNode("A");
          const second = $createTextNode("B");
          if (formattedSecond) {
            second.setFormat("bold");
            second.setStyle("color: red");
          }
          const firstParagraph = $createParagraphNode().append(first);
          const secondParagraph = $createParagraphNode().append(second);
          firstKey = first.getKey();
          secondKey = second.getKey();
          firstParagraphKey = firstParagraph.getKey();
          secondParagraphKey = secondParagraph.getKey();
          $getRoot()
            .clear()
            .append(
              firstParagraph,
              $createHorizontalRuleNode(),
              secondParagraph,
            );
          if (select === "first-end") {
            first.selectEnd();
          } else {
            second.select(0, 0);
          }
        },
        { discrete: true },
      );
    };
    resetDocument("first-end");

    const container = connectedContainer(320);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 320, padding: 0 },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const host = container.firstElementChild as HTMLElement;

    key(host, "ArrowRight");
    editor.getEditorState().read(() => {
      const selection = $getSelection();
      expect($isNodeSelection(selection)).toBe(true);
      if ($isNodeSelection(selection)) {
        expect(selection.getNodes().some($isHorizontalRuleNode)).toBe(true);
      }
    });
    paintedRects.length = 0;
    surface.refresh();
    expect(paintedRects).toContainEqual({
      fillStyle: "rgba(37, 99, 235, 0.28)",
      width: 48,
      height: 32,
    });
    expect(key(host, "Delete").defaultPrevented).toBe(true);
    editor.getEditorState().read(() => {
      expect($getRoot().getChildren().some($isHorizontalRuleNode)).toBe(false);
    });

    resetDocument("first-end", true);
    key(host, "ArrowRight");
    expect(key(host, "Delete").defaultPrevented).toBe(true);
    editor.getEditorState().read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if ($isRangeSelection(selection)) {
        expect(selection.focus).toMatchObject({
          key: "root",
          offset: 1,
          type: "element",
        });
      }
    });
    expect(
      beforeInput(container.querySelector("textarea")!, "insertText", "X")
        .defaultPrevented,
    ).toBe(true);
    editor.getEditorState().read(() => {
      const second = $getNodeByKey(secondKey);
      expect(second?.getTextContent()).toBe("XB");
      expect($isTextNode(second)).toBe(true);
      if ($isTextNode(second)) {
        expect(second.getFormat()).toBe(1);
        expect(second.getStyle()).toBe("color: red");
      }
    });

    resetDocument("first-end");
    key(host, "ArrowRight");
    expect(key(host, "Backspace").defaultPrevented).toBe(true);
    editor.getEditorState().read(() => {
      expect($getRoot().getChildren().some($isHorizontalRuleNode)).toBe(false);
    });

    resetDocument("first-end");
    key(host, "ArrowRight");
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
      beforeInput(container.querySelector("textarea")!, "insertText", "X")
        .defaultPrevented,
    ).toBe(true);
    editor.getEditorState().read(() => {
      expect($getRoot().getChildren().some($isHorizontalRuleNode)).toBe(false);
      expect($getRoot().getTextContent().replaceAll("\n", "")).toBe("AXB");
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if ($isRangeSelection(selection)) {
        expect(selection.isCollapsed()).toBe(true);
      }
    });
    expect(
      beforeInput(container.querySelector("textarea")!, "historyUndo")
        .defaultPrevented,
    ).toBe(true);
    editor.getEditorState().read(() => {
      expect($getRoot().getChildren().some($isHorizontalRuleNode)).toBe(true);
      const selection = $getSelection();
      expect($isNodeSelection(selection)).toBe(true);
      if ($isNodeSelection(selection)) {
        expect(selection.getNodes().some($isHorizontalRuleNode)).toBe(true);
      }
    });

    resetDocument("first-end");
    key(host, "ArrowRight");
    key(host, "ArrowRight");
    editor.getEditorState().read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if ($isRangeSelection(selection)) {
        expect(selection.focus).toMatchObject({
          key: secondParagraphKey,
          offset: 0,
          type: "element",
        });
      }
    });
    key(host, "ArrowRight");
    editor.getEditorState().read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if ($isRangeSelection(selection)) {
        expect(selection.anchor).toMatchObject({ key: secondKey, offset: 1 });
        expect(selection.focus).toMatchObject({ key: secondKey, offset: 1 });
      }
    });

    key(host, "ArrowLeft");
    key(host, "ArrowLeft");
    key(host, "ArrowLeft");
    editor.getEditorState().read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if ($isRangeSelection(selection)) {
        expect(selection.anchor).toMatchObject({
          key: firstParagraphKey,
          offset: 1,
          type: "element",
        });
        expect(selection.focus).toMatchObject({
          key: firstParagraphKey,
          offset: 1,
          type: "element",
        });
      }
    });

    key(host, "ArrowRight", true);
    key(host, "ArrowRight", true);
    editor.getEditorState().read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if ($isRangeSelection(selection)) {
        expect(selection.anchor).toMatchObject({ key: firstKey, offset: 1 });
        expect(selection.focus).toMatchObject({ key: secondKey, offset: 1 });
      }
    });

    resetDocument("first-end");
    expect(key(host, "Delete").defaultPrevented).toBe(true);
    editor.getEditorState().read(() => {
      expect($getRoot().getChildren().some($isHorizontalRuleNode)).toBe(false);
      expect($getRoot().getChildrenSize()).toBe(2);
      expect($getRoot().getTextContent().replaceAll("\n", "")).toBe("AB");
    });

    const ime = container.querySelector("textarea")!;
    resetDocument("second-start");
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
    expect(key(host, "Backspace").defaultPrevented).toBe(true);
    editor.getEditorState().read(() => {
      expect($getRoot().getChildren().some($isHorizontalRuleNode)).toBe(false);
      expect($getRoot().getChildrenSize()).toBe(2);
      expect($getRoot().getTextContent().replaceAll("\n", "")).toBe("AB");
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if ($isRangeSelection(selection)) {
        expect(selection.anchor).toMatchObject({
          key: "root",
          offset: 1,
          type: "element",
        });
        expect(selection.focus).toMatchObject({
          key: "root",
          offset: 1,
          type: "element",
        });
      }
    });
    expect(beforeInput(ime, "insertText", "X").defaultPrevented).toBe(true);
    editor.getEditorState().read(() => {
      expect(
        $getRoot()
          .getChildren()
          .map((node) => node.getType()),
      ).toEqual(["paragraph", "paragraph"]);
      expect($getRoot().getTextContent().replaceAll("\n", "")).toBe("AXB");
      expect($getNodeByKey(secondParagraphKey)?.getTextContent()).toBe("XB");
    });
    expect(beforeInput(ime, "historyUndo").defaultPrevented).toBe(true);
    editor.getEditorState().read(() => {
      expect(
        $getRoot()
          .getChildren()
          .map((node) => node.getType()),
      ).toEqual(["paragraph", "paragraph"]);
      expect($getNodeByKey(secondParagraphKey)?.getTextContent()).toBe("B");
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if ($isRangeSelection(selection)) {
        expect(selection.focus).toMatchObject({
          key: "root",
          offset: 1,
          type: "element",
        });
      }
    });
    expect(beforeInput(ime, "historyUndo").defaultPrevented).toBe(true);
    editor.getEditorState().read(() => {
      expect(
        $getRoot()
          .getChildren()
          .map((node) => node.getType()),
      ).toEqual(["paragraph", "horizontalrule", "paragraph"]);
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if ($isRangeSelection(selection)) {
        expect(selection.focus).toMatchObject({ key: secondKey, offset: 0 });
      }
    });

    resetDocument("second-start");
    expect(key(host, "Backspace").defaultPrevented).toBe(true);
    const compositionEvent = (
      type: "compositionstart" | "compositionend",
      data: string,
    ): CompositionEvent => {
      const event = new CompositionEvent(type);
      Object.defineProperty(event, "data", { value: data });
      return event;
    };
    ime.dispatchEvent(compositionEvent("compositionstart", ""));
    ime.dispatchEvent(compositionEvent("compositionend", "中"));
    editor.getEditorState().read(() => {
      expect(
        $getRoot()
          .getChildren()
          .map((node) => node.getType()),
      ).toEqual(["paragraph", "paragraph"]);
      expect($getNodeByKey(secondParagraphKey)?.getTextContent()).toBe("中B");
    });

    resetDocument("second-start");
    expect(key(host, "Backspace").defaultPrevented).toBe(true);
    expect(beforeInput(ime, "insertLineBreak").defaultPrevented).toBe(true);
    editor.getEditorState().read(() => {
      expect(
        $getRoot()
          .getChildren()
          .map((node) => node.getType()),
      ).toEqual(["paragraph", "paragraph"]);
      expect($getNodeByKey(secondParagraphKey)?.getTextContent()).toBe("\nB");
    });

    resetDocument("second-start");
    expect(key(host, "Backspace").defaultPrevented).toBe(true);
    expect(beforeInput(ime, "insertParagraph").defaultPrevented).toBe(true);
    editor.getEditorState().read(() => {
      expect(
        $getRoot()
          .getChildren()
          .map((node) => node.getTextContent()),
      ).toEqual(["A", "", "B"]);
    });

    resetDocument("second-start");
    expect(key(host, "Backspace").defaultPrevented).toBe(true);
    expect(key(host, "Backspace").defaultPrevented).toBe(true);
    editor.getEditorState().read(() => {
      expect($getRoot().getChildrenSize()).toBe(1);
      expect($getRoot().getTextContent()).toBe("AB");
    });

    resetDocument("first-end");
    expect(beforeInput(ime, "deleteWordForward").defaultPrevented).toBe(true);
    editor.getEditorState().read(() => {
      expect($getRoot().getChildren().some($isHorizontalRuleNode)).toBe(false);
    });

    resetDocument("second-start");
    expect(beforeInput(ime, "deleteWordBackward").defaultPrevented).toBe(true);
    editor.getEditorState().read(() => {
      expect($getRoot().getChildren().some($isHorizontalRuleNode)).toBe(false);
    });
  });
});
