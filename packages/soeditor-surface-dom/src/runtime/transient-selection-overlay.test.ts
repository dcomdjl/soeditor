import { afterEach, describe, expect, it, vi } from "vitest";
import {
  $createParagraphNode,
  $createRangeSelection,
  $createTextNode,
  $getRoot,
  $setSelection,
  type LexicalEditor,
} from "lexical";

import { createEditor } from "@soeditor/core";
import {
  attachDomTransientSelectionOverlay,
  DOM_TRANSIENT_SELECTION_OVERLAY_ATTRIBUTE,
  readSelectedEmptyBlockKeys,
} from "./transient-selection-overlay.js";

interface SelectionFixture {
  readonly editor: LexicalEditor & { dispose(): void };
  readonly beforeTextKey: string;
  readonly firstEmptyKey: string;
  readonly secondEmptyKey: string;
  readonly afterTextKey: string;
}

const editors: Array<LexicalEditor & { dispose(): void }> = [];

afterEach(() => {
  while (editors.length > 0) {
    editors.pop()!.dispose();
  }
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe("DOM transient empty-block selection", () => {
  it("derives middle empty block separators from the canonical range", () => {
    const fixture = createSelectionFixture();
    setRange(
      fixture.editor,
      { key: fixture.beforeTextKey, offset: 0, type: "text" },
      { key: fixture.afterTextKey, offset: 1, type: "text" },
    );

    expect(readSelectedEmptyBlockKeys(fixture.editor.getEditorState())).toEqual(
      [fixture.firstEmptyKey, fixture.secondEmptyKey],
    );
  });

  it("uses document order for a backward range", () => {
    const fixture = createSelectionFixture();
    setRange(
      fixture.editor,
      { key: fixture.afterTextKey, offset: 1, type: "text" },
      { key: fixture.beforeTextKey, offset: 0, type: "text" },
    );

    expect(readSelectedEmptyBlockKeys(fixture.editor.getEditorState())).toEqual(
      [fixture.firstEmptyKey, fixture.secondEmptyKey],
    );
  });

  it("excludes an empty terminal block whose separator is not selected", () => {
    const fixture = createSelectionFixture();
    setRange(
      fixture.editor,
      { key: fixture.beforeTextKey, offset: 0, type: "text" },
      { key: fixture.secondEmptyKey, offset: 0, type: "element" },
    );

    expect(readSelectedEmptyBlockKeys(fixture.editor.getEditorState())).toEqual(
      [fixture.firstEmptyKey],
    );
  });

  it("includes an empty starting block when its following separator is selected", () => {
    const fixture = createSelectionFixture();
    setRange(
      fixture.editor,
      { key: fixture.firstEmptyKey, offset: 0, type: "element" },
      { key: fixture.afterTextKey, offset: 1, type: "text" },
    );

    expect(readSelectedEmptyBlockKeys(fixture.editor.getEditorState())).toEqual(
      [fixture.firstEmptyKey, fixture.secondEmptyKey],
    );
  });

  it("treats a root boundary as the following block start when one exists", () => {
    const fixture = createSelectionFixture();
    setRange(
      fixture.editor,
      { key: fixture.beforeTextKey, offset: 0, type: "text" },
      { key: "root", offset: 3, type: "element" },
    );

    expect(readSelectedEmptyBlockKeys(fixture.editor.getEditorState())).toEqual(
      [fixture.firstEmptyKey, fixture.secondEmptyKey],
    );
  });

  it("publishes no structural marker for a collapsed selection", () => {
    const fixture = createSelectionFixture();
    setRange(
      fixture.editor,
      { key: fixture.firstEmptyKey, offset: 0, type: "element" },
      { key: fixture.firstEmptyKey, offset: 0, type: "element" },
    );

    expect(readSelectedEmptyBlockKeys(fixture.editor.getEditorState())).toEqual(
      [],
    );
  });

  it("removes every listener when attachment fails after partial setup", () => {
    const fixture = createSelectionFixture();
    const root = document.createElement("div");
    document.body.append(root);
    const observeError = new Error("fixture observe failed");
    const unregisterError = new Error("fixture unregister failed");
    const registerUpdateListener = fixture.editor.registerUpdateListener.bind(
      fixture.editor,
    );
    vi.spyOn(fixture.editor, "registerUpdateListener").mockImplementation(
      (listener) => {
        const unregister = registerUpdateListener(listener);
        return () => {
          unregister();
          throw unregisterError;
        };
      },
    );
    const documentRemove = vi.spyOn(document, "removeEventListener");
    const rootRemove = vi.spyOn(root, "removeEventListener");
    const windowRemove = vi.spyOn(window, "removeEventListener");
    const originalResizeObserver = Object.getOwnPropertyDescriptor(
      window,
      "ResizeObserver",
    );
    class FailingResizeObserver {
      observe(): void {
        throw observeError;
      }
      disconnect(): void {}
    }
    Object.defineProperty(window, "ResizeObserver", {
      configurable: true,
      value: FailingResizeObserver,
    });
    let attachmentError: unknown;
    try {
      attachDomTransientSelectionOverlay(fixture.editor, root);
    } catch (error) {
      attachmentError = error;
    } finally {
      if (originalResizeObserver === undefined) {
        delete (window as Window & { ResizeObserver?: unknown }).ResizeObserver;
      } else {
        Object.defineProperty(window, "ResizeObserver", originalResizeObserver);
      }
    }

    expect(attachmentError).toBeInstanceOf(AggregateError);
    expect((attachmentError as AggregateError).errors).toEqual([
      observeError,
      unregisterError,
    ]);
    expect((attachmentError as AggregateError).cause).toBe(observeError);

    expect(documentRemove).toHaveBeenCalledWith(
      "selectionchange",
      expect.any(Function),
    );
    expect(documentRemove).toHaveBeenCalledWith(
      "scroll",
      expect.any(Function),
      true,
    );
    expect(rootRemove).toHaveBeenCalledWith("focusin", expect.any(Function));
    expect(rootRemove).toHaveBeenCalledWith("focusout", expect.any(Function));
    expect(windowRemove).toHaveBeenCalledWith("resize", expect.any(Function));
    expect(
      document.querySelector(`[${DOM_TRANSIENT_SELECTION_OVERLAY_ATTRIBUTE}]`),
    ).toBeNull();
    expect(
      document.querySelector("[data-soeditor-dom-empty-block-selection-style]"),
    ).toBeNull();
  });

  it("unregisters the editor listener when ResizeObserver construction fails", () => {
    const fixture = createSelectionFixture();
    const root = document.createElement("div");
    document.body.append(root);
    const constructorError = new Error("fixture constructor failed");
    const unregisterUpdate = vi.fn();
    const registerUpdateListener = fixture.editor.registerUpdateListener.bind(
      fixture.editor,
    );
    vi.spyOn(fixture.editor, "registerUpdateListener").mockImplementation(
      (listener) => {
        const unregister = registerUpdateListener(listener);
        return () => {
          unregisterUpdate();
          unregister();
        };
      },
    );
    const originalResizeObserver = Object.getOwnPropertyDescriptor(
      window,
      "ResizeObserver",
    );
    class FailingResizeObserver {
      constructor() {
        throw constructorError;
      }
    }
    Object.defineProperty(window, "ResizeObserver", {
      configurable: true,
      value: FailingResizeObserver,
    });
    let attachmentError: unknown;
    try {
      attachDomTransientSelectionOverlay(fixture.editor, root);
    } catch (error) {
      attachmentError = error;
    } finally {
      if (originalResizeObserver === undefined) {
        delete (window as Window & { ResizeObserver?: unknown }).ResizeObserver;
      } else {
        Object.defineProperty(window, "ResizeObserver", originalResizeObserver);
      }
    }

    expect(attachmentError).toBe(constructorError);
    expect(unregisterUpdate).toHaveBeenCalledOnce();
    expect(
      document.querySelector(`[${DOM_TRANSIENT_SELECTION_OVERLAY_ATTRIBUTE}]`),
    ).toBeNull();
    expect(
      document.querySelector("[data-soeditor-dom-empty-block-selection-style]"),
    ).toBeNull();
  });
});

function createSelectionFixture(): SelectionFixture {
  const editor = createEditor();
  editors.push(editor);
  let beforeTextKey = "";
  let firstEmptyKey = "";
  let secondEmptyKey = "";
  let afterTextKey = "";
  editor.update(
    () => {
      const before = $createTextNode("A");
      const firstEmpty = $createParagraphNode();
      const secondEmpty = $createParagraphNode();
      const after = $createTextNode("B");
      $getRoot()
        .clear()
        .append(
          $createParagraphNode().append(before),
          firstEmpty,
          secondEmpty,
          $createParagraphNode().append(after),
        );
      beforeTextKey = before.getKey();
      firstEmptyKey = firstEmpty.getKey();
      secondEmptyKey = secondEmpty.getKey();
      afterTextKey = after.getKey();
    },
    { discrete: true },
  );
  return {
    editor,
    beforeTextKey,
    firstEmptyKey,
    secondEmptyKey,
    afterTextKey,
  };
}

function setRange(
  editor: LexicalEditor,
  anchor: {
    readonly key: string;
    readonly offset: number;
    readonly type: "element" | "text";
  },
  focus: {
    readonly key: string;
    readonly offset: number;
    readonly type: "element" | "text";
  },
): void {
  editor.update(
    () => {
      const selection = $createRangeSelection();
      selection.anchor.set(anchor.key, anchor.offset, anchor.type);
      selection.focus.set(focus.key, focus.offset, focus.type);
      $setSelection(selection);
    },
    { discrete: true },
  );
}
