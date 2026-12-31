import { getExtensionDependencyFromEditor } from "@lexical/extension";
import { HistoryExtension } from "@lexical/history";
import {
  configExtension,
  $createParagraphNode,
  $createTextNode,
  $createNodeSelection,
  $isRangeSelection,
  $setSelection,
  $getRoot,
  $getSelection,
  $isNodeSelection,
  $nodesOfType,
  CLEAR_HISTORY_COMMAND,
  COMMAND_PRIORITY_CRITICAL,
  UNDO_COMMAND,
} from "lexical";
import { afterEach, describe, expect, it } from "vitest";
import { commands, userEvent } from "vitest/browser";

import { attachDomSurface } from "@soeditor/surface-dom";
import { attachTestSurface, createTestEditor } from "@soeditor/testing";

import { $createImageNode, ImageNode } from "../document/image-node.js";
import { registerImageEditingPolicy } from "../editing/editing-policy.js";
import { ImageCaptionPluginExtension } from "../plugins/caption/index.js";
import { TOGGLE_IMAGE_CAPTION_COMMAND } from "../editing/layout.js";
import {
  $createImageFigureNode,
  ImageCaptionNode,
} from "../document/image-figure-node.js";
import { RESIZE_IMAGE_COMMAND } from "../editing/commands.js";
import { ImageResizePluginExtension } from "../plugins/resize/extension.js";
import type { ImageAlignment } from "../model/image-definition.js";
import "../presentation/styles.css";

const DOM_RESIZE_HANDLE_ATTRIBUTE = "data-soeditor-dom-resize-handle";

const cleanups: Array<() => void> = [];
const imageSource = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="steelblue"/></svg>')}`;

interface ImageBrowserCommands {
  imageMouse(
    action: "down" | "move" | "up",
    x: number,
    y: number,
  ): Promise<void>;
}
const mouse = (commands as unknown as ImageBrowserCommands).imageMouse;

afterEach(async () => {
  await mouse("up", 1, 1);
  while (cleanups.length > 0) cleanups.pop()!();
  document.body.replaceChildren();
});

