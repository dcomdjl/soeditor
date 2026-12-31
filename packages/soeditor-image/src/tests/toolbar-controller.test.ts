// @vitest-environment happy-dom
import {
  $createNodeSelection,
  $createParagraphNode,
  $createTextNode,
  $getNodeByKey,
  $getRoot,
  $setSelection,
  isCurrentlyReadOnlyMode,
  UNDO_COMMAND,
  KEY_BACKSPACE_COMMAND,
  DELETE_CHARACTER_COMMAND,
  SKIP_DOM_SELECTION_TAG,
  REDO_COMMAND,
} from "lexical";
import { describe, expect, it, vi } from "vitest";
import { createTestEditor } from "@soeditor/testing";
import { DEFAULT_IMAGE_CONFIG, ImageExtension } from "../extension.js";
import { $createImageNode, $isImageNode } from "../document/image-node.js";
import {
  REMOVE_IMAGE_COMMAND,
  registerImageCommands,
  getImageCommandDimensionPolicy,
  UPDATE_IMAGE_COMMAND,
} from "../editing/commands.js";
import { registerImageEditingPolicy } from "../editing/editing-policy.js";
import {
  createImageInteractionController,
  type ImageInteractionOptions,
} from "../plugins/interaction/index.js";
import { SET_IMAGE_ALIGNMENT_COMMAND } from "../editing/layout.js";
import { $createImageFigureNode } from "../document/image-figure-node.js";
import { publishImageResize } from "../interaction/resize-state.js";

function fixture(options?: ImageInteractionOptions) {
  const editor = createTestEditor(ImageExtension);
  let key = "";
  editor.update(
    () => {
      const image = $createImageNode({
        src: "/a.svg",
        alt: "",
        title: "old title",
        width: 320,
        height: 160,
      });
      key = image.getKey();
      $getRoot()
        .clear()
        .append(
          $createImageFigureNode().append(image),
          $createParagraphNode().append($createTextNode("after")),
        );
      const selection = $createNodeSelection();
      selection.add(key);
      $setSelection(selection);
    },
    { discrete: true },
  );
  const container = document.createElement("div");
  document.body.append(container);
  const controller = createImageInteractionController(editor, options);
  controller.mount({ container, surfaceMode: "canvas" });
  const definition = () =>
    editor.read(() => {
      const node = $getNodeByKey(key);
      return $isImageNode(node) ? node.getProperties() : null;
    });
  return {
    editor,
    key,
    container,
    controller,
    definition,
    dispose() {
      controller.dispose();
      container.remove();
      editor.dispose();
    },
  };
}

