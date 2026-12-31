import { afterEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { defineExtension } from "@lexical/extension";
import {
  $applyNodeReplacement,
  $createParagraphNode,
  $createRangeSelection,
  $createTextNode,
  $getSelection,
  $getRoot,
  $isRangeSelection,
  $isTextNode,
  $setSelection,
  DecoratorNode,
  ElementNode,
  HISTORY_PUSH_TAG,
  REDO_COMMAND,
  SKIP_DOM_SELECTION_TAG,
  UNDO_COMMAND,
  type EditorConfig,
  type ElementDOMSlot,
  type LexicalEditor,
  type NodeKey,
} from "lexical";

import { createEditor, getSurfaceCompositionSource } from "@soeditor/core";
import { attachDomSurface, type DomSurface } from "../index.js";
import {
  DOM_EMPTY_BLOCK_SELECTION_MARKER_ATTRIBUTE,
  DOM_TRANSIENT_SELECTION_OVERLAY_ATTRIBUTE,
} from "./transient-selection-overlay.js";

interface NativeInputRecord {
  readonly type: "beforeinput" | "input";
  readonly inputType: string;
  readonly data: string | null;
  readonly isComposing: boolean;
  readonly isTrusted: boolean;
  readonly defaultPrevented: boolean;
}

const cleanups: Array<() => void> = [];
const caretDebugGlobal = globalThis as typeof globalThis & {
  __SOEDITOR_CARET_DEBUG__?: boolean;
};

class InlineAtomicFixtureNode extends DecoratorNode<null> {
  $config() {
    return this.config("inline-atomic-fixture", { extends: DecoratorNode });
  }

  static getType(): string {
    return "inline-atomic-fixture";
  }

  static clone(node: InlineAtomicFixtureNode): InlineAtomicFixtureNode {
    return new InlineAtomicFixtureNode(node.getKey());
  }

  constructor(key: NodeKey | undefined = undefined) {
    super(key);
  }

  createDOM(_config: EditorConfig): HTMLElement {
    const element = document.createElement("span");
    element.contentEditable = "false";
    element.setAttribute("role", "button");
    element.tabIndex = 0;
    const prefix = document.createElement("span");
    prefix.contentEditable = "false";
    prefix.textContent = "field:[";
    const content = document.createElement("span");
    content.textContent = "atomic";
    const suffix = document.createElement("span");
    suffix.contentEditable = "false";
    suffix.textContent = "]";
    element.append(prefix, content, suffix);
    element.style.cssText =
      "display:inline;width:auto;height:24px;user-select:text;cursor:pointer;";
    return element;
  }

  updateDOM(_previous: InlineAtomicFixtureNode): boolean {
    return false;
  }

  decorate(): null {
    return null;
  }

  isInline(): boolean {
    return true;
  }
}

class ShadowRootFixtureNode extends ElementNode {
  $config() {
    return this.config("shadow-root-fixture", { extends: ElementNode });
  }

  static getType(): string {
    return "shadow-root-fixture";
  }

  static clone(node: ShadowRootFixtureNode): ShadowRootFixtureNode {
    return new ShadowRootFixtureNode(node.getKey());
  }

  constructor(key: NodeKey | undefined = undefined) {
    super(key);
  }

  createDOM(_config: EditorConfig): HTMLElement {
    const element = document.createElement("section");
    element.style.cssText =
      "position:relative;box-sizing:border-box;width:816px;min-height:1056px;" +
      "margin-inline:auto;padding:96px 112px;";
    const content = document.createElement("div");
    content.setAttribute("data-shadow-root-content", "");
    content.style.cssText =
      "display:flex;flex-direction:column;min-height:864px;outline:none;";
    element.append(content);
    return element;
  }

  updateDOM(_previous: ShadowRootFixtureNode): boolean {
    return false;
  }

  isShadowRoot(): true {
    return true;
  }

  getDOMSlot(element: HTMLElement): ElementDOMSlot<HTMLElement> {
    const content = element.querySelector<HTMLElement>(
      ":scope > [data-shadow-root-content]",
    );
    if (content === null) {
      throw new Error("fixture shadow root is missing its content slot");
    }
    return super.getDOMSlot(element).withElement(content);
  }
}

const InlineAtomicFixtureExtension = defineExtension({
  name: "fixture/InlineAtomic",
  nodes: [InlineAtomicFixtureNode, ShadowRootFixtureNode],
});

function $createInlineAtomicFixtureNode(): InlineAtomicFixtureNode {
  return $applyNodeReplacement(new InlineAtomicFixtureNode());
}

function $createShadowRootFixtureNode(): ShadowRootFixtureNode {
  return $applyNodeReplacement(new ShadowRootFixtureNode());
}

afterEach(() => {
  const cleanupErrors: unknown[] = [];
  while (cleanups.length > 0) {
    try {
      cleanups.pop()!();
    } catch (error) {
      cleanupErrors.push(error);
    }
  }
  try {
    document.body.replaceChildren();
  } catch (error) {
    cleanupErrors.push(error);
  }
  delete caretDebugGlobal.__SOEDITOR_CARET_DEBUG__;
  vi.restoreAllMocks();
  if (cleanupErrors.length > 0) {
    throw new AggregateError(cleanupErrors, "Browser test cleanup failed");
  }
});

function createMountedEditor(): {
  readonly editor: LexicalEditor;
  readonly root: HTMLDivElement;
} {
  const editor = createEditor();
  cleanups.push(() => editor.dispose());
  const root = document.createElement("div");
  document.body.appendChild(root);
  return { editor, root };
}

function trackSurface(surface: DomSurface): void {
  cleanups.push(() => surface.dispose());
}

describe("DOM surface in real browsers", () => {
  it("logs changed native caret client geometry and clears on dispose", async () => {
    caretDebugGlobal.__SOEDITOR_CARET_DEBUG__ = true;
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const { editor, root } = createMountedEditor();
    let textKey = "";
    editor.update(
      () => {
        const text = $createTextNode("browser");
        textKey = text.getKey();
        $getRoot().clear().append($createParagraphNode().append(text));
        text.selectStart();
      },
      { discrete: true },
    );
    const surface = attachDomSurface(editor, { mode: "dom", root });
    trackSurface(surface);
    await surface.ready;
    surface.focus();
    await nextPaint();

    editor.update(
      () => {
        const selection = $createRangeSelection();
        selection.anchor.set(textKey, 7, "text");
        selection.focus.set(textKey, 7, "text");
        $setSelection(selection);
      },
      { discrete: true },
    );
    await nextPaint();
    surface.dispose();

    const payloads = info.mock.calls
      .map(([line]) => String(line))
      .filter((line) => line.startsWith("[soeditor:caret] "))
      .map(
        (line) =>
          JSON.parse(line.slice(line.indexOf("{")!)) as Record<string, unknown>,
      );
    const changed = payloads.filter(
      (payload) =>
        payload.surface === "dom" && payload.event === "position-changed",
    );
    expect(changed.length).toBeGreaterThanOrEqual(2);
    expect(changed[0]).toMatchObject({
      source: "native-selection",
      logical: { key: textKey, offset: 0, type: "text" },
      geometry: {
        clientCss: {
          x: expect.any(Number),
          y: expect.any(Number),
          height: expect.any(Number),
        },
      },
    });
    expect(changed.at(-1)).toMatchObject({ logical: { offset: 7 } });
    expect(payloads.at(-1)).toMatchObject({
      surface: "dom",
      event: "position-cleared",
    });
  });

  it("places structural boundary carets around an atom-only inline paragraph", async () => {
    const editor = createEditor({ extensions: [InlineAtomicFixtureExtension] });
    cleanups.push(() => editor.dispose());
    let paragraphKey = "";
    let multiChildParagraphKey = "";
    let trailingTextKey = "";
    editor.update(
      () => {
        const paragraph = $createParagraphNode().append(
          $createInlineAtomicFixtureNode(),
        );
        const trailingText = $createTextNode("other");
        const multiChildParagraph = $createParagraphNode().append(
          $createInlineAtomicFixtureNode(),
          $createTextNode("tail"),
        );
        paragraphKey = paragraph.getKey();
        multiChildParagraphKey = multiChildParagraph.getKey();
        trailingTextKey = trailingText.getKey();
        $getRoot()
          .clear()
          .append(
            $createShadowRootFixtureNode().append(
              paragraph,
              $createParagraphNode().append(trailingText),
              multiChildParagraph,
            ),
          );
      },
      { discrete: true },
    );

    const root = document.createElement("div");
    root.style.cssText = "width:1000px;font:16px/24px sans-serif;";
    document.body.append(root);
    const fixtureStyle = document.createElement("style");
    fixtureStyle.textContent = "p { margin: 0; min-height: 24px; }";
    document.head.append(fixtureStyle);
    cleanups.push(() => fixtureStyle.remove());

    const surface = attachDomSurface(editor, { mode: "dom", root });
    trackSurface(surface);
    await surface.ready;
    surface.focus();
    editor.update(
      () => {
        const selection = $createRangeSelection();
        selection.anchor.set(trailingTextKey, 0, "text");
        selection.focus.set(trailingTextKey, 0, "text");
        $setSelection(selection);
      },
      { discrete: true },
    );
    await nextPaint();

    const paragraphElement = editor.getElementByKey(paragraphKey)!;
    paragraphElement.style.paddingInline = "32px";
    expect(
      paragraphElement.querySelector("[data-lexical-managed-linebreak]"),
    ).not.toBeNull();
    const atomElement = paragraphElement.querySelector<HTMLElement>(
      "[data-lexical-decorator]",
    )!;
    const atomRect = atomElement.getBoundingClientRect();
    const paragraphRect = paragraphElement.getBoundingClientRect();
    const click = async (clientX: number): Promise<void> => {
      await userEvent.click(paragraphElement, {
        position: {
          x: clientX - paragraphRect.left,
          y: paragraphRect.height / 2,
        },
      });
    };
    const selectTrailingText = (): void => {
      editor.update(
        () => {
          const selection = $createRangeSelection();
          selection.anchor.set(trailingTextKey, 0, "text");
          selection.focus.set(trailingTextKey, 0, "text");
          $setSelection(selection);
        },
        { discrete: true },
      );
    };
    const expectCollapsedPoint = (
      key: string,
      offset: number,
      type: "element" | "text",
    ): void => {
      editor.getEditorState().read(() => {
        const selection = $getSelection();
        expect($isRangeSelection(selection)).toBe(true);
        if (!$isRangeSelection(selection)) {
          return;
        }
        expect(selection.isCollapsed()).toBe(true);
        expect(selection.anchor).toMatchObject({ key, offset, type });
        expect(selection.focus).toMatchObject({ key, offset, type });
      });
    };

    // A browser-derived candidate that already belongs to the owning block is
    // authoritative, even when it picks the opposite boundary.
    paragraphElement.addEventListener(
      "mousedown",
      (event) => event.preventDefault(),
      { once: true },
    );
    document.addEventListener(
      "click",
      () => {
        editor.update(
          () => {
            const selection = $createRangeSelection();
            selection.anchor.set(paragraphKey, 0, "element");
            selection.focus.set(paragraphKey, 0, "element");
            $setSelection(selection);
          },
          { discrete: true },
        );
      },
      { capture: true, once: true },
    );
    await click(atomRect.right + 28);
    expectCollapsedPoint(paragraphKey, 0, "element");

    selectTrailingText();
    // Some browser/layout combinations cannot derive a native caret candidate
    // for the managed line break after a sole contenteditable=false child.
    // Preventing the native mousedown selection models that real failure while
    // keeping the full trusted pointer/click sequence in a real browser.
    paragraphElement.addEventListener(
      "mousedown",
      (event) => event.preventDefault(),
      { once: true },
    );
    await click(atomRect.right + 28);
    expectCollapsedPoint(paragraphKey, 1, "element");

    selectTrailingText();
    paragraphElement.addEventListener(
      "mousedown",
      (event) => event.preventDefault(),
      { once: true },
    );
    await click(atomRect.left - 16);
    expectCollapsedPoint(paragraphKey, 0, "element");

    // The fallback never treats the interactive atom itself as paragraph
    // whitespace.
    selectTrailingText();
    atomElement.addEventListener(
      "mousedown",
      (event) => event.preventDefault(),
      { once: true },
    );
    await userEvent.click(atomElement);
    expectCollapsedPoint(trailingTextKey, 0, "text");

    // Mixed-content blocks keep the browser/Lexical native selection path.
    const multiChildParagraph = editor.getElementByKey(multiChildParagraphKey)!;
    const multiRect = multiChildParagraph.getBoundingClientRect();
    multiChildParagraph.addEventListener(
      "mousedown",
      (event) => event.preventDefault(),
      { once: true },
    );
    await userEvent.click(multiChildParagraph, {
      position: { x: multiRect.width - 8, y: multiRect.height / 2 },
    });
    expectCollapsedPoint(trailingTextKey, 0, "text");

    const dispatchMouse = (
      type: "mousedown" | "click",
      init: MouseEventInit = {},
    ): void => {
      paragraphElement.dispatchEvent(
        new MouseEvent(type, {
          bubbles: true,
          cancelable: true,
          button: 0,
          clientX: atomRect.right + 28,
          clientY: paragraphRect.top + paragraphRect.height / 2,
          ...init,
        }),
      );
    };

    selectTrailingText();
    dispatchMouse("mousedown", { shiftKey: true });
    dispatchMouse("click", { shiftKey: true });
    expectCollapsedPoint(trailingTextKey, 0, "text");

    dispatchMouse("mousedown", { button: 1 });
    dispatchMouse("click", { button: 1 });
    expectCollapsedPoint(trailingTextKey, 0, "text");

    editor.setEditable(false);
    dispatchMouse("mousedown");
    dispatchMouse("click");
    expectCollapsedPoint(trailingTextKey, 0, "text");
    editor.setEditable(true);

    paragraphElement.dispatchEvent(
      new CompositionEvent("compositionstart", { bubbles: true, data: "" }),
    );
    expect(editor.isComposing()).toBe(true);
    dispatchMouse("mousedown");
    dispatchMouse("click");
    expectCollapsedPoint(trailingTextKey, 0, "text");
    paragraphElement.dispatchEvent(
      new CompositionEvent("compositionend", { bubbles: true, data: "" }),
    );

    dispatchMouse("mousedown");
    paragraphElement.dispatchEvent(
      new Event("dragstart", { bubbles: true, cancelable: true }),
    );
    dispatchMouse("click");
    expectCollapsedPoint(trailingTextKey, 0, "text");
  });

  it("owns and focuses the Lexical root, then restores consumer state", async () => {
    const { editor, root } = createMountedEditor();
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append($createParagraphNode().append($createTextNode("browser")));
      },
      { discrete: true },
    );
    root.className = "consumer-root";
    root.setAttribute("role", "document");
    root.setAttribute("contenteditable", "plaintext-only");
    root.setAttribute("tabindex", "-1");

    const surface = attachDomSurface(editor, { mode: "dom", root });
    trackSurface(surface);
    await surface.ready;

    expect(editor.getRootElement()).toBe(root);
    expect(root.textContent).toBe("browser");
    expect(root.getAttribute("contenteditable")).toBe("true");
    expect(root.getAttribute("role")).toBe("document");

    surface.focus();
    expect(document.activeElement).toBe(root);

    surface.dispose();
    await surface.closed;

    expect(editor.getRootElement()).toBeNull();
    expect(root.childNodes).toHaveLength(0);
    expect(root.className).toBe("consumer-root");
    expect(root.getAttribute("role")).toBe("document");
    expect(root.getAttribute("contenteditable")).toBe("plaintext-only");
    expect(root.getAttribute("tabindex")).toBe("-1");
  });

  it("applies SkParagraph-equivalent text spacing and whole-pixel line boxes, then restores consumer state", async () => {
    const { editor, root } = createMountedEditor();
    const text = "测试：「引号」、（括号）";
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append($createParagraphNode().append($createTextNode(text)));
      },
      { discrete: true },
    );
    root.style.setProperty("text-spacing-trim", "normal");

    const surface = attachDomSurface(editor, { mode: "dom", root });
    trackSurface(surface);
    await surface.ready;

    for (const [property, value] of [
      ["text-spacing-trim", "space-all"],
      ["text-autospace", "no-autospace"],
    ] as const) {
      if (!CSS.supports(property, value)) continue;
      expect(root.style.getPropertyValue(property)).toBe(value);
      expect(getComputedStyle(root).getPropertyValue(property)).toBe(value);
    }

    // Whole-pixel line boxes: flow elements round the host multiplier.
    root.style.setProperty("--soeditor-line-height", "1.65");
    root.style.fontSize = "16px";
    expect(root.hasAttribute("data-soeditor-line-height-grid")).toBe(true);
    const paragraphElement = root.querySelector("p")!;
    expect(getComputedStyle(paragraphElement).lineHeight).toBe("26px");
    const gridSheets = () =>
      document.adoptedStyleSheets.filter((sheet) =>
        [...sheet.cssRules].some((rule) =>
          rule.cssText.includes("data-soeditor-line-height-grid"),
        ),
      );
    expect(gridSheets()).toHaveLength(1);

    surface.dispose();
    await surface.closed;
    expect(root.hasAttribute("data-soeditor-line-height-grid")).toBe(false);
    expect(gridSheets()).toHaveLength(0);
    expect(root.style.getPropertyValue("text-spacing-trim")).toBe(
      CSS.supports("text-spacing-trim", "normal") ? "normal" : "",
    );
    expect(root.style.getPropertyValue("text-autospace")).toBe("");
  });

  it("cancels a native composition receipt when focus or editability leaves the DOM editor", async () => {
    const { editor, root } = createMountedEditor();
    editor.update(
      () => {
        const text = $createTextNode("browser");
        $getRoot().clear().append($createParagraphNode().append(text));
        text.selectEnd();
      },
      { discrete: true },
    );
    const composition = getSurfaceCompositionSource(editor);
    const surface = attachDomSurface(editor, { mode: "dom", root });
    trackSurface(surface);
    await surface.ready;
    const outside = document.createElement("button");
    outside.textContent = "outside";
    document.body.append(outside);

    const compositionEvent = (
      type: "compositionstart" | "compositionupdate" | "compositionend",
      data: string,
    ): CompositionEvent => new CompositionEvent(type, { bubbles: true, data });

    surface.focus();
    root.dispatchEvent(compositionEvent("compositionstart", ""));
    root.dispatchEvent(compositionEvent("compositionupdate", "中文"));
    expect(editor.isComposing()).toBe(true);
    expect(composition.getSnapshot()).toMatchObject({
      status: "composing",
      preedit: "中文",
    });

    await userEvent.click(outside);
    expect(editor.isComposing()).toBe(false);
    expect(composition.getSnapshot()).toMatchObject({ status: "idle" });
    expect(
      editor.getEditorState().read(() => $getRoot().getTextContent()),
    ).toBe("browser");

    // Delayed native tail events from the revoked session stay fail closed.
    root.dispatchEvent(compositionEvent("compositionend", "中文"));
    root.dispatchEvent(compositionEvent("compositionupdate", "stale"));
    expect(composition.getSnapshot()).toMatchObject({ status: "idle" });

    surface.focus();
    root.dispatchEvent(compositionEvent("compositionstart", ""));
    root.dispatchEvent(compositionEvent("compositionupdate", "再次"));
    expect(composition.getSnapshot()).toMatchObject({ status: "composing" });
    editor.setEditable(false);
    expect(composition.getSnapshot()).toMatchObject({ status: "idle" });
    await Promise.resolve();
    expect(editor.isComposing()).toBe(false);
    editor.setEditable(true);
  });

  it.each([
    ["characterData", "stale"],
    ["characterData", "committed"],
    ["replace", "stale"],
    ["replace", "committed"],
    ["append", "stale"],
  ] as const)(
    "repairs revoked native %s (%s) without disturbing host edits, focus or history",
    async (kind, value) => {
      const { editor, root } = createMountedEditor();
      editor.update(
        () => {
          const text = $createTextNode("committed");
          $getRoot().clear().append($createParagraphNode().append(text));
          text.select(2, 2);
        },
        { discrete: true },
      );
      const surface = attachDomSurface(editor, { mode: "dom", root });
      trackSurface(surface);
      await surface.ready;
      surface.focus();
      root.dispatchEvent(
        new CompositionEvent("compositionstart", { bubbles: true }),
      );
      const outside = document.createElement("button");
      document.body.append(outside);
      await userEvent.click(outside);
      expect(editor.isComposing()).toBe(false);
      const before = editor.getEditorState();
      const selection = editor.read(before, $getSelection);
      const host = root.querySelector<HTMLElement>("[data-lexical-text]")!;
      if (kind === "append") {
        outside.textContent = "external";
        document.getSelection()!.selectAllChildren(outside);
      }
      const writeNativeText = () => {
        if (kind === "characterData") host.firstChild!.nodeValue = value;
        else if (kind === "append") host.append(document.createTextNode(value));
        else host.replaceChildren(document.createTextNode(value));
      };
      writeNativeText();
      root.dispatchEvent(
        new InputEvent("input", {
          bubbles: true,
          inputType: "insertCompositionText",
          isComposing: true,
        }),
      );
      expect(root.textContent).toBe("committed");
      await nextPaint();
      expect(root.textContent).toBe("committed");
      expect(editor.read("latest", () => $getRoot().getTextContent())).toBe(
        "committed",
      );
      expect(selection?.is(editor.read("latest", $getSelection))).toBe(true);
      expect(document.activeElement).toBe(outside);
      if (kind === "append")
        expect(document.getSelection()?.toString()).toBe("external");

      // The host update is pending while the browser delivers the late IME end.
      editor.update(
        () => {
          const text = $getRoot().getFirstDescendant();
          if (!$isTextNode(text)) throw new Error("Expected text");
          text.setTextContent("host edit").select(4, 4);
        },
        { tag: [HISTORY_PUSH_TAG, SKIP_DOM_SELECTION_TAG] },
      );
      writeNativeText();
      root.dispatchEvent(
        new CompositionEvent("compositionend", {
          bubbles: true,
          data: "stale",
        }),
      );
      await nextPaint();
      expect(editor.read("latest", () => $getRoot().getTextContent())).toBe(
        "host edit",
      );
      expect(root.textContent).toBe("host edit");
      expect(editor.read("latest", $getSelection)).toMatchObject({
        anchor: { offset: 4 },
        focus: { offset: 4 },
      });
      expect(document.activeElement).toBe(outside);
      editor.dispatchCommand(UNDO_COMMAND, undefined);
      expect(editor.read(() => $getRoot().getTextContent())).toBe("committed");
      editor.dispatchCommand(REDO_COMMAND, undefined);
      expect(editor.read(() => $getRoot().getTextContent())).toBe("host edit");
    },
  );

  it("does not reselect editor content over a focused embedded input after revoked composition", async () => {
    const editor = createEditor({ extensions: [InlineAtomicFixtureExtension] });
    cleanups.push(() => editor.dispose());
    const root = document.createElement("div");
    document.body.append(root);
    let atomKey = "";
    editor.update(
      () => {
        const text = $createTextNode("committed");
        const atom = $createInlineAtomicFixtureNode();
        atomKey = atom.getKey();
        $getRoot().clear().append($createParagraphNode().append(text, atom));
        text.selectEnd();
      },
      { discrete: true },
    );
    const surface = attachDomSurface(editor, { mode: "dom", root });
    trackSurface(surface);
    await surface.ready;
    surface.focus();
    root.dispatchEvent(
      new CompositionEvent("compositionstart", { bubbles: true }),
    );
    const input = document.createElement("input");
    input.value = "preserved";
    editor.getElementByKey(atomKey)!.append(input);
    input.focus();
    input.setSelectionRange(1, 4);
    expect(editor.isComposing()).toBe(false);
    const text = root.querySelector<HTMLElement>("[data-lexical-text]")!;
    text.replaceChildren(document.createTextNode("stale"));
    root.dispatchEvent(
      new CompositionEvent("compositionend", { bubbles: true, data: "stale" }),
    );
    await nextPaint();
    expect(text.textContent).toBe("committed");
    expect(document.activeElement).toBe(input);
    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 4]);
  });

  it("does not let a composition start with observer-moved selection reach Lexical", async () => {
    const { editor, root } = createMountedEditor();
    let textKey = "";
    editor.update(
      () => {
        const text = $createTextNode("browser");
        textKey = text.getKey();
        $getRoot().clear().append($createParagraphNode().append(text));
        text.selectEnd();
      },
      { discrete: true },
    );
    const composition = getSurfaceCompositionSource(editor);
    const surface = attachDomSurface(editor, { mode: "dom", root });
    trackSurface(surface);
    await surface.ready;
    cleanups.push(
      composition.subscribe(() => {
        if (composition.getSnapshot().status === "composing") {
          editor.update(
            () => {
              const selection = $getSelection();
              if (!$isRangeSelection(selection)) {
                throw new Error("expected RangeSelection fixture");
              }
              selection.anchor.set(textKey, 0, "text");
              selection.focus.set(textKey, 0, "text");
            },
            { discrete: true },
          );
        }
      }),
    );

    surface.focus();
    let bubbleStarts = 0;
    root.addEventListener("compositionstart", () => {
      bubbleStarts += 1;
    });
    root.dispatchEvent(
      new CompositionEvent("compositionstart", { bubbles: true, data: "" }),
    );

    expect(composition.getSnapshot()).toEqual({ status: "idle", revision: 2 });
    expect(editor.isComposing()).toBe(false);
    expect(bubbleStarts).toBe(0);
    expect(
      editor.getEditorState().read(() => {
        const selection = $getSelection();
        return $isRangeSelection(selection)
          ? {
              anchor: {
                key: selection.anchor.key,
                offset: selection.anchor.offset,
                type: selection.anchor.type,
              },
              focus: {
                key: selection.focus.key,
                offset: selection.focus.offset,
                type: selection.focus.type,
              },
            }
          : null;
      }),
    ).toEqual({
      anchor: { key: textKey, offset: 0, type: "text" },
      focus: { key: textKey, offset: 0, type: "text" },
    });
    expect(
      editor.getEditorState().read(() => $getRoot().getTextContent()),
    ).toBe("browser");
  });

  it("does not let an observer-invalidated composition update continue to Lexical", async () => {
    const { editor, root } = createMountedEditor();
    let textKey = "";
    editor.update(
      () => {
        const text = $createTextNode("browser");
        textKey = text.getKey();
        $getRoot().clear().append($createParagraphNode().append(text));
        text.selectEnd();
      },
      { discrete: true },
    );
    const composition = getSurfaceCompositionSource(editor);
    const surface = attachDomSurface(editor, { mode: "dom", root });
    trackSurface(surface);
    await surface.ready;
    cleanups.push(
      composition.subscribe(() => {
        const snapshot = composition.getSnapshot();
        if (snapshot.status === "composing" && snapshot.preedit === "stale") {
          editor.update(
            () => {
              const selection = $getSelection();
              if (!$isRangeSelection(selection)) {
                throw new Error("expected RangeSelection fixture");
              }
              selection.anchor.set(textKey, 0, "text");
              selection.focus.set(textKey, 0, "text");
            },
            { discrete: true },
          );
        }
      }),
    );

    surface.focus();
    let bubbleUpdates = 0;
    root.addEventListener("compositionupdate", () => {
      bubbleUpdates += 1;
    });
    root.dispatchEvent(
      new CompositionEvent("compositionstart", { bubbles: true, data: "" }),
    );
    expect(editor.isComposing()).toBe(true);
    root.dispatchEvent(
      new CompositionEvent("compositionupdate", {
        bubbles: true,
        data: "stale",
      }),
    );

    expect(composition.getSnapshot()).toMatchObject({ status: "idle" });
    expect(editor.isComposing()).toBe(false);
    expect(bubbleUpdates).toBe(0);
    expect(
      editor.getEditorState().read(() => {
        const selection = $getSelection();
        return $isRangeSelection(selection)
          ? {
              key: selection.anchor.key,
              offset: selection.anchor.offset,
              type: selection.anchor.type,
            }
          : null;
      }),
    ).toEqual({ key: textKey, offset: 0, type: "text" });
    expect(
      editor.getEditorState().read(() => $getRoot().getTextContent()),
    ).toBe("browser");
  });

  it("fails closed when the owned root is disconnected", async () => {
    const { editor, root } = createMountedEditor();
    const surface = attachDomSurface(editor, { mode: "dom", root });
    trackSurface(surface);
    await surface.ready;

    root.remove();
    await surface.closed;

    expect(editor.getRootElement()).toBeNull();
    expect(() => surface.focus()).toThrow(/failed state/i);
    expect(
      document.querySelector(`[${DOM_TRANSIENT_SELECTION_OVERLAY_ATTRIBUTE}]`),
    ).toBeNull();
    expect(surface.getDiagnostics()).toMatchObject([
      {
        code: "SURFACE_FAILED",
        message: expect.stringMatching(/lost ownership/i),
      },
    ]);
  });

  it("commits trusted browser beforeinput through Lexical without a native DOM fallback", async () => {
    const { editor, root } = createMountedEditor();
    editor.update(
      () => {
        const paragraph = $createParagraphNode();
        $getRoot().clear().append(paragraph);
        paragraph.selectEnd();
      },
      { discrete: true },
    );
    const surface = attachDomSurface(editor, { mode: "dom", root });
    trackSurface(surface);
    await surface.ready;

    const records: NativeInputRecord[] = [];
    const recordInput = (event: Event): void => {
      const inputEvent = event as InputEvent;
      records.push({
        type: event.type as NativeInputRecord["type"],
        inputType: inputEvent.inputType,
        data: inputEvent.data,
        isComposing: inputEvent.isComposing,
        isTrusted: inputEvent.isTrusted,
        defaultPrevented: inputEvent.defaultPrevented,
      });
    };
    root.addEventListener("beforeinput", recordInput);
    root.addEventListener("input", recordInput);

    surface.focus();
    editor.update(() => $getRoot().selectEnd(), { discrete: true });
    await userEvent.type(root, "A");

    const beforeInputIndex = records.findIndex(
      (record) => record.type === "beforeinput",
    );
    expect(beforeInputIndex).toBeGreaterThanOrEqual(0);
    expect(records[beforeInputIndex]).toMatchObject({
      inputType: "insertText",
      data: "A",
      isComposing: false,
      isTrusted: true,
      defaultPrevented: true,
    });
    // Lexical owns the transaction and prevents the browser's native DOM
    // mutation, so there must be no fallback `input` event.
    expect(records.some((record) => record.type === "input")).toBe(false);
    expect(
      editor.getEditorState().read(() => $getRoot().getTextContent()),
    ).toBe("A");
  });

  it("projects selected empty block separators through a clipped Surface-owned overlay", async () => {
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    let beforeTextKey = "";
    let emptyKey = "";
    let afterTextKey = "";
    editor.update(
      () => {
        const before = $createTextNode("A");
        const empty = $createParagraphNode();
        const after = $createTextNode("B");
        beforeTextKey = before.getKey();
        emptyKey = empty.getKey();
        afterTextKey = after.getKey();
        $getRoot()
          .clear()
          .append(
            $createParagraphNode().append(before),
            empty,
            $createParagraphNode().append(after),
          );
      },
      { discrete: true },
    );

    const clipHost = document.createElement("div");
    clipHost.style.cssText =
      "position:relative;width:320px;height:40px;overflow:hidden;";
    const root = document.createElement("div");
    root.setAttribute("data-empty-selection-test-root", "");
    root.style.cssText = "width:320px;font:16px/24px sans-serif;";
    clipHost.append(root);
    document.body.append(clipHost);
    const fixtureStyle = document.createElement("style");
    fixtureStyle.textContent =
      "[data-empty-selection-test-root] p { margin: 0; min-height: 24px; }";
    document.head.append(fixtureStyle);
    cleanups.push(() => fixtureStyle.remove());

    // An attach-time focus hint must not freeze the overlay inactive once the
    // Surface authoritatively acquires its root. Firefox can expose this
    // sequence while multiple headless browser contexts start in parallel.
    const ownHasFocusDescriptor = Object.getOwnPropertyDescriptor(
      document,
      "hasFocus",
    );
    Object.defineProperty(document, "hasFocus", {
      configurable: true,
      value: () => false,
    });
    let surface: DomSurface;
    try {
      surface = attachDomSurface(editor, { mode: "dom", root });
    } finally {
      if (ownHasFocusDescriptor === undefined) {
        Reflect.deleteProperty(document, "hasFocus");
      } else {
        Object.defineProperty(document, "hasFocus", ownHasFocusDescriptor);
      }
    }
    trackSurface(surface);
    await surface.ready;
    surface.focus();
    editor.update(
      () => {
        const selection = $createRangeSelection();
        selection.anchor.set(beforeTextKey, 0, "text");
        selection.focus.set(afterTextKey, 1, "text");
        $setSelection(selection);
      },
      { discrete: true },
    );
    await nextPaint();

    const nativeSelection = document.getSelection();
    expect(nativeSelection?.isCollapsed).toBe(false);
    const portal = document.querySelector<HTMLElement>(
      `[${DOM_TRANSIENT_SELECTION_OVERLAY_ATTRIBUTE}]`,
    );
    expect(portal).not.toBeNull();
    expect(root.contains(portal)).toBe(false);
    const marker = portal!.querySelector<HTMLElement>(
      `[${DOM_EMPTY_BLOCK_SELECTION_MARKER_ATTRIBUTE}]`,
    );
    expect(marker).not.toBeNull();
    expect(marker!.getAttribute("aria-hidden")).toBe("true");

    const emptyElement = editor.getElementByKey(emptyKey);
    const managedLineBreak = emptyElement?.querySelector<HTMLElement>(
      "[data-lexical-managed-linebreak]",
    );
    expect(emptyElement).not.toBeNull();
    expect(managedLineBreak).not.toBeNull();
    expect(
      emptyElement!.hasAttribute("data-soeditor-dom-empty-block-selected"),
    ).toBe(true);
    expect(
      ["rgba(0, 0, 0, 0)", "transparent"].includes(
        getComputedStyle(emptyElement!, "::selection").backgroundColor,
      ),
    ).toBe(true);
    const markerRect = marker!.getBoundingClientRect();
    const lineRect = managedLineBreak!.getBoundingClientRect();
    const clipRect = clipHost.getBoundingClientRect();
    expect(markerRect.width).toBeGreaterThan(0);
    expect(markerRect.width).toBeLessThanOrEqual(lineRect.height / 2 + 0.01);
    expect(markerRect.height).toBeGreaterThan(0);
    expect(markerRect.right).toBeLessThanOrEqual(clipRect.right + 0.01);
    expect(markerRect.bottom).toBeLessThanOrEqual(clipRect.bottom + 0.01);

    surface.blur();
    await nextPaint();
    expect(
      portal!.querySelector(`[${DOM_EMPTY_BLOCK_SELECTION_MARKER_ATTRIBUTE}]`),
    ).toBeNull();
    expect(
      emptyElement!.hasAttribute("data-soeditor-dom-empty-block-selected"),
    ).toBe(false);

    surface.focus();
    editor.update(
      () => {
        const selection = $createRangeSelection();
        selection.anchor.set(beforeTextKey, 0, "text");
        selection.focus.set(afterTextKey, 1, "text");
        $setSelection(selection);
      },
      { discrete: true },
    );
    await nextPaint();
    const editorStateBeforeScroll = editor.getEditorState();
    const markerBeforeScroll = portal!
      .querySelector<HTMLElement>(
        `[${DOM_EMPTY_BLOCK_SELECTION_MARKER_ATTRIBUTE}]`,
      )!
      .getBoundingClientRect();
    clipHost.scrollTop = 8;
    clipHost.dispatchEvent(new Event("scroll"));
    await nextPaint();
    const markerAfterScroll = portal!
      .querySelector<HTMLElement>(
        `[${DOM_EMPTY_BLOCK_SELECTION_MARKER_ATTRIBUTE}]`,
      )!
      .getBoundingClientRect();
    expect(markerAfterScroll.top).toBeLessThan(markerBeforeScroll.top);
    expect(markerAfterScroll.bottom).toBeLessThanOrEqual(
      clipHost.getBoundingClientRect().bottom + 0.01,
    );
    expect(editor.getEditorState()).toBe(editorStateBeforeScroll);

    editor.update(
      () => {
        const selection = $createRangeSelection();
        selection.anchor.set(afterTextKey, 1, "text");
        selection.focus.set(afterTextKey, 1, "text");
        $setSelection(selection);
      },
      { discrete: true },
    );
    await nextPaint();
    expect(
      portal!.querySelector(`[${DOM_EMPTY_BLOCK_SELECTION_MARKER_ATTRIBUTE}]`),
    ).toBeNull();
    expect(
      emptyElement!.hasAttribute("data-soeditor-dom-empty-block-selected"),
    ).toBe(false);

    surface.dispose();
    await surface.closed;
    expect(
      document.querySelector(`[${DOM_TRANSIENT_SELECTION_OVERLAY_ATTRIBUTE}]`),
    ).toBeNull();
    expect(
      document.querySelector("[data-soeditor-dom-empty-block-selection-style]"),
    ).toBeNull();
  });

  it("scopes empty-block selection normalization to an owning ShadowRoot", async () => {
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    let beforeTextKey = "";
    let emptyKey = "";
    let afterTextKey = "";
    editor.update(
      () => {
        const before = $createTextNode("A");
        const empty = $createParagraphNode();
        const after = $createTextNode("B");
        beforeTextKey = before.getKey();
        emptyKey = empty.getKey();
        afterTextKey = after.getKey();
        $getRoot()
          .clear()
          .append(
            $createParagraphNode().append(before),
            empty,
            $createParagraphNode().append(after),
          );
      },
      { discrete: true },
    );

    const shadowHost = document.createElement("div");
    document.body.append(shadowHost);
    const shadowRoot = shadowHost.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = "p { margin: 0; min-height: 24px; }";
    const root = document.createElement("div");
    root.style.cssText = "width:320px;font:16px/24px sans-serif;";
    shadowRoot.append(style, root);

    const surface = attachDomSurface(editor, { mode: "dom", root });
    trackSurface(surface);
    await surface.ready;
    surface.focus();
    editor.update(
      () => {
        const selection = $createRangeSelection();
        selection.anchor.set(beforeTextKey, 0, "text");
        selection.focus.set(afterTextKey, 1, "text");
        $setSelection(selection);
      },
      { discrete: true },
    );
    await nextPaint();

    const portal = shadowRoot.querySelector<HTMLElement>(
      `[${DOM_TRANSIENT_SELECTION_OVERLAY_ATTRIBUTE}]`,
    );
    expect(portal).not.toBeNull();
    expect(root.contains(portal)).toBe(false);
    expect(
      portal!.querySelector(`[${DOM_EMPTY_BLOCK_SELECTION_MARKER_ATTRIBUTE}]`),
    ).not.toBeNull();
    const emptyElement = editor.getElementByKey(emptyKey)!;
    expect(
      ["rgba(0, 0, 0, 0)", "transparent"].includes(
        getComputedStyle(emptyElement, "::selection").backgroundColor,
      ),
    ).toBe(true);
    expect(
      shadowRoot.querySelector(
        "[data-soeditor-dom-empty-block-selection-style]",
      ),
    ).not.toBeNull();
    expect(
      document.querySelector("[data-soeditor-dom-empty-block-selection-style]"),
    ).toBeNull();

    surface.blur();
    surface.dispose();
    await surface.closed;
    expect(
      shadowRoot.querySelector(
        `[${DOM_TRANSIENT_SELECTION_OVERLAY_ATTRIBUTE}]`,
      ),
    ).toBeNull();
    expect(
      shadowRoot.querySelector(
        "[data-soeditor-dom-empty-block-selection-style]",
      ),
    ).toBeNull();
  });
});

async function nextPaint(): Promise<void> {
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}
