// @vitest-environment happy-dom
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  $nodesOfType,
  CONTROLLED_TEXT_INSERTION_COMMAND,
  FORMAT_TEXT_COMMAND,
  SET_TEXT_FORMAT_COMMAND,
  INSERT_PARAGRAPH_COMMAND,
  DELETE_CHARACTER_COMMAND,
} from "lexical";
import {
  $generateHtmlFromNodes,
  $generateNodesFromDOMViaExtension,
} from "@lexical/html";
import { describe, expect, it } from "vitest";
import {
  createTestEditor,
  layoutEditorStateForTest,
  projectEditorStateForTest,
} from "@soeditor/testing";
import { ImageExtension } from "../extension.js";
import { $createImageNode, ImageNode } from "../document/image-node.js";
import {
  ImageFigureNode,
  ImageCaptionNode,
} from "../document/image-figure-node.js";
import { ImageResizePluginExtension } from "../plugins/resize/extension.js";
import { ImageCaptionPluginExtension } from "../plugins/caption/index.js";
import {
  SET_IMAGE_LAYOUT_COMMAND,
  SET_IMAGE_ALIGNMENT_COMMAND,
  SET_IMAGE_WRAP_MARGIN_COMMAND,
  TOGGLE_IMAGE_CAPTION_COMMAND,
} from "../editing/layout.js";
import {
  INSERT_IMAGE_COMMAND,
  UPDATE_IMAGE_COMMAND,
  REMOVE_IMAGE_COMMAND,
  RESIZE_IMAGE_COMMAND,
  RESET_IMAGE_SIZE_COMMAND,
} from "../editing/commands.js";
import { configExtension } from "@lexical/extension";
import { $createImageFigureNode } from "../document/image-figure-node.js";
import { registerImageEditingPolicy } from "../editing/editing-policy.js";

