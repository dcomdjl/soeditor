import { defineExtension } from "@lexical/extension";
import {
  $create,
  $createParagraphNode,
  $createNodeSelection,
  $createTextNode,
  $getNodeByKey,
  $getSelection,
  $getRoot,
  $isNodeSelection,
  $isRangeSelection,
  $isTextNode,
  $setSelection,
  ElementNode,
  type EditorConfig,
  type ElementDOMSlot,
  type NodeKey,
} from "lexical";
import { afterEach, describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";

import { createEditor } from "@soeditor/core";
import {
  domInlineCaretHitFromPoint,
  domInlineCaretOccurrencesAtLocalOffset,
} from "./inline-caret-hit.js";
import { registerDomInlineCaretPolicy } from "./inline-caret-runtime.js";
import {
  setDomInlineCaretPartBoundaryTarget,
  setDomInlineCaretOwnerTarget,
  SOEDITOR_INLINE_CARET_CONTENT_ATTRIBUTE,
  SOEDITOR_INLINE_CARET_END_ATTRIBUTE,
  SOEDITOR_INLINE_CARET_INTERIOR_ATTRIBUTE,
  SOEDITOR_INLINE_CARET_PART_ATTRIBUTE,
  SOEDITOR_INLINE_CARET_START_ATTRIBUTE,
} from "./inline-caret-protocol.js";

const POLICY_ID = "fixture/browser-attached-ancestor";
const INSTANCE_ID = "browser-attached-ancestor-1";

/**
 * `mixed`: leading/mixed/content/trailing parts (default fixture).
 * `field`: one multi-grapheme leading shell that ends at content-first,
 * the shape product fields register (`<<` content `>>`).
 * `whole`: the mixed DOM for two `ownerSelection: "whole"` owners.
 */
let fixtureShape: "mixed" | "field" | "whole" = "mixed";
/** Combining mark followed by an emoji: WebKit's ink boxes overlap here. */
const GRAPHEME_SHELL = "<e\u0301\u{1F600}";

class BrowserInlineCaretNode extends ElementNode {
  $config() {
    return this.config("browser-inline-caret-fixture", {
      extends: ElementNode,
    });
  }

  static getType(): string {
    return "browser-inline-caret-fixture";
  }

  static clone(node: BrowserInlineCaretNode): BrowserInlineCaretNode {
    return new BrowserInlineCaretNode(node.getKey());
  }

  constructor(key: NodeKey | undefined = undefined) {
    super(key);
  }

  createDOM(_config: EditorConfig): HTMLElement {
    const owner = document.createElement("span");
    setDomInlineCaretOwnerTarget(owner, {
      policyId: POLICY_ID,
      nodeKey: this.getKey(),
      instanceId: INSTANCE_ID,
    });
    if (fixtureShape === "field") {
      const leading = sourceFreePart(
        "leading",
        GRAPHEME_SHELL,
        "owner-before",
        "content-first",
      );
      const trailing = sourceFreePart(
        "trailing",
        ">>",
        "content-last",
        "owner-after",
      );
      setDomInlineCaretPartBoundaryTarget(leading, { nodeKey: this.getKey() });
      setDomInlineCaretPartBoundaryTarget(trailing, { nodeKey: this.getKey() });
      owner.append(leading, contentPart(), trailing);
      return owner;
    }
    owner.append(
      sourceFreePart("leading", "pre", "owner-before", "presentation-before"),
      mixedPresentationPart(),
      contentPart(),
      sourceFreePart("trailing", "post", "presentation-after", "owner-after"),
    );
    return owner;
  }

  updateDOM(): boolean {
    return false;
  }

  getDOMSlot(element: HTMLElement): ElementDOMSlot<HTMLElement> {
    const content = element.querySelector<HTMLElement>(
      `[${SOEDITOR_INLINE_CARET_CONTENT_ATTRIBUTE}]`,
    );
    if (content === null)
      throw new Error("missing browser fixture content slot");
    return super.getDOMSlot(element).withElement(content);
  }

  isInline(): boolean {
    return true;
  }

  canBeEmpty(): false {
    return false;
  }
}

function $createBrowserInlineCaretNode(): BrowserInlineCaretNode {
  return $create(BrowserInlineCaretNode);
}

const BrowserFixtureExtension = defineExtension({
  name: "fixture/browser-inline-caret",
  nodes: [BrowserInlineCaretNode],
});

const cleanups: Array<() => void> = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  document.body.replaceChildren();
  fixtureShape = "mixed";
});

