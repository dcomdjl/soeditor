// @vitest-environment happy-dom
import {
  $createLineBreakNode,
  $createParagraphNode,
  $createRangeSelection,
  $createTextNode,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  $setSelection,
} from "lexical";
import { describe, expect, it } from "vitest";
import { createEditor } from "@soeditor/core";
import {
  CANVAS_POINTER_DOUBLE_CLICK_COMMAND,
  CanvasSurfaceExtension,
} from "@soeditor/surface-canvas/extension";
import { attachDomSurface } from "@soeditor/surface-dom";
import {
  SELECT_WORD_AT_POINT_COMMAND,
  SELECT_WORD_AT_SELECTION_COMMAND,
  WordSelectionExtension,
} from "../index.js";

function readSelectedText(editor: ReturnType<typeof createEditor>): string {
  return editor.read(() => {
    const selection = $getSelection();
    return $isRangeSelection(selection) ? selection.getTextContent() : "";
  });
}

describe("WordSelectionExtension", () => {
  it("selects a complete word spanning multiple formatted TextNodes", () => {
    const editor = createEditor({
      namespace: "word-selection-cross-text",
      extensions: [CanvasSurfaceExtension, WordSelectionExtension],
    });
    let boldKey = "";
    editor.update(
      () => {
        const paragraph = $createParagraphNode();
        const first = $createTextNode("He");
        const second = $createTextNode("llo");
        second.toggleFormat("bold");
        const trailing = $createTextNode(" world");
        paragraph.append(first, second, trailing);
        $getRoot().append(paragraph);
        boldKey = second.getKey();
      },
      { discrete: true },
    );

    const handled = editor.dispatchCommand(SELECT_WORD_AT_POINT_COMMAND, {
      point: { key: boldKey, offset: 1, type: "text" },
      affinity: "downstream",
    });
    expect(handled).toBe(true);
    expect(readSelectedText(editor)).toBe("Hello");
    editor.dispose();
  });

  it("stops word selection at LineBreakNode and token TextNode boundaries", () => {
    const editor = createEditor({
      namespace: "word-selection-boundaries",
      extensions: [CanvasSurfaceExtension, WordSelectionExtension],
    });
    let beforeBreakKey = "";
    let tokenKey = "";
    editor.update(
      () => {
        const paragraph = $createParagraphNode();
        const beforeBreak = $createTextNode("alpha");
        const lineBreak = $createLineBreakNode();
        const afterBreak = $createTextNode("beta ");
        const token = $createTextNode("@alice").setMode("token");
        paragraph.append(beforeBreak, lineBreak, afterBreak, token);
        $getRoot().append(paragraph);
        beforeBreakKey = beforeBreak.getKey();
        tokenKey = token.getKey();
      },
      { discrete: true },
    );

    editor.dispatchCommand(SELECT_WORD_AT_POINT_COMMAND, {
      point: { key: beforeBreakKey, offset: 2, type: "text" },
    });
    expect(readSelectedText(editor)).toBe("alpha");

    editor.dispatchCommand(SELECT_WORD_AT_POINT_COMMAND, {
      point: { key: tokenKey, offset: 2, type: "text" },
    });
    expect(readSelectedText(editor)).toBe("@alice");
    editor.dispose();
  });

  it("supports SELECT_WORD_AT_SELECTION_COMMAND and element-end points", () => {
    const editor = createEditor({
      namespace: "word-selection-element-end",
      extensions: [CanvasSurfaceExtension, WordSelectionExtension],
    });
    let paragraphKey = "";
    editor.update(
      () => {
        const paragraph = $createParagraphNode();
        const text = $createTextNode("Google Docs style");
        paragraph.append(text);
        $getRoot().append(paragraph);
        paragraphKey = paragraph.getKey();
        const selection = $createRangeSelection();
        selection.anchor.set(text.getKey(), 8, "text");
        selection.focus.set(text.getKey(), 8, "text");
        $setSelection(selection);
      },
      { discrete: true },
    );

    expect(
      editor.dispatchCommand(SELECT_WORD_AT_SELECTION_COMMAND, undefined),
    ).toBe(true);
    expect(readSelectedText(editor)).toBe("Docs");

    expect(
      editor.dispatchCommand(SELECT_WORD_AT_POINT_COMMAND, {
        point: { key: paragraphKey, offset: 1, type: "element" },
        affinity: "upstream",
      }),
    ).toBe(true);
    expect(readSelectedText(editor)).toBe("style");
    editor.dispose();
  });

  it("handles CANVAS_POINTER_DOUBLE_CLICK_COMMAND identically to DOM dblclick", async () => {
    const canvasEditor = createEditor({
      namespace: "word-selection-canvas-parity",
      extensions: [CanvasSurfaceExtension, WordSelectionExtension],
    });
    const domEditor = createEditor({
      namespace: "word-selection-dom-parity",
      extensions: [CanvasSurfaceExtension, WordSelectionExtension],
    });

    let canvasTextKey = "";
    canvasEditor.update(
      () => {
        const paragraph = $createParagraphNode();
        const text = $createTextNode("Hello don't world");
        paragraph.append(text);
        $getRoot().append(paragraph);
        canvasTextKey = text.getKey();
      },
      { discrete: true },
    );

    const rootEl = document.createElement("div");
    document.body.appendChild(rootEl);
    const domSurface = attachDomSurface(domEditor, {
      mode: "dom",
      root: rootEl,
    });
    await domSurface.ready;

    let domTextKey = "";
    domEditor.update(
      () => {
        const paragraph = $createParagraphNode();
        const text = $createTextNode("Hello don't world");
        paragraph.append(text);
        $getRoot().append(paragraph);
        domTextKey = text.getKey();
        const selection = $createRangeSelection();
        selection.anchor.set(domTextKey, 8, "text");
        selection.focus.set(domTextKey, 8, "text");
        $setSelection(selection);
      },
      { discrete: true },
    );

    const canvasHandled = canvasEditor.dispatchCommand(
      CANVAS_POINTER_DOUBLE_CLICK_COMMAND,
      {
        blockKey: "block",
        point: { key: canvasTextKey, offset: 8, type: "text" },
        affinity: "downstream",
        event: new MouseEvent("dblclick", { button: 0, cancelable: true }),
      },
    );
    expect(canvasHandled).toBe(true);

    const domEvent = new MouseEvent("dblclick", {
      bubbles: true,
      cancelable: true,
      button: 0,
    });
    rootEl.dispatchEvent(domEvent);

    expect(readSelectedText(canvasEditor)).toBe("don't");
    expect(readSelectedText(domEditor)).toBe("don't");
    expect(domEvent.defaultPrevented).toBe(true);

    domSurface.dispose();
    await domSurface.closed;
    rootEl.remove();
    domEditor.dispose();
    canvasEditor.dispose();
  });

  it("ignores already defaultPrevented DOM dblclick events", async () => {
    const editor = createEditor({
      namespace: "word-selection-dom-prevented",
      extensions: [WordSelectionExtension],
    });
    const rootEl = document.createElement("div");
    document.body.appendChild(rootEl);
    const surface = attachDomSurface(editor, { mode: "dom", root: rootEl });
    await surface.ready;

    editor.update(
      () => {
        const paragraph = $createParagraphNode();
        const text = $createTextNode("Hello world");
        paragraph.append(text);
        $getRoot().append(paragraph);
        const selection = $createRangeSelection();
        selection.anchor.set(text.getKey(), 2, "text");
        selection.focus.set(text.getKey(), 2, "text");
        $setSelection(selection);
      },
      { discrete: true },
    );

    const event = new MouseEvent("dblclick", {
      bubbles: true,
      cancelable: true,
      button: 0,
    });
    event.preventDefault();
    rootEl.dispatchEvent(event);

    expect(readSelectedText(editor)).toBe("");

    surface.dispose();
    await surface.closed;
    rootEl.remove();
    editor.dispose();
  });
});
