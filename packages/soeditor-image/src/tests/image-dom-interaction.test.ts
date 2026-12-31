// @vitest-environment happy-dom

import {
  $createParagraphNode,
  $createNodeSelection,
  $setSelection,
  $getRoot,
  $nodesOfType,
  COMMAND_PRIORITY_CRITICAL,
} from "lexical";
import { afterEach, describe, expect, it, vi } from "vitest";

import { attachDomSurface } from "@soeditor/surface-dom";
import { createTestEditor } from "@soeditor/testing";

import { $createImageNode, ImageNode } from "../document/image-node.js";
import { RESIZE_IMAGE_COMMAND } from "../editing/commands.js";
import {
  getImageResizeSnapshot,
  subscribeImageResize,
} from "../interaction/resize-state.js";
import { ImageResizePluginExtension } from "../plugins/resize/extension.js";

const DOM_RESIZE_HANDLE_ATTRIBUTE = "data-soeditor-dom-resize-handle";

const cleanups: Array<() => void> = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe("image DOM resize lifecycle", () => {
  it("does not resize an unselected image and publishes only the active gesture lifetime", async () => {
    const fixture = await mountImage();
    fixture.editor.update(() => $setSelection(null), { discrete: true });
    pointer(fixture.handle, "pointerdown", 0, 0);
    pointer(document, "pointerup", 40, 0);
    expect(fixture.commits).toEqual([]);
    expect(getImageResizeSnapshot(fixture.editor).activeTargetKey).toBeNull();
    let nodeKey = "";
    fixture.editor.update(
      () => {
        nodeKey = $nodesOfType(ImageNode)[0]!.getKey();
        const selection = $createNodeSelection();
        selection.add(nodeKey);
        $setSelection(selection);
      },
      { discrete: true },
    );
    const changes: (string | null)[] = [];
    cleanups.push(
      subscribeImageResize(fixture.editor, () =>
        changes.push(getImageResizeSnapshot(fixture.editor).activeTargetKey),
      ),
    );
    pointer(
      document.querySelector<HTMLElement>(
        "[data-soeditor-dom-resize-handle=se]",
      )!,
      "pointerdown",
      0,
      0,
    );
    expect(getImageResizeSnapshot(fixture.editor).activeTargetKey).toBe(
      nodeKey,
    );
    pointer(document, "pointermove", 40, 0);
    expect(changes).toEqual([nodeKey]);
    pointer(document, "pointercancel", 40, 0);
    expect(changes).toEqual([nodeKey, null]);
    expect(fixture.dimensions()).toEqual({ width: 200, height: 100 });
  });

  it("keeps multi-image selection out of single-image resize", async () => {
    const fixture = await mountImage();
    fixture.editor.update(
      () => {
        const first = $nodesOfType(ImageNode)[0]!;
        const second = $createImageNode({
          src: "/other.png",
          alt: "Other",
          width: 200,
          height: 100,
        });
        first.insertAfter(second);
        const selection = $createNodeSelection();
        selection.add(first.getKey());
        selection.add(second.getKey());
        $setSelection(selection);
      },
      { discrete: true },
    );
    expect(fixture.wrapper.hasAttribute("data-soeditor-image-selected")).toBe(
      false,
    );
    expect(fixture.wrapper.hasAttribute("data-soeditor-image-resizable")).toBe(
      false,
    );
    pointer(fixture.handle, "pointerdown", 0, 0);
    pointer(document, "pointerup", 40, 0);
    expect(fixture.commits).toEqual([]);
    expect(getImageResizeSnapshot(fixture.editor).activeTargetKey).toBeNull();
  });

  it("keeps the primary pointer active when a second pointer intervenes and completes outside the root", async () => {
    const fixture = await mountImage();
    pointer(fixture.handle, "pointerdown", 0, 0);
    pointer(document, "pointermove", 40, 0);
    const secondary = pointer(fixture.handle, "pointerdown", 40, 0, {
      pointerId: 2,
      isPrimary: false,
    });
    expect(secondary.defaultPrevented).toBe(false);
    pointer(document, "pointercancel", 40, 0, {
      pointerId: 2,
      isPrimary: false,
    });
    pointer(document, "pointerup", 60, 0);
    expect(fixture.dimensions()).toEqual({ width: 260, height: 130 });
    expect(fixture.commits).toHaveLength(1);
    pointer(document, "pointerup", 60, 0);
    expect(fixture.commits).toHaveLength(1);
  });

  it.each([
    "pointercancel",
    "lostpointercapture",
    "readonly",
    "hidden",
    "remove",
    "root",
    "dispose",
  ] as const)(
    "cancels preview and releases listeners on %s",
    async (reason) => {
      const fixture = await mountImage();
      const release = vi.fn();
      fixture.handle.setPointerCapture = vi.fn();
      fixture.handle.hasPointerCapture = vi.fn(() => true);
      fixture.handle.releasePointerCapture = release;
      pointer(fixture.handle, "pointerdown", 0, 0);
      pointer(document, "pointermove", 40, 0);
      expect(
        document.querySelector<HTMLImageElement>(
          "[data-soeditor-dom-resize-overlay] > img",
        )?.hidden === false
          ? document.querySelector<HTMLImageElement>(
              "[data-soeditor-dom-resize-overlay] > img",
            )!.style.width
          : fixture.wrapper.style.getPropertyValue("--soeditor-image-width"),
      ).toBe("240px");
      switch (reason) {
        case "pointercancel":
        case "lostpointercapture":
          pointer(fixture.handle, reason, 40, 0);
          break;
        case "readonly":
          fixture.editor.setEditable(false);
          break;
        case "hidden":
          vi.spyOn(document, "visibilityState", "get").mockReturnValue(
            "hidden",
          );
          document.dispatchEvent(new Event("visibilitychange"));
          break;
        case "remove":
          fixture.editor.update(() => $nodesOfType(ImageNode)[0]!.remove(), {
            discrete: true,
          });
          break;
        case "root":
          fixture.editor.setRootElement(document.createElement("div"));
          break;
        case "dispose":
          fixture.surface.dispose();
          await fixture.surface.closed;
          break;
      }
      pointer(document, "pointerup", 40, 0);
      expect(fixture.commits).toEqual([]);
      expect(release).toHaveBeenCalledExactlyOnceWith(1);
      if (reason !== "remove") {
        expect(
          document.querySelector<HTMLImageElement>(
            "[data-soeditor-dom-resize-overlay] > img",
          )?.hidden === false
            ? document.querySelector<HTMLImageElement>(
                "[data-soeditor-dom-resize-overlay] > img",
              )!.style.width
            : fixture.wrapper.style.getPropertyValue("--soeditor-image-width"),
        ).toBe("200px");
        expect(fixture.dimensions()).toEqual({ width: 200, height: 100 });
      }
    },
  );

  it("leaves a no-movement or returned-to-origin gesture out of commands and history", async () => {
    const fixture = await mountImage();
    pointer(fixture.handle, "pointerdown", 0, 0);
    const state = fixture.editor.getEditorState();
    pointer(document, "pointerup", 0, 0);
    expect(fixture.editor.getEditorState()).toBe(state);
    pointer(fixture.handle, "pointerdown", 0, 0);
    pointer(document, "pointermove", 40, 0);
    pointer(document, "pointerup", 0, 0);
    expect(fixture.commits).toEqual([]);
    expect(
      document.querySelector<HTMLImageElement>(
        "[data-soeditor-dom-resize-overlay] > img",
      )?.hidden === false
        ? document.querySelector<HTMLImageElement>(
            "[data-soeditor-dom-resize-overlay] > img",
          )!.style.width
        : fixture.wrapper.style.getPropertyValue("--soeditor-image-width"),
    ).toBe("200px");
  });

  it("uses physical pointer deltas at CSS scale and clamps both policy axes", async () => {
    const fixture = await mountImage();
    vi.spyOn(fixture.image, "getBoundingClientRect").mockReturnValue({
      width: 400,
      height: 200,
    } as DOMRect);
    pointer(fixture.handle, "pointerdown", 0, 0);
    pointer(document, "pointerup", 80, 0);
    expect(fixture.dimensions()).toEqual({ width: 240, height: 120 });
    pointer(fixture.handle, "pointerdown", 0, 0);
    pointer(document, "pointermove", -1000, -1000);
    expect(
      document.querySelector<HTMLImageElement>(
        "[data-soeditor-dom-resize-overlay] > img",
      )?.hidden === false
        ? document.querySelector<HTMLImageElement>(
            "[data-soeditor-dom-resize-overlay] > img",
          )!.style.width
        : fixture.wrapper.style.getPropertyValue("--soeditor-image-width"),
    ).toBe("80px");
    pointer(document, "pointerup", -1000, -1000);
    expect(fixture.dimensions()).toEqual({ width: 48, height: 24 });
  });

  it("does not start an impossible aspect-ratio preview", async () => {
    const fixture = await mountImage(16384, 1);
    pointer(fixture.handle, "pointerdown", 0, 0);
    pointer(document, "pointermove", 40, 0);
    pointer(document, "pointerup", 40, 0);
    expect(fixture.dimensions()).toEqual({ width: 16384, height: 1 });
    expect(
      document.querySelector<HTMLImageElement>(
        "[data-soeditor-dom-resize-overlay] > img",
      )?.hidden === false
        ? document.querySelector<HTMLImageElement>(
            "[data-soeditor-dom-resize-overlay] > img",
          )!.style.width
        : fixture.wrapper.style.getPropertyValue("--soeditor-image-width"),
    ).toBe("16384px");
    expect(fixture.commits).toEqual([]);
  });

  it("resizes tiny valid dimensions without overflowing an intermediate scale", async () => {
    const fixture = await mountImage(1e-320, 1e-320);
    pointer(fixture.handle, "pointerdown", 0, 0);
    pointer(document, "pointerup", 20, 40);
    expect(fixture.dimensions()).toEqual({ width: 40, height: 40 });
  });
});

