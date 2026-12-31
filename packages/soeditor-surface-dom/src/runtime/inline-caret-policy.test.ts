import { defineExtension } from "@lexical/extension";
import {
  $create,
  $createParagraphNode,
  $createRangeSelection,
  $createTextNode,
  $getNodeByKey,
  $getSelection,
  $getRoot,
  $isElementNode,
  $isRangeSelection,
  $isTextNode,
  $setSelection,
  COMMAND_PRIORITY_HIGH,
  COMPOSITION_START_COMMAND,
  CONTROLLED_TEXT_INSERTION_COMMAND,
  ElementNode,
  KEY_BACKSPACE_COMMAND,
  type EditorConfig,
  type ElementDOMSlot,
  setDOMUnmanaged,
  type NodeKey,
} from "lexical";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createEditor } from "@soeditor/core";
import { resolveInlineCaretActionAtOffset } from "@soeditor/render-kernel";
import { domInlineCaretActionFromPoint } from "./inline-caret-hit.js";
import { registerDomInlineCaretPolicy } from "./inline-caret-runtime.js";
import {
  setDomInlineCaretPartBoundaryTarget,
  setDomInlineCaretOwnerTarget,
  SOEDITOR_INLINE_CARET_CONTENT_ATTRIBUTE,
  SOEDITOR_INLINE_CARET_END_ATTRIBUTE,
  SOEDITOR_INLINE_CARET_INTERIOR_ATTRIBUTE,
  SOEDITOR_INLINE_CARET_PART_ATTRIBUTE,
  SOEDITOR_INLINE_CARET_START_ATTRIBUTE,
  type DomInlineCaretPolicy,
} from "./inline-caret-protocol.js";

function resolveFixtureCaretAction(
  policy: Parameters<typeof resolveInlineCaretActionAtOffset>[0],
  textLength: number,
  localOffset: number,
) {
  return resolveInlineCaretActionAtOffset(policy, textLength, localOffset);
}

const INSTANCE_ID = "test-1";
const POLICY_ID = "fixture/editable";

class TestInlineNode extends ElementNode {
  $config() {
    return this.config("inline-caret-policy-fixture", { extends: ElementNode });
  }

  static getType(): string {
    return "inline-caret-policy-fixture";
  }

  static clone(node: TestInlineNode): TestInlineNode {
    return new TestInlineNode(node.getKey());
  }

  constructor(key: NodeKey | undefined = undefined) {
    super(key);
  }

  createDOM(_editorConfig: EditorConfig): HTMLElement {
    const owner = document.createElement("span");
    setDomInlineCaretOwnerTarget(owner, {
      policyId: POLICY_ID,
      nodeKey: this.getKey(),
      instanceId: INSTANCE_ID,
    });
    owner.append(
      decorationPart("leading", "pre-", "owner-before", "preserve"),
      contentPart(),
      decorationPart("trailing", "post", "preserve", "owner-after"),
    );
    return owner;
  }

  updateDOM(_previous: TestInlineNode): boolean {
    return false;
  }

  getDOMSlot(element: HTMLElement): ElementDOMSlot<HTMLElement> {
    return super.getDOMSlot(element).withElement(contentElement(element));
  }

  isInline(): boolean {
    return true;
  }

  canBeEmpty(): false {
    return false;
  }
}

function $createTestInlineNode(): TestInlineNode {
  return $create(TestInlineNode);
}

const TestExtension = defineExtension({
  name: "fixture/inline-caret-policy",
  nodes: [TestInlineNode],
});

const editablePolicy: DomInlineCaretPolicy = {
  id: POLICY_ID,
  resolveOwnerAccess(_editor, target) {
    return target.instanceId === INSTANCE_ID
      ? { status: "active", content: "editable" }
      : { status: "inactive" };
  },
};

const originalCaretRangeFromPoint = Object.getOwnPropertyDescriptor(
  document,
  "caretRangeFromPoint",
);

afterEach(() => {
  if (originalCaretRangeFromPoint === undefined) {
    Reflect.deleteProperty(document, "caretRangeFromPoint");
  } else {
    Object.defineProperty(
      document,
      "caretRangeFromPoint",
      originalCaretRangeFromPoint,
    );
  }
  document.body.replaceChildren();
});

