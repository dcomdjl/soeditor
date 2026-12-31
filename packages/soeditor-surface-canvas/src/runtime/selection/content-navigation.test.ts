import { describe, expect, it } from "vitest";
import {
  $create,
  $createNodeSelection,
  $createParagraphNode,
  $createRangeSelection,
  $createTextNode,
  $getRoot,
  $setSelection,
  createEditor,
  ElementNode,
  type TextNode,
} from "lexical";
import { stackBlocks, type DocumentLayout } from "@soeditor/render-kernel";
import {
  createDeterministicLayoutOptions,
  createDeterministicUnpositionedBlock,
} from "../layout/layout.test-support.js";
import {
  $readCanvasInlineOwnerArrowContext,
  $resolveCanvasInlineOwnerArrow,
} from "./content-navigation.js";

/** Owner-geometry decision; `proven` stands for any SkParagraph next stop. */
function arrow(layout: DocumentLayout, side: "left" | "right", proven = true) {
  const point = { blockKey: "unused", offset: 0 };
  return $resolveCanvasInlineOwnerArrow(
    layout,
    side,
    null,
    proven
      ? {
          anchor: point,
          focus: point,
          focusAffinity: "downstream",
          preferredX: null,
        }
      : null,
  );
}

class TextContentOwner extends ElementNode {
  $config() {
    return this.config("text-content-owner", { extends: ElementNode });
  }

  isInline() {
    return true;
  }
}

type OwnerMode = "text" | "whole" | "text-whole";

interface Fixture {
  readonly layout: DocumentLayout;
  readonly ownerKey: string;
  readonly before: TextNode;
  readonly value: TextNode;
  readonly after: TextNode;
  readonly owner: TextContentOwner;
}

/** `A` + owner(prefix shell, `text`, suffix shell) + `B` in one paragraph. */
function withOwner(
  text: string,
  mode: OwnerMode,
  check: (fixture: Fixture) => void,
) {
  const editor = createEditor({
    nodes: [TextContentOwner],
    onError(error) {
      throw error;
    },
  });
  const options = createDeterministicLayoutOptions({ contentWidth: 1_000 });
  try {
    editor.update(
      () => {
        const paragraph = $createParagraphNode();
        const owner = $create(TextContentOwner);
        const before = $createTextNode("A");
        const value = $createTextNode(text);
        const after = $createTextNode("B");
        paragraph.append(before, owner.append(value), after);
        $getRoot().append(paragraph);

        const prefix = "前缀[";
        const suffix = "]后缀";
        const ownerStart = 1;
        const contentStart = ownerStart + prefix.length;
        const contentEnd = contentStart + text.length;
        const ownerEnd = contentEnd + suffix.length;
        const displayText = "A" + prefix + text + suffix + "B";
        const ownerKey = owner.getKey();
        const run = { key: ownerKey, start: ownerStart, end: ownerEnd };
        const layout = stackBlocks(
          [
            {
              ...createDeterministicUnpositionedBlock({
                key: paragraph.getKey(),
                text: displayText,
                options,
              }),
              textNodeKeys: [before.getKey(), value.getKey(), after.getKey()],
              textNodeRanges: [
                { start: 0, end: 1 },
                { start: contentStart, end: contentEnd },
                { start: ownerEnd, end: ownerEnd + 1 },
              ],
              ...(mode === "whole"
                ? {}
                : {
                    inlineContentNavigationRuns: [
                      { ...run, contentStart, contentEnd },
                    ],
                  }),
              ...(mode === "text"
                ? {}
                : {
                    nodeSelectionRuns: [
                      {
                        ...run,
                        contentStart,
                        contentEnd,
                        ownerSelection: "whole" as const,
                        ...(mode === "text-whole"
                          ? { contentNavigation: "text" as const }
                          : {}),
                      },
                    ],
                  }),
            },
          ],
          options,
        );
        check({ layout, ownerKey, before, value, after, owner });
      },
      { discrete: true },
    );
  } finally {
    options.graphicsProvider.dispose();
  }
}

