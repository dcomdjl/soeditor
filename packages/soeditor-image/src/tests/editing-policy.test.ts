import { $createParagraphNode, $getRoot, HISTORY_MERGE_TAG } from "lexical";
import { describe, expect, it } from "vitest";
import { createTestEditor, projectEditorStateForTest } from "@soeditor/testing";
import { $createImageNode } from "../document/image-node.js";
import { ImageExtension } from "../extension.js";
import { UPDATE_IMAGE_COMMAND } from "../editing/commands.js";
import { registerImageEditingPolicy } from "../editing/editing-policy.js";

describe("Image host editing policy lifecycle", () => {
  it("combines independent policies and makes old cleanup harmless after re-registration", () => {
    const editor = createTestEditor(ImageExtension);
    try {
      let key = "";
      editor.update(
        () => {
          const image = $createImageNode({ src: "/image.svg", alt: "image" });
          key = image.getKey();
          $getRoot().clear().append($createParagraphNode().append(image));
        },
        { discrete: true },
      );
      const deny = () => false;
      const first = registerImageEditingPolicy(editor, deny);
      const second = registerImageEditingPolicy(editor, deny);
      const edit = () =>
        editor.dispatchCommand(UPDATE_IMAGE_COMMAND, {
          nodeKey: key,
          patch: { alt: "updated" },
        });
      expect(edit()).toBe(false);
      first();
      expect(edit()).toBe(false);
      second();
      expect(edit()).toBe(true);
      const replacement = registerImageEditingPolicy(editor, deny);
      first();
      second();
      expect(edit()).toBe(false);
      replacement();
      expect(edit()).toBe(true);
    } finally {
      editor.dispose();
    }
  });

  it("re-derives image presentation when a policy is registered or released", () => {
    const editor = createTestEditor(ImageExtension);
    try {
      let key = "";
      editor.update(
        () => {
          const image = $createImageNode({ src: "/image.svg", alt: "image" });
          key = image.getKey();
          $getRoot().clear().append($createParagraphNode().append(image));
        },
        { discrete: true },
      );
      const before = JSON.stringify(editor.getEditorState().toJSON());
      const dirty: boolean[] = [];
      const stop = editor.registerUpdateListener(({ dirtyLeaves, tags }) => {
        expect(tags.has(HISTORY_MERGE_TAG)).toBe(true);
        dirty.push(dirtyLeaves.has(key));
      });
      const release = registerImageEditingPolicy(editor, () => false);
      expect(projectEditorStateForTest(editor).readonlyNodeKeys).toContain(key);
      release();
      release();
      stop();
      // One refresh each for register and the first release; the second is a no-op.
      expect(dirty).toEqual([true, true]);
      expect(
        projectEditorStateForTest(editor).readonlyNodeKeys ?? [],
      ).not.toContain(key);
      expect(JSON.stringify(editor.getEditorState().toJSON())).toBe(before);
    } finally {
      editor.dispose();
    }
  });
});
