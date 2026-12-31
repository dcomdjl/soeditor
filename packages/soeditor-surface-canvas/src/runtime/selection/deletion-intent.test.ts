import { describe, expect, it } from "vitest";
import {
  $create,
  $createTextNode,
  $getRoot,
  createEditor,
  ElementNode,
} from "lexical";
import { stackBlocks, type DocumentLayout } from "@soeditor/render-kernel";
import {
  createDeterministicLayoutOptions,
  createDeterministicUnpositionedBlock,
} from "../layout/layout.test-support.js";
import { readCanvasDeletionIntent } from "./deletion-intent.js";

class ValueOwner extends ElementNode {
  $config() {
    return this.config("value-owner", { extends: ElementNode });
  }
}

describe("Canvas source deletion endpoints", () => {
  it.each(["backward", "forward", "range", "reversed-range"] as const)(
    "keeps %s deletion endpoints in the real source beside decorations",
    (mode) => {
      const editor = createEditor({
        nodes: [ValueOwner],
        onError(error) {
          throw error;
        },
      });
      const options = createDeterministicLayoutOptions({ contentWidth: 500 });
      let layout: DocumentLayout;
      let textKey = "";
      editor.update(
        () => {
          const owner = $create(ValueOwner);
          const text = $createTextNode("ab");
          textKey = text.getKey();
          owner.append(text);
          $getRoot().append(owner);
          if (mode === "range") text.select(0, 2);
          else if (mode === "reversed-range") text.select(2, 0);
          else text.select(1, 1);
          layout = stackBlocks(
            [
              {
                ...createDeterministicUnpositionedBlock({
                  key: owner.getKey(),
                  text: "P[ab]S",
                  options,
                }),
                textNodeKeys: [textKey],
                textNodeRanges: [{ start: 2, end: 4 }],
                sourceRanges: [
                  {
                    key: owner.getKey(),
                    type: "element",
                    start: 0,
                    end: 2,
                    mapping: "node-boundary",
                    boundaryEdge: "before",

                    sourceStart: 0,
                    sourceEnd: 0,
                  },
                  {
                    key: textKey,
                    type: "text",
                    start: 2,
                    end: 4,
                    sourceStart: 0,
                    sourceEnd: 2,
                    mapping: "identity",
                  },
                  {
                    key: owner.getKey(),
                    type: "element",
                    start: 4,
                    end: 6,
                    mapping: "node-boundary",
                    boundaryEdge: "after",

                    sourceStart: 0,
                    sourceEnd: 0,
                  },
                ],
              },
            ],
            options,
          );
        },
        { discrete: true },
      );
      try {
        const result = readCanvasDeletionIntent(
          editor.getEditorState(),
          layout!,
          mode === "forward" ? "forward" : "backward",
          "character",
        );
        expect(result).toMatchObject({
          kind: "range",
          anchor: {
            key: textKey,
            type: "text",
            offset: mode === "forward" ? 1 : mode === "reversed-range" ? 2 : 0,
          },
          focus: {
            key: textKey,
            type: "text",
            offset: mode === "backward" ? 1 : mode === "reversed-range" ? 0 : 2,
          },
        });
      } finally {
        options.graphicsProvider.dispose();
      }
    },
  );
});
