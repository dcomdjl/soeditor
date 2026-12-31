import {
  defineExtension,
  getExtensionDependencyFromEditor,
} from "@lexical/extension";
import {
  $create,
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  ElementNode,
  ParagraphNode,
} from "lexical";
import { describe, expect, it } from "vitest";
import type {
  CanvasInlineContentStyle,
  CanvasInlineFormattingContext,
} from "@soeditor/render-kernel";
import { CanvasSurfaceExtension } from "../../extension/canvas-surface-extension.js";
import { defineCanvasNodeAdapter } from "../../extension/canvas-node-adapter.js";
import {
  createTestEditor,
  layoutEditorStateForTest,
  projectEditorStateForTest,
} from "../../testing.js";

class InlineFixture extends ElementNode {
  $config() {
    return this.config("inline-formatting-fixture", { extends: ElementNode });
  }
  isInline() {
    return true;
  }
}
class BlockFixture extends ParagraphNode {
  $config() {
    return this.config("block-framing-fixture", { extends: ParagraphNode });
  }
}
const FixtureExtension = defineExtension({
  name: "@soeditor/surface-canvas/InlineFormattingProjectionTest",
  nodes: () => [InlineFixture, BlockFixture],
});

function shell(key: string): CanvasInlineContentStyle {
  return {
    nodeSelection: "whole",
    contentCaret: "prefer-inside",
    contentTextStyle: { color: "#123456" },
    decorations: {
      before: [
        {
          id: "open",
          text: "[",
          source: { key, type: "node-boundary", edge: "before" },
          caret: { start: "owner-before", end: "content-first" },
        },
      ],
      after: [
        {
          id: "close",
          text: "]",
          source: { key, type: "node-boundary", edge: "after" },
          caret: { start: "content-last", end: "owner-after" },
        },
      ],
    },
  };
}

describe("inline formatting and block framing projection contracts", () => {
  it("snapshots inline dimensions and keeps real children in paragraph source flow", () => {
    const editor = createTestEditor(FixtureExtension);
    const dimensions = { width: 48, height: 60 };
    const remove = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    ).output.registerNodeAdapter(
      defineCanvasNodeAdapter({
        id: "fixture-inline",
        node: InlineFixture,
        editing: "children",
        project(node, context) {
          return context.inline(node, {
            ...shell(node.getKey()),
            formattingContext: dimensions,
          });
        },
      }),
    );
    try {
      editor.update(
        () => {
          $getRoot()
            .clear()
            .append(
              $createParagraphNode().append(
                $createTextNode("L"),
                $create(InlineFixture).append($createTextNode("abcdefgh")),
                $createTextNode("R"),
              ),
            );
        },
        { discrete: true },
      );
      const projection = projectEditorStateForTest(editor).children[0];
      if (projection?.kind !== "block") throw new Error("expected paragraph");
      const owner = projection.children[1];
      expect(owner).toMatchObject({
        kind: "inline",
        formattingContext: { width: 48, height: 60 },
        children: [{ kind: "text", text: "abcdefgh" }],
      });
      dimensions.width = 64;
      expect(owner).toMatchObject({
        formattingContext: { width: 48, height: 60 },
      });
      expect(
        Object.isFrozen(
          owner?.kind === "inline" ? owner.formattingContext : null,
        ),
      ).toBe(true);
      const block = layoutEditorStateForTest(editor, { width: 200 }).blocks[0]!;
      expect(
        block.sourceRanges?.filter(
          (range) => range.type === "text" && range.mapping !== "anchor",
        ),
      ).toHaveLength(3);
      expect(block.paragraph?.inlineContexts?.[0]?.paragraph.sourceText).toBe(
        "[abcdefgh]",
      );
    } finally {
      remove();
      editor.dispose();
    }
  });
  it("frames block children directly without repeating the owner source key", () => {
    const editor = createTestEditor(FixtureExtension);
    const remove = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    ).output.registerNodeAdapter(
      defineCanvasNodeAdapter({
        id: "fixture-block",
        node: BlockFixture,
        editing: "children",
        project(node, context) {
          return context.block(node, {
            content: shell(node.getKey()),
            width: 80,
            height: 60,
          });
        },
      }),
    );
    try {
      editor.update(
        () => {
          $getRoot()
            .clear()
            .append($create(BlockFixture).append($createTextNode("value")));
        },
        { discrete: true },
      );
      const projection = projectEditorStateForTest(editor).children[0];
      expect(projection).toMatchObject({
        kind: "block",
        width: 80,
        height: 60,
        children: [{ kind: "text", text: "value" }],
        content: { nodeSelection: "whole" },
      });
      const block = layoutEditorStateForTest(editor, { width: 200 }).blocks[0]!;
      expect(block.text).toBe("[value]");
      expect(block.box.contentBox).toMatchObject({ width: 80, height: 60 });
      expect(block.inlineContentCaretRuns).toEqual([
        { key: projection!.key, start: 1, end: 6, preference: "inside" },
      ]);
      expect(block.nodeSelectionRuns?.[0]).toMatchObject({
        key: projection!.key,
        start: 0,
        end: 7,
      });
    } finally {
      remove();
      editor.dispose();
    }
  });
  it.each([
    { width: -1 },
    { height: NaN },
    { width: "100%" },
    { width: 1, overflow: "hidden" },
  ])("rejects unsupported or invalid inline dimensions %o", (input) => {
    const editor = createTestEditor(FixtureExtension);
    const remove = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    ).output.registerNodeAdapter(
      defineCanvasNodeAdapter({
        id: "fixture-invalid",
        node: InlineFixture,
        editing: "children",
        project(node, context) {
          return context.inline(node, {
            formattingContext: input as CanvasInlineFormattingContext,
          });
        },
      }),
    );
    try {
      editor.update(
        () => {
          $getRoot()
            .clear()
            .append(
              $createParagraphNode().append(
                $create(InlineFixture).append($createTextNode("x")),
              ),
            );
        },
        { discrete: true },
      );
      expect(() => projectEditorStateForTest(editor)).toThrow(
        /inline formatting/,
      );
    } finally {
      remove();
      editor.dispose();
    }
  });
});
