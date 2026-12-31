import { describe, expect, it } from "vitest";
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  DecoratorNode,
  ElementNode,
  type EditorConfig,
  type SerializedElementNode,
  type SerializedLexicalNode,
} from "lexical";
import {
  defineExtension,
  getExtensionDependencyFromEditor,
} from "@lexical/extension";
import {
  compileParagraphRasterDisplayList,
  hitTestLayout,
  type CanvasBlockFloat,
} from "@soeditor/render-kernel";
import {
  createCanvasTestEditor,
  layoutEditorStateForTest,
} from "../../testing.js";
import { defineCanvasNodeAdapter } from "../../extension/canvas-node-adapter.js";
import { CanvasSurfaceExtension } from "../../extension/canvas-surface-extension.js";

class TestFloatLeafNode extends DecoratorNode<null> {
  __boxWidth: number;
  __boxHeight: number;
  __side: "start" | "end";

  static getType(): string {
    return "test-float-leaf";
  }

  static clone(node: TestFloatLeafNode): TestFloatLeafNode {
    return new TestFloatLeafNode(
      node.__boxWidth,
      node.__boxHeight,
      node.__side,
      node.getKey(),
    );
  }

  constructor(
    boxWidth = 120,
    boxHeight = 40,
    side: "start" | "end" = "start",
    key?: string,
  ) {
    super(key);
    this.__boxWidth = boxWidth;
    this.__boxHeight = boxHeight;
    this.__side = side;
  }

  createDOM(): HTMLElement {
    return document.createElement("span");
  }

  updateDOM(): false {
    return false;
  }

  decorate(): null {
    return null;
  }

  static importJSON(): TestFloatLeafNode {
    return new TestFloatLeafNode();
  }

  override exportJSON(): SerializedLexicalNode {
    return {
      type: "test-float-leaf",
      version: 1,
    };
  }
}

class TestFloatBoxNode extends ElementNode {
  __side: "start" | "end";
  __gap: number;

  static getType(): string {
    return "test-float-box";
  }

  static clone(node: TestFloatBoxNode): TestFloatBoxNode {
    return new TestFloatBoxNode(node.__side, node.__gap, node.getKey());
  }

  constructor(side: "start" | "end" = "start", gap = 12, key?: string) {
    super(key);
    this.__side = side;
    this.__gap = gap;
  }

  createDOM(_config: EditorConfig): HTMLElement {
    return document.createElement("div");
  }

  updateDOM(): false {
    return false;
  }

  static importJSON(): TestFloatBoxNode {
    return new TestFloatBoxNode();
  }

  override exportJSON(): SerializedElementNode {
    return {
      ...super.exportJSON(),
      type: "test-float-box",
      version: 1,
    };
  }
}

function createFloatBox(
  side: "start" | "end",
  gap: number,
  width: number,
  height: number,
): TestFloatBoxNode {
  return new TestFloatBoxNode(side, gap).append(
    new TestFloatLeafNode(width, height, side),
  );
}

function createFloatExtension(floatOverride?: CanvasBlockFloat) {
  const leafAdapter = defineCanvasNodeAdapter({
    id: "fixture/TestFloatLeaf",
    node: TestFloatLeafNode,
    editing: "atomic",
    project(node, context) {
      return context.atom(node, {
        visual: [
          {
            kind: "image",
            src: "/float-fixture.png",
            alt: "Float fixture",
            width: node.__boxWidth,
            height: node.__boxHeight,
            fit: "contain",
          },
        ],
        flowStyle: {
          textWrap: "break-text",
          alignment: node.__side,
        },
      });
    },
  });

  const boxAdapter = defineCanvasNodeAdapter({
    id: "fixture/TestFloatBox",
    node: TestFloatBoxNode,
    editing: "children",
    project(node, context) {
      const floatSpec: CanvasBlockFloat = floatOverride ?? {
        side: node.__side,
        gap: node.__gap,
      };
      const firstChild = node.getFirstChild();
      const width =
        firstChild instanceof TestFloatLeafNode ? firstChild.__boxWidth : 120;
      const direction = node.getDirection();
      return context.blockContainer(node, {
        width,
        ...(direction === null ? {} : { direction }),
        children: context.projectChildren(node),
        float: floatSpec,
      });
    },
  });

  return defineExtension({
    name: "@fixture/test-float-box",
    dependencies: [CanvasSurfaceExtension],
    nodes: [TestFloatBoxNode, TestFloatLeafNode],
    afterRegistration(editor) {
      const output = getExtensionDependencyFromEditor(
        editor,
        CanvasSurfaceExtension,
      ).output;
      const releaseLeaf = output.registerNodeAdapter(leafAdapter);
      const releaseBox = output.registerNodeAdapter(boxAdapter);
      return () => {
        releaseBox();
        releaseLeaf();
      };
    },
  });
}