describe("Canvas inline owner Arrow context", () => {
  it("enters a text content owner on its content edges from either side", () => {
    withOwner("内容", "text", ({ layout, ownerKey, before, after }) => {
      before.select(1, 1);
      expect(arrow(layout, "right")).toEqual({
        kind: "action",
        ownerKey,
        action: "content-first",
        origin: "outside",
      });
      // Moving away from the owner is plain text navigation.
      expect(arrow(layout, "left")).toBeNull();
      after.select(0, 0);
      expect(arrow(layout, "left")).toEqual({
        kind: "action",
        ownerKey,
        action: "content-last",
        origin: "outside",
      });
    });
  });

  it.each(["内容", "内", "👩‍💻"])(
    "leaves %s only through the content edge on the travel side",
    (text) => {
      withOwner(text, "text", ({ layout, ownerKey, value }) => {
        value.select(0, 0);
        expect(arrow(layout, "left")).toEqual({
          kind: "action",
          ownerKey,
          action: "owner-before",
          origin: "content",
        });
        expect(arrow(layout, "right")).toEqual({
          kind: "native",
          ownerKey,
          step: "content-inward",
        });
        expect(arrow(layout, "right", false)).toEqual({
          kind: "blocked",
        });
        value.select(text.length, text.length);
        expect(arrow(layout, "right")).toEqual({
          kind: "action",
          ownerKey,
          action: "owner-after",
          origin: "content",
        });
      });
    },
  );

  it("steps inward when a reversed bidi run puts content beyond the owner edge", () => {
    withOwner("内容", "text", ({ layout, ownerKey, value }) => {
      value.select(0, 0);
      const blockKey = layout.blocks[0]!.key;
      const contentStart = 1 + "前缀[".length;
      const at = (offset: number) => ({ blockKey, offset });
      const current = {
        anchor: at(contentStart),
        focus: at(contentStart),
        collapsed: true,
      };
      // SkParagraph proved ArrowLeft lands inside the content run.
      const inside = {
        anchor: at(contentStart + 1),
        focus: at(contentStart + 1),
        focusAffinity: "downstream" as const,
        preferredX: null,
      };
      expect(
        $resolveCanvasInlineOwnerArrow(layout, "left", current, inside),
      ).toEqual({ kind: "native", ownerKey, step: "content-inward" });
      // ...and the opposite step leaves the content through this edge.
      const outside = { ...inside, anchor: at(0), focus: at(0) };
      expect(
        $resolveCanvasInlineOwnerArrow(layout, "right", current, outside),
      ).toEqual({
        kind: "action",
        ownerKey,
        action: "owner-before",
        origin: "content",
      });
    });
  });

  it("keeps interior content movement native", () => {
    withOwner("内容", "text", ({ layout, ownerKey, value }) => {
      value.select(1, 1);
      expect(arrow(layout, "left")).toEqual({
        kind: "native",
        ownerKey,
        step: "content-interior",
      });
    });
  });

  it("leaves an empty owner through the edge on the travel side", () => {
    withOwner("", "text", ({ layout, owner }) => {
      // Empty content resolves both content edges to the owner element point.
      const selection = $createRangeSelection();
      selection.anchor.set(owner.getKey(), 0, "element");
      selection.focus.set(owner.getKey(), 0, "element");
      $setSelection(selection);
      expect(arrow(layout, "left")).toMatchObject({
        kind: "action",
        action: "owner-before",
      });
      expect(arrow(layout, "right")).toMatchObject({
        kind: "action",
        action: "owner-after",
      });
    });
  });

  it("exits a selected text owner by physical side", () => {
    withOwner("内容", "text", ({ layout, ownerKey }) => {
      const selection = $createNodeSelection();
      selection.add(ownerKey);
      $setSelection(selection);
      expect(arrow(layout, "right")).toEqual({
        kind: "action",
        ownerKey,
        action: "owner-after",
        origin: "selection",
      });
    });
  });

  it("selects a whole owner only from a caret touching its edge", () => {
    withOwner("内容", "whole", ({ layout, ownerKey, before, after, value }) => {
      before.select(1, 1);
      expect(arrow(layout, "right")).toEqual({
        kind: "select-owner",
        ownerKey,
        origin: "outside",
        edge: "before",
      });
      before.select(0, 0);
      expect(arrow(layout, "right")).toBeNull();
      after.select(0, 0);
      expect(arrow(layout, "left")).toEqual({
        kind: "select-owner",
        ownerKey,
        origin: "outside",
        edge: "after",
      });
      value.select(2, 2);
      expect(arrow(layout, "right")).toEqual({
        kind: "select-owner",
        ownerKey,
        origin: "content",
        edge: "after",
      });
      value.select(1, 1);
      expect(arrow(layout, "right")).toBeNull();
      const selection = $createNodeSelection();
      selection.add(ownerKey);
      $setSelection(selection);
      expect(arrow(layout, "left")).toEqual({
        kind: "exit-owner",
        ownerKey,
        edge: "before",
      });
    });
  });

  it("lets text content navigation win over whole-owner selection", () => {
    withOwner("内容", "text-whole", ({ layout, ownerKey, before, value }) => {
      before.select(1, 1);
      expect($readCanvasInlineOwnerArrowContext(layout)).toMatchObject({
        kind: "collapsed",
        next: {
          key: ownerKey,
          content: "editable",
          contentNavigation: "text",
          ownerSelection: "whole",
          outward: { before: "left", after: "right" },
        },
      });
      expect(arrow(layout, "right")).toEqual({
        kind: "action",
        ownerKey,
        action: "content-first",
        origin: "outside",
      });
      value.select(2, 2);
      expect(arrow(layout, "right")).toEqual({
        kind: "action",
        ownerKey,
        action: "owner-after",
        origin: "content",
      });
    });
  });
});
