import { $createHeadingNode, HeadingNode } from "@lexical/rich-text";
import { $createParagraphNode, $createTextNode, $getRoot } from "lexical";
import { describe, expect, it, vi } from "vitest";

import { createEditor } from "@soeditor/core";

import { OutlineExtension } from "../index.js";
import { createOutlineController } from "../plugins/outline/index.js";

function createSampleEditor() {
  const editor = createEditor({
    namespace: "outline-controller-test",
    nodes: [HeadingNode],
    extensions: [OutlineExtension],
  });
  let keys = { h1a: "", h2a: "", h3a: "", h1b: "" };
  editor.update(
    () => {
      const h1a = $createHeadingNode("h1").append(
        $createTextNode("第一章 架构"),
      );
      const p1 = $createParagraphNode().append($createTextNode("架构说明"));
      const h2a = $createHeadingNode("h2").append($createTextNode("渲染管线"));
      const h3a = $createHeadingNode("h3").append(
        $createTextNode("SkParagraph"),
      );
      const h1b = $createHeadingNode("h1").append(
        $createTextNode("第二章 规范"),
      );
      keys = {
        h1a: h1a.getKey(),
        h2a: h2a.getKey(),
        h3a: h3a.getKey(),
        h1b: h1b.getKey(),
      };
      $getRoot().clear().append(h1a, p1, h2a, h3a, h1b);
      p1.selectStart();
    },
    { discrete: true },
  );
  return { editor, keys };
}