describe("DOM inline caret attached-ancestor target in real browsers", () => {
  it("commits both structural edges against the part boundary target instead of the inline owner", async () => {
    const { editor, root, paragraphKey, afterKey } = createBrowserFixture();

    const leading = part(root, "leading");
    const trailing = part(root, "trailing");
    setDomInlineCaretPartBoundaryTarget(leading, { nodeKey: paragraphKey });
    setDomInlineCaretPartBoundaryTarget(trailing, { nodeKey: paragraphKey });

    await clickPartGlyphHalf(leading, "first");
    expectCollapsedPoint(editor, "root", 0);

    await selectTextEnd(editor, afterKey);
    await clickPartGlyphHalf(trailing, "last");
    expectCollapsedPoint(editor, "root", 1);
  });

  it("moves presentation carets by shaped physical x inside mixed-bidi text without a dir override", async () => {
    const { editor, root, afterKey } = createBrowserFixture();
    const mixed = part(root, "mixed");
    expect(getComputedStyle(mixed).direction).toBe("ltr");
    const physicalEdges = mixedGraphemePhysicalEdges(mixed);
    expect(physicalEdges.length).toBeGreaterThanOrEqual(4);

    let exercised = false;
    const rect = mixed.getBoundingClientRect();
    for (const fraction of [0.25, 0.5, 0.75]) {
      await selectTextEnd(editor, afterKey);
      root.focus({ preventScroll: true });
      editor.focus();
      const clientX = rect.left + rect.width * fraction;
      const clientY = rect.top + rect.height / 2;
      const rawHit = domInlineCaretHitFromPoint(mixed, clientX, clientY);
      if (
        rawHit === null ||
        rawHit.affinity === undefined ||
        rawHit.action !== "presentation-before"
      ) {
        continue;
      }
      const clickedOccurrence = domInlineCaretOccurrencesAtLocalOffset(
        mixed,
        rawHit.localOffset,
      ).find((occurrence) => occurrence.affinity === rawHit.affinity);
      if (clickedOccurrence === undefined) continue;
      await clickPartAtClientX(mixed, clientX);
      const currentX = presentationIndicatorX();
      if (currentX === null) continue;
      expect(Math.abs(currentX - clickedOccurrence.x)).toBeLessThanOrEqual(1);
      const expectedRight = physicalEdges.find((x) => x > currentX + 0.75);
      if (expectedRight === undefined || expectedRight > rect.right + 0.75) {
        continue;
      }
      const right = new KeyboardEvent("keydown", {
        key: "ArrowRight",
        bubbles: true,
        cancelable: true,
      });
      root.dispatchEvent(right);
      expect(right.defaultPrevented).toBe(true);
      const rightX = presentationIndicatorX();
      expect(rightX).not.toBeNull();
      expect(Math.abs(rightX! - expectedRight)).toBeLessThanOrEqual(1);
      expect(rightX!).toBeGreaterThan(currentX + 0.75);

      const left = new KeyboardEvent("keydown", {
        key: "ArrowLeft",
        bubbles: true,
        cancelable: true,
      });
      root.dispatchEvent(left);
      expect(left.defaultPrevented).toBe(true);
      const returnedX = presentationIndicatorX();
      expect(returnedX).not.toBeNull();
      expect(Math.abs(returnedX! - currentX)).toBeLessThanOrEqual(1);
      exercised = true;
      break;
    }
    expect(exercised).toBe(true);
  });

  it.each(["before", "after"] as const)(
    "keeps the owner-%s edge when a host prevents decoration mousedown",
    async (edge) => {
      const { editor, root, paragraphKey } = createBrowserFixture();
      const preventPress = (event: MouseEvent) => event.preventDefault();
      document.addEventListener("mousedown", preventPress, true);
      cleanups.push(() =>
        document.removeEventListener("mousedown", preventPress, true),
      );

      await clickPartGlyphHalf(
        part(root, edge === "before" ? "leading" : "trailing"),
        edge === "before" ? "first" : "last",
      );
      document.dispatchEvent(new Event("selectionchange"));
      expectCollapsedPoint(editor, paragraphKey, edge === "before" ? 1 : 2);
    },
  );

  it.each(["content", "blur", "policy removal"])(
    "releases boundary and presentation authority on %s",
    async (transition) => {
      const { editor, root, paragraphKey, unregisterPolicy } =
        createBrowserFixture();
      // Keep the shared runtime alive when the owner policy is removed.
      cleanups.push(
        registerDomInlineCaretPolicy(editor, {
          id: "fixture/remaining-policy",
          resolveOwnerAccess: () => ({ status: "inactive" }),
        }),
      );
      let forwardedInputs = 0;
      root.addEventListener(
        "beforeinput",
        (event) => {
          forwardedInputs += 1;
          event.preventDefault();
          event.stopImmediatePropagation();
        },
        true,
      );
      const probeInput = () =>
        root.dispatchEvent(
          new InputEvent("beforeinput", {
            bubbles: true,
            cancelable: true,
            inputType: "insertText",
            data: "X",
          }),
        );

      await clickPartGlyphHalf(part(root, "trailing"), "last");
      expectCollapsedPoint(editor, paragraphKey, 2);
      const leading = part(root, "leading");
      const rect = leading.getBoundingClientRect();
      await clickPartAtClientX(leading, rect.left + rect.width / 2);
      expectCollapsedPoint(editor, paragraphKey, 1);
      expect(presentationIndicatorX()).not.toBeNull();
      document.dispatchEvent(new Event("selectionchange"));
      expectCollapsedPoint(editor, paragraphKey, 1);
      probeInput();
      expect(forwardedInputs).toBe(0);

      if (transition === "content") {
        const content = part(root, "content");
        await clickPartAtClientX(content, content.getBoundingClientRect().left);
        editor.getEditorState().read(() => {
          const selection = $getSelection();
          expect($isRangeSelection(selection)).toBe(true);
          if (!$isRangeSelection(selection)) return;
          expect(selection.anchor.type).toBe("text");
          expect(selection.anchor.offset).toBe(0);
          expect(selection.anchor.getNode().getTextContent()).toBe("20");
        });
      } else if (transition === "blur") {
        window.dispatchEvent(new Event("blur"));
      } else {
        unregisterPolicy();
      }

      expect(presentationIndicatorX()).toBeNull();
      probeInput();
      expect(forwardedInputs).toBe(1);
    },
  );

  it.each([
    ["Delete", "end", "{Delete}"],
    ["Backspace", "start", "{Backspace}"],
    ["word Delete", "end", "{Alt>}{Delete}{/Alt}"],
    ["word Backspace", "start", "{Alt>}{Backspace}{/Alt}"],
  ] as const)(
    "keeps a trusted %s at the content %s inside a text-navigation owner",
    async (_label, edge, keys) => {
      const { editor, contentKey } = createBrowserFixture({ shape: "field" });
      editor.update(
        () => {
          const content = $getNodeByKey(contentKey);
          if (!$isTextNode(content)) throw new Error("missing content text");
          if (edge === "end") content.selectEnd();
          else content.selectStart();
        },
        { discrete: true },
      );
      await userEvent.keyboard(keys);
      expect(editor.read(() => $getRoot().getTextContent())).toBe("A20B");
      editor.read(() => {
        const selection = $getSelection();
        expect($isRangeSelection(selection)).toBe(true);
        if (!$isRangeSelection(selection)) return;
        expect(selection.isCollapsed()).toBe(true);
        expect(selection.anchor.key).toBe(contentKey);
        expect(selection.anchor.offset).toBe(edge === "end" ? 2 : 0);
      });
    },
  );

  it("still deletes text inside a text-navigation owner's content", async () => {
    const { editor, contentKey } = createBrowserFixture({ shape: "field" });
    editor.update(
      () => {
        const content = $getNodeByKey(contentKey);
        if (!$isTextNode(content)) throw new Error("missing content text");
        content.select(1, 1);
      },
      { discrete: true },
    );
    await userEvent.keyboard("{Delete}");
    expect(editor.read(() => $getRoot().getTextContent())).toBe("A2B");
    await userEvent.keyboard("{Backspace}");
    expect(editor.read(() => $getRoot().getTextContent())).toBe("AB");
  });

  it("joins the two affinities of one shell boundary into a single visual stop", async () => {
    const { editor, root, contentKey } = createBrowserFixture({
      shape: "field",
    });
    const leading = part(root, "leading");
    // After "<" | after "e"+U+0301 | after the emoji (= content-first).
    for (const offset of [1, 3]) {
      const [upstream, downstream] = domInlineCaretOccurrencesAtLocalOffset(
        leading,
        offset,
      );
      expect(upstream?.affinity).toBe("upstream");
      expect(downstream?.affinity).toBe("downstream");
      expect(Math.abs(upstream!.x - downstream!.x)).toBeLessThanOrEqual(0.01);
    }

    const text = leading.firstChild!;
    const first = document.createRange();
    first.setStart(text, 0);
    first.setEnd(text, 1);
    const glyph = first.getBoundingClientRect();
    await clickPartAtClientX(leading, glyph.left + glyph.width * 0.8);
    const expectedXs = [1, 3].map(
      (offset) => domInlineCaretOccurrencesAtLocalOffset(leading, offset)[0]!.x,
    );
    expect(presentationIndicatorX()).toBeCloseTo(expectedXs[0]!, 0);
    const pressRight = () => {
      const event = new KeyboardEvent("keydown", {
        key: "ArrowRight",
        bubbles: true,
        cancelable: true,
      });
      root.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    };
    pressRight();
    expect(presentationIndicatorX()).toBeCloseTo(expectedXs[1]!, 0);
    // The next stop is the shell end, i.e. content-first: no second stop at
    // the same boundary.
    pressRight();
    expect(presentationIndicatorX()).toBeNull();
    editor.read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if (!$isRangeSelection(selection)) return;
      expect(selection.isCollapsed()).toBe(true);
      expect(selection.anchor.key).toBe(contentKey);
      expect(selection.anchor.offset).toBe(0);
    });
  });

  it.each([
    ["a character", "x"],
    ["Enter", "{Enter}"],
  ] as const)(
    "keeps a NodeSelection of several whole owners inert to trusted %s",
    async (_label, keys) => {
      const { editor, ownerKeys } = createBrowserFixture({ shape: "whole" });
      editor.update(
        () => {
          const selection = $createNodeSelection();
          for (const key of ownerKeys) selection.add(key);
          $setSelection(selection);
        },
        { discrete: true },
      );
      await userEvent.keyboard(keys);
      expect(editor.read(() => $getRoot().getTextContent())).toBe("A20B30C");
      editor.read(() => {
        const selection = $getSelection();
        expect($isNodeSelection(selection)).toBe(true);
        expect(
          selection
            ?.getNodes()
            .map((node) => node.getKey())
            .sort(),
        ).toEqual([...ownerKeys].sort());
      });
    },
  );

  it("lets Lexical materialize a native composition host after an owner-after edge", async () => {
    const { editor, root } = createBrowserFixture();

    await clickPartGlyphHalf(part(root, "trailing"), "last");
    const beforeComposition = editor.getEditorState().read(() => {
      const selection = $getSelection();
      if (!$isRangeSelection(selection)) return null;
      return {
        key: selection.anchor.key,
        offset: selection.anchor.offset,
        type: selection.anchor.type,
      };
    });
    expect(beforeComposition?.type).toBe("element");

    const start = new CompositionEvent("compositionstart", {
      bubbles: true,
      cancelable: true,
      data: "",
    });
    root.dispatchEvent(start);

    expect(start.defaultPrevented).toBe(false);
    expect(editor.isComposing()).toBe(true);
    editor.getEditorState().read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if (!$isRangeSelection(selection)) return;
      expect(selection.isCollapsed()).toBe(true);
      expect(selection.anchor.type).toBe("text");
    });

    root.dispatchEvent(
      new CompositionEvent("compositionend", {
        bubbles: true,
        cancelable: true,
        data: "中",
      }),
    );
    // Firefox and WebKit intentionally defer Lexical's composition teardown
    // to their browser-specific input/keydown tail. This test owns only the
    // structural-boundary -> native composition-host handoff; asserting an
    // immediate idle state here would encode Chromium's event order as a
    // cross-browser contract.
  });
});