describe("@soeditor/image browser interaction", () => {
  it.each([
    ["ltr", "start"],
    ["ltr", "center"],
    ["ltr", "end"],
    ["rtl", "start"],
    ["rtl", "center"],
    ["rtl", "end"],
  ] as const)(
    "keeps full dimensions and the southeast handle in a narrow %s / %s container",
    async (direction, alignment) => {
      const fixture = await mountImage("dom", {
        direction,
        alignment,
        rootWidth: 120,
      });
      const image = fixture.root.querySelector("img")!;
      const handle = document.querySelector<HTMLElement>(
        `[${DOM_RESIZE_HANDLE_ATTRIBUTE}]`,
      )!;
      const imageRect = image.getBoundingClientRect();
      const handleRect = handle.getBoundingClientRect();
      expect(imageRect.width).toBeCloseTo(200, 1);
      expect(imageRect.height).toBeCloseTo(100, 1);
      expect(handleRect.x + handleRect.width / 2).toBeCloseTo(
        imageRect.right,
        1,
      );
      expect(handleRect.y + handleRect.height / 2).toBeCloseTo(
        imageRect.bottom,
        1,
      );
      expect(getComputedStyle(handle).touchAction).toBe("none");
    },
  );

  describe.each(["dom", "canvas"] as const)(
    "eight %s image handles",
    (mode) => {
      it.each(["n", "ne", "e", "se", "s", "sw", "w", "nw"] as const)(
        "resizes from %s, previews without writes and undoes one commit",
        async (direction) => {
          const fixture = await mountImage(mode);
          const se = fixture.handlePoint();
          const x = direction.includes("w")
            ? se.x - 200
            : direction.includes("e")
              ? se.x
              : se.x - 100;
          const y = direction.includes("n")
            ? se.y - 100
            : direction.includes("s")
              ? se.y
              : se.y - 50;
          if (mode === "dom") {
            const handles = document.querySelectorAll<HTMLElement>(
              `[${DOM_RESIZE_HANDLE_ATTRIBUTE}]`,
            );
            expect(handles).toHaveLength(8);
            const control = document.querySelector<HTMLElement>(
              `[${DOM_RESIZE_HANDLE_ATTRIBUTE}="${direction}"]`,
            )!;
            expect(document.elementFromPoint(x, y)).toBe(control);
          }
          const dx = direction.includes("w")
            ? -40
            : direction.includes("e")
              ? 40
              : 0;
          const dy = direction.includes("n")
            ? -20
            : direction.includes("s")
              ? 20
              : 0;
          await mouse("down", x, y);
          await mouse("move", x + dx, y + dy);
          expect(fixture.dimensions()).toEqual({ width: 200, height: 100 });
          expect(fixture.commits).toHaveLength(0);
          await mouse("up", x + dx, y + dy);
          expect(fixture.dimensions()).toEqual({ width: 240, height: 120 });
          expect(fixture.commits).toHaveLength(1);
          expect(fixture.editor.dispatchCommand(UNDO_COMMAND, undefined)).toBe(
            true,
          );
          expect(fixture.dimensions()).toEqual({ width: 200, height: 100 });
        },
      );
    },
  );

  it.each(["dom", "canvas"] as const)(
    "cancels an active %s gesture when host authoring permission is revoked",
    async (mode) => {
      const fixture = await mountImage(mode);
      let allowed = true;
      cleanups.push(registerImageEditingPolicy(fixture.editor, () => allowed));
      const point = fixture.handlePoint();
      await mouse("down", point.x, point.y);
      await mouse("move", point.x + 40, point.y);
      expect(fixture.dimensions()).toEqual({ width: 200, height: 100 });
      allowed = false;
      fixture.editor.update(() => $nodesOfType(ImageNode)[0]!.markDirty(), {
        discrete: true,
      });
      await mouse("up", point.x + 40, point.y);
      expect(fixture.dimensions()).toEqual({ width: 200, height: 100 });
      expect(fixture.commits).toHaveLength(0);
      if (mode === "dom") {
        expect(
          fixture.root.querySelector("img")!.getBoundingClientRect().width,
        ).toBeCloseTo(200, 1);
        expect(
          fixture.root.querySelector("[data-soeditor-image-resizable]"),
        ).toBeNull();
      }
    },
  );

  it("keeps an image selected for keyboard deletion and undo after a trusted click", async () => {
    const fixture = await mountImage("dom");
    await userEvent.click(fixture.root.querySelector("img")!);
    expect(fixture.editor.read(() => $isNodeSelection($getSelection()))).toBe(
      true,
    );
    await userEvent.keyboard("{Backspace}");
    expect(fixture.editor.read(() => $nodesOfType(ImageNode).length)).toBe(0);
    expect(fixture.editor.dispatchCommand(UNDO_COMMAND, undefined)).toBe(true);
    expect(fixture.editor.read(() => $nodesOfType(ImageNode).length)).toBe(1);
  });

  it.each(["dom", "canvas"] as const)(
    "edits real %s caption text and enters a following paragraph",
    async (mode) => {
      const fixture = await mountImage(mode);
      const key = fixture.editor.read(() =>
        $nodesOfType(ImageNode)[0]!.getKey(),
      );
      expect(
        fixture.editor.dispatchCommand(TOGGLE_IMAGE_CAPTION_COMMAND, {
          nodeKey: key,
        }),
      ).toBe(true);
      if (mode === "dom") {
        await expect
          .poll(() => fixture.root.querySelector("figcaption"))
          .not.toBeNull();
        await userEvent.click(
          fixture.root.querySelector<HTMLElement>("figcaption")!,
        );
      } else fixture.surface.focus();
      if (mode === "dom") await userEvent.type(fixture.root, "{Backspace}");
      else await userEvent.keyboard("{Backspace}");
      expect(fixture.editor.read(() => $nodesOfType(ImageNode).length)).toBe(1);
      await userEvent.keyboard("Caption text");
      expect(
        fixture.editor.read(() =>
          $nodesOfType(ImageNode)[0]!.getParentOrThrow().getTextContent(),
        ),
      ).toContain("Caption text");
      await userEvent.keyboard("{Enter}After caption");
      expect(
        fixture.editor.read(() =>
          $nodesOfType(ImageCaptionNode)[0]!.getTextContent(),
        ),
      ).toBe("Caption text");
      expect(
        fixture.editor.read(() =>
          $getRoot().getLastChildOrThrow().getTextContent(),
        ),
      ).toBe("After caption");
      if (mode === "canvas") return;
      await userEvent.click(fixture.root.querySelector("img")!);
      expect(
        fixture.editor.read(() => {
          const selection = $getSelection();
          return $isNodeSelection(selection)
            ? selection.getNodes().map((node) => node.getType())
            : [];
        }),
      ).toEqual(["image-figure"]);
    },
  );

  it("keeps a content-sized selection outline when resize is disabled", async () => {
    const fixture = await mountImage("dom", {
      resizeEnabled: false,
      rootWidth: 420,
      alignment: "center",
    });
    const image = fixture.root.querySelector("img")!;
    const wrapper = image.parentElement!;
    const handle = document.querySelector<HTMLElement>(
      `[${DOM_RESIZE_HANDLE_ATTRIBUTE}]`,
    );
    expect(getComputedStyle(image).outlineWidth).toBe("2px");
    expect(getComputedStyle(image).outlineOffset).toBe("2px");
    expect(getComputedStyle(image).borderRadius).toBe("4px");
    expect(getComputedStyle(wrapper).backgroundColor).toBe("rgba(0, 0, 0, 0)");
    expect(handle).toBeNull();
    expect(image.getBoundingClientRect().width).toBe(200);
    fixture.editor.update(() => $setSelection(null), { discrete: true });
    await userEvent.hover(image);
    expect(getComputedStyle(image).outlineStyle).toBe("none");
    expect(handle).toBeNull();
  });

  it("keeps exactly one Canvas focus outline and moves it with resize preview", async () => {
    const fixture = await mountImage("canvas");
    const focusSelector = "[data-soeditor-atom-resize-outline]";
    expect(fixture.root.querySelectorAll(focusSelector)).toHaveLength(1);
    const before = fixture.root
      .querySelector<HTMLElement>(focusSelector)!
      .getBoundingClientRect();
    const point = fixture.handlePoint();
    await mouse("down", point.x, point.y);
    await mouse("move", point.x + 40, point.y);
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => resolve()),
    );
    expect(fixture.root.querySelectorAll(focusSelector)).toHaveLength(1);
    const preview = fixture.root
      .querySelector<HTMLElement>(focusSelector)!
      .getBoundingClientRect();
    expect(preview.width - before.width).toBeCloseTo(40, 1);
    expect(preview.height - before.height).toBeCloseTo(20, 1);
    expect(fixture.dimensions()).toEqual({ width: 200, height: 100 });
    await mouse("up", point.x + 40, point.y);
  });

  it("captures a trusted DOM pointer, previews outside the root, commits once and undoes", async () => {
    const fixture = await mountImage("dom");
    const image = fixture.root.querySelector("img")!;
    const handle = document.querySelector<HTMLElement>(
      `[${DOM_RESIZE_HANDLE_ATTRIBUTE}]`,
    )!;
    const start = {
      right: fixture.handlePoint().x,
      bottom: fixture.handlePoint().y,
    };
    let pointerId = -1;
    handle.addEventListener(
      "pointerdown",
      (event) => {
        pointerId = event.pointerId;
      },
      { once: true },
    );
    await mouse("down", start.right, start.bottom);
    expect(handle.hasPointerCapture(pointerId)).toBe(true);
    await mouse("move", start.right + 100, start.bottom);
    expect(fixture.dimensions()).toEqual({ width: 200, height: 100 });
    expect(image.getBoundingClientRect().width).toBeCloseTo(200, 1);
    expect(
      document
        .querySelector<HTMLImageElement>(
          "[data-soeditor-dom-resize-overlay] > img",
        )!
        .getBoundingClientRect().width,
    ).toBeCloseTo(300, 1);
    expect(start.right + 100).toBeGreaterThan(
      fixture.root.getBoundingClientRect().right,
    );
    expect(fixture.commits).toHaveLength(0);
    await mouse("up", start.right + 100, start.bottom);
    expect(fixture.dimensions()).toEqual({ width: 300, height: 150 });
    expect(fixture.commits).toHaveLength(1);
    expect(handle.hasPointerCapture(pointerId)).toBe(false);
    expect(fixture.editor.dispatchCommand(UNDO_COMMAND, undefined)).toBe(true);
    expect(fixture.dimensions()).toEqual({ width: 200, height: 100 });
  });

  it.each(["escape", "readonly", "capture"] as const)(
    "cancels a trusted DOM resize on %s",
    async (reason) => {
      const fixture = await mountImage("dom");
      const image = fixture.root.querySelector("img")!;
      const handle = document.querySelector<HTMLElement>(
        `[${DOM_RESIZE_HANDLE_ATTRIBUTE}]`,
      )!;
      const start = {
        right: fixture.handlePoint().x,
        bottom: fixture.handlePoint().y,
      };
      let pointerId = -1;
      handle.addEventListener(
        "pointerdown",
        (event) => {
          pointerId = event.pointerId;
        },
        { once: true },
      );
      await mouse("down", start.right, start.bottom);
      await mouse("move", start.right + 60, start.bottom);
      expect(
        document
          .querySelector<HTMLImageElement>(
            "[data-soeditor-dom-resize-overlay] > img",
          )!
          .getBoundingClientRect().width,
      ).toBeCloseTo(260, 1);
      if (reason === "escape") await userEvent.keyboard("{Escape}");
      if (reason === "readonly") fixture.editor.setEditable(false);
      if (reason === "capture") {
        handle.releasePointerCapture(pointerId);
        await mouse("move", start.right + 65, start.bottom);
      }
      await mouse("up", start.right + 60, start.bottom);
      expect(fixture.dimensions()).toEqual({ width: 200, height: 100 });
      expect(image.getBoundingClientRect().width).toBeCloseTo(200, 1);
      expect(fixture.commits).toHaveLength(0);
      if (reason === "readonly")
        expect(
          document.querySelector(`[${DOM_RESIZE_HANDLE_ATTRIBUTE}]`),
        ).toBeNull();
    },
  );

  it.each(["dom", "canvas"] as const)(
    "keeps a trusted %s resize click without movement out of history",
    async (mode) => {
      const fixture = await mountImage(mode);
      const point = fixture.handlePoint();
      await mouse("down", point.x, point.y);
      const definition = fixture.editor.read(() =>
        $nodesOfType(ImageNode)[0]!.getProperties(),
      );
      await mouse("up", point.x, point.y);
      expect(fixture.dimensions()).toEqual({ width: 200, height: 100 });
      expect(fixture.commits).toHaveLength(0);
      expect(
        fixture.editor.read(() => $nodesOfType(ImageNode)[0]!.getProperties()),
      ).toBe(definition);
      expect(fixture.canUndo()).toBe(false);
    },
  );

  it("keeps the Canvas resize owned by its primary pointer", async () => {
    const fixture = await mountImage("canvas");
    const canvas = fixture.root.querySelector("canvas")!;
    let pointerId = -1;
    fixture.root.addEventListener(
      "pointerdown",
      (event) => {
        pointerId = event.pointerId;
      },
      { once: true, capture: true },
    );
    const point = fixture.handlePoint();
    await mouse("down", point.x, point.y);
    expect(pointerId).toBeGreaterThanOrEqual(0);
    await mouse("move", point.x + 40, point.y);
    for (const type of [
      "pointerdown",
      "pointermove",
      "pointerup",
      "pointercancel",
      "pointerleave",
    ]) {
      canvas.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          pointerId: pointerId + 1,
          pointerType: "touch",
          isPrimary: false,
          clientX: point.x + 10,
          clientY: point.y + 10,
        }),
      );
    }
    expect(fixture.commits).toHaveLength(0);
    expect(fixture.dimensions()).toEqual({ width: 200, height: 100 });
    await mouse("up", point.x + 40, point.y);
    expect(fixture.dimensions()).toEqual({ width: 240, height: 120 });
    expect(fixture.commits).toHaveLength(1);
  });

  it("resizes a Canvas image using trusted pointer input and rejects readonly writes", async () => {
    const fixture = await mountImage("canvas");
    const point = fixture.handlePoint();
    await mouse("down", point.x, point.y);
    await mouse("move", point.x + 40, point.y);
    expect(fixture.dimensions()).toEqual({ width: 200, height: 100 });
    expect(fixture.commits).toHaveLength(0);
    await mouse("up", point.x + 40, point.y);
    expect(fixture.dimensions()).toEqual({ width: 240, height: 120 });
    expect(fixture.commits).toHaveLength(1);
    expect(fixture.editor.dispatchCommand(UNDO_COMMAND, undefined)).toBe(true);
    expect(fixture.dimensions()).toEqual({ width: 200, height: 100 });
    fixture.editor.setEditable(false);
    await mouse("down", point.x, point.y);
    await mouse("up", point.x + 40, point.y);
    expect(fixture.dimensions()).toEqual({ width: 200, height: 100 });
    expect(fixture.commits).toHaveLength(1);
  });

  it.each(["dom", "canvas"] as const)(
    "wraps multi-line paragraph text beside and below a wrap-text floated image on %s",
    async (mode) => {
      const editor = createTestEditor(
        ImageCaptionPluginExtension,
        ImageResizePluginExtension,
      );
      cleanups.push(() => editor.dispose());
      let paragraphKey = "";
      let figureKey = "";
      let imageKey = "";
      const longText =
        "Soeditor Google Docs style image wrapping lets text flow cleanly beside a floated image and then expand back to full container width underneath the float boundary without overlap.";
      editor.update(
        () => {
          const image = $createImageNode({
            src: imageSource,
            alt: "Floated image",
            width: 120,
            height: 44,
          });
          imageKey = image.getKey();
          const figure = $createImageFigureNode(
            "start",
            "wrap-text",
            16,
          ).append(image);
          figureKey = figure.getKey();
          const paragraph = $createParagraphNode().append(
            $createTextNode(longText),
          );
          paragraphKey = paragraph.getKey();
          $getRoot().clear().append(figure, paragraph);
        },
        { discrete: true },
      );

      const root = document.createElement("div");
      root.style.cssText =
        "position:absolute;left:40px;top:40px;width:420px;height:260px;";
      document.body.append(root);
      const surface =
        mode === "dom"
          ? attachDomSurface(editor, { mode, root })
          : attachTestSurface(editor, {
              mode,
              container: root,
              options: { width: 420, height: 260, padding: 0 },
            });
      cleanups.push(() => surface.dispose());
      await surface.ready;

      const rootRect = root.getBoundingClientRect();

      if (mode === "dom") {
        const imgRect = root.querySelector("img")!.getBoundingClientRect();
        const textSpan = root.querySelector("p span");
        const textNode = (textSpan?.firstChild ??
          root.querySelector("p")!.firstChild) as Text;
        const fullRange = document.createRange();
        fullRange.setStart(textNode, 0);
        fullRange.setEnd(textNode, longText.length);
        const lineRects = [...fullRange.getClientRects()];
        expect(lineRects.length).toBeGreaterThanOrEqual(3);
        const firstLine = lineRects[0]!;
        const lastLine = lineRects[lineRects.length - 1]!;

        // First line wraps beside the floated image to its right.
        expect(firstLine.left).toBeGreaterThanOrEqual(imgRect.right + 12);
        expect(firstLine.top).toBeLessThan(imgRect.bottom);
        // Last line expands back to full width below the floated image.
        expect(lastLine.left).toBeLessThan(rootRect.left + 20);
        expect(lastLine.top).toBeGreaterThanOrEqual(imgRect.bottom);
      }

      // Clicking beside the floated image places a text caret inside the wrapped paragraph.
      await mouse("down", rootRect.left + 165, rootRect.top + 14);
      await mouse("up", rootRect.left + 165, rootRect.top + 14);
      const besideOffset = editor.read(() => {
        const selection = $getSelection();
        if (!$isRangeSelection(selection)) return -1;
        expect(selection.anchor.getNode().getTopLevelElement()?.getKey()).toBe(
          paragraphKey,
        );
        return selection.anchor.offset;
      });
      expect(besideOffset).toBeGreaterThanOrEqual(0);
      expect(besideOffset).toBeLessThan(40);

      // Clicking below the floated image on the left edge hits the full-width band below the float.
      await mouse("down", rootRect.left + 20, rootRect.top + 86);
      await mouse("up", rootRect.left + 20, rootRect.top + 86);
      const belowOffset = editor.read(() => {
        const selection = $getSelection();
        if (!$isRangeSelection(selection)) return -1;
        expect(selection.anchor.getNode().getTopLevelElement()?.getKey()).toBe(
          paragraphKey,
        );
        return selection.anchor.offset;
      });
      expect(belowOffset).toBeGreaterThan(besideOffset);

      // Clicking inside the floated image selects the image/figure owner.
      await mouse("down", rootRect.left + 50, rootRect.top + 22);
      await mouse("up", rootRect.left + 50, rootRect.top + 22);
      const selectedKeys = editor.read(() => {
        const selection = $getSelection();
        return $isNodeSelection(selection)
          ? selection.getNodes().map((node) => node.getKey())
          : [];
      });
      expect(selectedKeys).toHaveLength(1);
      expect([imageKey, figureKey]).toContain(selectedKeys[0]);
    },
  );

  it.each(["dom", "canvas"] as const)(
    "displays a live resize HUD during drag and unlocks aspect ratio when Shift is held on %s",
    async (mode) => {
      const fixture = await mountImage(mode, { rootWidth: 420 });
      const point = fixture.handlePoint();
      const hudSelector =
        mode === "dom"
          ? "[data-soeditor-dom-resize-hud]"
          : "[data-soeditor-atom-resize-hud]";

      await mouse("down", point.x, point.y);
      await mouse("move", point.x + 60, point.y + 10);

      const hud = document.querySelector<HTMLElement>(hudSelector);
      expect(hud).not.toBeNull();
      expect(getComputedStyle(hud!).display).not.toBe("none");
      expect(hud!.textContent).toMatch(/260\s*×\s*130\s*px/);

      // Holding Shift during pointermove unlocks the aspect ratio live.
      const target =
        mode === "dom"
          ? document
          : fixture.root.querySelector<HTMLCanvasElement>("canvas")!;
      const pointerId = 1;
      target.dispatchEvent(
        new PointerEvent("pointermove", {
          bubbles: true,
          cancelable: true,
          pointerId,
          pointerType: "mouse",
          isPrimary: true,
          clientX: point.x + 60,
          clientY: point.y + 10,
          shiftKey: true,
        }),
      );
      await userEvent.keyboard("{Escape}");
      expect(fixture.dimensions()).toEqual({ width: 200, height: 100 });
      expect(
        document.querySelector<HTMLElement>(hudSelector) === null ||
          getComputedStyle(document.querySelector<HTMLElement>(hudSelector)!)
            .display === "none",
      ).toBe(true);
    },
  );
});

