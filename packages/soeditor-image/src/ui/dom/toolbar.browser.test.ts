import {
  $createNodeSelection,
  $createParagraphNode,
  $getRoot,
  $isParagraphNode,
  $nodesOfType,
  $setSelection,
  UNDO_COMMAND,
} from "lexical";
import { afterEach, describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";
import { attachDomSurface } from "@soeditor/surface-dom";
import { attachTestSurface, createTestEditor } from "@soeditor/testing";
import { ImageExtension } from "../../extension.js";
import { $createImageNode, ImageNode } from "../../document/image-node.js";
import { createImageInteractionController } from "../../plugins/interaction/index.js";
import { mountImageToolbarDOM } from "./toolbar.js";
import "../../presentation/styles.css";
import "./styles.css";

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
  document.body.replaceChildren();
});
const source = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="steelblue"/></svg>')}`;

async function mount(mode: "dom" | "canvas") {
  const editor = createTestEditor(ImageExtension);
  cleanups.push(() => editor.dispose());
  editor.update(
    () => {
      $getRoot().append(
        $createParagraphNode().append(
          $createImageNode({
            src: source,
            alt: "Original",
            width: 200,
            height: 100,
            naturalWidth: 200,
            naturalHeight: 100,
          }),
        ),
      );
    },
    { discrete: true },
  );
  const root = document.createElement("div");
  root.style.cssText =
    "position:absolute;left:32px;top:100px;width:500px;height:300px";
  const overlayRoot = document.createElement("div");
  document.body.append(root, overlayRoot);
  const surface =
    mode === "dom"
      ? attachDomSurface(editor, { mode, root })
      : attachTestSurface(editor, {
          mode,
          container: root,
          options: { width: 500, height: 300, padding: 0 },
        });
  cleanups.push(() => surface.dispose());
  await surface.ready;
  const controller = createImageInteractionController(editor);
  cleanups.push(controller.mount({ container: root, surfaceMode: mode }));
  cleanups.push(
    mountImageToolbarDOM({
      controller,
      overlayRoot,
      onFocusEditor: () => root.focus(),
    }),
  );
  editor.update(
    () => {
      const selection = $createNodeSelection();
      selection.add($nodesOfType(ImageNode)[0]!.getKey());
      $setSelection(selection);
    },
    { discrete: true },
  );
  await expect
    .poll(() => {
      const element = overlayRoot.querySelector<HTMLElement>(
        '[aria-label="图片工具栏"]',
      );
      return element ? getComputedStyle(element).visibility : null;
    })
    .toBe("visible");
  const button = (label: string) =>
    overlayRoot.querySelector<HTMLButtonElement>(
      `button[aria-label="${label}"]`,
    )!;
  const input = (label: string) =>
    overlayRoot.querySelector<HTMLInputElement>(
      `input[aria-label="${label}"]`,
    )!;
  const definition = () =>
    editor.read(() => $nodesOfType(ImageNode)[0]!.getProperties());
  return { editor, root, overlayRoot, controller, button, input, definition };
}

