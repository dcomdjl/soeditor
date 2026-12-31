import { afterEach, describe, expect, it, vi } from "vitest";
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $isTextNode,
  COMMAND_PRIORITY_CRITICAL,
  COPY_COMMAND,
  CUT_COMMAND,
  CUT_TAG,
  PASTE_COMMAND,
} from "lexical";

import { createCanvasTestEditor as createEditor } from "../testing.js";
import { attachTestSurface } from "../testing.js";
import { connectedContainer, stubCanvas2d } from "./dom.test-support.js";

function clipboardEvent(
  target: HTMLElement,
  type: "copy" | "cut" | "paste",
  data: Readonly<Record<string, string>> = {},
): { readonly event: ClipboardEvent; readonly transfer: DataTransfer } {
  const transfer = new DataTransfer();
  for (const [mimeType, value] of Object.entries(data)) {
    transfer.setData(mimeType, value);
  }
  const event = new ClipboardEvent(type, {
    bubbles: true,
    cancelable: true,
    clipboardData: transfer,
  });
  target.dispatchEvent(event);
  return { event, transfer };
}

describe("Canvas Lexical clipboard bridge", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()!();
    }
    document.body.replaceChildren();
  });

  it("exports the standard Lexical clipboard formats", async () => {
    cleanups.push(stubCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const text = $createTextNode("hello").toggleFormat("bold");
        $getRoot().clear().append($createParagraphNode().append(text));
        text.select(1, 4);
      },
      { discrete: true },
    );

    const container = connectedContainer();
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;

    const { event, transfer } = clipboardEvent(
      container.querySelector("textarea")!,
      "copy",
    );

    expect(event.defaultPrevented).toBe(true);
    expect(transfer.getData("text/plain")).toBe("ell");
    expect(transfer.getData("text/html")).toContain("ell");
    expect(
      JSON.parse(transfer.getData("application/x-lexical-editor")),
    ).toMatchObject({ namespace: "soeditor", nodes: expect.any(Array) });
  });

  it("pastes through Lexical and prefers its structured payload", async () => {
    cleanups.push(stubCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const text = $createTextNode("hello").toggleFormat("bold");
        $getRoot().clear().append($createParagraphNode().append(text));
        text.select(1, 4);
      },
      { discrete: true },
    );

    const container = connectedContainer();
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const ime = container.querySelector("textarea")!;
    const copied = clipboardEvent(ime, "copy").transfer;

    editor.update(
      () => {
        const tail = $getRoot().getLastDescendant();
        if ($isTextNode(tail)) {
          tail.selectEnd();
        }
      },
      { discrete: true },
    );
    const { event } = clipboardEvent(ime, "paste", {
      "text/plain": "plain-fallback",
      "text/html": copied.getData("text/html"),
      "application/x-lexical-editor": copied.getData(
        "application/x-lexical-editor",
      ),
    });

    expect(event.defaultPrevented).toBe(true);
    editor.getEditorState().read(() => {
      expect($getRoot().getTextContent()).toBe("helloell");
      const tail = $getRoot().getLastDescendant();
      expect($isTextNode(tail) && tail.hasFormat("bold")).toBe(true);
    });
  });

  it("copies and removes the selected content on cut", async () => {
    cleanups.push(stubCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const text = $createTextNode("hello");
        $getRoot().clear().append($createParagraphNode().append(text));
        text.select(1, 4);
      },
      { discrete: true },
    );

    const container = connectedContainer();
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;

    const cutCommitted = new Promise<void>((resolve) => {
      const unregister = editor.registerUpdateListener(({ tags }) => {
        if (tags.has(CUT_TAG)) {
          unregister();
          resolve();
        }
      });
      cleanups.push(unregister);
    });

    const { event, transfer } = clipboardEvent(
      container.querySelector("textarea")!,
      "cut",
    );
    await cutCommitted;

    expect(event.defaultPrevented).toBe(true);
    expect(transfer.getData("text/plain")).toBe("ell");
    expect(
      editor.getEditorState().read(() => $getRoot().getTextContent()),
    ).toBe("ho");
  });

  it("does not delete a selection when cut cannot populate a clipboard transfer", async () => {
    cleanups.push(stubCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const text = $createTextNode("hello");
        $getRoot().clear().append($createParagraphNode().append(text));
        text.select(1, 4);
      },
      { discrete: true },
    );
    const container = connectedContainer();
    const surface = attachTestSurface(editor, { mode: "canvas", container });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const input = container.querySelector("textarea")!;
    const read = () =>
      editor.getEditorState().read(() => $getRoot().getTextContent());
    const missing = new ClipboardEvent("cut", {
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(missing, "clipboardData", { value: null });
    input.dispatchEvent(missing);
    expect(missing.defaultPrevented).toBe(true);
    expect(read()).toBe("hello");
    // A protected DataTransfer can silently ignore setData(). A truthy
    // COPY_COMMAND result alone is never proof that a payload was written.
    const blocked = new DataTransfer();
    vi.spyOn(blocked, "setData").mockImplementation(() => {});
    input.dispatchEvent(
      new ClipboardEvent("cut", {
        bubbles: true,
        cancelable: true,
        clipboardData: blocked,
      }),
    );
    expect(blocked.getData("text/plain")).toBe("");
    expect(read()).toBe("hello");
    const intercept = vi.fn(() => true);
    cleanups.push(
      editor.registerCommand(
        COPY_COMMAND,
        intercept,
        COMMAND_PRIORITY_CRITICAL,
      ),
    );
    expect(clipboardEvent(input, "cut").transfer.getData("text/plain")).toBe(
      "",
    );
    expect(intercept).toHaveBeenCalledOnce();
    expect(read()).toBe("hello");
  });

  it("commits cut synchronously before immediate Surface/editor disposal", async () => {
    cleanups.push(stubCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const text = $createTextNode("hello");
        $getRoot().clear().append($createParagraphNode().append(text));
        text.select(1, 4);
      },
      { discrete: true },
    );
    const container = connectedContainer();
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;

    const { event, transfer } = clipboardEvent(
      container.querySelector("textarea")!,
      "cut",
    );
    const committedState = editor.getEditorState();
    expect(event.defaultPrevented).toBe(true);
    expect(transfer.getData("text/plain")).toBe("ell");
    expect(committedState.read(() => $getRoot().getTextContent())).toBe("ho");

    surface.dispose();
    editor.dispose();
    await Promise.resolve();
    expect(editor.getEditorState()).toBe(committedState);
  });

  it("keeps copy available but blocks cut and paste when readonly", async () => {
    cleanups.push(stubCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const text = $createTextNode("hello");
        $getRoot().clear().append($createParagraphNode().append(text));
        text.select(1, 4);
      },
      { discrete: true },
    );
    editor.setEditable(false);

    const container = connectedContainer();
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const ime = container.querySelector("textarea")!;

    expect(clipboardEvent(ime, "copy").transfer.getData("text/plain")).toBe(
      "ell",
    );
    expect(clipboardEvent(ime, "cut").event.defaultPrevented).toBe(true);
    expect(
      clipboardEvent(ime, "paste", { "text/plain": "replacement" }).event
        .defaultPrevented,
    ).toBe(true);
    await Promise.resolve();
    editor.read(() => undefined);
    expect(
      editor.getEditorState().read(() => $getRoot().getTextContent()),
    ).toBe("hello");
  });

  it("bridges programmatic COPY_COMMAND(null) and CUT_COMMAND(null) without losing text", async () => {
    cleanups.push(stubCanvas2d());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const text = $createTextNode("hello").toggleFormat("bold");
        $getRoot().clear().append($createParagraphNode().append(text));
        text.select(1, 4);
      },
      { discrete: true },
    );

    const container = connectedContainer();
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;

    const writeText = vi.fn(() => Promise.resolve());
    const originalClipboard = Object.getOwnPropertyDescriptor(
      window.navigator,
      "clipboard",
    );
    cleanups.push(() => {
      if (originalClipboard !== undefined) {
        Object.defineProperty(window.navigator, "clipboard", originalClipboard);
      } else {
        Reflect.deleteProperty(window.navigator, "clipboard");
      }
    });

    // Without clipboard write API: programmatic CUT(null) must fail closed and
    // preserve the document rather than deleting text without copying it.
    Object.defineProperty(window.navigator, "clipboard", {
      configurable: true,
      value: undefined,
    });
    editor.dispatchCommand(CUT_COMMAND, null);
    expect(editor.read(() => $getRoot().getTextContent())).toBe("hello");

    // With clipboard write API: programmatic COPY(null) and CUT(null) serialize
    // and remove the exact Canvas selection synchronously.
    Object.defineProperty(window.navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    editor.dispatchCommand(COPY_COMMAND, null);
    expect(writeText).toHaveBeenCalledWith("ell");
    expect(editor.read(() => $getRoot().getTextContent())).toBe("hello");

    writeText.mockClear();
    editor.dispatchCommand(CUT_COMMAND, null);
    expect(writeText).toHaveBeenCalledWith("ell");
    expect(editor.read(() => $getRoot().getTextContent())).toBe("ho");

    // Readonly blocks programmatic CUT(null) and PASTE_COMMAND.
    editor.setEditable(false);
    editor.update(
      () => {
        const tail = $getRoot().getLastDescendant();
        if ($isTextNode(tail)) tail.select(0, 2);
      },
      { discrete: true },
    );
    surface.refresh();
    writeText.mockClear();
    editor.dispatchCommand(CUT_COMMAND, null);
    expect(writeText).not.toHaveBeenCalled();
    expect(editor.read(() => $getRoot().getTextContent())).toBe("ho");

    const pasteTransfer = new DataTransfer();
    pasteTransfer.setData("text/plain", "mutated");
    editor.dispatchCommand(
      PASTE_COMMAND,
      new ClipboardEvent("paste", { clipboardData: pasteTransfer }),
    );
    expect(editor.read(() => $getRoot().getTextContent())).toBe("ho");
  });
});