describe("DOM inline caret policy", () => {
  it("only gives the first and last native caret offsets edge actions", () => {
    expect(
      resolveFixtureCaretAction(
        { start: "owner-before", end: "preserve" },
        4,
        0,
      ),
    ).toBe("owner-before");
    expect(
      resolveFixtureCaretAction(
        { start: "owner-before", end: "preserve" },
        4,
        2,
      ),
    ).toBe("preserve");
    expect(
      resolveFixtureCaretAction(
        { start: "preserve", end: "content-first" },
        2,
        2,
      ),
    ).toBe("content-first");
    expect(
      resolveFixtureCaretAction(
        { start: "content-last", end: "owner-after" },
        1,
        0,
      ),
    ).toBe("content-last");
    expect(
      resolveFixtureCaretAction(
        { start: "content-last", end: "owner-after" },
        1,
        1,
      ),
    ).toBe("owner-after");
  });

  it("rejects invalid lengths and offsets", () => {
    const policy = { start: "owner-before", end: "owner-after" } as const;
    expect(resolveFixtureCaretAction(policy, 0, 0)).toBeNull();
    expect(resolveFixtureCaretAction(policy, -1, 0)).toBeNull();
    expect(resolveFixtureCaretAction(policy, 1.5, 1)).toBeNull();
    expect(resolveFixtureCaretAction(policy, 4, -1)).toBeNull();
    expect(resolveFixtureCaretAction(policy, 4, 5)).toBeNull();
    expect(resolveFixtureCaretAction(policy, 4, 1.5)).toBeNull();
  });

  it("validates policy ids and rejects duplicate registrations per editor", () => {
    const editor = createEditor({ extensions: [TestExtension] });
    try {
      expect(() =>
        registerDomInlineCaretPolicy(editor, {
          id: " ",
          resolveOwnerAccess: () => ({ status: "active", content: "editable" }),
        }),
      ).toThrow(/non-empty trimmed string/);
      expect(() =>
        registerDomInlineCaretPolicy(editor, {
          id: POLICY_ID,
          resolveOwnerAccess: undefined,
        } as unknown as DomInlineCaretPolicy),
      ).toThrow(/resolveOwnerAccess function/);
      expect(() =>
        setDomInlineCaretOwnerTarget(document.createElement("span"), {
          policyId: "",
          nodeKey: "node",
          instanceId: INSTANCE_ID,
        }),
      ).toThrow(/non-empty trimmed string/);

      const unregister = registerDomInlineCaretPolicy(editor, editablePolicy);
      expect(() =>
        registerDomInlineCaretPolicy(editor, editablePolicy),
      ).toThrow(/already registered/);
      unregister();
      unregister();

      const unregisterReplacement = registerDomInlineCaretPolicy(
        editor,
        editablePolicy,
      );
      unregisterReplacement();
    } finally {
      editor.dispose();
    }
  });

  it("routes multiple policies through one editor runtime and releases it with the last lease", async () => {
    const editor = createEditor({ extensions: [TestExtension] });
    const rootElement = document.createElement("div");
    document.body.append(rootElement);
    const registerRootListener = vi.spyOn(editor, "registerRootListener");
    let firstChecks = 0;
    let secondChecks = 0;
    const unregisterFirst = registerDomInlineCaretPolicy(editor, {
      id: POLICY_ID,
      resolveOwnerAccess: () => {
        firstChecks += 1;
        return { status: "active", content: "editable" };
      },
    });
    const unregisterSecond = registerDomInlineCaretPolicy(editor, {
      id: "fixture/second",
      resolveOwnerAccess: () => {
        secondChecks += 1;
        return { status: "active", content: "editable" };
      },
    });
    try {
      expect(registerRootListener).toHaveBeenCalledTimes(1);
      editor.setRootElement(rootElement);
      let fieldKey = "";
      let paragraphKey = "";
      editor.update(
        () => {
          const field = $createTestInlineNode().append($createTextNode("20"));
          fieldKey = field.getKey();
          paragraphKey = $getRoot()
            .clear()
            .append($createParagraphNode().append($createTextNode("A"), field))
            .getFirstChildOrThrow()
            .getKey();
        },
        { discrete: true },
      );

      await clickAtTextOffset(part(rootElement, "leading"), 0);
      expect(firstChecks).toBeGreaterThan(0);
      expect(secondChecks).toBe(0);
      expect(readRangePoint(editor)).toEqual({
        key: paragraphKey,
        offset: 1,
        type: "element",
      });

      const owner = part(rootElement, "leading").parentElement;
      if (owner === null) throw new Error("expected inline owner");
      setDomInlineCaretOwnerTarget(owner, {
        policyId: "fixture/second",
        nodeKey: fieldKey,
        instanceId: INSTANCE_ID,
      });
      const firstChecksBeforeSecondRoute = firstChecks;
      await clickAtTextOffset(part(rootElement, "trailing"), 4);
      expect(firstChecks).toBe(firstChecksBeforeSecondRoute);
      expect(secondChecks).toBeGreaterThan(0);
      expect(readRangePoint(editor)).toEqual({
        key: paragraphKey,
        offset: 2,
        type: "element",
      });

      unregisterFirst();
      const secondChecksAfterFirstCleanup = secondChecks;
      await clickAtTextOffset(part(rootElement, "leading"), 0);
      expect(secondChecks).toBeGreaterThan(secondChecksAfterFirstCleanup);
      expect(readRangePoint(editor)).toEqual({
        key: paragraphKey,
        offset: 1,
        type: "element",
      });

      unregisterSecond();
      unregisterSecond();
      const leading = part(rootElement, "leading");
      mockCaretRangeFromPoint(rawTextNode(leading), 0);
      const down = new MouseEvent("mousedown", {
        bubbles: true,
        cancelable: true,
        button: 0,
        clientX: 10,
        clientY: 10,
      });
      leading.dispatchEvent(down);
      expect(down.defaultPrevented).toBe(false);
    } finally {
      unregisterFirst();
      unregisterSecond();
      registerRootListener.mockRestore();
      editor.dispose();
      rootElement.remove();
    }
  });

  it("rolls back every initialized resource when runtime setup and one unregister fail", () => {
    const editor = createEditor({ extensions: [TestExtension] });
    const rootElement = document.createElement("div");
    document.body.append(rootElement);
    editor.setRootElement(rootElement);
    const setupError = new Error("fixture update registration failed");
    const unregisterError = new Error("fixture root unregister failed");
    const registerRootListener = editor.registerRootListener.bind(editor);
    const unregisterRootRan = vi.fn();
    const rootRemove = vi.spyOn(rootElement, "removeEventListener");
    const documentRemove = vi.spyOn(document, "removeEventListener");
    const windowRemove = vi.spyOn(window, "removeEventListener");
    const rootRegistration = vi
      .spyOn(editor, "registerRootListener")
      .mockImplementation((listener) => {
        const unregister = registerRootListener(listener);
        return () => {
          unregister();
          unregisterRootRan();
          throw unregisterError;
        };
      });
    const updateRegistration = vi
      .spyOn(editor, "registerUpdateListener")
      .mockImplementation(() => {
        throw setupError;
      });

    let registrationError: unknown;
    try {
      registerDomInlineCaretPolicy(editor, editablePolicy);
    } catch (error) {
      registrationError = error;
    }

    expect(registrationError).toBeInstanceOf(AggregateError);
    expect((registrationError as AggregateError).errors).toEqual([
      setupError,
      unregisterError,
    ]);
    expect((registrationError as AggregateError).cause).toBe(setupError);
    expect(unregisterRootRan).toHaveBeenCalledTimes(1);
    expect(rootRemove).toHaveBeenCalledWith(
      "mousedown",
      expect.any(Function),
      true,
    );
    expect(rootRemove).toHaveBeenCalledWith(
      "compositionstart",
      expect.any(Function),
      true,
    );
    expect(documentRemove).toHaveBeenCalledWith(
      "pointerdown",
      expect.any(Function),
      true,
    );
    expect(windowRemove).toHaveBeenCalledWith(
      "selectionchange",
      expect.any(Function),
      true,
    );
    expect(
      document.querySelector(
        "[data-soeditor-dom-inline-owner-selection-style]",
      ),
    ).toBeNull();

    updateRegistration.mockRestore();
    rootRegistration.mockRestore();
    rootRemove.mockRestore();
    documentRemove.mockRestore();
    windowRemove.mockRestore();

    // A failed construction never becomes the editor's discoverable runtime.
    const unregisterReplacement = registerDomInlineCaretPolicy(
      editor,
      editablePolicy,
    );
    unregisterReplacement();
    editor.dispose();
    rootElement.remove();
  });

  it("continues last-policy cleanup after an unregister throws", () => {
    const editor = createEditor({ extensions: [TestExtension] });
    const rootElement = document.createElement("div");
    document.body.append(rootElement);
    editor.setRootElement(rootElement);
    const unregisterError = new Error("fixture update unregister failed");
    const registerUpdateListener = editor.registerUpdateListener.bind(editor);
    const registerRootListener = editor.registerRootListener.bind(editor);
    const unregisterUpdateRan = vi.fn();
    const unregisterRootRan = vi.fn();
    const updateRegistration = vi
      .spyOn(editor, "registerUpdateListener")
      .mockImplementation((listener) => {
        const unregister = registerUpdateListener(listener);
        return () => {
          unregister();
          unregisterUpdateRan();
          throw unregisterError;
        };
      });
    const rootRegistration = vi
      .spyOn(editor, "registerRootListener")
      .mockImplementation((listener) => {
        const unregister = registerRootListener(listener);
        return () => {
          unregister();
          unregisterRootRan();
        };
      });
    const rootRemove = vi.spyOn(rootElement, "removeEventListener");
    const documentRemove = vi.spyOn(document, "removeEventListener");
    const windowRemove = vi.spyOn(window, "removeEventListener");
    const unregisterPolicy = registerDomInlineCaretPolicy(
      editor,
      editablePolicy,
    );

    let cleanupError: unknown;
    try {
      unregisterPolicy();
    } catch (error) {
      cleanupError = error;
    }

    expect(cleanupError).toBeInstanceOf(AggregateError);
    expect((cleanupError as AggregateError).errors).toEqual([unregisterError]);
    expect(unregisterUpdateRan).toHaveBeenCalledTimes(1);
    expect(unregisterRootRan).toHaveBeenCalledTimes(1);
    expect(rootRemove).toHaveBeenCalledWith(
      "keydown",
      expect.any(Function),
      true,
    );
    expect(documentRemove).toHaveBeenCalledWith(
      "visibilitychange",
      expect.any(Function),
      false,
    );
    expect(windowRemove).toHaveBeenCalledWith(
      "resize",
      expect.any(Function),
      false,
    );
    expect(
      document.querySelector(
        "[data-soeditor-dom-inline-owner-selection-style]",
      ),
    ).toBeNull();

    updateRegistration.mockRestore();
    rootRegistration.mockRestore();
    rootRemove.mockRestore();
    documentRemove.mockRestore();
    windowRemove.mockRestore();

    // The failed cleanup already revoked the old WeakMap entry and lease.
    const unregisterReplacement = registerDomInlineCaretPolicy(
      editor,
      editablePolicy,
    );
    unregisterReplacement();
    unregisterPolicy();
    editor.dispose();
    rootElement.remove();
  });

  it("fails closed when a product predicate throws from a native event", () => {
    const editor = createEditor({ extensions: [TestExtension] });
    const rootElement = document.createElement("div");
    document.body.append(rootElement);
    let checks = 0;
    const unregisterPolicy = registerDomInlineCaretPolicy(editor, {
      id: POLICY_ID,
      resolveOwnerAccess: () => {
        checks += 1;
        if (checks >= 2) throw new Error("product predicate failure");
        return { status: "active", content: "editable" };
      },
    });
    try {
      editor.setRootElement(rootElement);
      editor.update(
        () => {
          $getRoot()
            .clear()
            .append(
              $createParagraphNode().append(
                $createTestInlineNode().append($createTextNode("20")),
              ),
            );
        },
        { discrete: true },
      );
      const leading = part(rootElement, "leading");
      mockCaretRangeFromPoint(rawTextNode(leading), 0);
      const down = new MouseEvent("mousedown", {
        bubbles: true,
        cancelable: true,
        button: 0,
        clientX: 10,
        clientY: 10,
      });
      expect(() => leading.dispatchEvent(down)).not.toThrow();
      const click = new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        button: 0,
        clientX: 10,
        clientY: 10,
      });
      expect(() => leading.dispatchEvent(click)).not.toThrow();
    } finally {
      unregisterPolicy();
      editor.dispose();
      rootElement.remove();
    }
  });

  it("fails closed for invalid caret action strings on a part", () => {
    const part = document.createElement("span");
    part.setAttribute(SOEDITOR_INLINE_CARET_PART_ATTRIBUTE, "decoration");
    part.setAttribute(SOEDITOR_INLINE_CARET_START_ATTRIBUTE, "owner-before");
    part.setAttribute(SOEDITOR_INLINE_CARET_END_ATTRIBUTE, "invalid");
    part.textContent = "text";
    expect(domInlineCaretActionFromPoint(part, 10, 10)).toBeNull();
    expect(domInlineCaretActionFromPoint(part, Number.NaN, 10)).toBeNull();
    expect(domInlineCaretActionFromPoint(part, 10, Number.NaN)).toBeNull();
  });

  it("resolves the first and last glyph half windows before caret offsets", () => {
    const part = document.createElement("span");
    part.setAttribute(SOEDITOR_INLINE_CARET_PART_ATTRIBUTE, "prefix");
    part.setAttribute(SOEDITOR_INLINE_CARET_START_ATTRIBUTE, "owner-before");
    part.setAttribute(SOEDITOR_INLINE_CARET_END_ATTRIBUTE, "preserve");
    part.textContent = "text";
    document.body.append(part);
    const rectFor = (offset: number) =>
      ({
        left: offset * 10,
        right: offset * 10 + 10,
        width: 10,
        top: 0,
        bottom: 20,
        height: 20,
        x: offset * 10,
        y: 0,
        toJSON: () => {},
      }) as DOMRect;
    const rangeRects = vi
      .spyOn(Range.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: Range) {
        return rectFor(this.startOffset);
      });
    const partRects = vi
      .spyOn(part, "getBoundingClientRect")
      .mockReturnValue(
        Object.freeze({ ...rectFor(0), right: 45, width: 45 }) as DOMRect,
      );
    try {
      expect(domInlineCaretActionFromPoint(part, 4, 10)).toBe("owner-before");
      expect(domInlineCaretActionFromPoint(part, 36, 10)).toBe("preserve");
      expect(domInlineCaretActionFromPoint(part, 20, 10)).toBe("preserve");
    } finally {
      rangeRects.mockRestore();
      partRects.mockRestore();
      part.remove();
    }
  });

  it("uses complete grapheme geometry and the hit line for DOM edge fallback", () => {
    const part = document.createElement("span");
    part.setAttribute(SOEDITOR_INLINE_CARET_PART_ATTRIBUTE, "prefix");
    part.setAttribute(SOEDITOR_INLINE_CARET_START_ATTRIBUTE, "owner-before");
    part.setAttribute(SOEDITOR_INLINE_CARET_END_ATTRIBUTE, "preserve");
    part.textContent = "😀x";
    document.body.append(part);
    const text = part.firstChild!;
    Object.defineProperty(document, "caretRangeFromPoint", {
      configurable: true,
      value: () => {
        const range = document.createRange();
        range.setStart(text, 1);
        range.collapse(true);
        return range;
      },
    });
    const rangeRects = vi
      .spyOn(Range.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: Range) {
        const start = this.startOffset;
        const end = this.endOffset;
        const left = start * 10;
        const width = this.collapsed ? 0 : Math.max(10, (end - start) * 10);
        return {
          left,
          right: left + width,
          width,
          top: 0,
          bottom: 20,
          height: 20,
          x: left,
          y: 0,
          toJSON: () => {},
        } as DOMRect;
      });
    const partRects = vi.spyOn(part, "getBoundingClientRect").mockReturnValue({
      left: 0,
      right: 30,
      width: 30,
      top: 0,
      bottom: 20,
      height: 20,
      x: 0,
      y: 0,
      toJSON: () => {},
    } as DOMRect);
    try {
      // The first grapheme occupies UTF-16 [0, 2). Its logical first half is
      // [0, 10), not the first surrogate's [0, 5) window.
      expect(domInlineCaretActionFromPoint(part, 6, 10)).toBe("owner-before");
      // X alone must never promote an edge on another visual line.
      expect(domInlineCaretActionFromPoint(part, 6, 30)).toBe("preserve");
    } finally {
      rangeRects.mockRestore();
      partRects.mockRestore();
      part.remove();
    }
  });

  it("keeps unprojectable decoration clicks inert instead of a native caret snap", async () => {
    const editor = createEditor({ extensions: [TestExtension] });
    const rootElement = document.createElement("div");
    document.body.append(rootElement);
    const unregisterPolicy = registerDomInlineCaretPolicy(
      editor,
      editablePolicy,
    );
    try {
      editor.setRootElement(rootElement);
      let beforeKey = "";
      editor.update(
        () => {
          const before = $createTextNode("A");
          beforeKey = before.getKey();
          $getRoot()
            .clear()
            .append(
              $createParagraphNode().append(
                before,
                $createTestInlineNode().append($createTextNode("20")),
              ),
            );
          before.selectEnd();
        },
        { discrete: true },
      );
      const leading = part(rootElement, "leading");
      const down = new MouseEvent("mousedown", {
        bubbles: true,
        cancelable: true,
        button: 0,
        clientX: 10,
        clientY: 10,
      });
      leading.dispatchEvent(down);
      expect(down.defaultPrevented).toBe(true);
      const click = new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        button: 0,
        clientX: 10,
        clientY: 10,
      });
      leading.dispatchEvent(click);
      expect(click.defaultPrevented).toBe(true);
      await Promise.resolve();
      await Promise.resolve();
      expect(readRangePoint(editor)).toEqual({
        key: beforeKey,
        offset: 1,
        type: "text",
      });
    } finally {
      unregisterPolicy();
      editor.dispose();
      rootElement.remove();
    }
  });

  it("restores the frozen selection when a host prevents mousedown on a decoration", async () => {
    const editor = createEditor({ extensions: [TestExtension] });
    const rootElement = document.createElement("div");
    document.body.append(rootElement);
    const unregisterPolicy = registerDomInlineCaretPolicy(
      editor,
      editablePolicy,
    );
    const hostMouseDown = (event: Event): void => event.preventDefault();
    document.addEventListener("mousedown", hostMouseDown, true);
    try {
      editor.setRootElement(rootElement);
      let beforeKey = "";
      editor.update(
        () => {
          const before = $createTextNode("A");
          beforeKey = before.getKey();
          $getRoot()
            .clear()
            .append(
              $createParagraphNode().append(
                before,
                $createTestInlineNode().append($createTextNode("20")),
              ),
            );
          before.selectEnd();
        },
        { discrete: true },
      );
      const leading = part(rootElement, "leading");
      const down = new MouseEvent("mousedown", {
        bubbles: true,
        cancelable: true,
        button: 0,
        clientX: 10,
        clientY: 10,
      });
      leading.dispatchEvent(down);
      expect(down.defaultPrevented).toBe(true);
      const click = new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        button: 0,
        clientX: 10,
        clientY: 10,
      });
      leading.dispatchEvent(click);
      expect(click.defaultPrevented).toBe(true);
      await Promise.resolve();
      await Promise.resolve();
      expect(readRangePoint(editor)).toEqual({
        key: beforeKey,
        offset: 1,
        type: "text",
      });
    } finally {
      document.removeEventListener("mousedown", hostMouseDown, true);
      unregisterPolicy();
      editor.dispose();
      rootElement.remove();
    }
  });

  it("maps decoration and content edges to structural points and leases typing", async () => {
    const editor = createEditor({ extensions: [TestExtension] });
    const rootElement = document.createElement("div");
    document.body.append(rootElement);
    let beforeKey = "";
    let valueKey = "";
    let paragraphKey = "";
    const inserted: string[] = [];
    const unregisterInsertion = editor.registerCommand(
      CONTROLLED_TEXT_INSERTION_COMMAND,
      (text) => {
        if (typeof text !== "string") return false;
        const selection = $getSelection();
        if (!$isRangeSelection(selection)) return false;
        selection.insertText(text);
        inserted.push(text);
        return true;
      },
      COMMAND_PRIORITY_HIGH,
    );
    const backspaces: KeyboardEvent[] = [];
    const unregisterBackspace = editor.registerCommand(
      KEY_BACKSPACE_COMMAND,
      (event) => {
        backspaces.push(event);
        return true;
      },
      COMMAND_PRIORITY_HIGH,
    );
    const unregisterPolicy = registerDomInlineCaretPolicy(
      editor,
      editablePolicy,
    );
    try {
      editor.setRootElement(rootElement);
      editor.update(
        () => {
          const before = $createTextNode("A");
          const field = $createTestInlineNode().append($createTextNode("20"));
          const after = $createTextNode("B");
          beforeKey = before.getKey();
          valueKey = field.getFirstChildOrThrow().getKey();
          paragraphKey = $getRoot()
            .clear()
            .append($createParagraphNode().append(before, field, after))
            .getFirstChildOrThrow()
            .getKey();
          before.selectEnd();
        },
        { discrete: true },
      );

      const leading = part(rootElement, "leading");
      const trailing = part(rootElement, "trailing");
      const content = part(rootElement, "content");

      await clickAtTextOffset(leading, 0);
      expect(readRangePoint(editor)).toEqual({
        key: paragraphKey,
        offset: 1,
        type: "element",
      });

      editor.update(
        () => {
          const before = $getNodeByKey(beforeKey);
          if (!$isTextNode(before)) throw new Error("expected leading text");
          before.selectEnd();
        },
        { discrete: true },
      );
      await clickAtTextOffset(leading, 2);
      expect(readRangePoint(editor)).toEqual({
        key: beforeKey,
        offset: 1,
        type: "text",
      });

      await clickAtTextOffset(trailing, 4);
      expect(readRangePoint(editor)).toEqual({
        key: paragraphKey,
        offset: 2,
        type: "element",
      });

      await clickAtTextOffset(content, 0);
      expect(readRangePoint(editor)).toEqual({
        key: valueKey,
        offset: 0,
        type: "text",
      });

      await clickAtTextOffset(content, 2);
      expect(readRangePoint(editor)).toEqual({
        key: valueKey,
        offset: 2,
        type: "text",
      });

      await clickAtTextOffset(leading, 0);
      const input = dispatchTextInput(rootElement, "X");
      expect(input.defaultPrevented).toBe(true);
      expect(inserted).toEqual(["X"]);
      editor.read(() => {
        const paragraph = $getRoot().getFirstChild();
        if (!$isElementNode(paragraph)) {
          throw new Error("expected paragraph");
        }
        const first = paragraph.getFirstChild();
        if (first === null) throw new Error("expected first child");
        expect(first.getTextContent()).toBe("AX");
        expect(paragraph.getChildAtIndex(2)?.getTextContent()).toBe("B");
      });

      await clickAtTextOffset(leading, 0);
      const keydown = new KeyboardEvent("keydown", {
        key: "Backspace",
        bubbles: true,
        cancelable: true,
      });
      rootElement.dispatchEvent(keydown);
      expect(keydown.defaultPrevented).toBe(true);
      expect(backspaces).toHaveLength(1);
    } finally {
      unregisterPolicy();
      unregisterInsertion();
      unregisterBackspace();
      editor.dispose();
      rootElement.remove();
    }
  });

  it("routes DOM owner and presentation actions through a part-scoped attached-ancestor boundary target", async () => {
    const fixture = createOwnerFixture();
    const leading = part(fixture.rootElement, "leading");
    const trailing = part(fixture.rootElement, "trailing");
    setDomInlineCaretPartBoundaryTarget(leading, {
      nodeKey: fixture.paragraphKey,
    });
    setDomInlineCaretPartBoundaryTarget(trailing, {
      nodeKey: fixture.paragraphKey,
    });
    try {
      await clickAtTextOffset(leading, 0);
      expect(readRangePoint(fixture.editor)).toEqual({
        key: "root",
        offset: 0,
        type: "element",
      });

      await clickAtTextOffset(trailing, 4);
      expect(readRangePoint(fixture.editor)).toEqual({
        key: "root",
        offset: 1,
        type: "element",
      });

      leading.setAttribute(
        SOEDITOR_INLINE_CARET_INTERIOR_ATTRIBUTE,
        "presentation-before",
      );
      leading.setAttribute(
        SOEDITOR_INLINE_CARET_END_ATTRIBUTE,
        "presentation-before",
      );
      const rangeRects = vi
        .spyOn(Range.prototype, "getBoundingClientRect")
        .mockImplementation(function (this: Range) {
          const left = this.startOffset * 10;
          return {
            left,
            right: left + (this.collapsed ? 0 : 10),
            width: this.collapsed ? 0 : 10,
            top: 0,
            bottom: 20,
            height: 20,
            x: left,
            y: 0,
            toJSON: () => {},
          } as DOMRect;
        });
      try {
        await clickAtTextOffset(leading, 2);
        expect(readRangePoint(fixture.editor)).toEqual({
          key: "root",
          offset: 0,
          type: "element",
        });
        expect(
          document.body.querySelector(
            "[data-soeditor-inline-caret-boundary-indicator]",
          ),
        ).not.toBeNull();

        let ownerKey = "";
        fixture.editor.getEditorState().read(() => {
          const paragraph = $getNodeByKey(fixture.paragraphKey);
          if (!$isElementNode(paragraph)) {
            throw new Error("expected attached-ancestor fixture paragraph");
          }
          ownerKey = paragraph.getChildAtIndex(1)?.getKey() ?? "";
        });
        setDomInlineCaretPartBoundaryTarget(leading, { nodeKey: ownerKey });
        const staleInput = dispatchTextInput(fixture.rootElement, "X");
        expect(staleInput.defaultPrevented).toBe(false);
        expect(
          document.body.querySelector(
            "[data-soeditor-inline-caret-boundary-indicator]",
          ),
        ).toBeNull();
      } finally {
        rangeRects.mockRestore();
      }
    } finally {
      disposeOwnerFixture(fixture);
    }
  });

  it("replaces an owner boundary with a presentation caret and arrows into real content", async () => {
    const fixture = createOwnerFixture();
    const leading = part(fixture.rootElement, "leading");
    const trailing = part(fixture.rootElement, "trailing");
    leading.setAttribute(
      SOEDITOR_INLINE_CARET_INTERIOR_ATTRIBUTE,
      "presentation-before",
    );
    leading.setAttribute(SOEDITOR_INLINE_CARET_END_ATTRIBUTE, "content-first");
    trailing.setAttribute(
      SOEDITOR_INLINE_CARET_START_ATTRIBUTE,
      "presentation-after",
    );
    trailing.setAttribute(
      SOEDITOR_INLINE_CARET_INTERIOR_ATTRIBUTE,
      "presentation-after",
    );
    const rangeRects = vi
      .spyOn(Range.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: Range) {
        const container =
          this.startContainer.nodeType === 3
            ? (this.startContainer.parentElement as HTMLElement | null)
            : this.startContainer instanceof HTMLElement
              ? this.startContainer
              : null;
        const partId = container?.getAttribute(
          SOEDITOR_INLINE_CARET_PART_ATTRIBUTE,
        );
        const base = partId === "content" ? 40 : partId === "trailing" ? 60 : 0;
        const left = base + this.startOffset * 10;
        return {
          left,
          right:
            left +
            (this.collapsed
              ? 0
              : Math.max(1, this.endOffset - this.startOffset) * 10),
          width: this.collapsed
            ? 0
            : Math.max(1, this.endOffset - this.startOffset) * 10,
          top: 0,
          bottom: 20,
          height: 20,
          x: left,
          y: 0,
          toJSON: () => {},
        } as DOMRect;
      });
    try {
      await clickAtTextOffset(trailing, 4);
      expect(readRangePoint(fixture.editor)).toEqual({
        key: fixture.paragraphKey,
        offset: 2,
        type: "element",
      });
      await clickAtTextOffset(leading, 2);
      expect(readRangePoint(fixture.editor)).toEqual({
        key: fixture.paragraphKey,
        offset: 1,
        type: "element",
      });
      const indicator = document.body.querySelector<HTMLElement>(
        "[data-soeditor-inline-caret-boundary-indicator]",
      );
      expect(indicator).not.toBeNull();
      expect(indicator?.style.left).toBe("20px");

      const blockedInput = dispatchTextInput(fixture.rootElement, "X");
      expect(blockedInput.defaultPrevented).toBe(true);
      fixture.editor.read(() => {
        expect($getNodeByKey(fixture.valueKey)?.getTextContent()).toBe("20");
        expect($getNodeByKey(fixture.beforeKey)?.getTextContent()).toBe("A");
      });

      const pasteShortcut = new KeyboardEvent("keydown", {
        key: "v",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      });
      fixture.rootElement.dispatchEvent(pasteShortcut);
      expect(pasteShortcut.defaultPrevented).toBe(true);
      const cut = new ClipboardEvent("cut", {
        bubbles: true,
        cancelable: true,
      });
      fixture.rootElement.dispatchEvent(cut);
      expect(cut.defaultPrevented).toBe(true);
      expect(indicator?.isConnected).toBe(true);

      for (const expectedLeft of ["30px"]) {
        const arrow = new KeyboardEvent("keydown", {
          key: "ArrowRight",
          bubbles: true,
          cancelable: true,
        });
        fixture.rootElement.dispatchEvent(arrow);
        expect(arrow.defaultPrevented).toBe(true);
        expect(indicator?.style.left).toBe(expectedLeft);
        expect(readRangePoint(fixture.editor)).toEqual({
          key: fixture.paragraphKey,
          offset: 1,
          type: "element",
        });
      }

      const intoContent = new KeyboardEvent("keydown", {
        key: "ArrowRight",
        bubbles: true,
        cancelable: true,
      });
      fixture.rootElement.dispatchEvent(intoContent);
      expect(intoContent.defaultPrevented).toBe(true);
      expect(readRangePoint(fixture.editor)).toEqual({
        key: fixture.valueKey,
        offset: 0,
        type: "text",
      });
      expect(
        document.body.querySelector(
          "[data-soeditor-inline-caret-boundary-indicator]",
        ),
      ).toBeNull();
    } finally {
      rangeRects.mockRestore();
      disposeOwnerFixture(fixture);
    }
  });

  it("drops a presentation lease when its part identity or text becomes stale", async () => {
    const fixture = createOwnerFixture();
    const leading = part(fixture.rootElement, "leading");
    leading.setAttribute(
      SOEDITOR_INLINE_CARET_INTERIOR_ATTRIBUTE,
      "presentation-before",
    );
    leading.setAttribute(
      SOEDITOR_INLINE_CARET_END_ATTRIBUTE,
      "presentation-before",
    );
    const rangeRects = vi
      .spyOn(Range.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: Range) {
        const left = this.startOffset * 10;
        return {
          left,
          right: left + (this.collapsed ? 0 : 10),
          width: this.collapsed ? 0 : 10,
          top: 0,
          bottom: 20,
          height: 20,
          x: left,
          y: 0,
          toJSON: () => {},
        } as DOMRect;
      });
    try {
      await clickAtTextOffset(leading, 2);
      expect(
        document.body.querySelector(
          "[data-soeditor-inline-caret-boundary-indicator]",
        ),
      ).not.toBeNull();

      leading.setAttribute(SOEDITOR_INLINE_CARET_PART_ATTRIBUTE, "reused");
      const probe = installSelectionProbe();
      document.dispatchEvent(new Event("selectionchange"));
      expect(probe.count()).toBe(1);
      probe.remove();
      const staleInput = dispatchTextInput(fixture.rootElement, "X");
      expect(staleInput.defaultPrevented).toBe(false);
      expect(
        document.body.querySelector(
          "[data-soeditor-inline-caret-boundary-indicator]",
        ),
      ).toBeNull();
    } finally {
      rangeRects.mockRestore();
      disposeOwnerFixture(fixture);
    }
  });

  it("drops a presentation lease when source-free text is replaced at the same length", async () => {
    const fixture = createOwnerFixture();
    const leading = part(fixture.rootElement, "leading");
    leading.setAttribute(
      SOEDITOR_INLINE_CARET_INTERIOR_ATTRIBUTE,
      "presentation-before",
    );
    leading.setAttribute(
      SOEDITOR_INLINE_CARET_END_ATTRIBUTE,
      "presentation-before",
    );
    const rangeRects = vi
      .spyOn(Range.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: Range) {
        const left = this.startOffset * 10;
        return {
          left,
          right: left + (this.collapsed ? 0 : 10),
          width: this.collapsed ? 0 : 10,
          top: 0,
          bottom: 20,
          height: 20,
          x: left,
          y: 0,
          toJSON: () => {},
        } as DOMRect;
      });
    try {
      await clickAtTextOffset(leading, 2);
      expect(
        document.body.querySelector(
          "[data-soeditor-inline-caret-boundary-indicator]",
        ),
      ).not.toBeNull();

      leading.textContent = "next";
      const staleInput = dispatchTextInput(fixture.rootElement, "X");
      expect(staleInput.defaultPrevented).toBe(false);
      expect(
        document.body.querySelector(
          "[data-soeditor-inline-caret-boundary-indicator]",
        ),
      ).toBeNull();
    } finally {
      rangeRects.mockRestore();
      disposeOwnerFixture(fixture);
    }
  });

  it("does not revive a stale presentation click after a host bubble mutation", async () => {
    const fixture = createOwnerFixture();
    const leading = part(fixture.rootElement, "leading");
    const owner = leading.parentElement;
    if (owner === null) throw new Error("expected inline caret fixture owner");
    leading.setAttribute(
      SOEDITOR_INLINE_CARET_INTERIOR_ATTRIBUTE,
      "presentation-before",
    );
    leading.setAttribute(
      SOEDITOR_INLINE_CARET_END_ATTRIBUTE,
      "presentation-before",
    );
    const rangeRects = vi
      .spyOn(Range.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: Range) {
        const left = this.startOffset * 10;
        return {
          left,
          right: left + (this.collapsed ? 0 : 10),
          width: this.collapsed ? 0 : 10,
          top: 0,
          bottom: 20,
          height: 20,
          x: left,
          y: 0,
          toJSON: () => {},
        } as DOMRect;
      });
    try {
      let ownerKey = "";
      fixture.editor.getEditorState().read(() => {
        const paragraph = $getNodeByKey(fixture.paragraphKey);
        if (!$isElementNode(paragraph)) {
          throw new Error("expected inline caret fixture paragraph");
        }
        ownerKey = paragraph.getChildAtIndex(1)?.getKey() ?? "";
      });
      fixture.rootElement.addEventListener(
        "click",
        () => {
          setDomInlineCaretOwnerTarget(owner, {
            policyId: POLICY_ID,
            nodeKey: ownerKey,
            instanceId: "host-replacement-instance",
          });
          fixture.editor.update(
            () => {
              const before = $getNodeByKey(fixture.beforeKey);
              if ($isTextNode(before)) before.selectEnd();
            },
            { discrete: true },
          );
        },
        { once: true },
      );

      await clickAtTextOffset(leading, 2);
      expect(readRangePoint(fixture.editor)).toEqual({
        key: fixture.beforeKey,
        offset: 1,
        type: "text",
      });
      expect(
        document.body.querySelector(
          "[data-soeditor-inline-caret-boundary-indicator]",
        ),
      ).toBeNull();
    } finally {
      rangeRects.mockRestore();
      disposeOwnerFixture(fixture);
    }
  });

  it("drops a presentation lease when the registered owner instance is replaced", async () => {
    const fixture = createOwnerFixture();
    const leading = part(fixture.rootElement, "leading");
    leading.setAttribute(
      SOEDITOR_INLINE_CARET_INTERIOR_ATTRIBUTE,
      "presentation-before",
    );
    leading.setAttribute(
      SOEDITOR_INLINE_CARET_END_ATTRIBUTE,
      "presentation-before",
    );
    const rangeRects = vi
      .spyOn(Range.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: Range) {
        const left = this.startOffset * 10;
        return {
          left,
          right: left + (this.collapsed ? 0 : 10),
          width: this.collapsed ? 0 : 10,
          top: 0,
          bottom: 20,
          height: 20,
          x: left,
          y: 0,
          toJSON: () => {},
        } as DOMRect;
      });
    try {
      await clickAtTextOffset(leading, 2);
      expect(
        document.body.querySelector(
          "[data-soeditor-inline-caret-boundary-indicator]",
        ),
      ).not.toBeNull();

      let ownerKey = "";
      fixture.editor.getEditorState().read(() => {
        const paragraph = $getNodeByKey(fixture.paragraphKey);
        if (!$isElementNode(paragraph)) {
          throw new Error("expected inline caret fixture paragraph");
        }
        ownerKey = paragraph.getChildAtIndex(1)?.getKey() ?? "";
      });
      const owner = leading.parentElement;
      if (owner === null || ownerKey.length === 0) {
        throw new Error("expected inline caret fixture owner");
      }
      setDomInlineCaretOwnerTarget(owner, {
        policyId: POLICY_ID,
        nodeKey: ownerKey,
        instanceId: "replacement-instance",
      });

      const staleInput = dispatchTextInput(fixture.rootElement, "X");
      expect(staleInput.defaultPrevented).toBe(false);
      expect(
        document.body.querySelector(
          "[data-soeditor-inline-caret-boundary-indicator]",
        ),
      ).toBeNull();
    } finally {
      rangeRects.mockRestore();
      disposeOwnerFixture(fixture);
    }
  });

  it("reasserts an owner boundary without swallowing host document click listeners", async () => {
    const fixture = createOwnerFixture();
    const documentClick = vi.fn();
    document.addEventListener("click", documentClick);
    try {
      await clickAtTextOffset(part(fixture.rootElement, "trailing"), 4);
      expect(readRangePoint(fixture.editor)).toEqual({
        key: fixture.paragraphKey,
        offset: 2,
        type: "element",
      });
      expect(documentClick).toHaveBeenCalledTimes(1);
    } finally {
      document.removeEventListener("click", documentClick);
      disposeOwnerFixture(fixture);
    }
  });

  it("ignores gestures while the product predicate rejects the owner", async () => {
    const editor = createEditor({ extensions: [TestExtension] });
    const rootElement = document.createElement("div");
    document.body.append(rootElement);
    const rejectingPolicy: DomInlineCaretPolicy = {
      id: POLICY_ID,
      resolveOwnerAccess: () => ({ status: "inactive" }),
    };
    const unregisterPolicy = registerDomInlineCaretPolicy(
      editor,
      rejectingPolicy,
    );
    try {
      editor.setRootElement(rootElement);
      let beforeKey = "";
      editor.update(
        () => {
          const before = $createTextNode("A");
          beforeKey = before.getKey();
          $getRoot()
            .clear()
            .append(
              $createParagraphNode().append(
                before,
                $createTestInlineNode().append($createTextNode("20")),
              ),
            );
          before.selectEnd();
        },
        { discrete: true },
      );
      const leading = part(rootElement, "leading");
      mockCaretRangeFromPoint(rawTextNode(leading), 0);
      const down = new MouseEvent("mousedown", {
        bubbles: true,
        cancelable: true,
        button: 0,
        clientX: 10,
        clientY: 10,
      });
      leading.dispatchEvent(down);
      expect(down.defaultPrevented).toBe(false);
      const click = new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        button: 0,
        clientX: 10,
        clientY: 10,
      });
      leading.dispatchEvent(click);
      expect(click.defaultPrevented).toBe(false);
      expect(readRangePoint(editor)).toEqual({
        key: beforeKey,
        offset: 1,
        type: "text",
      });
    } finally {
      unregisterPolicy();
      editor.dispose();
      rootElement.remove();
    }
  });

  it("fails closed when a part has no registered owner target", async () => {
    const editor = createEditor({ extensions: [TestExtension] });
    const rootElement = document.createElement("div");
    document.body.append(rootElement);
    const unregisterPolicy = registerDomInlineCaretPolicy(
      editor,
      editablePolicy,
    );
    try {
      editor.setRootElement(rootElement);
      let beforeKey = "";
      editor.update(
        () => {
          const before = $createTextNode("A");
          beforeKey = before.getKey();
          $getRoot()
            .clear()
            .append(
              $createParagraphNode().append(
                before,
                $createTestInlineNode().append($createTextNode("20")),
              ),
            );
          before.selectEnd();
        },
        { discrete: true },
      );
      const leading = part(rootElement, "leading");
      const unregisteredOwner = document.createElement("span");
      unregisteredOwner.append(
        decorationPart("stray", "x-", "owner-before", "preserve"),
      );
      rootElement.append(unregisteredOwner);
      const stray = part(unregisteredOwner, "stray");
      mockCaretRangeFromPoint(rawTextNode(stray), 0);
      const click = new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        button: 0,
        clientX: 10,
        clientY: 10,
      });
      stray.dispatchEvent(click);
      expect(click.defaultPrevented).toBe(false);
      expect(readRangePoint(editor)).toEqual({
        key: beforeKey,
        offset: 1,
        type: "text",
      });
    } finally {
      unregisterPolicy();
      editor.dispose();
      rootElement.remove();
    }
  });

  it("stops responding after dispose", async () => {
    const editor = createEditor({ extensions: [TestExtension] });
    const rootElement = document.createElement("div");
    document.body.append(rootElement);
    let beforeKey = "";
    const unregisterPolicy = registerDomInlineCaretPolicy(
      editor,
      editablePolicy,
    );
    editor.setRootElement(rootElement);
    editor.update(
      () => {
        const before = $createTextNode("A");
        beforeKey = before.getKey();
        $getRoot()
          .clear()
          .append(
            $createParagraphNode().append(
              before,
              $createTestInlineNode().append($createTextNode("20")),
            ),
          );
        before.selectEnd();
      },
      { discrete: true },
    );
    unregisterPolicy();

    const leading = part(rootElement, "leading");
    mockCaretRangeFromPoint(rawTextNode(leading), 0);
    const down = new MouseEvent("mousedown", {
      bubbles: true,
      cancelable: true,
      button: 0,
      clientX: 10,
      clientY: 10,
    });
    leading.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(false);
    const click = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      button: 0,
      clientX: 10,
      clientY: 10,
    });
    leading.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(false);
    expect(readRangePoint(editor)).toEqual({
      key: beforeKey,
      offset: 1,
      type: "text",
    });

    editor.dispose();
    rootElement.remove();
  });

  it("rebinds listeners across root switches", async () => {
    const editor = createEditor({ extensions: [TestExtension] });
    const rootElement = document.createElement("div");
    document.body.append(rootElement);
    const unregisterPolicy = registerDomInlineCaretPolicy(
      editor,
      editablePolicy,
    );
    let paragraphKey = "";
    try {
      editor.setRootElement(rootElement);
      editor.update(
        () => {
          const field = $createTestInlineNode().append($createTextNode("20"));
          paragraphKey = $getRoot()
            .clear()
            .append($createParagraphNode().append($createTextNode("A"), field))
            .getFirstChildOrThrow()
            .getKey();
        },
        { discrete: true },
      );

      await clickAtTextOffset(part(rootElement, "leading"), 0);
      expect(readRangePoint(editor)).toEqual({
        key: paragraphKey,
        offset: 1,
        type: "element",
      });

      const removeEventListener = vi.spyOn(rootElement, "removeEventListener");
      const ownerWindow = rootElement.ownerDocument.defaultView;
      const removeWindowEventListener =
        ownerWindow === null
          ? null
          : vi.spyOn(ownerWindow, "removeEventListener");
      editor.setRootElement(null);
      for (const type of [
        "mousedown",
        "click",
        "dragstart",
        "pointercancel",
        "beforeinput",
        "keydown",
        "compositionstart",
        "compositionend",
        "paste",
        "focusout",
      ]) {
        expect(removeEventListener).toHaveBeenCalledWith(
          type,
          expect.any(Function),
          true,
        );
      }
      expect(removeWindowEventListener).toHaveBeenCalledWith(
        "selectionchange",
        expect.any(Function),
        true,
      );
      removeEventListener.mockRestore();
      removeWindowEventListener?.mockRestore();

      const replacementRoot = document.createElement("div");
      document.body.append(replacementRoot);
      editor.setRootElement(replacementRoot);
      await Promise.resolve();
      await Promise.resolve();

      await clickAtTextOffset(part(replacementRoot, "leading"), 0);
      expect(readRangePoint(editor)).toEqual({
        key: paragraphKey,
        offset: 1,
        type: "element",
      });
    } finally {
      unregisterPolicy();
      editor.dispose();
      rootElement.remove();
    }
  });

  it("consumes the reassert selectionchange storm while the owner-after lease is live", async () => {
    const fixture = createOwnerFixture();
    const inserted: string[] = [];
    const unregisterInsertion = fixture.editor.registerCommand(
      CONTROLLED_TEXT_INSERTION_COMMAND,
      (text) => {
        if (typeof text !== "string") return false;
        const selection = $getSelection();
        if (!$isRangeSelection(selection)) return false;
        selection.insertText(text);
        inserted.push(text);
        return true;
      },
      COMMAND_PRIORITY_HIGH,
    );
    const probe = installSelectionProbe();
    try {
      // Control: an owner-before click runs the same Lexical commit write and
      // the same native reassert writes, but installs no native selection
      // lease, so its whole selectionchange storm reaches the document.
      let baseline = probe.count();
      await clickAtTextOffset(part(fixture.rootElement, "leading"), 0);
      const controlDeliveries = probe.count() - baseline;

      baseline = probe.count();
      await clickAtTextOffset(part(fixture.rootElement, "trailing"), 4);
      const leaseDeliveries = probe.count() - baseline;
      // The Window capture handler consumes the reassert turn's own
      // removeAllRanges/addRange events, so strictly fewer pass through.
      expect(leaseDeliveries).toBeLessThan(controlDeliveries);
      expect(readRangePoint(fixture.editor)).toEqual({
        key: fixture.paragraphKey,
        offset: 2,
        type: "element",
      });

      // Duplicate selectionchange events for the same native range stay
      // shielded while the lease is live.
      const settled = probe.count();
      document.dispatchEvent(new Event("selectionchange"));
      document.dispatchEvent(new Event("selectionchange"));
      expect(probe.count()).toBe(settled);

      // The lease survives its shielding turns and keeps consuming input.
      const input = dispatchTextInput(fixture.rootElement, "X");
      expect(input.defaultPrevented).toBe(true);
      expect(inserted).toEqual(["X"]);
    } finally {
      probe.remove();
      unregisterInsertion();
      disposeOwnerFixture(fixture);
    }
  });

  it("lets selectionchange pass when no native lease is pending", async () => {
    const fixture = createOwnerFixture();
    const probe = installSelectionProbe();
    try {
      await clickAtTextOffset(part(fixture.rootElement, "leading"), 0);
      expect(readRangePoint(fixture.editor)).toEqual({
        key: fixture.paragraphKey,
        offset: 1,
        type: "element",
      });
      const before = probe.count();
      document.dispatchEvent(new Event("selectionchange"));
      expect(probe.count()).toBeGreaterThan(before);
    } finally {
      probe.remove();
      disposeOwnerFixture(fixture);
    }
  });

  it("clears the native lease when the native selection moves off the boundary", async () => {
    const fixture = createOwnerFixture();
    const probe = installSelectionProbe();
    try {
      await clickAtTextOffset(part(fixture.rootElement, "trailing"), 4);
      const settled = probe.count();
      const native = document.getSelection();
      const outside = document.createElement("div");
      document.body.append(outside);
      outside.append("outside");
      const range = document.createRange();
      range.selectNodeContents(outside);
      native?.removeAllRanges();
      native?.addRange(range);
      const moved = probe.count();
      expect(moved).toBeGreaterThan(settled);
      document.dispatchEvent(new Event("selectionchange"));
      expect(probe.count()).toBeGreaterThan(moved);
    } finally {
      probe.remove();
      disposeOwnerFixture(fixture);
    }
  });

  it("clears the native lease when the owner element leaves the root", async () => {
    const fixture = createOwnerFixture();
    const probe = installSelectionProbe();
    try {
      const trailing = part(fixture.rootElement, "trailing");
      await clickAtTextOffset(trailing, 4);
      const settled = probe.count();
      trailing.parentElement?.remove();
      document.dispatchEvent(new Event("selectionchange"));
      const detached = probe.count();
      expect(detached).toBeGreaterThan(settled);
      document.dispatchEvent(new Event("selectionchange"));
      expect(probe.count()).toBeGreaterThan(detached);
    } finally {
      probe.remove();
      disposeOwnerFixture(fixture);
    }
  });

  it("clears the native lease when the lexical boundary check fails", async () => {
    const flip = { editable: true };
    const flippablePolicy: DomInlineCaretPolicy = {
      id: POLICY_ID,
      resolveOwnerAccess: () =>
        flip.editable
          ? { status: "active", content: "editable" }
          : { status: "inactive" },
    };
    const fixture = createOwnerFixture(flippablePolicy);
    const probe = installSelectionProbe();
    try {
      await clickAtTextOffset(part(fixture.rootElement, "trailing"), 4);
      expect(readRangePoint(fixture.editor)).toEqual({
        key: fixture.paragraphKey,
        offset: 2,
        type: "element",
      });
      const settled = probe.count();
      flip.editable = false;
      document.dispatchEvent(new Event("selectionchange"));
      const mismatched = probe.count();
      expect(mismatched).toBeGreaterThan(settled);
      document.dispatchEvent(new Event("selectionchange"));
      expect(probe.count()).toBeGreaterThan(mismatched);
      const input = dispatchTextInput(fixture.rootElement, "X");
      expect(input.defaultPrevented).toBe(false);
    } finally {
      probe.remove();
      disposeOwnerFixture(fixture);
    }
  });

  it("clears the native lease on the next document pointerdown or mousedown", async () => {
    const fixture = createOwnerFixture();
    const probe = installSelectionProbe();
    try {
      await clickAtTextOffset(part(fixture.rootElement, "trailing"), 4);
      const settled = probe.count();
      document.dispatchEvent(new Event("selectionchange"));
      expect(probe.count()).toBe(settled);
      document.dispatchEvent(new Event("pointerdown"));
      document.dispatchEvent(new Event("mousedown"));
      document.dispatchEvent(new Event("selectionchange"));
      expect(probe.count()).toBeGreaterThan(settled);
    } finally {
      probe.remove();
      disposeOwnerFixture(fixture);
    }
  });

  it("ignores caret gestures and text input during composition", async () => {
    const fixture = createOwnerFixture();
    const inserted: string[] = [];
    let acceptInsertion = false;
    const unregisterInsertion = fixture.editor.registerCommand(
      CONTROLLED_TEXT_INSERTION_COMMAND,
      (text) => {
        if (!acceptInsertion || typeof text !== "string") return false;
        const selection = $getSelection();
        if (!$isRangeSelection(selection)) return false;
        selection.insertText(text);
        inserted.push(text);
        return true;
      },
      COMMAND_PRIORITY_HIGH,
    );
    try {
      rawTextNode(part(fixture.rootElement, "content")).dispatchEvent(
        new CompositionEvent("compositionstart", { bubbles: true }),
      );
      expect(fixture.editor.isComposing()).toBe(true);

      const leading = part(fixture.rootElement, "leading");
      const down = new MouseEvent("mousedown", {
        bubbles: true,
        cancelable: true,
        button: 0,
        clientX: 10,
        clientY: 10,
      });
      leading.dispatchEvent(down);
      expect(down.defaultPrevented).toBe(false);
      const click = new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        button: 0,
        clientX: 10,
        clientY: 10,
      });
      leading.dispatchEvent(click);
      expect(click.defaultPrevented).toBe(false);
      expect(readRangePoint(fixture.editor)).toEqual({
        key: fixture.beforeKey,
        offset: 1,
        type: "text",
      });
      const duringComposition = dispatchTextInput(fixture.rootElement, "X");
      expect(duringComposition.defaultPrevented).toBe(false);
      expect(inserted).toEqual([]);

      rawTextNode(part(fixture.rootElement, "content")).dispatchEvent(
        new CompositionEvent("compositionend", { bubbles: true }),
      );
      expect(fixture.editor.isComposing()).toBe(false);

      acceptInsertion = true;
      await clickAtTextOffset(part(fixture.rootElement, "trailing"), 4);
      expect(readRangePoint(fixture.editor)).toEqual({
        key: fixture.paragraphKey,
        offset: 2,
        type: "element",
      });
      const afterComposition = dispatchTextInput(fixture.rootElement, "Y");
      expect(afterComposition.defaultPrevented).toBe(true);
      expect(inserted).toEqual(["Y"]);
    } finally {
      unregisterInsertion();
      disposeOwnerFixture(fixture);
    }
  });

  it("hands an owner-after boundary to Lexical before native composition starts", async () => {
    const fixture = createOwnerFixture();
    try {
      await clickAtTextOffset(part(fixture.rootElement, "trailing"), 4);
      expect(readRangePoint(fixture.editor)).toEqual({
        key: fixture.paragraphKey,
        offset: 2,
        type: "element",
      });

      const start = new CompositionEvent("compositionstart", {
        bubbles: true,
        cancelable: true,
        data: "",
      });
      fixture.rootElement.dispatchEvent(start);

      expect(start.defaultPrevented).toBe(false);
      expect(fixture.editor.isComposing()).toBe(true);
      const composingPoint = readRangePoint(fixture.editor);
      expect(composingPoint.type).toBe("text");
      expect(composingPoint.key).not.toBe(fixture.valueKey);

      fixture.rootElement.dispatchEvent(
        new CompositionEvent("compositionend", {
          bubbles: true,
          cancelable: true,
          data: "中",
        }),
      );
      expect(fixture.editor.isComposing()).toBe(false);
    } finally {
      disposeOwnerFixture(fixture);
    }
  });

  it("materializes a sole-owner trailing composition host through Lexical exactly once", async () => {
    const fixture = createSoleOwnerFixture();
    const nativeSelection = document.getSelection();
    const selectionSync =
      nativeSelection === null
        ? null
        : vi
            .spyOn(nativeSelection, "setBaseAndExtent")
            .mockImplementation(() => {});
    let compositionStarts = 0;
    const unregisterCompositionProbe = fixture.editor.registerCommand(
      COMPOSITION_START_COMMAND,
      () => {
        compositionStarts += 1;
        return false;
      },
      COMMAND_PRIORITY_HIGH,
    );
    try {
      await clickAtTextOffset(part(fixture.rootElement, "trailing"), 4);
      expect(readRangePoint(fixture.editor)).toEqual({
        key: fixture.paragraphKey,
        offset: 1,
        type: "element",
      });

      const start = new CompositionEvent("compositionstart", {
        bubbles: true,
        cancelable: true,
        data: "",
      });
      fixture.rootElement.dispatchEvent(start);

      expect(start.defaultPrevented).toBe(false);
      expect(compositionStarts).toBe(1);
      expect(fixture.editor.isComposing()).toBe(true);
      fixture.editor.read(() => {
        const selection = $getSelection();
        expect($isRangeSelection(selection)).toBe(true);
        if (!$isRangeSelection(selection)) return;
        expect(selection.anchor.type).toBe("text");
        expect(selection.focus.type).toBe("text");
        expect(selection.anchor.key).toBe(selection.focus.key);
        expect(selection.anchor.key).not.toBe(fixture.valueKey);
        expect(
          Math.abs(selection.focus.offset - selection.anchor.offset),
        ).toBeLessThanOrEqual(1);
      });
    } finally {
      selectionSync?.mockRestore();
      unregisterCompositionProbe();
      disposeSoleOwnerFixture(fixture);
    }
  });

  it("keeps readonly owner source protected while leaving surrounding flow editable", async () => {
    const readonlyPolicy: DomInlineCaretPolicy = {
      id: POLICY_ID,
      resolveOwnerAccess: (_editor, target) =>
        target.instanceId === INSTANCE_ID
          ? { status: "active", content: "readonly" }
          : { status: "inactive" },
    };
    const fixture = createOwnerFixture(readonlyPolicy);
    const inserted: string[] = [];
    const unregisterInsertion = fixture.editor.registerCommand(
      CONTROLLED_TEXT_INSERTION_COMMAND,
      (text) => {
        if (typeof text !== "string") return false;
        const selection = $getSelection();
        if (!$isRangeSelection(selection)) return false;
        selection.insertText(text);
        inserted.push(text);
        return true;
      },
      COMMAND_PRIORITY_HIGH,
    );
    try {
      // Readonly applies to the owner's real source, not to its outer sibling
      // boundary in the surrounding paragraph.
      await clickAtTextOffset(part(fixture.rootElement, "trailing"), 4);
      expect(readRangePoint(fixture.editor)).toEqual({
        key: fixture.paragraphKey,
        offset: 2,
        type: "element",
      });
      const outerInput = dispatchTextInput(fixture.rootElement, "X");
      expect(outerInput.defaultPrevented).toBe(true);
      expect(inserted).toEqual(["X"]);
      fixture.editor.read(() => {
        expect($getNodeByKey(fixture.valueKey)?.getTextContent()).toBe("20");
        expect($getNodeByKey(fixture.paragraphKey)?.getTextContent()).toBe(
          "A20XB",
        );
      });

      fixture.editor.update(
        () => {
          const value = $getNodeByKey(fixture.valueKey);
          if (!$isTextNode(value))
            throw new Error("expected readonly value text");
          value.selectEnd();
        },
        { discrete: true },
      );
      const innerInput = dispatchTextInput(fixture.rootElement, "Y");
      expect(innerInput.defaultPrevented).toBe(true);
      expect(inserted).toEqual(["X"]);
      fixture.editor.read(() => {
        expect($getNodeByKey(fixture.valueKey)?.getTextContent()).toBe("20");
      });

      const compositionStart = new CompositionEvent("compositionstart", {
        bubbles: true,
        cancelable: true,
        data: "",
      });
      fixture.rootElement.dispatchEvent(compositionStart);
      expect(compositionStart.defaultPrevented).toBe(true);
      expect(fixture.editor.isComposing()).toBe(false);
    } finally {
      unregisterInsertion();
      disposeOwnerFixture(fixture);
    }
  });

  it("drops an installed gesture when the press turns into a drag", async () => {
    const fixture = createOwnerFixture();
    try {
      const leading = part(fixture.rootElement, "leading");
      mockCaretRangeFromPoint(rawTextNode(leading), 0);
      const down = new MouseEvent("mousedown", {
        bubbles: true,
        cancelable: true,
        button: 0,
        clientX: 10,
        clientY: 10,
      });
      leading.dispatchEvent(down);
      expect(down.defaultPrevented).toBe(true);
      dispatchDragStart(leading);
      const click = new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        button: 0,
        clientX: 10,
        clientY: 10,
      });
      leading.dispatchEvent(click);
      expect(click.defaultPrevented).toBe(false);
      expect(readRangePoint(fixture.editor)).toEqual({
        key: fixture.beforeKey,
        offset: 1,
        type: "text",
      });
    } finally {
      disposeOwnerFixture(fixture);
    }
  });

  it("drops a host-prevented inert click fallback when the press becomes a drag", async () => {
    const hostMouseDown = (event: Event): void => event.preventDefault();
    document.addEventListener("mousedown", hostMouseDown, true);
    const fixture = createOwnerFixture();
    try {
      fixture.editor.update(
        () => {
          const value = $getNodeByKey(fixture.valueKey);
          if (!$isTextNode(value)) throw new Error("expected value text");
          value.selectEnd();
        },
        { discrete: true },
      );
      const leading = part(fixture.rootElement, "leading");
      mockCaretRangeFromPoint(rawTextNode(leading), 0);
      const down = new MouseEvent("mousedown", {
        bubbles: true,
        cancelable: true,
        button: 0,
        clientX: 10,
        clientY: 10,
      });
      leading.dispatchEvent(down);
      expect(down.defaultPrevented).toBe(true);
      dispatchDragStart(leading);
      const click = new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        button: 0,
        clientX: 10,
        clientY: 10,
      });
      leading.dispatchEvent(click);
      // The dragstart already dropped the host-prevented inert fallback, so
      // the click of a press that dragged must not restore any selection.
      expect(click.defaultPrevented).toBe(false);
      expect(readRangePoint(fixture.editor)).toEqual({
        key: fixture.valueKey,
        offset: 2,
        type: "text",
      });
    } finally {
      document.removeEventListener("mousedown", hostMouseDown, true);
      disposeOwnerFixture(fixture);
    }
  });

  it("replaces a stale boundary lease through the legacy mouse-only channel", async () => {
    const fixture = createOwnerFixture();
    try {
      await clickAtTextOffset(part(fixture.rootElement, "trailing"), 4);
      expect(readRangePoint(fixture.editor)).toEqual({
        key: fixture.paragraphKey,
        offset: 2,
        type: "element",
      });

      const content = part(fixture.rootElement, "content");
      mockCaretRangeFromPoint(rawTextNode(content), 0);
      const down = new MouseEvent("mousedown", {
        bubbles: true,
        cancelable: true,
        button: 0,
        clientX: 10,
        clientY: 10,
      });
      content.dispatchEvent(down);
      expect(down.defaultPrevented).toBe(true);
      const click = new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        button: 0,
        clientX: 10,
        clientY: 10,
      });
      content.dispatchEvent(click);
      expect(click.defaultPrevented).toBe(true);
      expect(readRangePoint(fixture.editor)).toEqual({
        key: fixture.valueKey,
        offset: 0,
        type: "text",
      });

      // The stale owner-after lease must not redirect input back to the old
      // structural boundary: text at the fresh content-first selection never
      // lands in the trailing neighbor.
      dispatchTextInput(fixture.rootElement, "X");
      fixture.editor.read(() => {
        expect($getNodeByKey(fixture.afterKey)?.getTextContent()).toBe("B");
      });
    } finally {
      disposeOwnerFixture(fixture);
    }
  });

  it("clears the boundary lease on Escape and keeps later gestures working", async () => {
    const fixture = createOwnerFixture();
    const inserted: string[] = [];
    const unregisterInsertion = fixture.editor.registerCommand(
      CONTROLLED_TEXT_INSERTION_COMMAND,
      (text) => {
        if (typeof text !== "string") return false;
        const selection = $getSelection();
        if (!$isRangeSelection(selection)) return false;
        selection.insertText(text);
        inserted.push(text);
        return true;
      },
      COMMAND_PRIORITY_HIGH,
    );
    try {
      await clickAtTextOffset(part(fixture.rootElement, "trailing"), 4);
      const consumed = dispatchTextInput(fixture.rootElement, "X");
      expect(consumed.defaultPrevented).toBe(true);
      expect(inserted).toEqual(["X"]);

      await clickAtTextOffset(part(fixture.rootElement, "trailing"), 4);
      fixture.rootElement.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        }),
      );

      // With the lease released the input stays at the freshly selected
      // content point instead of being redirected to the old boundary.
      fixture.editor.update(
        () => {
          const value = $getNodeByKey(fixture.valueKey);
          if (!$isTextNode(value)) throw new Error("expected value text");
          value.selectStart();
        },
        { discrete: true },
      );
      dispatchTextInput(fixture.rootElement, "Y");
      fixture.editor.read(() => {
        expect($getNodeByKey(fixture.afterKey)?.getTextContent()).toBe("XB");
      });

      await clickAtTextOffset(part(fixture.rootElement, "leading"), 0);
      expect(readRangePoint(fixture.editor)).toEqual({
        key: fixture.paragraphKey,
        offset: 1,
        type: "element",
      });
    } finally {
      unregisterInsertion();
      disposeOwnerFixture(fixture);
    }
  });

  it("maps blank presses in a sole-owner block to the owner boundary points", async () => {
    const fixture = createSoleOwnerFixture();
    const ownerElement = fixture.editor.getElementByKey(fixture.fieldKey)!;
    const ownerRects = vi
      .spyOn(ownerElement, "getBoundingClientRect")
      .mockReturnValue(rectOf(100, 160) as DOMRect);
    mockOwnerTextGeometry(ownerElement, 100, 160);
    try {
      const paragraphElement = fixture.editor.getElementByKey(
        fixture.paragraphKey,
      )!;
      const dispatchBlank = (type: "mousedown" | "click", clientX: number) =>
        paragraphElement.dispatchEvent(
          new MouseEvent(type, {
            bubbles: true,
            cancelable: true,
            button: 0,
            clientX,
            clientY: 10,
          }),
        );

      // The blank remainder right of the sole owner commits owner-after.
      dispatchBlank("mousedown", 200);
      dispatchBlank("click", 200);
      await flushMicrotasks();
      expect(readRangePoint(fixture.editor)).toEqual({
        key: fixture.paragraphKey,
        offset: 1,
        type: "element",
      });

      // The blank area before the sole owner commits owner-before.
      selectValueStart(fixture);
      dispatchBlank("mousedown", 60);
      dispatchBlank("click", 60);
      await flushMicrotasks();
      expect(readRangePoint(fixture.editor)).toEqual({
        key: fixture.paragraphKey,
        offset: 0,
        type: "element",
      });

      // A press inside the owner's horizontal bounds is not a boundary hit.
      selectValueStart(fixture);
      const insideDown = new MouseEvent("mousedown", {
        bubbles: true,
        cancelable: true,
        button: 0,
        clientX: 130,
        clientY: 10,
      });
      paragraphElement.dispatchEvent(insideDown);
      expect(insideDown.defaultPrevented).toBe(false);
      expect(readRangePoint(fixture.editor)).toEqual({
        key: fixture.valueKey,
        offset: 0,
        type: "text",
      });
    } finally {
      ownerRects.mockRestore();
      disposeSoleOwnerFixture(fixture);
    }
  });

  it("maps registered-owner internal gaps by physical side in LTR and RTL", async () => {
    const fixture = createOwnerFixture();
    const ownerElement = part(fixture.rootElement, "leading").parentElement!;
    const gap = document.createElement("span");
    gap.setAttribute("data-owner-internal-gap", "");
    // Product-owned chrome is unmanaged DOM, so Lexical keeps it in place.
    setDOMUnmanaged(gap);
    ownerElement.insertBefore(gap, contentElement(ownerElement));
    const ownerRects = vi
      .spyOn(ownerElement, "getBoundingClientRect")
      .mockReturnValue(rectOf(100, 160) as DOMRect);
    const dispatchGap = async (clientX: number): Promise<void> => {
      const down = new MouseEvent("mousedown", {
        bubbles: true,
        cancelable: true,
        button: 0,
        clientX,
        clientY: 10,
      });
      gap.dispatchEvent(down);
      expect(down.defaultPrevented).toBe(true);
      const click = new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        button: 0,
        clientX,
        clientY: 10,
      });
      gap.dispatchEvent(click);
      expect(click.defaultPrevented).toBe(true);
      await flushMicrotasks();
    };
    const selectValue = (): void => {
      fixture.editor.update(
        () => {
          const value = $getNodeByKey(fixture.valueKey);
          if (!$isTextNode(value)) throw new Error("expected value text");
          value.selectStart();
        },
        { discrete: true },
      );
    };
    try {
      await dispatchGap(110);
      expect(readRangePoint(fixture.editor)).toEqual({
        key: fixture.paragraphKey,
        offset: 1,
        type: "element",
      });

      selectValue();
      await dispatchGap(150);
      expect(readRangePoint(fixture.editor)).toEqual({
        key: fixture.paragraphKey,
        offset: 2,
        type: "element",
      });

      ownerElement.style.direction = "rtl";
      selectValue();
      await dispatchGap(110);
      expect(readRangePoint(fixture.editor)).toEqual({
        key: fixture.paragraphKey,
        offset: 2,
        type: "element",
      });

      selectValue();
      await dispatchGap(150);
      expect(readRangePoint(fixture.editor)).toEqual({
        key: fixture.paragraphKey,
        offset: 1,
        type: "element",
      });
    } finally {
      ownerRects.mockRestore();
      disposeOwnerFixture(fixture);
    }
  });

  it("fails closed for blank presses in mixed blocks or rejected owners", async () => {
    const mixed = createOwnerFixture();
    try {
      const ownerElement = part(mixed.rootElement, "leading").parentElement!;
      const ownerRects = vi
        .spyOn(ownerElement, "getBoundingClientRect")
        .mockReturnValue(rectOf(100, 160) as DOMRect);
      const paragraphElement = mixed.editor.getElementByKey(
        mixed.paragraphKey,
      )!;
      try {
        const down = new MouseEvent("mousedown", {
          bubbles: true,
          cancelable: true,
          button: 0,
          clientX: 200,
          clientY: 10,
        });
        paragraphElement.dispatchEvent(down);
        expect(down.defaultPrevented).toBe(false);
        paragraphElement.dispatchEvent(
          new MouseEvent("click", {
            bubbles: true,
            cancelable: true,
            button: 0,
            clientX: 200,
            clientY: 10,
          }),
        );
        await flushMicrotasks();
        expect(readRangePoint(mixed.editor)).toEqual({
          key: mixed.beforeKey,
          offset: 1,
          type: "text",
        });
      } finally {
        ownerRects.mockRestore();
      }
    } finally {
      disposeOwnerFixture(mixed);
    }

    const rejected = createSoleOwnerFixture({
      id: POLICY_ID,
      resolveOwnerAccess: () => ({ status: "inactive" }),
    });
    try {
      const ownerElement = rejected.editor.getElementByKey(rejected.fieldKey)!;
      const ownerRects = vi
        .spyOn(ownerElement, "getBoundingClientRect")
        .mockReturnValue(rectOf(100, 160) as DOMRect);
      try {
        const paragraphElement = rejected.editor.getElementByKey(
          rejected.paragraphKey,
        )!;
        const down = new MouseEvent("mousedown", {
          bubbles: true,
          cancelable: true,
          button: 0,
          clientX: 200,
          clientY: 10,
        });
        paragraphElement.dispatchEvent(down);
        expect(down.defaultPrevented).toBe(false);
      } finally {
        ownerRects.mockRestore();
      }
    } finally {
      disposeSoleOwnerFixture(rejected);
    }
  });

  it("shows a paint-only boundary caret indicator until the selection leaves the point", async () => {
    const fixture = createSoleOwnerFixture();
    const ownerElement = fixture.editor.getElementByKey(fixture.fieldKey)!;
    const ownerRects = vi
      .spyOn(ownerElement, "getBoundingClientRect")
      .mockReturnValue(rectOf(100, 160) as DOMRect);
    mockOwnerTextGeometry(ownerElement, 100, 160);
    const indicatorSelector = "[data-soeditor-inline-caret-boundary-indicator]";
    try {
      const paragraphElement = fixture.editor.getElementByKey(
        fixture.paragraphKey,
      )!;
      paragraphElement.dispatchEvent(
        new MouseEvent("mousedown", {
          bubbles: true,
          cancelable: true,
          button: 0,
          clientX: 200,
          clientY: 10,
        }),
      );
      paragraphElement.dispatchEvent(
        new MouseEvent("click", {
          bubbles: true,
          cancelable: true,
          button: 0,
          clientX: 200,
          clientY: 10,
        }),
      );
      await flushMicrotasks();
      expect(readRangePoint(fixture.editor)).toEqual({
        key: fixture.paragraphKey,
        offset: 1,
        type: "element",
      });
      // The document-click reassert leaves the native selection at the same
      // structural point, so the engine-owned caret stays authoritative and no
      // Core-owned indicator is painted yet.
      expect(document.body.querySelector(indicatorSelector)).toBeNull();

      // Model the resting engine snap: the leases die with the next press and
      // the engine keeps its native caret inside the owner's editable interior
      // while the authoritative Lexical point rests on the boundary. happy-dom
      // re-syncs a real selection from Lexical, so the divergent native state
      // is modeled through the selection API itself.
      document.dispatchEvent(new Event("pointerdown"));
      const snappedText = rawTextNode(contentElement(ownerElement));
      const snappedRange = document.createRange();
      snappedRange.setStart(snappedText, 1);
      snappedRange.collapse(true);
      const snappedInsideOwner = {
        isCollapsed: true,
        rangeCount: 1,
        anchorNode: snappedText,
        anchorOffset: 1,
        focusNode: snappedText,
        focusOffset: 1,
        removeAllRanges: () => {},
        addRange: () => {},
        setBaseAndExtent: () => {},
        getRangeAt: () => snappedRange,
      } as unknown as Selection;
      const selectionSpy = vi
        .spyOn(document, "getSelection")
        .mockReturnValue(snappedInsideOwner);
      selectValueStart(fixture);
      fixture.editor.update(
        () => {
          const selection = $createRangeSelection();
          selection.anchor.set(fixture.paragraphKey, 1, "element");
          selection.focus.set(fixture.paragraphKey, 1, "element");
          $setSelection(selection);
        },
        { discrete: true },
      );
      await flushMicrotasks();

      const indicator =
        document.body.querySelector<HTMLElement>(indicatorSelector);
      expect(indicator).not.toBeNull();
      expect(indicator?.getAttribute("aria-hidden")).toBe("true");
      expect(fixture.rootElement.contains(indicator!)).toBe(false);
      selectionSpy.mockRestore();

      fixture.editor.update(
        () => {
          const value = $getNodeByKey(fixture.valueKey);
          if (!$isTextNode(value)) throw new Error("expected value text");
          value.selectStart();
        },
        { discrete: true },
      );
      await flushMicrotasks();
      expect(document.body.querySelector(indicatorSelector)).toBeNull();
    } finally {
      ownerRects.mockRestore();
      disposeSoleOwnerFixture(fixture);
    }
    // Runtime disposal removes any indicator that outlived the last update.
    expect(document.body.querySelector(indicatorSelector)).toBeNull();
  });
});