function fixture() {
  const editor = createTestEditor(
    ImageExtension,
    ImageCaptionPluginExtension,
    ImageResizePluginExtension,
  );
  let key = "";
  editor.update(
    () => {
      const image = $createImageNode({
        src: "/image.png",
        alt: "Image",
        width: 160,
        height: 80,
      });
      key = image.getKey();
      $getRoot()
        .clear()
        .append(
          $createParagraphNode().append(
            $createTextNode("before"),
            image,
            $createTextNode("after"),
          ),
        );
    },
    { discrete: true },
  );
  return { editor, key };
}
describe("Image document structure and responsive sizing", () => {
  it("allows Surface resize interaction when properties are readonly and checks the action at commit", () => {
    const { editor, key } = fixture();
    const release = registerImageEditingPolicy(
      editor,
      (_image, action) => action === "resize",
    );
    try {
      const projection = projectEditorStateForTest(editor);
      expect(projection.readonlyNodeKeys ?? []).not.toContain(key);
      expect(
        editor.dispatchCommand(UPDATE_IMAGE_COMMAND, {
          nodeKey: key,
          patch: { alt: "blocked" },
        }),
      ).toBe(false);
      expect(
        editor.dispatchCommand(RESIZE_IMAGE_COMMAND, {
          targetKey: key,
          initialWidth: 160,
          initialHeight: 80,
          width: 200,
          height: 100,
        }),
      ).toBe(true);
      expect(
        editor.read(() => $nodesOfType(ImageNode)[0]!.getProperties()),
      ).toMatchObject({ width: 200, height: 100, alt: "Image" });
    } finally {
      release();
      editor.dispose();
    }
  });
  it.each([false, true])(
    "protects readonly caption content from standard text, formatting and structural commands (collapsed=%s)",
    (collapsed) => {
      const { editor, key } = fixture();
      editor.dispatchCommand(TOGGLE_IMAGE_CAPTION_COMMAND, { nodeKey: key });
      editor.update(
        () => {
          const caption = $nodesOfType(ImageCaptionNode)[0]!;
          caption.clear().append($createTextNode("protected"));
          caption.select(0, collapsed ? 0 : 1);
        },
        { discrete: true },
      );
      const release = registerImageEditingPolicy(
        editor,
        (_image, action) => action !== "caption",
      );
      try {
        const before = editor.getEditorState().toJSON();
        expect(
          editor.dispatchCommand(
            CONTROLLED_TEXT_INSERTION_COMMAND,
            "replacement",
          ),
        ).toBe(true);
        expect(editor.dispatchCommand(FORMAT_TEXT_COMMAND, "bold")).toBe(true);
        expect(
          editor.dispatchCommand(SET_TEXT_FORMAT_COMMAND, {
            bold: true,
            italic: true,
            underline: true,
          }),
        ).toBe(true);
        expect(
          editor.dispatchCommand(INSERT_PARAGRAPH_COMMAND, undefined),
        ).toBe(true);
        expect(editor.dispatchCommand(DELETE_CHARACTER_COMMAND, true)).toBe(
          true,
        );
        editor.read(() => {});
        expect(editor.getEditorState().toJSON()).toEqual(before);
        expect(
          editor.read(() => {
            const selection = $getSelection();
            return $isRangeSelection(selection) && selection.hasFormat("bold");
          }),
        ).toBe(false);
      } finally {
        release();
        editor.dispose();
      }
    },
  );
  it("splits and restores real document blocks, preserving surrounding text and alignment", () => {
    const { editor, key } = fixture();
    try {
      expect(
        editor.dispatchCommand(SET_IMAGE_LAYOUT_COMMAND, {
          nodeKey: key,
          layout: "block",
        }),
      ).toBe(true);
      expect(
        editor.read(() =>
          $getRoot()
            .getChildren()
            .map((node) => node.getType()),
        ),
      ).toEqual(["paragraph", "image-figure", "paragraph"]);
      expect(
        editor.read(() =>
          $getRoot()
            .getChildren()
            .map((node) => node.getTextContent()),
        ),
      ).toEqual(["before", "Image", "after"]);
      expect(
        editor.dispatchCommand(SET_IMAGE_ALIGNMENT_COMMAND, {
          nodeKey: key,
          alignment: "end",
        }),
      ).toBe(true);
      expect(
        editor.read(() => $nodesOfType(ImageFigureNode)[0]!.getAlignment()),
      ).toBe("end");
      expect(
        editor.dispatchCommand(SET_IMAGE_LAYOUT_COMMAND, {
          nodeKey: key,
          layout: "inline",
        }),
      ).toBe(true);
      expect(editor.read(() => $nodesOfType(ImageFigureNode))).toHaveLength(0);
      expect(
        editor.read(() =>
          $nodesOfType(ImageNode)[0]!.getParentOrThrow().getFormatType(),
        ),
      ).toBe("right");
      expect(editor.read(() => $getRoot().getTextContent())).toContain(
        "before",
      );
      expect(editor.read(() => $getRoot().getTextContent())).toContain("after");
    } finally {
      editor.dispose();
    }
  });
  it("uses real caption text, preserves it when converting to inline, and round-trips HTML and current JSON", () => {
    const { editor, key } = fixture();
    try {
      expect(
        editor.dispatchCommand(TOGGLE_IMAGE_CAPTION_COMMAND, { nodeKey: key }),
      ).toBe(true);
      editor.update(
        () => {
          const selection = $getSelection();
          if (!$isRangeSelection(selection))
            throw new Error("Expected caption caret");
          selection.insertText("说明文字");
        },
        { discrete: true },
      );
      expect(
        editor.read(() => $nodesOfType(ImageCaptionNode)[0]!.getTextContent()),
      ).toBe("说明文字");
      const serialized = editor.getEditorState().toJSON();
      expect(serialized.root.children[1]).toMatchObject({
        type: "image-figure",
        captionVisible: true,
        children: [
          {
            type: "image",
            version: 2,
            asset: { src: "/image.png" },
            frame: { width: 160, height: 80 },
          },
          {
            type: "image-caption",
            children: [{ type: "text", text: "说明文字" }],
          },
        ],
      });
      const parsed = editor.parseEditorState(JSON.stringify(serialized));
      expect(parsed.toJSON()).toEqual(serialized);
      const html = editor.read(() => $generateHtmlFromNodes(editor));
      expect(html).toContain("<figure");
      expect(html).toContain("<figcaption");
      editor.update(
        () => {
          const nodes = $generateNodesFromDOMViaExtension(
            new DOMParser().parseFromString(html, "text/html"),
          );
          $getRoot()
            .clear()
            .append(...nodes);
        },
        { discrete: true },
      );
      expect(
        editor.read(() => $nodesOfType(ImageCaptionNode)[0]!.getTextContent()),
      ).toBe("说明文字");
      const nextKey = editor.read(() => $nodesOfType(ImageNode)[0]!.getKey());
      expect(
        editor.dispatchCommand(SET_IMAGE_LAYOUT_COMMAND, {
          nodeKey: nextKey,
          layout: "inline",
        }),
      ).toBe(true);
      expect(editor.read(() => $getRoot().getTextContent())).toContain(
        "说明文字",
      );
    } finally {
      editor.dispose();
    }
  });
  it("resolves percentage dimensions against the containing block and retains the percentage at guarded resize commit", () => {
    const { editor, key } = fixture();
    try {
      editor.update(
        () => {
          const image = $nodesOfType(ImageNode)[0]!;
          image.patchProperties({
            width: 50,
            height: 25,
            widthUnit: "percent",
          });
        },
        { discrete: true },
      );
      expect(
        editor.dispatchCommand(SET_IMAGE_LAYOUT_COMMAND, {
          nodeKey: key,
          layout: "block",
        }),
      ).toBe(true);
      const layout = layoutEditorStateForTest(editor, {
        width: 400,
        padding: 0,
      });
      type Block = (typeof layout.blocks)[number];
      const blocks: Block[] = [];
      const visit = (block: Block) => {
        blocks.push(block);
        for (const cell of block.grid?.cells ?? []) cell.blocks.forEach(visit);
      };
      layout.blocks.forEach(visit);
      const atom = blocks
        .flatMap((block) => block.atomRuns ?? [])
        .find((atom) => atom.key === key)!;
      expect(atom.rect.width).toBe(200);
      expect(atom.rect.height).toBe(100);
      expect(atom.resize!.maximumWidth).toBe(400);
      const guard = editor.read(() =>
        JSON.stringify($nodesOfType(ImageNode)[0]!.getProperties()),
      );
      expect(
        editor.dispatchCommand(RESIZE_IMAGE_COMMAND, {
          targetKey: key,
          initialWidth: 200,
          initialHeight: 100,
          width: 300,
          height: 150,
          guard,
        }),
      ).toBe(true);
      expect(
        editor.read(() => $nodesOfType(ImageNode)[0]!.getDefinition().frame),
      ).toMatchObject({ width: 75, height: 37.5, widthUnit: "percent" });
      expect(
        editor.dispatchCommand(RESIZE_IMAGE_COMMAND, {
          targetKey: key,
          initialWidth: 200,
          initialHeight: 100,
          width: 350,
          height: 175,
          guard,
        }),
      ).toBe(false);
    } finally {
      editor.dispose();
    }
  });
  it("rejects old flat documents rather than silently migrating them", () => {
    const { editor } = fixture();
    try {
      editor.update(
        () => {
          expect(() =>
            ImageNode.importJSON({
              type: "image",
              version: 1,
              src: "/old.png",
              alt: "Old",
              width: 100,
              height: 50,
            } as never),
          ).toThrow(/version 2/);
        },
        { discrete: true },
      );
    } finally {
      editor.dispose();
    }
  });
  it("checks each authoring action in commands while preserving paragraph alignment", () => {
    const { editor, key } = fixture();
    const release = registerImageEditingPolicy(
      editor,
      (_node, action) => action === "properties" || action === "align",
    );
    try {
      expect(
        editor.dispatchCommand(SET_IMAGE_LAYOUT_COMMAND, {
          nodeKey: key,
          layout: "block",
        }),
      ).toBe(false);
      expect(
        editor.dispatchCommand(TOGGLE_IMAGE_CAPTION_COMMAND, { nodeKey: key }),
      ).toBe(false);
      expect(
        editor.dispatchCommand(RESIZE_IMAGE_COMMAND, {
          targetKey: key,
          initialWidth: 160,
          initialHeight: 80,
          width: 200,
          height: 100,
        }),
      ).toBe(false);
      expect(
        editor.dispatchCommand(REMOVE_IMAGE_COMMAND, { nodeKey: key }),
      ).toBe(false);
      expect(
        editor.dispatchCommand(UPDATE_IMAGE_COMMAND, {
          nodeKey: key,
          patch: { src: "/new.png" },
        }),
      ).toBe(false);
      expect(
        editor.dispatchCommand(UPDATE_IMAGE_COMMAND, {
          nodeKey: key,
          patch: { alt: "new description" },
        }),
      ).toBe(true);
      expect(
        editor.dispatchCommand(SET_IMAGE_ALIGNMENT_COMMAND, {
          nodeKey: key,
          alignment: "end",
        }),
      ).toBe(true);
      editor.update(() => $getRoot().getFirstChildOrThrow().selectEnd(), {
        discrete: true,
      });
      expect(
        editor.dispatchCommand(INSERT_IMAGE_COMMAND, {
          src: "/new.png",
          alt: "New",
          layout: "block",
        }),
      ).toBe(false);
      expect(
        editor.read(() =>
          $nodesOfType(ImageNode).map((node) => node.getProperties()),
        ),
      ).toMatchObject([
        { src: "/image.png", alt: "new description", width: 160, height: 80 },
      ]);
      expect(
        editor.read(() =>
          $nodesOfType(ImageNode)[0]!.getParentOrThrow().getFormatType(),
        ),
      ).toBe("right");
    } finally {
      release();
      editor.dispose();
    }
  });
  it("rejects invalid percentage commits and accessor figure envelopes without executing them", () => {
    const { editor, key } = fixture();
    try {
      editor.update(
        () =>
          $nodesOfType(ImageNode)[0]!.patchProperties({
            width: 50,
            height: 25,
            widthUnit: "percent",
          }),
        { discrete: true },
      );
      const guard = editor.read(() =>
        JSON.stringify($nodesOfType(ImageNode)[0]!.getProperties()),
      );
      expect(
        editor.dispatchCommand(RESIZE_IMAGE_COMMAND, {
          targetKey: key,
          initialWidth: 200,
          initialHeight: 100,
          width: 600,
          height: 300,
          guard,
        }),
      ).toBe(false);
      let invoked = false;
      editor.update(
        () => {
          expect(() =>
            ImageFigureNode.importJSON({
              type: "image-figure",
              version: 1,
              format: "center",
              children: [],
              get captionVisible() {
                invoked = true;
                return true;
              },
            } as never),
          ).toThrow(TypeError);
        },
        { discrete: true },
      );
      expect(invoked).toBe(false);
      expect(
        editor.read(
          () => $nodesOfType(ImageNode)[0]!.getDefinition().frame.width,
        ),
      ).toBe(50);
    } finally {
      editor.dispose();
    }
  });

  it("supports wrap-text placement, smart alignment transitions, wrapMargin, reset size, HTML/JSON v2 round-trip, and Canvas float projection", () => {
    const editor = createTestEditor(
      configExtension(ImageExtension, {
        visualTheme: { borderRadius: 10 },
      }),
      ImageCaptionPluginExtension,
      ImageResizePluginExtension,
    );
    try {
      editor.update(
        () => {
          const p = $createParagraphNode();
          $getRoot().clear().append(p);
          p.select(0, 0);
        },
        { discrete: true },
      );
      expect(
        editor.dispatchCommand(INSERT_IMAGE_COMMAND, {
          src: "/photo.png",
          alt: "Photo",
          width: 300,
          height: 150,
          naturalWidth: 200,
          naturalHeight: 100,
          borderColor: "#1d4ed8",
          borderWidth: 2,
          borderRadius: 8,
          layout: "wrap-text",
          alignment: "end",
          wrapMargin: 16,
        }),
      ).toBe(true);

      const initialKey = editor.read(() =>
        $nodesOfType(ImageNode)[0]!.getKey(),
      );
      const readFigure = () =>
        editor.read(() => {
          const figure = $nodesOfType(ImageFigureNode)[0]!;
          return {
            placement: figure.getPlacement(),
            alignment: figure.getAlignment(),
            wrapMargin: figure.getWrapMargin(),
            json: figure.exportJSON(),
          };
        });

      expect(readFigure()).toMatchObject({
        placement: "wrap-text",
        alignment: "end",
        wrapMargin: 16,
        json: {
          type: "image-figure",
          version: 2,
          placement: "wrap-text",
          wrapMargin: 16,
        },
      });

      // Canvas projection emits block-container with float: { side: "end", gap: 16 }.
      const projection = projectEditorStateForTest(editor);
      const figureProjection = projection.children.find(
        (child) =>
          child.kind === "block-container" &&
          child.blockType === "image-figure",
      );
      expect(figureProjection).toMatchObject({
        kind: "block-container",
        blockType: "image-figure",
        float: { side: "end", gap: 16 },
      });

      // Updating wrapMargin via command updates figure and Canvas float gap.
      expect(
        editor.dispatchCommand(SET_IMAGE_WRAP_MARGIN_COMMAND, {
          nodeKey: initialKey,
          wrapMargin: 24,
        }),
      ).toBe(true);
      expect(readFigure().wrapMargin).toBe(24);

      // Center alignment while in wrap-text transitions cleanly to block + center.
      expect(
        editor.dispatchCommand(SET_IMAGE_ALIGNMENT_COMMAND, {
          nodeKey: initialKey,
          alignment: "center",
        }),
      ).toBe(true);
      expect(readFigure()).toMatchObject({
        placement: "block",
        alignment: "center",
      });

      // Re-entering wrap-text from center automatically picks start alignment.
      expect(
        editor.dispatchCommand(SET_IMAGE_LAYOUT_COMMAND, {
          nodeKey: initialKey,
          layout: "wrap-text",
        }),
      ).toBe(true);
      expect(readFigure()).toMatchObject({
        placement: "wrap-text",
        alignment: "start",
        wrapMargin: 24,
      });

      // Resetting image size restores naturalWidth/naturalHeight in px.
      expect(
        editor.dispatchCommand(RESET_IMAGE_SIZE_COMMAND, {
          nodeKey: initialKey,
        }),
      ).toBe(true);
      expect(
        editor.read(() => $nodesOfType(ImageNode)[0]!.getProperties()),
      ).toMatchObject({
        width: 200,
        height: 100,
        widthUnit: "px",
        naturalWidth: 200,
        naturalHeight: 100,
        borderColor: "#1d4ed8",
        borderWidth: 2,
        borderRadius: 8,
      });

      // HTML export & import preserves wrap-text placement, wrapMargin, natural size, and borders.
      const html = editor.read(() => $generateHtmlFromNodes(editor));
      expect(html).toContain('data-image-placement="wrap-text"');
      expect(html).toContain('data-image-wrap-margin="24"');
      expect(html).toContain('data-soeditor-image-border-color="#1d4ed8"');

      const importedEditor = createTestEditor(ImageExtension);
      try {
        importedEditor.update(
          () => {
            const parsed = new DOMParser().parseFromString(html, "text/html");
            const nodes = $generateNodesFromDOMViaExtension(parsed);
            $getRoot()
              .clear()
              .append(...nodes);
          },
          { discrete: true },
        );
        const imported = importedEditor.read(() => {
          const figure = $nodesOfType(ImageFigureNode)[0]!;
          const image = $nodesOfType(ImageNode)[0]!;
          return {
            placement: figure.getPlacement(),
            alignment: figure.getAlignment(),
            wrapMargin: figure.getWrapMargin(),
            properties: image.getProperties(),
          };
        });
        expect(imported).toMatchObject({
          placement: "wrap-text",
          alignment: "start",
          wrapMargin: 24,
          properties: {
            width: 200,
            height: 100,
            naturalWidth: 200,
            naturalHeight: 100,
            borderColor: "#1d4ed8",
            borderWidth: 2,
            borderRadius: 8,
          },
        });
      } finally {
        importedEditor.dispose();
      }

      // Rejects legacy image-figure v1 JSON directly (no migration shim).
      editor.update(
        () => {
          expect(() =>
            ImageFigureNode.importJSON({
              type: "image-figure",
              version: 1,
              format: "center",
              captionVisible: false,
              children: [],
            } as never),
          ).toThrow();
          const figure = $createImageFigureNode("start", "wrap-text", 16);
          expect(figure.getPlacement()).toBe("wrap-text");
          expect(figure.getWrapMargin()).toBe(16);
        },
        { discrete: true },
      );
    } finally {
      editor.dispose();
    }
  });
});