describe("@soeditor/outline/plugins/outline controller", () => {
  it("enforces create -> mount -> unmount -> remount -> dispose lifecycle and reference stability", () => {
    const { editor, keys } = createSampleEditor();
    const controller = createOutlineController(editor);

    expect(controller.getState().mounted).toBe(false);
    expect(controller.getState().disposed).toBe(false);

    const stateBefore = controller.getState();
    expect(controller.getState()).toBe(stateBefore);

    const listener = vi.fn();
    const unsubscribe = controller.subscribe(listener);

    const unmount1 = controller.mount();
    expect(controller.getState().mounted).toBe(true);
    expect(() => controller.mount()).toThrow(/already mounted/);

    unmount1();
    expect(controller.getState().mounted).toBe(false);

    // Remount works and stale unmount1 cannot detach the new mount.
    const unmount2 = controller.mount();
    expect(controller.getState().mounted).toBe(true);
    unmount1();
    expect(controller.getState().mounted).toBe(true);

    // Calling setFilterQuery with the same value preserves state reference.
    const stable = controller.getState();
    controller.setFilterQuery("");
    expect(controller.getState()).toBe(stable);

    unmount2();
    controller.dispose();
    controller.dispose(); // idempotent
    expect(controller.getState().disposed).toBe(true);
    expect(() => controller.mount()).toThrow(/disposed/);
    expect(controller.navigateTo(keys.h1a).status).toBe("disposed");

    unsubscribe();
    editor.dispose();
  });

  it("handles collapse/expand, visible active ancestor, search filtering, and keyboard focus navigation", () => {
    const { editor, keys } = createSampleEditor();
    const controller = createOutlineController(editor, {
      autoExpandActive: false,
    });
    const unmount = controller.mount();

    // Navigate into deep child then collapse top ancestor.
    controller.navigateTo(keys.h3a);
    controller.setCollapsed(keys.h1a, true);
    let vm = controller.getState().viewModel;
    expect(vm.rows.map((r) => r.key)).toEqual([keys.h1a, keys.h1b]);
    expect(vm.visibleActiveKey).toBe(keys.h1a);
    expect(vm.rows[0]?.active).toBe(true);
    expect(vm.rows[0]?.activeDescendant).toBe(true);

    // Search query temporarily reveals matches inside collapsed subtrees.
    controller.setFilterQuery("SkParagraph");
    vm = controller.getState().viewModel;
    expect(vm.rows.map((r) => r.key)).toEqual([keys.h1a, keys.h2a, keys.h3a]);
    expect(vm.directMatchCount).toBe(1);
    expect(vm.rows[2]?.matchRanges).toEqual([{ start: 0, end: 11 }]);

    controller.clearFilter();
    controller.expandAll();
    expect(controller.getState().viewModel.rows).toHaveLength(4);

    // Keyboard roving focus traversal.
    controller.focusFirst();
    expect(controller.getState().focusedKey).toBe(keys.h1a);
    expect(controller.focusFirstChild()).toBe(keys.h2a);
    expect(controller.focusNext()).toBe(keys.h3a);
    expect(controller.focusParent()).toBe(keys.h2a);
    expect(controller.focusLast()).toBe(keys.h1b);
    expect(controller.focusPrevious()).toBe(keys.h3a);

    unmount();
    controller.dispose();
    editor.dispose();
  });

  it("dispatches only tree navigation and keeps the saved collapse state while searching", () => {
    const { editor, keys } = createSampleEditor();
    const controller = createOutlineController(editor);
    controller.mount();
    const { handleTreeNavigationKey: press } = controller;
    try {
      expect(press("ArrowLeft")).toBeNull();
      expect(controller.getState().collapsedKeys.has(keys.h1a)).toBe(true);
      expect(press("ArrowDown")).toBe(keys.h1b);
      expect(press("ArrowUp")).toBe(keys.h1a);
      expect(press("ArrowRight")).toBeNull();
      expect(controller.getState().collapsedKeys.size).toBe(0);
      expect(press("ArrowRight")).toBe(keys.h2a);
      expect(press("ArrowRight")).toBe(keys.h3a);
      expect(press("ArrowRight")).toBeNull();
      expect(press("ArrowLeft")).toBe(keys.h2a);
      expect(press("End")).toBe(keys.h1b);
      expect(press("Home")).toBe(keys.h1a);

      controller.setCollapsed(keys.h1a, true);
      controller.setFilterQuery("SkParagraph");
      expect(press("ArrowRight")).toBe(keys.h2a);
      expect(press("ArrowLeft")).toBe(keys.h1a);
      expect([...controller.getState().collapsedKeys]).toEqual([keys.h1a]);
      controller.clearFilter();

      for (const key of ["Enter", " ", "F2", "Escape"]) {
        expect(press(key)).toBeUndefined();
      }
      controller.beginRename(keys.h1a);
      expect(press("End")).toBeUndefined();
      expect(controller.getState().focusedKey).toBe(keys.h1a);
      controller.dispose();
      expect(press("End")).toBeUndefined();
    } finally {
      controller.dispose();
      editor.dispose();
    }
  });

  it("manages hybrid selection + viewport active tracking", () => {
    const { editor, keys } = createSampleEditor();
    const controller = createOutlineController(editor, {
      activeTrackingMode: "hybrid",
    });
    const unmount = controller.mount();

    expect(controller.getState().viewModel.activeKey).toBe(keys.h1a);

    // Scroll-spy updates active heading without changing Lexical selection.
    controller.setViewportActiveKey(keys.h1b);
    expect(controller.getState().viewModel.activeKey).toBe(keys.h1b);

    // Moving Lexical selection reclaims active highlight in hybrid mode.
    editor.update(
      () => {
        const h2 = $getRoot()
          .getChildren()
          .find((n) => n.getKey() === keys.h2a);
        h2?.selectStart();
      },
      { discrete: true },
    );
    expect(controller.getState().viewportActiveKey).toBeNull();
    expect(controller.getState().viewModel.activeKey).toBe(keys.h2a);

    unmount();
    controller.dispose();
    editor.dispose();
  });

  it("protects rename sessions against external edits, deletion, and readonly transitions", () => {
    const { editor, keys } = createSampleEditor();
    const onCopyHeadingLink = vi.fn(() => true);
    const onNavigate = vi.fn();
    const controller = createOutlineController(editor, {
      onCopyHeadingLink,
      onNavigate,
    });
    const unmount = controller.mount();

    // Begin rename & update draft & commit.
    expect(controller.beginRename(keys.h1b).status).toBe("committed");
    controller.updateRenameDraft("第二章 最新规范");
    expect(controller.commitRename({ preserveDOMFocus: true })).toMatchObject({
      status: "committed",
      text: "第二章 最新规范",
    });
    expect(controller.getState().renameSession).toBeNull();

    // External update invalidates an open rename session.
    controller.beginRename(keys.h1a);
    controller.updateRenameDraft("本地草稿");
    editor.update(
      () => {
        const h1 = $getRoot()
          .getChildren()
          .find((n) => n.getKey() === keys.h1a);
        if (h1 && "clear" in h1 && typeof h1.clear === "function") {
          h1.clear();
          (h1 as ReturnType<typeof $createHeadingNode>).append(
            $createTextNode("协作者修改后的标题"),
          );
        }
      },
      { discrete: true },
    );
    expect(controller.getState().renameSession).toBeNull();
    expect(controller.commitRename().status).toBe("stale");

    // Copy heading link & navigate callbacks.
    expect(controller.copyHeadingLink(keys.h1b)).toMatchObject({
      status: "committed",
    });
    expect(onCopyHeadingLink).toHaveBeenCalledTimes(1);

    controller.navigateTo(keys.h2a);
    expect(onNavigate).toHaveBeenCalledTimes(1);

    unmount();
    controller.dispose();
    editor.dispose();
  });
});