async function clickAtTextOffset(
  part: HTMLElement,
  offset: number,
): Promise<void> {
  mockCaretRangeFromPoint(rawTextNode(part), offset);
  const down = new MouseEvent("mousedown", {
    bubbles: true,
    cancelable: true,
    button: 0,
    clientX: 10,
    clientY: 10,
  });
  part.dispatchEvent(down);
  expect(down.defaultPrevented).toBe(true);
  const click = new MouseEvent("click", {
    bubbles: true,
    cancelable: true,
    button: 0,
    clientX: 10,
    clientY: 10,
  });
  part.dispatchEvent(click);
  expect(click.defaultPrevented).toBe(true);
  await Promise.resolve();
  await Promise.resolve();
}

interface OwnerFixture {
  readonly editor: ReturnType<typeof createEditor>;
  readonly rootElement: HTMLElement;
  readonly unregisterPolicy: () => void;
  readonly beforeKey: string;
  readonly valueKey: string;
  readonly afterKey: string;
  readonly paragraphKey: string;
}

function createOwnerFixture(
  policy: DomInlineCaretPolicy = editablePolicy,
): OwnerFixture {
  const editor = createEditor({ extensions: [TestExtension] });
  const rootElement = document.createElement("div");
  document.body.append(rootElement);
  const unregisterPolicy = registerDomInlineCaretPolicy(editor, policy);
  let beforeKey = "";
  let valueKey = "";
  let afterKey = "";
  let paragraphKey = "";
  editor.setRootElement(rootElement);
  editor.update(
    () => {
      const before = $createTextNode("A");
      const field = $createTestInlineNode().append($createTextNode("20"));
      const after = $createTextNode("B");
      beforeKey = before.getKey();
      valueKey = field.getFirstChildOrThrow().getKey();
      afterKey = after.getKey();
      paragraphKey = $getRoot()
        .clear()
        .append($createParagraphNode().append(before, field, after))
        .getFirstChildOrThrow()
        .getKey();
      before.selectEnd();
    },
    { discrete: true },
  );
  return {
    editor,
    rootElement,
    unregisterPolicy,
    beforeKey,
    valueKey,
    afterKey,
    paragraphKey,
  };
}