function createBrowserFixture(
  options: Readonly<{ shape?: "mixed" | "field" | "whole" }> = {},
): Readonly<{
  readonly editor: ReturnType<typeof createEditor>;
  readonly root: HTMLElement;
  readonly paragraphKey: string;
  readonly afterKey: string;
  readonly contentKey: string;
  readonly ownerKeys: readonly string[];
  readonly unregisterPolicy: () => void;
}> {
  fixtureShape = options.shape ?? "mixed";
  const textNavigation = fixtureShape === "field";
  const editor = createEditor({ extensions: [BrowserFixtureExtension] });
  cleanups.push(() => editor.dispose());
  const unregister = registerDomInlineCaretPolicy(editor, {
    id: POLICY_ID,
    resolveOwnerAccess(_editor, target) {
      return target.instanceId === INSTANCE_ID
        ? textNavigation
          ? { status: "active", content: "editable", contentNavigation: "text" }
          : fixtureShape === "whole"
            ? { status: "active", content: "editable", ownerSelection: "whole" }
            : { status: "active", content: "editable" }
        : { status: "inactive" };
    },
  });
  cleanups.push(unregister);
  const root = document.createElement("div");
  root.style.cssText = "font:16px/24px monospace;width:320px;";
  root.setAttribute("contenteditable", "true");
  root.setAttribute("aria-readonly", "false");
  root.setAttribute("role", "textbox");
  root.setAttribute("aria-multiline", "true");
  root.setAttribute("tabindex", "0");
  document.body.append(root);
  editor.setRootElement(root);
  let paragraphKey = "";
  let afterKey = "";
  let contentKey = "";
  const ownerKeys: string[] = [];
  editor.update(
    () => {
      const content = $createTextNode("20");
      contentKey = content.getKey();
      const field = $createBrowserInlineCaretNode().append(content);
      const after = $createTextNode("B");
      afterKey = after.getKey();
      ownerKeys.push(field.getKey());
      const paragraph = $createParagraphNode().append(
        $createTextNode("A"),
        field,
        after,
      );
      if (fixtureShape === "whole") {
        const second = $createBrowserInlineCaretNode().append(
          $createTextNode("30"),
        );
        ownerKeys.push(second.getKey());
        paragraph.append(second, $createTextNode("C"));
      }
      paragraphKey = paragraph.getKey();
      $getRoot().clear().append(paragraph);
      after.selectEnd();
    },
    { discrete: true },
  );
  root.focus({ preventScroll: true });
  editor.focus();
  return Object.freeze({
    editor,
    root,
    paragraphKey,
    afterKey,
    contentKey,
    ownerKeys: Object.freeze(ownerKeys),
    unregisterPolicy: unregister,
  });
}