async function mountImage(
  mode: "dom" | "canvas",
  {
    direction = "ltr",
    alignment = "start",
    rootWidth = 240,
    resizeEnabled = true,
  }: {
    direction?: "ltr" | "rtl";
    alignment?: ImageAlignment;
    rootWidth?: number;
    resizeEnabled?: boolean;
  } = {},
) {
  const editor = createTestEditor(
    ImageCaptionPluginExtension,
    configExtension(ImageResizePluginExtension, { enabled: resizeEnabled }),
  );
  cleanups.push(() => editor.dispose());
  editor.dispatchCommand(CLEAR_HISTORY_COMMAND, undefined);
  editor.update(
    () => {
      const paragraph = $createParagraphNode();
      paragraph.setDirection(direction);
      paragraph.append(
        $createImageNode({
          src: imageSource,
          alt: "Image",
          width: 200,
          height: 100,
        }),
      );
      const image = paragraph.getFirstChildOrThrow();
      $getRoot()
        .clear()
        .append(
          $createImageFigureNode(alignment)
            .setDirection(direction)
            .append(image),
        );
      const selection = $createNodeSelection();
      selection.add($nodesOfType(ImageNode)[0]!.getKey());
      $setSelection(selection);
    },
    { discrete: true },
  );
  const root = document.createElement("div");
  root.style.cssText = `position:absolute;left:40px;top:40px;width:${rootWidth}px;height:200px;`;
  root.dir = direction;
  document.body.append(root);
  const surface =
    mode === "dom"
      ? attachDomSurface(editor, { mode, root })
      : attachTestSurface(editor, {
          mode,
          container: root,
          options: { width: rootWidth, height: 200, padding: 0 },
        });
  cleanups.push(() => surface.dispose());
  await surface.ready;
  const { canUndo } = getExtensionDependencyFromEditor(
    editor,
    HistoryExtension,
  ).output;
  const commits: unknown[] = [];
  cleanups.push(
    editor.registerCommand(
      RESIZE_IMAGE_COMMAND,
      (payload) => {
        commits.push(payload);
        return false;
      },
      COMMAND_PRIORITY_CRITICAL,
    ),
  );
  return {
    editor,
    canUndo: () => canUndo.peek(),
    root,
    surface,
    commits,
    dimensions: () =>
      editor.read(() => {
        const node = $nodesOfType(ImageNode)[0]!;
        return { width: node.getWidth(), height: node.getHeight() };
      }),
    handlePoint: () => {
      if (mode === "dom") {
        const rect = root.querySelector("img")!.getBoundingClientRect();
        return { x: rect.right, y: rect.bottom };
      }
      const handle = root.querySelector<HTMLElement>(
        '[data-soeditor-atom-resize-handle="se"]',
      );
      if (handle === null)
        throw new Error("Expected native Canvas resize handle");
      const rect = handle.getBoundingClientRect();
      return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    },
  };
}