function disposeOwnerFixture(fixture: OwnerFixture): void {
  fixture.unregisterPolicy();
  fixture.editor.dispose();
  fixture.rootElement.remove();
}

interface SoleOwnerFixture {
  readonly editor: ReturnType<typeof createEditor>;
  readonly rootElement: HTMLElement;
  readonly unregisterPolicy: () => void;
  readonly paragraphKey: string;
  readonly fieldKey: string;
  readonly valueKey: string;
}

function createSoleOwnerFixture(
  policy: DomInlineCaretPolicy = editablePolicy,
): SoleOwnerFixture {
  const editor = createEditor({ extensions: [TestExtension] });
  const rootElement = document.createElement("div");
  document.body.append(rootElement);
  const unregisterPolicy = registerDomInlineCaretPolicy(editor, policy);
  let paragraphKey = "";
  let fieldKey = "";
  let valueKey = "";
  editor.setRootElement(rootElement);
  editor.update(
    () => {
      const field = $createTestInlineNode().append($createTextNode("20"));
      fieldKey = field.getKey();
      valueKey = field.getFirstChildOrThrow().getKey();
      paragraphKey = $getRoot()
        .clear()
        .append($createParagraphNode().append(field))
        .getFirstChildOrThrow()
        .getKey();
    },
    { discrete: true },
  );
  return {
    editor,
    rootElement,
    unregisterPolicy,
    paragraphKey,
    fieldKey,
    valueKey,
  };
}