function sourceFreePart(
  id: string,
  text: string,
  start: "owner-before" | "presentation-after" | "content-last",
  end: "presentation-before" | "owner-after" | "content-first",
): HTMLElement {
  const part = document.createElement("span");
  part.setAttribute(SOEDITOR_INLINE_CARET_PART_ATTRIBUTE, id);
  part.setAttribute(SOEDITOR_INLINE_CARET_START_ATTRIBUTE, start);
  part.setAttribute(
    SOEDITOR_INLINE_CARET_INTERIOR_ATTRIBUTE,
    id === "leading" ? "presentation-before" : "presentation-after",
  );
  part.setAttribute(SOEDITOR_INLINE_CARET_END_ATTRIBUTE, end);
  part.setAttribute("contenteditable", "false");
  part.textContent = text;
  return part;
}

function contentPart(): HTMLElement {
  const content = document.createElement("span");
  content.setAttribute(SOEDITOR_INLINE_CARET_CONTENT_ATTRIBUTE, "");
  content.setAttribute(SOEDITOR_INLINE_CARET_PART_ATTRIBUTE, "content");
  content.setAttribute(SOEDITOR_INLINE_CARET_START_ATTRIBUTE, "content-first");
  content.setAttribute(SOEDITOR_INLINE_CARET_END_ATTRIBUTE, "content-last");
  return content;
}