async function mountImage(width = 200, height = 100) {
  const editor = createTestEditor(ImageResizePluginExtension);
  cleanups.push(() => editor.dispose());
  editor.update(
    () => {
      $getRoot().append(
        $createParagraphNode().append(
          $createImageNode({ src: "/image.png", alt: "Image", width, height }),
        ),
      );
      const selection = $createNodeSelection();
      selection.add($nodesOfType(ImageNode)[0]!.getKey());
      $setSelection(selection);
    },
    { discrete: true },
  );
  const root = document.createElement("div");
  document.body.append(root);
  const surface = attachDomSurface(editor, { mode: "dom", root });
  cleanups.push(() => surface.dispose());
  await surface.ready;
  const image = root.querySelector("img")!;
  const wrapper = image.parentElement!;
  vi.spyOn(image, "getBoundingClientRect").mockReturnValue({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: width,
    bottom: height,
    width,
    height,
    toJSON: () => ({}),
  } as DOMRect);
  const handle =
    document.querySelector<HTMLElement>(`[${DOM_RESIZE_HANDLE_ATTRIBUTE}]`) ??
    image;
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
    root,
    surface,
    image,
    wrapper,
    handle,
    commits,
    dimensions: () =>
      editor.read(() => {
        const node = $nodesOfType(ImageNode)[0]!;
        return { width: node.getWidth(), height: node.getHeight() };
      }),
  };
}

function pointer(
  target: EventTarget,
  type: string,
  clientX: number,
  clientY: number,
  options: PointerEventInit = {},
) {
  const event = new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    pointerId: 1,
    pointerType: "mouse",
    isPrimary: true,
    clientX,
    clientY,
    ...options,
  });
  target.dispatchEvent(event);
  return event;
}
