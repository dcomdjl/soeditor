// @vitest-environment happy-dom

import { $createLinkNode, $isLinkNode, LinkNode } from "@lexical/link";
import {
  $createParagraphNode,
  $createTextNode,
  $getNodeByKey,
  $getRoot,
} from "lexical";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  attachTestSurface,
  createTestEditor,
  layoutEditorStateForTest,
} from "@soeditor/testing";

import { LinkExtension } from "../extension.js";

describe("@soeditor/link Canvas editing", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it("edits the real LinkNode TextNode through the Canvas input bridge", async () => {
    stubCanvas2dWithoutTextApi();
    const editor = createTestEditor(LinkExtension);
    let linkKey = "";
    editor.update(
      () => {
        const link = $createLinkNode("https://example.com");
        linkKey = link.getKey();
        const text = $createTextNode("example");
        link.append(text);
        $getRoot().clear().append($createParagraphNode().append(link));
        text.select(3, 3);
      },
      { discrete: true },
    );

    const container = document.createElement("div");
    Object.defineProperty(container, "clientWidth", { value: 320 });
    Object.defineProperty(container, "clientHeight", { value: 160 });
    document.body.appendChild(container);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 320, height: 160 },
    });

    try {
      await surface.ready;
      editor.setEditable(false);
      const readonlyEvent = new InputEvent("beforeinput", {
        bubbles: true,
        cancelable: true,
        inputType: "insertText",
        data: "?",
      });
      container.querySelector("textarea")!.dispatchEvent(readonlyEvent);
      editor.getEditorState().read(() => {
        const link = $getNodeByKey(linkKey);
        expect($isLinkNode(link)).toBe(true);
        expect((link as LinkNode).getTextContent()).toBe("example");
      });

      editor.setEditable(true);
      const event = new InputEvent("beforeinput", {
        bubbles: true,
        cancelable: true,
        inputType: "insertText",
        data: "!",
      });
      container.querySelector("textarea")!.dispatchEvent(event);

      expect(event.defaultPrevented).toBe(true);
      editor.getEditorState().read(() => {
        const link = $getNodeByKey(linkKey);
        expect($isLinkNode(link)).toBe(true);
        expect((link as LinkNode).getTextContent()).toBe("exa!mple");
      });
      const layout = layoutEditorStateForTest(editor);
      expect(layout.blocks[0]?.text).toBe("exa!mple");
      expect(
        layout.blocks[0]?.textRuns?.[0]?.textStyleLayers?.at(-1),
      ).toMatchObject({
        color: "#2563eb",
        textDecorations: ["underline"],
        textDecorationColor: "#2563eb",
        textDecorationStyle: "solid",
        textDecorationThickness: 1,
      });
    } finally {
      surface.dispose();
      editor.dispose();
    }
  });
});

function stubCanvas2dWithoutTextApi(): void {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
    function getContext(this: HTMLCanvasElement, id: string) {
      return id === "2d"
        ? ({
            fillStyle: "",
            setTransform() {},
            clearRect() {},
            fillRect() {},
            drawImage() {},
          } as unknown as CanvasRenderingContext2D)
        : null;
    },
  );
}