function mixedPresentationPart(): HTMLElement {
  const part = document.createElement("span");
  part.setAttribute(SOEDITOR_INLINE_CARET_PART_ATTRIBUTE, "mixed");
  part.setAttribute(
    SOEDITOR_INLINE_CARET_START_ATTRIBUTE,
    "presentation-before",
  );
  part.setAttribute(
    SOEDITOR_INLINE_CARET_INTERIOR_ATTRIBUTE,
    "presentation-before",
  );
  part.setAttribute(SOEDITOR_INLINE_CARET_END_ATTRIBUTE, "presentation-before");
  part.setAttribute("contenteditable", "false");
  part.textContent = "AאבB";
  return part;
}

function part(root: HTMLElement, id: string): HTMLElement {
  const element = root.querySelector<HTMLElement>(
    `[${SOEDITOR_INLINE_CARET_PART_ATTRIBUTE}="${id}"]`,
  );
  if (element === null) throw new Error(`missing browser fixture ${id}`);
  return element;
}

async function clickPartGlyphHalf(
  element: HTMLElement,
  edge: "first" | "last",
): Promise<void> {
  const text = element.firstChild;
  const length = text?.textContent?.length ?? 0;
  if (text === null || length === 0) throw new Error("missing part text");
  const range = document.createRange();
  if (edge === "first") {
    range.setStart(text, 0);
    range.setEnd(text, 1);
  } else {
    range.setStart(text, length - 1);
    range.setEnd(text, length);
  }
  const rect = range.getBoundingClientRect();
  const clientX = rect.left + rect.width * (edge === "first" ? 0.25 : 0.75);
  const clientY = rect.top + rect.height / 2;
  const init = {
    bubbles: true,
    cancelable: true,
    button: 0,
    clientX,
    clientY,
  } as const;
  const down = new MouseEvent("mousedown", init);
  element.dispatchEvent(down);
  expect(down.defaultPrevented).toBe(true);
  element.dispatchEvent(new MouseEvent("mouseup", init));
  const click = new MouseEvent("click", init);
  element.dispatchEvent(click);
  expect(click.defaultPrevented).toBe(true);
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}

