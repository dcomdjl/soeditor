import {
  defineExtension,
  getExtensionDependencyFromEditor,
} from "@lexical/extension";
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  $isTextNode,
  DecoratorNode,
} from "lexical";
import { describe, expect, it } from "vitest";
import { createCanvasTestEditor } from "../../testing.js";
import { defineCanvasNodeAdapter } from "../../extension.js";
import {
  CanvasSurfaceExtension,
  getCanvasSurfaceRegistry,
} from "../../extension/canvas-surface-extension.js";
import { layoutEditorState } from "../../testing/layout-editor-state.js";
import { createDeterministicLayoutOptions } from "../layout/layout.test-support.js";
import { setCollapsedSelectionFromBlockOffset } from "../selection/selection-writer.js";
import { projectEditorState } from "./project-editor-state.js";

describe("additive inline presentation", () => {
  it("lays out readonly image adornments without adding an editable object or source", () => {
    const editor = createCanvasTestEditor();
    const options = createDeterministicLayoutOptions();
    let key = "";
    try {
      editor.update(
        () => {
          const text = $createTextNode("NEW");
          key = text.getKey();
          $getRoot().clear().append($createParagraphNode().append(text));
        },
        { discrete: true },
      );
      const canvas = getExtensionDependencyFromEditor(
        editor,
        CanvasSurfaceExtension,
      ).output;
      canvas.registerInlinePresentationSource({
        id: "test/readonly-preview",
        subscribe: () => () => {},
        $read: (node) =>
          $isTextNode(node)
            ? {
                decorations: {
                  before: [
                    {
                      id: "image",
                      text: "old image",
                      source: { type: "text", key: node.getKey(), offset: 0 },
                      visual: [
                        {
                          kind: "image",
                          src: "data:image/png;base64,aA==",
                          alt: "old image",
                          width: 32,
                          height: 24,
                        },
                      ],
                    },
                  ],
                },
              }
            : undefined,
      });
      const layout = layoutEditorState(editor.getEditorState(), options, {
        registry: getCanvasSurfaceRegistry(editor)!,
      });
      const block = layout.blocks[0]!;
      expect(block.atomRuns).toHaveLength(1);
      expect(block.atomRuns![0]).toMatchObject({ sourceFree: true });
      expect(block.atomRuns![0]!.key).not.toBe(key);
      expect(block.sourceRanges).toContainEqual(
        expect.objectContaining({
          key,
          mapping: "anchor",
          sourceStart: 0,
          sourceEnd: 0,
          start: 0,
          end: 9,
        }),
      );
      setCollapsedSelectionFromBlockOffset(editor, block, 4);
      editor.read(() => {
        const selection = $getSelection();
        expect($isRangeSelection(selection) && selection.anchor.key).toBe(key);
        expect($isRangeSelection(selection) && selection.anchor.offset).toBe(0);
        expect($getRoot().getTextContent()).toBe("NEW");
      });
    } finally {
      options.graphicsProvider.dispose();
      editor.dispose();
    }
  });

  it("removes a hidden text run from layout while its neighbours keep their source", () => {
    const editor = createCanvasTestEditor();
    const options = createDeterministicLayoutOptions();
    let hiddenKey = "";
    let afterKey = "";
    try {
      editor.update(
        () => {
          const hidden = $createTextNode("gone ").setFormat("bold");
          const after = $createTextNode("kept");
          hiddenKey = hidden.getKey();
          afterKey = after.getKey();
          $getRoot()
            .clear()
            .append(
              $createParagraphNode().append(
                $createTextNode("one "),
                hidden,
                after,
              ),
            );
        },
        { discrete: true },
      );
      const canvas = getExtensionDependencyFromEditor(
        editor,
        CanvasSurfaceExtension,
      ).output;
      canvas.registerInlinePresentationSource({
        id: "test/hidden-text",
        subscribe: () => () => {},
        $read: (node) =>
          node.getKey() === hiddenKey
            ? { visibility: "hidden" as const }
            : undefined,
      });
      const projection = projectEditorState(
        editor.getEditorState(),
        getCanvasSurfaceRegistry(editor)!,
        getExtensionDependencyFromEditor(editor, CanvasSurfaceExtension).config
          .unsupportedNodePolicy,
      );
      expect(projection.children[0]).toMatchObject({
        kind: "block",
        children: [
          { kind: "text", text: "one " },
          { kind: "text", text: "gone ", visibility: "hidden" },
          { kind: "text", text: "kept" },
        ],
      });
      const layout = layoutEditorState(editor.getEditorState(), options, {
        registry: getCanvasSurfaceRegistry(editor)!,
      });
      const block = layout.blocks[0]!;
      expect(block.text).toBe("one kept");
      expect(
        (block.sourceRanges ?? []).some((range) => range.key === hiddenKey),
      ).toBe(false);
      expect(block.sourceRanges).toContainEqual(
        expect.objectContaining({ key: afterKey, start: 4, end: 8 }),
      );
    } finally {
      options.graphicsProvider.dispose();
      editor.dispose();
    }
  });

  it("rejects independent selection or product commands inside readonly visuals", () => {
    const editor = createCanvasTestEditor();
    try {
      editor.update(
        () =>
          $getRoot()
            .clear()
            .append($createParagraphNode().append($createTextNode("text"))),
        { discrete: true },
      );
      getExtensionDependencyFromEditor(
        editor,
        CanvasSurfaceExtension,
      ).output.registerInlinePresentationSource({
        id: "test/invalid-readonly-preview",
        subscribe: () => () => {},
        $read: (node) =>
          $isTextNode(node)
            ? {
                decorations: {
                  before: [
                    {
                      id: "image",
                      text: "old",
                      source: { type: "text", key: node.getKey(), offset: 0 },
                      visual: [
                        {
                          kind: "image",
                          src: "data:image/png;base64,aA==",
                          alt: "old",
                          width: 32,
                          height: 24,
                          selection: {
                            type: "node-boundary",
                            key: node.getKey(),
                            edge: "before",
                          },
                        },
                      ],
                    },
                  ],
                },
              }
            : undefined,
      });
      expect(() =>
        projectEditorState(
          editor.getEditorState(),
          getCanvasSurfaceRegistry(editor)!,
          "error",
        ),
      ).toThrow("independent selection");
    } finally {
      editor.dispose();
    }
  });

  it("lays out readonly multiline text while preserving the exact editable source", () => {
    const editor = createCanvasTestEditor();
    const options = createDeterministicLayoutOptions({
      contentWidth: 50,
      unitWidth: 10,
    });
    let textKey = "";
    try {
      editor.update(
        () => {
          const text = $createTextNode("NEW");
          textKey = text.getKey();
          $getRoot().clear().append($createParagraphNode().append(text));
        },
        { discrete: true },
      );
      const canvas = getExtensionDependencyFromEditor(
        editor,
        CanvasSurfaceExtension,
      ).output;
      canvas.registerInlinePresentationSource({
        id: "test/history",
        subscribe: () => () => {},
        $read(node) {
          return $isTextNode(node)
            ? {
                decorations: {
                  before: [
                    {
                      id: "before",
                      text: "old\nvalue",
                      source: { type: "text", key: node.getKey(), offset: 0 },
                    },
                  ],
                },
                textStyle: { textDecorations: ["underline"] },
              }
            : undefined;
        },
      });
      const layout = layoutEditorState(editor.getEditorState(), options, {
        registry: getCanvasSurfaceRegistry(editor)!,
      });
      const block = layout.blocks[0]!;
      expect(block.text).toBe("old\nvalueNEW");
      expect(block.sourceRanges).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            key: textKey,
            mapping: "anchor",
            sourceStart: 0,
            sourceEnd: 0,
            start: 0,
            end: 9,
          }),
          expect.objectContaining({
            key: textKey,
            mapping: "identity",
            sourceStart: 0,
            sourceEnd: 3,
            start: 9,
            end: 12,
          }),
        ]),
      );
      expect(block.lines.length).toBeGreaterThan(1);
      expect(editor.read(() => $getRoot().getTextContent())).toBe("NEW");
      setCollapsedSelectionFromBlockOffset(editor, block, 10);
      editor.read(() => {
        const selection = $getSelection();
        expect($isRangeSelection(selection) && selection.anchor.key).toBe(
          textKey,
        );
        expect($isRangeSelection(selection) && selection.anchor.offset).toBe(1);
      });
    } finally {
      options.graphicsProvider.dispose();
      editor.dispose();
    }
  });

  it("rejects invented source anchors and duplicate contributors", () => {
    const editor = createCanvasTestEditor();
    try {
      editor.update(
        () => {
          $getRoot()
            .clear()
            .append($createParagraphNode().append($createTextNode("current")));
        },
        { discrete: true },
      );
      const canvas = getExtensionDependencyFromEditor(
        editor,
        CanvasSurfaceExtension,
      ).output;
      const source = {
        id: "test/invalid",
        subscribe: () => () => {},
        $read(node: import("lexical").LexicalNode) {
          return $isTextNode(node)
            ? {
                decorations: {
                  before: [
                    {
                      id: "old",
                      text: "old",
                      source: {
                        type: "text" as const,
                        key: "missing",
                        offset: 0,
                      },
                    },
                  ],
                },
              }
            : undefined;
        },
      };
      canvas.registerInlinePresentationSource(source);
      expect(() => canvas.registerInlinePresentationSource(source)).toThrow(
        "already registered",
      );
      expect(() =>
        projectEditorState(
          editor.getEditorState(),
          getCanvasSurfaceRegistry(editor)!,
          "error",
        ),
      ).toThrow("source");
    } finally {
      editor.dispose();
    }
  });
});