describe("Image toolbar controller", () => {
  it("lets subscribers resolve Canvas geometry outside read-only contexts", () => {
    const f = fixture();
    try {
      f.controller.close();
      const readOnlyNotifications: boolean[] = [];
      f.controller.subscribe(() => {
        readOnlyNotifications.push(isCurrentlyReadOnlyMode());
      });
      f.container.click();
      f.controller.openForm();
      f.controller.openJson();
      f.editor.setEditable(false);
      expect(readOnlyNotifications).toEqual([false, false, false, false]);
    } finally {
      f.dispose();
    }
  });

  it("rolls back command registrations and dimension policy if registration fails", () => {
    const editor = createTestEditor();
    const register = editor.registerCommand.bind(editor);
    const released: number[] = [];
    let count = 0;
    const spy = vi
      .spyOn(editor, "registerCommand")
      .mockImplementation((...args) => {
        const ordinal = ++count;
        if (ordinal === 5) throw new Error("registration failed");
        const cleanup = register(...args);
        return () => {
          released.push(ordinal);
          cleanup();
        };
      });
    try {
      const { minimumWidth, minimumHeight, maximumWidth, maximumHeight } =
        DEFAULT_IMAGE_CONFIG;
      expect(() =>
        registerImageCommands(editor, {
          minimumWidth,
          minimumHeight,
          maximumWidth,
          maximumHeight,
        }),
      ).toThrow("registration failed");
      expect(released).toEqual([4, 3, 2, 1]);
      expect(getImageCommandDimensionPolicy(editor)).toBeUndefined();
    } finally {
      spy.mockRestore();
      editor.dispose();
    }
  });

  it("reopens after an outside close when Surface click handling preserves the same selection", () => {
    const f = fixture();
    try {
      f.controller.close();
      f.container.addEventListener(
        "click",
        (event) => event.stopImmediatePropagation(),
        true,
      );
      f.container.click();
      expect(f.controller.getSnapshot()?.nodeKey).toBe(f.key);
    } finally {
      f.dispose();
    }
  });

  it("keeps stable snapshots and independent subscriptions, and reuses layout commands", () => {
    const f = fixture();
    try {
      const initial = f.controller.getSnapshot();
      expect(initial?.layout).toBe("block");
      expect(f.controller.getSnapshot()).toBe(initial);
      const listener = vi.fn();
      const release = f.controller.subscribe(listener);
      const releaseSecond = f.controller.subscribe(listener);
      release();
      release();
      expect(f.controller.setLayout("inline")).toBe(true);
      expect(listener).toHaveBeenCalledTimes(1);
      expect(f.controller.getSnapshot()?.layout).toBe("inline");
      expect(
        f.editor.read(() =>
          $getNodeByKey(f.key)!.getParentOrThrow().getFormatType(),
        ),
      ).toBe("center");
      f.controller.setLayout("block");
      expect(f.definition()).toMatchObject({
        width: 320,
      });
      releaseSecond();
    } finally {
      f.dispose();
    }
  });

  it("keeps alignment independent of flow changes and merges an untouched alignment", () => {
    const f = fixture();
    try {
      f.controller.openForm();
      f.controller.updateDraft({ layout: "inline" });
      f.editor.dispatchCommand(SET_IMAGE_ALIGNMENT_COMMAND, {
        nodeKey: f.key,
        alignment: "end",
      });
      expect(f.controller.getSnapshot()?.form?.conflict).toBe(false);
      expect(f.controller.saveForm()).toBe(true);
      expect(f.controller.getSnapshot()?.layout).toBe("inline");
      expect(
        f.editor.read(() =>
          $getNodeByKey(f.key)!.getParentOrThrow().getFormatType(),
        ),
      ).toBe("right");
      expect(f.controller.setLayout("block")).toBe(true);
      expect(
        f.editor.read(() =>
          $getNodeByKey(f.key)!.getParentOrThrow().getFormatType(),
        ),
      ).toBe("end");
      f.controller.openForm();
      f.controller.updateDraft({ alignment: "start" });
      expect(f.controller.saveForm()).toBe(true);
      expect(
        f.editor.read(() =>
          $getNodeByKey(f.key)!.getParentOrThrow().getFormatType(),
        ),
      ).toBe("start");
      expect(f.definition()).toMatchObject({ width: 320, height: 160 });
    } finally {
      f.dispose();
    }
  });

  it("edits a transient draft, links dimensions, clears titles and undoes one save", async () => {
    const f = fixture();
    try {
      f.controller.openForm();
      f.controller.updateDraft({ width: "640", title: "", alt: "new alt" });
      expect(f.controller.getSnapshot()?.form?.draft.height).toBe("320");
      expect(f.definition()).toMatchObject({
        width: 320,
        height: 160,
        title: "old title",
        alt: "",
      });
      expect(f.controller.saveForm()).toBe(true);
      expect(f.controller.getSnapshot()?.form).toBeNull();
      expect(f.definition()).toMatchObject({
        width: 640,
        height: 320,
        alt: "new alt",
      });
      expect(f.definition()?.title).toBeUndefined();
      f.editor.dispatchCommand(UNDO_COMMAND, undefined);
      await Promise.resolve();
      expect(f.definition()).toMatchObject({
        width: 320,
        height: 160,
        title: "old title",
        alt: "",
      });
      f.editor.dispatchCommand(REDO_COMMAND, undefined);
      await Promise.resolve();
      expect(f.definition()).toMatchObject({
        width: 640,
        height: 320,
        alt: "new alt",
      });
    } finally {
      f.dispose();
    }
  });

  it("validates fields and dimension policy while retaining the draft", () => {
    const f = fixture();
    try {
      f.controller.openForm();
      f.controller.updateDraft({ src: "", width: "10" });
      expect(f.controller.saveForm()).toBe(false);
      expect(f.controller.getSnapshot()?.form?.errors.src).toBeDefined();
      f.controller.updateDraft({ src: "/valid.svg" });
      expect(f.controller.saveForm()).toBe(false);
      expect(f.controller.getSnapshot()?.form?.errors.width).toBeDefined();
      f.controller.cancelForm();
      expect(f.definition()?.src).toBe("/a.svg");
      expect(f.controller.getSnapshot()?.form).toBeNull();
    } finally {
      f.dispose();
    }
  });

  it("rejects stale saves and command guards, and invalidates a readonly form", () => {
    const f = fixture();
    try {
      const expectedProperties = f.definition()!;
      f.controller.openForm();
      f.controller.updateDraft({ alt: "draft" });
      f.editor.update(
        () => {
          f.editor.dispatchCommand(UPDATE_IMAGE_COMMAND, {
            nodeKey: f.key,
            patch: { alt: "remote" },
          });
        },
        { discrete: true },
      );
      expect(f.controller.getSnapshot()?.form?.conflict).toBe(true);
      expect(f.controller.saveForm()).toBe(false);
      expect(f.definition()?.alt).toBe("remote");
      expect(
        f.editor.dispatchCommand(UPDATE_IMAGE_COMMAND, {
          nodeKey: f.key,
          patch: { alt: "stale" },
          expectedProperties,
        }),
      ).toBe(false);
      expect(
        f.editor.dispatchCommand(REMOVE_IMAGE_COMMAND, {
          nodeKey: f.key,
          expectedProperties,
        }),
      ).toBe(false);
      f.editor.setEditable(false);
      expect(f.controller.getSnapshot()).toMatchObject({
        canEdit: false,
        canDelete: false,
        form: null,
      });
      f.controller.openJson();
      expect(JSON.parse(f.controller.getSnapshot()!.json!)).toMatchObject({
        type: "image",
        version: 2,
        asset: { alt: "remote" },
      });
    } finally {
      f.dispose();
    }
  });

  it("deletes with undo and applies authoritative editing policies", async () => {
    const f = fixture();
    try {
      const release = registerImageEditingPolicy(f.editor, () => false);
      expect(f.controller.remove()).toBe(false);
      expect(
        f.editor.dispatchCommand(REMOVE_IMAGE_COMMAND, { nodeKey: f.key }),
      ).toBe(false);
      release();
      expect(f.controller.remove()).toBe(true);
      expect(f.definition()).toBeNull();
      expect(f.controller.getSnapshot()).toBeNull();
      f.editor.dispatchCommand(UNDO_COMMAND, undefined);
      await Promise.resolve();
      expect(f.definition()).toMatchObject({ src: "/a.svg" });
    } finally {
      f.dispose();
    }
  });

  it("uses host actions, blocks source edits, and closes when host hides the target", () => {
    let visible = true;
    const remove = vi.fn(() => true);
    const context = vi.fn(() => true);
    const f = fixture({
      host: {
        $getCapabilities: () => ({
          visible,
          canReplaceSource: false,
          deleteLabel: "清空图片",
          contextActionLabel: "简元操作",
        }),
        $remove: remove,
        $contextAction: context,
      },
    });
    try {
      expect(f.controller.getSnapshot()).toMatchObject({
        deleteLabel: "清空图片",
        contextActionLabel: "简元操作",
        canReplaceSource: false,
      });
      f.controller.openForm();
      f.controller.updateDraft({ src: "/not-allowed.svg" });
      expect(f.controller.getSnapshot()?.form?.draft.src).toBe("/a.svg");
      f.controller.cancelForm();
      expect(f.controller.runContextAction()).toBe(true);
      expect(context).toHaveBeenCalledOnce();
      f.container.click();
      expect(f.controller.remove()).toBe(true);
      expect(remove).toHaveBeenCalledOnce();
      f.container.click();
      visible = false;
      f.editor.setEditable(false);
      expect(f.controller.getSnapshot()).toBeNull();
    } finally {
      f.dispose();
    }
  });

  it("merges only dirty properties and reflects the document direction", () => {
    const f = fixture();
    try {
      f.controller.openForm();
      f.controller.updateDraft({ alt: "local" });
      f.editor.update(
        () => {
          const node = $getNodeByKey(f.key)!;
          node.getParent()!.setDirection("rtl");
          f.editor.dispatchCommand(UPDATE_IMAGE_COMMAND, {
            nodeKey: f.key,
            patch: { title: "remote title", fit: "cover" },
          });
        },
        { discrete: true },
      );
      expect(f.controller.getSnapshot()).toMatchObject({
        direction: "rtl",
        form: { conflict: false },
      });
      expect(f.controller.saveForm()).toBe(true);
      expect(f.definition()).toMatchObject({
        alt: "local",
        title: "remote title",
        fit: "cover",
      });
    } finally {
      f.dispose();
    }
  });

  it("keeps UI focus during command updates", () => {
    const f = fixture();
    try {
      const input = document.createElement("input");
      input.setAttribute("data-image-toolbar-owner", f.controller.ownerId);
      document.body.append(input);
      input.focus();
      let skipped = false;
      const release = f.editor.registerUpdateListener(({ tags }) => {
        skipped = tags.has(SKIP_DOM_SELECTION_TAG);
      });
      f.controller.setLayout("inline");
      expect(skipped).toBe(true);
      release();
      input.remove();
    } finally {
      f.dispose();
    }
  });

  it("routes keyboard deletion through the same authoritative image policy", () => {
    const f = fixture();
    try {
      const release = registerImageEditingPolicy(f.editor, () => false);
      expect(
        f.editor.dispatchCommand(
          KEY_BACKSPACE_COMMAND,
          new KeyboardEvent("keydown"),
        ),
      ).toBe(true);
      expect(f.definition()).not.toBeNull();
      release();
      f.editor.update(
        () => {
          expect(f.editor.dispatchCommand(DELETE_CHARACTER_COMMAND, true)).toBe(
            true,
          );
        },
        { discrete: true },
      );
      expect(f.definition()).toBeNull();
    } finally {
      f.dispose();
    }
  });

  it("anchors DOM controls to the image content rather than the full row", () => {
    const f = fixture();
    try {
      f.controller.unmount();
      const wrapper = document.createElement("span");
      const image = document.createElement("img");
      image.setAttribute("data-soeditor-image-content", "");
      wrapper.append(image);
      f.container.append(wrapper);
      const rootRead = vi.spyOn(wrapper, "getClientRects");
      vi.spyOn(image, "getClientRects").mockReturnValue([
        { x: 120, y: 80, width: 320, height: 160 },
      ] as unknown as DOMRectList);
      vi.spyOn(f.editor, "getElementByKey").mockReturnValue(wrapper);
      f.controller.mount({ container: f.container, surfaceMode: "dom" });
      expect(f.controller.getAnchorRect()).toEqual({
        x: 120,
        y: 80,
        width: 320,
        height: 160,
      });
      expect(rootRead).not.toHaveBeenCalled();
    } finally {
      f.dispose();
    }
  });

  it("updates open JSON from durable state and invalidates a removed form target", () => {
    const f = fixture();
    try {
      f.controller.openJson();
      f.editor.update(
        () => {
          f.editor.dispatchCommand(UPDATE_IMAGE_COMMAND, {
            nodeKey: f.key,
            patch: { fit: "cover" },
          });
        },
        { discrete: true },
      );
      expect(JSON.parse(f.controller.getSnapshot()!.json!)).toMatchObject({
        frame: { fit: "cover" },
      });
      f.controller.closeJson();
      f.controller.openForm();
      f.controller.updateDraft({ alt: "unsaved" });
      f.editor.update(
        () => {
          $getNodeByKey(f.key)?.remove();
        },
        { discrete: true },
      );
      expect(f.controller.getSnapshot()).toBeNull();
      expect(f.controller.saveForm()).toBe(false);
    } finally {
      f.dispose();
    }
  });

  it("hides during resizing and restores its session, with no callbacks after dispose", () => {
    const f = fixture();
    try {
      const initial = f.controller.getSnapshot();
      const listener = vi.fn();
      f.controller.subscribe(listener);
      publishImageResize(f.editor, f.key);
      expect(f.controller.getSnapshot()).toBeNull();
      publishImageResize(f.editor, null);
      expect(f.controller.getSnapshot()).toBe(initial);
      expect(listener).toHaveBeenCalledTimes(2);
      f.controller.dispose();
      listener.mockClear();
      publishImageResize(f.editor, f.key);
      expect(listener).not.toHaveBeenCalled();
      expect(() =>
        f.controller.mount({ container: f.container, surfaceMode: "canvas" }),
      ).toThrow("disposed");
    } finally {
      publishImageResize(f.editor, null);
      f.dispose();
    }
  });

  it("supports wrap-text layout, alignment, wrapMargin, resetToNaturalSize, setBorder, and outside dismissal", () => {
    const f = fixture();
    try {
      f.editor.update(
        () => {
          const node = $getNodeByKey(f.key);
          if ($isImageNode(node)) {
            node.patchProperties({
              naturalWidth: 160,
              naturalHeight: 80,
              width: 320,
              height: 160,
            });
          }
        },
        { discrete: true },
      );

      expect(f.controller.getSnapshot()).toMatchObject({
        layout: "block",
        alignment: "center",
        hasNaturalSize: true,
        canResetSize: true,
      });

      expect(
        f.controller.setLayout("wrap-text", {
          alignment: "end",
          wrapMargin: 16,
        }),
      ).toBe(true);
      expect(f.controller.getSnapshot()).toMatchObject({
        layout: "wrap-text",
        alignment: "end",
        wrapMargin: 16,
      });

      expect(f.controller.setWrapMargin(24)).toBe(true);
      expect(f.controller.getSnapshot()?.wrapMargin).toBe(24);

      expect(f.controller.setAlignment("center")).toBe(true);
      expect(f.controller.getSnapshot()).toMatchObject({
        layout: "block",
        alignment: "center",
      });

      expect(
        f.controller.setBorder({
          borderColor: "#16a34a",
          borderWidth: 3,
          borderRadius: 16,
        }),
      ).toBe(true);
      expect(f.definition()).toMatchObject({
        borderColor: "#16a34a",
        borderWidth: 3,
        borderRadius: 16,
      });

      expect(f.controller.resetToNaturalSize()).toBe(true);
      expect(f.definition()).toMatchObject({
        width: 160,
        height: 80,
        widthUnit: "px",
      });

      // Form validates border & wrapMargin and clears borders when blanked.
      f.controller.openForm();
      f.controller.updateDraft({
        layout: "wrap-text",
        wrapMargin: "999",
        borderColor: "not-a-color",
        borderWidth: "99",
        borderRadius: "-5",
      });
      expect(f.controller.saveForm()).toBe(false);
      expect(f.controller.getSnapshot()?.form?.errors).toMatchObject({
        wrapMargin: expect.any(String),
        borderWidth: expect.any(String),
        borderRadius: expect.any(String),
      });

      f.controller.updateDraft({
        wrapMargin: "8",
        borderColor: "",
        borderWidth: "",
        borderRadius: "",
      });
      expect(f.controller.saveForm()).toBe(true);
      expect(f.controller.getSnapshot()).toMatchObject({
        layout: "wrap-text",
        wrapMargin: 8,
      });
      expect(f.definition()?.borderColor).toBeUndefined();
      expect(f.definition()?.borderWidth).toBeUndefined();
      expect(f.definition()?.borderRadius).toBeUndefined();

      // Pointerdown outside both toolbar and editor container closes the session.
      const outside = document.createElement("button");
      document.body.append(outside);
      try {
        outside.dispatchEvent(
          new PointerEvent("pointerdown", { bubbles: true }),
        );
        expect(f.controller.getSnapshot()).toBeNull();
      } finally {
        outside.remove();
      }
    } finally {
      f.dispose();
    }
  });
});