describe("image native toolbar", () => {
  it.each(["dom", "canvas"] as const)(
    "edits, cancels, inspects JSON and removes through the %s controller",
    async (mode) => {
      const fixture = await mount(mode);
      await userEvent.click(fixture.button("上下断行"));
      expect(fixture.definition()).toMatchObject({
        width: 200,
      });
      expect(fixture.button("上下断行").getAttribute("aria-pressed")).toBe(
        "true",
      );
      await userEvent.click(fixture.button("文字环绕"));
      expect(fixture.button("文字环绕").getAttribute("aria-pressed")).toBe(
        "true",
      );
      expect(fixture.button("左对齐").getAttribute("aria-pressed")).toBe(
        "true",
      );
      const wrapMargin = fixture.overlayRoot.querySelector<HTMLSelectElement>(
        'select[aria-label="环绕边距"]',
      )!;
      expect(wrapMargin.hidden).toBe(false);
      await userEvent.selectOptions(wrapMargin, "24");
      expect(fixture.controller.getSnapshot()?.wrapMargin).toBe(24);
      await userEvent.click(fixture.button("居中对齐"));
      expect(fixture.button("上下断行").getAttribute("aria-pressed")).toBe(
        "true",
      );
      expect(fixture.button("居中对齐").getAttribute("aria-pressed")).toBe(
        "true",
      );
      await userEvent.click(fixture.button("编辑图片属性"));
      await userEvent.fill(fixture.input("替代文本"), "Draft");
      expect(fixture.definition().alt).toBe("Original");
      await userEvent.click(fixture.button("取消"));
      expect(fixture.definition().alt).toBe("Original");
      expect(document.activeElement).toBe(fixture.button("编辑图片属性"));
      await userEvent.click(fixture.button("编辑图片属性"));
      await userEvent.fill(fixture.input("宽度"), "0");
      await userEvent.click(fixture.button("保存"));
      expect(fixture.input("宽度").getAttribute("aria-invalid")).toBe("true");
      expect(document.activeElement).toBe(fixture.input("宽度"));
      await userEvent.fill(fixture.input("宽度"), "300");
      expect(fixture.input("高度").value).toBe("150");
      await userEvent.fill(fixture.input("替代文本"), "Edited");
      await userEvent.fill(fixture.input("边框颜色"), "#2563eb");
      await userEvent.fill(fixture.input("边框粗细 (px)"), "2");
      await userEvent.fill(fixture.input("圆角 (px)"), "12");
      await userEvent.click(fixture.button("保存"));
      expect(fixture.definition()).toMatchObject({
        alt: "Edited",
        width: 300,
        height: 150,
        borderColor: "#2563eb",
        borderWidth: 2,
        borderRadius: 12,
      });
      await userEvent.click(fixture.button("恢复原始尺寸"));
      expect(fixture.definition()).toMatchObject({
        width: 200,
        height: 100,
        widthUnit: "px",
      });
      fixture.overlayRoot.querySelector<HTMLDetailsElement>("details")!.open =
        true;
      await userEvent.click(fixture.button("查看图片 JSON"));
      const json =
        fixture.overlayRoot.querySelector<HTMLTextAreaElement>("textarea")!;
      expect(json.readOnly).toBe(true);
      expect(JSON.parse(json.value)).toMatchObject({
        type: "image",
        version: 2,
        asset: { alt: "Edited", naturalWidth: 200, naturalHeight: 100 },
        frame: {
          width: 200,
          borderColor: "#2563eb",
          borderWidth: 2,
          borderRadius: 12,
        },
      });
      await userEvent.keyboard("{Escape}");
      expect(fixture.overlayRoot.querySelector("dialog")).toBeNull();
      expect(document.activeElement).toBe(fixture.button("查看图片 JSON"));
      await userEvent.click(fixture.button("删除图片"));
      expect(fixture.editor.read(() => $nodesOfType(ImageNode).length)).toBe(0);
      fixture.editor.dispatchCommand(UNDO_COMMAND, undefined);
      expect(fixture.editor.read(() => $nodesOfType(ImageNode).length)).toBe(1);
    },
  );

  it("keeps readonly JSON available and provides keyboard navigation without mutation", async () => {
    const fixture = await mount("dom");
    fixture.editor.setEditable(false);
    expect(fixture.button("编辑图片属性").disabled).toBe(true);
    expect(fixture.button("删除图片").disabled).toBe(true);
    expect(fixture.button("查看图片 JSON").disabled).toBe(false);
    fixture.overlayRoot.querySelector<HTMLDetailsElement>("details")!.open =
      true;
    fixture.button("查看图片 JSON").focus();
    await userEvent.keyboard("{Home}{End}");
    expect(document.activeElement).toBe(fixture.button("查看图片 JSON"));
    await userEvent.keyboard("{Enter}");
    expect(fixture.overlayRoot.querySelector("dialog")?.open).toBe(true);
    await userEvent.keyboard("{Escape}");
    expect(fixture.definition().alt).toBe("Original");
    fixture.controller.close();
    expect(fixture.overlayRoot.children).toHaveLength(0);
  });

  it("uses the selected paragraph direction for icons and keyboard navigation", async () => {
    const fixture = await mount("dom");
    fixture.editor.update(
      () => {
        const paragraph = $nodesOfType(ImageNode)[0]!.getParentOrThrow();
        if (!$isParagraphNode(paragraph)) throw new Error("Expected paragraph");
        paragraph.setDirection("rtl");
      },
      { discrete: true },
    );
    const toolbar = fixture.overlayRoot.querySelector<HTMLElement>(
      '[aria-label="图片工具栏"]',
    )!;
    expect(toolbar.dir).toBe("rtl");
    fixture.button("嵌入文字").focus();
    await userEvent.keyboard("{ArrowLeft}");
    expect(document.activeElement).toBe(fixture.button("文字环绕"));
    await userEvent.keyboard("{End}");
    expect(document.activeElement).toBe(
      fixture.overlayRoot.querySelector("summary"),
    );
  });

  it("closes on fullscreen ownership changes and leaves no listeners after view unmount", async () => {
    const fixture = await mount("dom");
    await userEvent.click(fixture.button("编辑图片属性"));
    document.dispatchEvent(new Event("fullscreenchange"));
    expect(fixture.overlayRoot.children).toHaveLength(0);
    cleanups.pop()!();
    fixture.editor.update(
      () =>
        $nodesOfType(ImageNode)[0]!.patchProperties({ alt: "After cleanup" }),
      { discrete: true },
    );
    expect(fixture.overlayRoot.children).toHaveLength(0);
  });
});