it("keeps an empty source range zero-length when an empty-value adornment is visible", () => {
  const editor = createCanvasTestEditor();
  const options = createDeterministicLayoutOptions();
  try {
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append(
            $createParagraphNode().append(
              $createTextNode("").toggleUnmergeable(),
            ),
          );
      },
      { discrete: true },
    );
    const canvas = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    ).output;
    canvas.registerInlinePresentationSource({
      id: "test/placeholder",
      subscribe: () => () => {},
      $read: (node) =>
        $isTextNode(node)
          ? {
              decorations: {
                empty: [
                  {
                    id: "empty",
                    text: "placeholder",
                    source: { type: "text", key: node.getKey(), offset: 0 },
                  },
                ],
              },
            }
          : undefined,
    });
    const layout = layoutEditorState(editor.getEditorState(), options, {
      registry: getCanvasSurfaceRegistry(editor)!,
    });
    expect(layout.blocks[0]!.text).toBe("placeholder");
    expect(
      layout.blocks[0]!.sourceRanges?.find(
        (range) => range.mapping === "identity",
      ),
    ).toMatchObject({ start: 11, end: 11, sourceStart: 0, sourceEnd: 0 });
    expect(editor.read(() => $getRoot().getTextContent())).toBe("");
  } finally {
    options.graphicsProvider.dispose();
    editor.dispose();
  }
});