function createFloatEditor(
  setup: (root: ReturnType<typeof $getRoot>) => void,
  floatOverride?: CanvasBlockFloat,
) {
  const editor = createCanvasTestEditor({
    extensions: [createFloatExtension(floatOverride)],
  });
  editor.update(
    () => {
      const root = $getRoot();
      root.clear();
      setup(root);
    },
    { discrete: true },
  );
  return editor;
}

describe("Canvas block float multi-line text wrapping", () => {
  it("wraps a multi-line paragraph into two SkParagraph bands beside and below a start float", () => {
    const editor = createFloatEditor((root) => {
      const floatBox = createFloatBox("start", 12, 120, 40);
      const paragraph = $createParagraphNode().append(
        $createTextNode(
          "AlphaBetaGammaDeltaEpsilonZetaEtaThetaIotaKappaLambdaMuNuXiOmicronPiRhoSigmaTauUpsilon",
        ),
      );
      root.append(floatBox, paragraph);
    });

    try {
      const options = {
        width: 400,
        padding: 0,
        lineHeight: 20,
        measureText: (text: string) => text.length * 10,
      };
      const layout = layoutEditorStateForTest(editor, options);
      try {
        expect(layout.blockIndex.floatIndices).toEqual([0]);
        const floatBlock = layout.blocks[0]!;
        const textBlock = layout.blocks[1]!;

        expect(floatBlock.float).toEqual({ side: "left", gap: 12 });
        expect(floatBlock.box.borderBox).toEqual({
          x: 0,
          y: 0,
          width: 120,
          height: 40,
        });

        expect(textBlock.floatWrapped).toBe(true);
        expect(textBlock.paragraph?.bands).toHaveLength(2);
        const [band0, band1] = textBlock.paragraph!.bands!;
        // First band sits beside float: x = 120 + 12 = 132, width = 400 - 132 = 268.
        expect(band0!.x).toBe(132);
        expect(band0!.y).toBe(0);
        expect(band0!.width).toBe(268);
        expect(band0!.paragraph.lines.length).toBeGreaterThanOrEqual(2);
        // Second band expands back to full width below float: x = 0, width = 400.
        expect(band1!.x).toBe(0);
        expect(band1!.width).toBe(400);
        expect(band1!.y).toBeGreaterThanOrEqual(40);

        // Hit-testing inside float borderBox hits float container/child before text flow.
        const floatHit = hitTestLayout(layout, 50, 20);
        expect(floatHit).not.toBeNull();
        expect(floatHit!.block.key).not.toBe(textBlock.key);
        // Hit-testing beside float hits band 0 of wrapped paragraph.
        const besideHit = hitTestLayout(layout, 160, 10);
        expect(besideHit!.block.key).toBe(textBlock.key);
        expect(besideHit!.offset).toBeGreaterThan(0);
        // Hit-testing below float hits band 1 of wrapped paragraph at x = 20.
        const belowHit = hitTestLayout(layout, 20, band1!.y + 10);
        expect(belowHit!.block.key).toBe(textBlock.key);
        expect(belowHit!.offset).toBeGreaterThanOrEqual(band1!.start);

        // Caret and selection span cleanly across the band seam.
        const seamOffset = band1!.start;
        const caretBeforeSeam = textBlock.paragraph!.caretRect(
          seamOffset - 1,
          "downstream",
        );
        const caretAtSeam = textBlock.paragraph!.caretRect(
          seamOffset,
          "downstream",
        );
        expect(caretBeforeSeam.rect.x).toBeGreaterThanOrEqual(132);
        expect(caretAtSeam.rect.x).toBeLessThan(20);
        expect(caretAtSeam.rect.y).toBeGreaterThanOrEqual(band1!.y);

        const selRects = textBlock.paragraph!.selectionRects({
          start: Math.max(0, seamOffset - 4),
          end: seamOffset + 4,
        }).rects;
        expect(selRects.length).toBeGreaterThanOrEqual(2);
        expect(selRects[0]!.x).toBeGreaterThanOrEqual(132);
        expect(selRects[selRects.length - 1]!.x).toBeLessThan(20);

        // Visual caret neighbor crosses seam in both directions.
        const forward = textBlock.paragraph!.visualCaretNeighbor(
          seamOffset - 1,
          "downstream",
          "right",
        );
        expect(forward?.sourceOffset).toBe(seamOffset);
        const backward = textBlock.paragraph!.visualCaretNeighbor(
          seamOffset,
          "downstream",
          "left",
        );
        expect(backward?.sourceOffset).toBe(seamOffset - 1);

        // Raster display list emits one command per band with distinct offsets.
        const bandArtifacts = new Set([
          band0!.paragraphResource.artifact,
          band1!.paragraphResource.artifact,
        ]);
        const displayList = compileParagraphRasterDisplayList({
          layout,
          dpr: 1,
          zoom: 1,
        }).commands.filter((command) => bandArtifacts.has(command.resource));
        expect(displayList).toHaveLength(2);
        expect(displayList[0]!.x).toBe(132);
        expect(displayList[1]!.x).toBe(0);
        expect(displayList[1]!.y).toBe(band1!.y);
      } finally {
        for (const block of layout.blocks) {
          block.paragraph?.dispose();
        }
      }
    } finally {
      editor.dispose();
    }
  });

  it("positions an end float on the right in LTR and wraps text on the left, flipping logically in RTL", () => {
    const ltrEditor = createFloatEditor((root) => {
      root.append(
        createFloatBox("end", 16, 100, 40),
        $createParagraphNode().append($createTextNode("Short wrapped text")),
      );
    });
    try {
      const options = {
        width: 400,
        padding: 0,
        lineHeight: 20,
        measureText: (text: string) => text.length * 10,
      };
      const layout = layoutEditorStateForTest(ltrEditor, options);
      try {
        const floatBlock = layout.blocks[0]!;
        const textBlock = layout.blocks[1]!;
        expect(floatBlock.float).toEqual({ side: "right", gap: 16 });
        expect(floatBlock.box.borderBox.x).toBe(300);
        expect(textBlock.floatWrapped).toBe(true);
        expect(textBlock.paragraph?.bands).toHaveLength(1);
        expect(textBlock.paragraph!.bands![0]!.x).toBe(0);
        expect(textBlock.paragraph!.bands![0]!.width).toBe(284);
        // Trailing float taller than single-line text is enclosed by flow height.
        expect(layout.height).toBeGreaterThanOrEqual(40);
      } finally {
        for (const block of layout.blocks) {
          block.paragraph?.dispose();
        }
      }
    } finally {
      ltrEditor.dispose();
    }

    const rtlEditor = createFloatEditor((root) => {
      const floatBox = createFloatBox("start", 12, 100, 40);
      floatBox.setDirection("rtl");
      const p = $createParagraphNode().append($createTextNode("RTL text"));
      p.setDirection("rtl");
      root.append(floatBox, p);
    });
    try {
      const options = {
        width: 400,
        padding: 0,
        lineHeight: 20,
        measureText: (text: string) => text.length * 10,
      };
      const layout = layoutEditorStateForTest(rtlEditor, options);
      try {
        // In RTL, logical "start" resolves to physical "right".
        expect(layout.blocks[0]!.float).toEqual({ side: "right", gap: 12 });
        expect(layout.blocks[0]!.box.borderBox.x).toBe(300);
      } finally {
        for (const block of layout.blocks) {
          block.paragraph?.dispose();
        }
      }
    } finally {
      rtlEditor.dispose();
    }
  });

  it("clears a following paragraph below the float when remaining inline space is narrower than 48px", () => {
    const editor = createFloatEditor((root) => {
      // Float occupies 360px + 12px gap inside 400px container => only 28px left (< 48px).
      root.append(
        createFloatBox("start", 12, 360, 50),
        $createParagraphNode().append($createTextNode("Clears below float")),
      );
    });
    try {
      const options = {
        width: 400,
        padding: 0,
        lineHeight: 20,
        measureText: (text: string) => text.length * 10,
      };
      const layout = layoutEditorStateForTest(editor, options);
      try {
        const textBlock = layout.blocks[1]!;
        expect(textBlock.floatWrapped).toBeUndefined();
        expect(textBlock.box.borderBox.y).toBeGreaterThanOrEqual(50);
        expect(textBlock.box.contentBox.x).toBe(0);
      } finally {
        for (const block of layout.blocks) {
          block.paragraph?.dispose();
        }
      }
    } finally {
      editor.dispose();
    }
  });
});