async function clickPartAtClientX(
  element: HTMLElement,
  clientX: number,
): Promise<void> {
  const rect = element.getBoundingClientRect();
  const init = {
    bubbles: true,
    cancelable: true,
    button: 0,
    clientX,
    clientY: rect.top + rect.height / 2,
  } as const;
  const down = new MouseEvent("mousedown", init);
  element.dispatchEvent(down);
  expect(down.defaultPrevented).toBe(true);
  element.dispatchEvent(new MouseEvent("mouseup", init));
  const click = new MouseEvent("click", init);
  element.dispatchEvent(click);
  expect(click.defaultPrevented).toBe(true);
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}

function mixedGraphemePhysicalEdges(element: HTMLElement): readonly number[] {
  const text = element.firstChild;
  const value = text?.textContent ?? "";
  if (text === null || value.length === 0) return Object.freeze([]);
  const boundaries = new Set<number>([0, value.length]);
  for (const segment of new Intl.Segmenter(undefined, {
    granularity: "grapheme",
  }).segment(value)) {
    boundaries.add(segment.index);
    boundaries.add(segment.index + segment.segment.length);
  }
  const ordered = [...boundaries].sort((left, right) => left - right);
  const xs = new Set<number>();
  for (let index = 0; index + 1 < ordered.length; index += 1) {
    const range = document.createRange();
    range.setStart(text, ordered[index]!);
    range.setEnd(text, ordered[index + 1]!);
    const rect = range.getBoundingClientRect();
    xs.add(rect.left);
    xs.add(rect.right);
  }
  return Object.freeze([...xs].sort((left, right) => left - right));
}

function presentationIndicatorX(): number | null {
  const indicator = document.body.querySelector<HTMLElement>(
    "[data-soeditor-inline-caret-boundary-indicator]",
  );
  if (indicator === null) return null;
  const value = Number.parseFloat(indicator.style.left);
  return Number.isFinite(value) ? value : null;
}

async function selectTextEnd(
  editor: ReturnType<typeof createEditor>,
  key: string,
) {
  editor.update(
    () => {
      const node = $getRoot()
        .getAllTextNodes()
        .find((candidate) => candidate.getKey() === key);
      if (node === undefined)
        throw new Error("missing browser fixture text node");
      node.selectEnd();
    },
    { discrete: true },
  );
  await Promise.resolve();
}

function expectCollapsedPoint(
  editor: ReturnType<typeof createEditor>,
  key: string,
  offset: number,
): void {
  editor.getEditorState().read(() => {
    const selection = $getSelection();
    expect($isRangeSelection(selection)).toBe(true);
    if (!$isRangeSelection(selection)) return;
    expect(selection.isCollapsed()).toBe(true);
    expect(selection.anchor).toMatchObject({ key, offset, type: "element" });
    expect(selection.focus).toMatchObject({ key, offset, type: "element" });
  });
}