function disposeSoleOwnerFixture(fixture: SoleOwnerFixture): void {
  fixture.unregisterPolicy();
  fixture.editor.dispose();
  fixture.rootElement.remove();
}

function selectValueStart(fixture: SoleOwnerFixture): void {
  fixture.editor.update(
    () => {
      const value = $getNodeByKey(fixture.valueKey);
      if (!$isTextNode(value)) throw new Error("expected value text");
      value.selectStart();
    },
    { discrete: true },
  );
}

function rectOf(left: number, right: number): DOMRect {
  return {
    left,
    right,
    width: right - left,
    top: 0,
    bottom: 20,
    height: 20,
    x: left,
    y: 0,
    toJSON: () => {},
  } as DOMRect;
}

function mockOwnerTextGeometry(
  owner: HTMLElement,
  left: number,
  right: number,
): void {
  const offsets = new Map<Node, number>();
  const walker = document.createTreeWalker(owner, NodeFilter.SHOW_TEXT);
  let length = 0;
  let node = walker.nextNode();
  while (node !== null) {
    offsets.set(node, length);
    length += node.textContent?.length ?? 0;
    node = walker.nextNode();
  }
  const x = (node: Node, offset: number, end: boolean) => {
    const start = offsets.get(node);
    return start === undefined
      ? end
        ? right
        : left
      : left + ((start + offset) * (right - left)) / length;
  };
  vi.spyOn(Range.prototype, "getBoundingClientRect").mockImplementation(
    function (this: Range) {
      return rectOf(
        x(this.startContainer, this.startOffset, false),
        x(this.endContainer, this.endOffset, true),
      );
    },
  );
  vi.spyOn(Range.prototype, "getClientRects").mockImplementation(function (
    this: Range,
  ) {
    return [this.getBoundingClientRect()] as unknown as DOMRectList;
  });
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

function installSelectionProbe(): { count(): number; remove(): void } {
  let deliveries = 0;
  const listener = (): void => {
    deliveries += 1;
  };
  document.addEventListener("selectionchange", listener);
  return {
    count: () => deliveries,
    remove: () => {
      document.removeEventListener("selectionchange", listener);
    },
  };
}

function dispatchDragStart(target: HTMLElement): void {
  // happy-dom has no DragEvent; Lexical's own dragstart command handler only
  // survives a `dataTransfer` that is either null or carries `types`.
  const event = new Event("dragstart", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", { value: null });
  target.dispatchEvent(event);
}

function mockCaretRangeFromPoint(node: Node, offset: number): void {
  Object.defineProperty(document, "caretRangeFromPoint", {
    configurable: true,
    value: () => {
      const range = document.createRange();
      range.setStart(node, offset);
      range.collapse(true);
      return range;
    },
  });
}

function rawTextNode(part: HTMLElement): Text {
  let node: Node | null = part.firstChild;
  if (node !== null && node.nodeType === 1) {
    node = node.firstChild;
  }
  if (node === null || node.nodeType !== 3) {
    throw new Error("expected part text node");
  }
  return node as Text;
}

function dispatchTextInput(root: HTMLElement, data: string): InputEvent {
  const event = new InputEvent("beforeinput", {
    bubbles: true,
    cancelable: true,
    data,
    inputType: "insertText",
  });
  root.dispatchEvent(event);
  return event;
}

function part(root: HTMLElement, kind: string): HTMLElement {
  const element = root.querySelector<HTMLElement>(
    `[${SOEDITOR_INLINE_CARET_PART_ATTRIBUTE}="${kind}"]`,
  );
  if (element === null) throw new Error(`expected ${kind} part`);
  return element;
}

function contentElement(owner: HTMLElement): HTMLElement {
  return part(owner, "content");
}

function decorationPart(
  kind: string,
  text: string,
  start: string,
  end: string,
  interior?: string,
): HTMLElement {
  const partElement = document.createElement("span");
  partElement.setAttribute(SOEDITOR_INLINE_CARET_PART_ATTRIBUTE, kind);
  partElement.setAttribute(SOEDITOR_INLINE_CARET_START_ATTRIBUTE, start);
  if (interior !== undefined) {
    partElement.setAttribute(
      SOEDITOR_INLINE_CARET_INTERIOR_ATTRIBUTE,
      interior,
    );
  }
  partElement.setAttribute(SOEDITOR_INLINE_CARET_END_ATTRIBUTE, end);
  partElement.contentEditable = "false";
  partElement.textContent = text;
  return partElement;
}

function contentPart(): HTMLElement {
  const content = document.createElement("span");
  content.setAttribute(SOEDITOR_INLINE_CARET_PART_ATTRIBUTE, "content");
  content.setAttribute(SOEDITOR_INLINE_CARET_START_ATTRIBUTE, "content-first");
  content.setAttribute(SOEDITOR_INLINE_CARET_END_ATTRIBUTE, "content-last");
  content.setAttribute(SOEDITOR_INLINE_CARET_CONTENT_ATTRIBUTE, "");
  return content;
}

function readRangePoint(editor: ReturnType<typeof createEditor>): Readonly<{
  key: string;
  offset: number;
  type: string;
}> {
  return editor.read(() => {
    const selection = $getSelection();
    if (!$isRangeSelection(selection) || !selection.isCollapsed()) {
      throw new Error("expected collapsed range selection");
    }
    return {
      key: selection.anchor.key,
      offset: selection.anchor.offset,
      type: selection.anchor.type,
    };
  });
}
