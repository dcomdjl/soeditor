import {
  $createParagraphNode,
  $getRoot,
  $getState,
  $nodesOfType,
  $setState,
  createEditor,
  createState,
} from "lexical";
import { describe, expect, it, vi } from "vitest";

import { $createImageNode, ImageNode } from "../document/image-node.js";

const assetState = createState("image-serialization-asset", {
  parse: (value) => (typeof value === "string" ? value : ""),
});

describe("ImageNode serialized Lexical state", () => {
  it("round-trips official NodeState through export and parseEditorState", () => {
    const editor = createFixture();
    const serialized = editor.getEditorState().toJSON();
    expect(
      editor.read(() => $nodesOfType(ImageNode)[0]!.exportJSON().$),
    ).toEqual({ [assetState.key]: "asset-v1" });

    const parsed = editor.parseEditorState(JSON.stringify(serialized));

    expect(
      parsed.read(() => $getState($nodesOfType(ImageNode)[0]!, assetState)),
    ).toBe("asset-v1");
    expect(parsed.toJSON()).toEqual(serialized);
  });

  it("validates product fields before updating official NodeState", () => {
    const editor = createFixture();
    const previous = editor.getEditorState();
    editor.update(
      () => {
        const image = $nodesOfType(ImageNode)[0]!;
        expect(() =>
          image.updateFromJSON({
            ...image.exportJSON(),
            frame: { ...image.exportJSON().frame, width: NaN },
            $: { [assetState.key]: "rejected" },
          }),
        ).toThrow(/positive/u);
        expect($getState(image, assetState)).toBe("asset-v1");
      },
      { discrete: true },
    );
    expect(editor.getEditorState()).toBe(previous);
  });

  it("rejects incomplete persisted image definitions instead of filling old defaults", () => {
    const editor = createFixture();
    editor.update(
      () => {
        const serialized = $nodesOfType(ImageNode)[0]!.exportJSON();
        for (const property of ["asset", "frame"] as const) {
          const incomplete = { ...serialized };
          delete (incomplete as Record<string, unknown>)[property];
          expect(() => ImageNode.importJSON(incomplete)).toThrow(
            /serialized definition requires/,
          );
        }
      },
      { discrete: true },
    );
  });

  it.each(["type", "$", "customState"])(
    "rejects an accessor envelope property %s before invoking it",
    (property) => {
      const getter = vi.fn();
      const serialized = Object.defineProperty(
        { type: "image", version: 1, src: "/image.png", alt: "Image" },
        property,
        { enumerable: true, get: getter },
      );

      expect(() => ImageNode.importJSON(serialized as never)).toThrow();
      expect(getter).not.toHaveBeenCalled();
    },
  );
});

function createFixture() {
  const editor = createEditor({
    namespace: "image-serialization-test",
    nodes: [ImageNode],
    onError(error) {
      throw error;
    },
  });
  editor.update(
    () => {
      const image = $createImageNode({ src: "/image.png", alt: "Image" });
      $setState(image, assetState, "asset-v1");
      $getRoot().append($createParagraphNode().append(image));
    },
    { discrete: true },
  );
  return editor;
}