it("adds decoration without discarding explicit source color or text formatting", () => {
  const editor = createCanvasTestEditor();
  try {
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append(
            $createParagraphNode().append(
              $createTextNode("current")
                .setFormat("strikethrough")
                .setStyle("color: #993333"),
            ),
          );
      },
      { discrete: true },
    );
    getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    ).output.registerInlinePresentationSource({
      id: "test/mark",
      subscribe: () => () => {},
      $read: (node) =>
        $isTextNode(node)
          ? { textStyle: { color: "#18723b", textDecorations: ["underline"] } }
          : undefined,
    });
    const projected = projectEditorState(
      editor.getEditorState(),
      getCanvasSurfaceRegistry(editor)!,
      "error",
    );
    expect(projected.children[0]).toMatchObject({
      children: [
        {
          paintStyle: {
            color: "#993333",
            textDecorations: ["line-through", "underline"],
          },
        },
      ],
    });
  } finally {
    editor.dispose();
  }
});

class ChromeTestAtomNode extends DecoratorNode<null> {
  static getType(): string {
    return "chrome-test-atom";
  }

  static clone(node: ChromeTestAtomNode): ChromeTestAtomNode {
    return new ChromeTestAtomNode(node.getKey());
  }

  override isInline(): boolean {
    return true;
  }

  override createDOM(): HTMLElement {
    return document.createElement("span");
  }

  override updateDOM(): false {
    return false;
  }

  override decorate(): null {
    return null;
  }
}

it("merges additive chromeStyle onto atom and block projections without affecting text runs", () => {
  const atomExtension = defineExtension({
    name: "@test/chrome-atom",
    nodes: [ChromeTestAtomNode],
    dependencies: [CanvasSurfaceExtension],
    register(_editor, _config, state) {
      return state
        .getDependency(CanvasSurfaceExtension)
        .output.registerNodeAdapter(
          defineCanvasNodeAdapter({
            id: "@test/chrome-atom",
            node: ChromeTestAtomNode,
            editing: "atomic",
            project(node, context) {
              return context.atom(node, { text: "atom" });
            },
          }),
        );
    },
  });
  const editor = createCanvasTestEditor({ extensions: [atomExtension] });
  try {
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append(
            $createParagraphNode().append(
              $createTextNode("plain"),
              new ChromeTestAtomNode(),
            ),
          );
      },
      { discrete: true },
    );
    getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    ).output.registerInlinePresentationSource({
      id: "test/chrome",
      subscribe: () => () => {},
      $read: () => ({
        chromeStyle: {
          border: {
            paint: { kind: "solid", color: "#18723b" },
            width: 1.5,
          },
          borderRadius: 2,
        },
      }),
    });
    const projected = projectEditorState(
      editor.getEditorState(),
      getCanvasSurfaceRegistry(editor)!,
      "error",
    );
    const block = projected.children[0]!;
    expect(block.kind).toBe("block");
    if (block.kind === "block") {
      expect(block.content?.contentPaintStyle).toMatchObject({
        border: { paint: { kind: "solid", color: "#18723b" }, width: 1.5 },
        borderRadius: 2,
      });
      expect(block.children[0]).toMatchObject({ kind: "text" });
      expect(block.children[1]).toMatchObject({
        kind: "atom",
        paintStyle: {
          border: { paint: { kind: "solid", color: "#18723b" }, width: 1.5 },
          borderRadius: 2,
        },
      });
    }
  } finally {
    editor.dispose();
  }
});
