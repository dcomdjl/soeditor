import {
  ImageFigureNode,
  ImageCaptionNode,
} from "../document/image-figure-node.js";
import { SET_IMAGE_ALIGNMENT_COMMAND } from "../editing/layout.js";
// @vitest-environment happy-dom

import { $generateNodesFromDOMViaExtension } from "@lexical/html";
import {
  configExtension,
  defineExtension,
  type LexicalEditorWithDispose,
} from "@lexical/extension";
import {
  $createParagraphNode,
  $createNodeSelection,
  $setSelection,
  $createTextNode,
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $isElementNode,
  $isNodeSelection,
  $nodesOfType,
  COMMAND_PRIORITY_CRITICAL,
  type LexicalEditor,
} from "lexical";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  attachTestSurface,
  createCanvasContextRecorder,
  createTestEditor,
  layoutEditorStateForTest,
  projectEditorStateForTest,
} from "@soeditor/testing";
import { attachDomSurface } from "@soeditor/surface-dom";
import { CANVAS_ATOM_RESIZE_ACTIVITY_COMMAND } from "@soeditor/surface-canvas/extension";
import {
  getImageResizeSnapshot,
  isImageResizeEnabled,
} from "../interaction/resize-state.js";

import {
  INSERT_IMAGE_COMMAND,
  RESIZE_IMAGE_COMMAND,
  UPDATE_IMAGE_COMMAND,
} from "../editing/commands.js";
import {
  IMAGE_HEIGHT_DOM_ATTRIBUTE,
  IMAGE_FIT_DOM_ATTRIBUTE,
  IMAGE_WIDTH_DOM_ATTRIBUTE,
} from "../document/image-dom.js";
import { imageInputFromDOM } from "../document/image-dom-import.js";
import {
  $createImageNode,
  $isImageNode,
  ImageNode,
} from "../document/image-node.js";
import { DEFAULT_IMAGE_CONFIG, ImageExtension } from "../extension.js";
import { ImageResizePluginExtension } from "../plugins/resize/extension.js";
import {
  mergeImageProperties,
  normalizeImageProperties,
  type ImageNodeInput,
} from "../model/image-definition.js";
import { imageVisualThemeToDomCssVariables } from "../presentation/render-plan.js";
import {
  DEFAULT_IMAGE_VISUAL_THEME,
  normalizeImageVisualTheme,
} from "../presentation/visual-theme.js";

const DOM_RESIZE_HANDLE_ATTRIBUTE = "data-soeditor-dom-resize-handle";

describe("@soeditor/image", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()!();
    }
    document.body.replaceChildren();
    vi.restoreAllMocks();
  });

  it.each([false, true])(
    "rolls back all registrations after Canvas failure (cleanup throws: %s)",
    async (cleanupThrows) => {
      const editor = keepEditor(
        createTestEditor(
          defineExtension({
            name: "fixture/ImageNodes",
            nodes: [ImageNode, ImageFigureNode, ImageCaptionNode],
          }),
        ),
        cleanups,
      );
      editor.update(
        () => {
          const paragraph = $createParagraphNode();
          $getRoot().append(paragraph);
          paragraph.selectEnd();
        },
        { discrete: true },
      );
      const root = document.createElement("div");
      root.style.setProperty("--soeditor-image-border", "#aabbcc");
      document.body.append(root);
      const surface = attachDomSurface(editor, { mode: "dom", root });
      cleanups.push(() => surface.dispose());
      await surface.ready;
      const registerRoot = editor.registerRootListener.bind(editor);
      vi.spyOn(editor, "registerRootListener").mockImplementation(
        (listener) => {
          const unregister = registerRoot(listener);
          return () => {
            unregister();
            if (cleanupThrows) throw new Error("Image listener cleanup failed");
          };
        },
      );
      const failure = new Error("Canvas image adapter rejected");
      const register = () =>
        ImageExtension.register!(editor, DEFAULT_IMAGE_CONFIG, {
          getOutput: () => DEFAULT_IMAGE_CONFIG,
          getPeer: () => ({
            output: {
              registerNodeAdapter: () => {
                throw failure;
              },
            },
          }),
        } as never);
      if (cleanupThrows) {
        let caught: unknown;
        try {
          register();
        } catch (error) {
          caught = error;
        }
        expect(caught).toBeInstanceOf(AggregateError);
        expect((caught as AggregateError).errors[0]).toBe(failure);
        expect((caught as AggregateError).errors.length).toBeGreaterThan(1);
      } else {
        expect(register).toThrow(failure);
      }
      expect(root.style.getPropertyValue("--soeditor-image-border")).toBe(
        "#aabbcc",
      );
      expect(root.style.getPropertyValue("--soeditor-image-surface")).toBe("");
      expect(
        editor.dispatchCommand(INSERT_IMAGE_COMMAND, {
          src: "/image.png",
          alt: "",
        }),
      ).toBe(false);
    },
  );

  it("rolls back resize capability and DOM listeners when activity registration fails", () => {
    const editor = keepEditor(createTestEditor(ImageExtension), cleanups);
    const registerCommand = editor.registerCommand.bind(editor);
    vi.spyOn(editor, "registerCommand").mockImplementation(
      (command, listener, priority) => {
        if (command === CANVAS_ATOM_RESIZE_ACTIVITY_COMMAND)
          throw new Error("activity registration failed");
        return registerCommand(command, listener, priority);
      },
    );
    expect(() =>
      ImageResizePluginExtension.register!(editor, { enabled: true }, {
        getDependency: () => ({ output: DEFAULT_IMAGE_CONFIG }),
      } as never),
    ).toThrow("activity registration failed");
    expect(isImageResizeEnabled(editor)).toBe(false);
    vi.restoreAllMocks();
    const cleanup = ImageResizePluginExtension.register!(
      editor,
      { enabled: true },
      { getDependency: () => ({ output: DEFAULT_IMAGE_CONFIG }) } as never,
    )!;
    expect(isImageResizeEnabled(editor)).toBe(true);
    cleanup();
    cleanup();
    expect(isImageResizeEnabled(editor)).toBe(false);
  });

  it("ends observed Canvas resize activity even after the target has been removed", () => {
    const editor = keepEditor(createImageEditor(200, 100), cleanups);
    const targetKey = editor.read(() => $nodesOfType(ImageNode)[0]!.getKey());
    editor.dispatchCommand(CANVAS_ATOM_RESIZE_ACTIVITY_COMMAND, {
      targetKey,
      active: true,
    });
    expect(getImageResizeSnapshot(editor).activeTargetKey).toBe(targetKey);
    editor.update(() => $getNodeByKey(targetKey)!.remove(), { discrete: true });
    editor.dispatchCommand(CANVAS_ATOM_RESIZE_ACTIVITY_COMMAND, {
      targetKey,
      active: false,
    });
    expect(getImageResizeSnapshot(editor).activeTargetKey).toBeNull();
  });

  it("owns a versioned JSON/HTML image protocol", () => {
    const editor = keepEditor(createTestEditor(ImageExtension), cleanups);
    let key = "";
    editor.update(
      () => {
        const image = $createImageNode({
          src: "/fixtures/photo.png",
          alt: "示例图片",
          title: "标题",
          width: 240.5,
          height: 135.25,

          widthUnit: "px",
          fit: "cover",
          preserveAspectRatio: false,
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

    const serialized = editor.getEditorState().read(() => {
      const node = $getNodeByKey(key);
      if (!$isImageNode(node)) {
        throw new Error("expected ImageNode");
      }
      return node.exportJSON();
    });
    expect(serialized).toMatchObject({
      type: "image",
      version: 2,
      asset: { src: "/fixtures/photo.png", alt: "示例图片" },
      frame: {
        width: 240.5,
        height: 135.25,
        widthUnit: "px",
        fit: "cover",
        preserveAspectRatio: false,
      },
    });
    const exportedElement = editor.read(() => {
      const node = $getNodeByKey(key);
      if (!$isImageNode(node)) {
        throw new Error("expected ImageNode");
      }
      return node.exportDOM().element;
    });
    if (!(exportedElement instanceof HTMLElement)) {
      throw new Error("expected exported image element");
    }
    expect(exportedElement.tagName).toBe("IMG");
    expect(exportedElement.getAttribute("src")).toBe("/fixtures/photo.png");
    expect(exportedElement.getAttribute(IMAGE_WIDTH_DOM_ATTRIBUTE)).toBe(
      "240.5",
    );
    expect(exportedElement.getAttribute(IMAGE_HEIGHT_DOM_ATTRIBUTE)).toBe(
      "135.25",
    );
    expect(exportedElement.hasAttribute(DOM_RESIZE_HANDLE_ATTRIBUTE)).toBe(
      false,
    );

    editor.update(
      () => {
        const imported = ImageNode.importJSON(serialized);
        expect(imported.getProperties()).toEqual({
          src: "/fixtures/photo.png",
          alt: "示例图片",
          title: "标题",
          width: 240.5,
          height: 135.25,
          widthUnit: "px",
          fit: "cover",
          preserveAspectRatio: false,
        });
      },
      { discrete: true },
    );

    const parser = new DOMParser();
    const importedHtml =
      '<p><img src="/fixtures/imported.png" alt="导入图片" title="导入标题" width="161" height="90" data-soeditor-image-width="160.5" data-soeditor-image-height="90.25" data-soeditor-image-fit="contain" data-soeditor-image-preserve-aspect-ratio="false"></p>';
    editor.update(
      () => {
        const extensionImage = findImportedImage(
          $generateNodesFromDOMViaExtension(
            parser.parseFromString(importedHtml, "text/html"),
          ),
        );
        const expected = {
          src: "/fixtures/imported.png",
          alt: "导入图片",
          title: "导入标题",
          width: 160.5,
          height: 90.25,
          widthUnit: "px",
          fit: "contain",
          preserveAspectRatio: false,
        };
        expect(extensionImage?.getProperties()).toEqual(expected);
      },
      { discrete: true },
    );
  });

  it("imports images from inert documents without a defaultView", () => {
    const inertDocument = document.implementation.createHTMLDocument(
      "image import fixture",
    );
    const image = inertDocument.createElement("img");
    image.setAttribute("src", "/fixtures/inert.png");
    image.setAttribute("alt", "Inert image");
    image.setAttribute("title", "Inert title");
    image.setAttribute("width", "96");
    image.setAttribute("height", "54");

    expect(imageInputFromDOM(image)).toEqual({
      src: "/fixtures/inert.png",
      alt: "Inert image",
      title: "Inert title",
      width: 96,
      height: 54,
      widthUnit: "px",
      fit: "contain",
      preserveAspectRatio: true,
    });
  });

  it("rejects accessor, custom-prototype, symbol, unknown, and invalid serialized input", () => {
    const getter = vi.fn(() => "/unsafe.png");
    const accessor = Object.defineProperty({ alt: "Unsafe" }, "src", {
      enumerable: true,
      get: getter,
    });
    expect(() => normalizeImageProperties(accessor as ImageNodeInput)).toThrow(
      /enumerable data property/u,
    );
    expect(getter).not.toHaveBeenCalled();

    expect(() =>
      normalizeImageProperties({
        src: "/image.png",
        alt: "Image",
        unknown: true,
      } as ImageNodeInput),
    ).toThrow(/unknown property/u);
    const symbolInput = { src: "/image.png", alt: "Image" } as Record<
      PropertyKey,
      unknown
    >;
    symbolInput[Symbol("hidden")] = true;
    expect(() =>
      normalizeImageProperties(symbolInput as unknown as ImageNodeInput),
    ).toThrow(/unknown property/u);
    expect(() =>
      normalizeImageProperties(
        Object.assign(Object.create({}), {
          src: "/image.png",
          alt: "Image",
        }) as ImageNodeInput,
      ),
    ).toThrow(/plain object/u);
    expect(() =>
      ImageNode.importJSON({
        type: "image",
        version: 2,
        src: "/image.png",
        alt: "Image",
      } as never),
    ).toThrow(/flat product property/u);

    const current = normalizeImageProperties({
      src: "/image.png",
      alt: "Image",
    });
    expect(() =>
      mergeImageProperties(current, { unknown: true } as never),
    ).toThrow(/unknown property/u);
  });

  it("normalizes one immutable theme recipe and rejects impossible config bounds", () => {
    const theme = normalizeImageVisualTheme(DEFAULT_IMAGE_VISUAL_THEME);
    const variables = imageVisualThemeToDomCssVariables(theme);
    expect(Object.isFrozen(theme)).toBe(true);
    expect(variables).toMatchObject({
      "--soeditor-image-border-width": "1px",
      "--soeditor-image-resize-outline-width": "2px",
      "--soeditor-image-resize-handle-size": "10px",
    });
    expect(() =>
      normalizeImageVisualTheme({
        ...DEFAULT_IMAGE_VISUAL_THEME,
        unknown: "#000000",
      } as never),
    ).toThrow(/unknown property/u);
    expect(() =>
      createTestEditor(
        configExtension(ImageExtension, {
          ...DEFAULT_IMAGE_CONFIG,
          maximumWidth: 20_000,
        }),
      ),
    ).toThrow(/at most 16384/u);
  });

  it("guards insert, update, resize, stale dimensions, and readonly writes", () => {
    const editor = keepEditor(
      createTestEditor(
        configExtension(ImageExtension, {
          ...DEFAULT_IMAGE_CONFIG,
          minimumWidth: 40,
          minimumHeight: 30,
          maximumWidth: 500,
          maximumHeight: 400,
        }),
      ),
      cleanups,
    );
    editor.update(
      () => {
        const paragraph = $createParagraphNode().append($createTextNode("x"));
        $getRoot().clear().append(paragraph);
        paragraph.selectEnd();
      },
      { discrete: true },
    );
    expect(
      editor.dispatchCommand(INSERT_IMAGE_COMMAND, {
        src: "/fixtures/photo.png",
        alt: "示例图片",
        width: 200,
        height: 100,
      }),
    ).toBe(true);
    const snapshot = readOnlyImage(editor);
    expect(
      editor.read(() => {
        const selection = $getSelection();
        return (
          $isNodeSelection(selection) &&
          selection.getNodes().some((node) => node.getKey() === snapshot.key)
        );
      }),
    ).toBe(true);
    expect(
      editor.dispatchCommand(UPDATE_IMAGE_COMMAND, {
        nodeKey: snapshot.key,
        expectedSrc: "/stale.png",
        patch: { alt: "patched" },
      }),
    ).toBe(false);
    expect(
      editor.dispatchCommand(UPDATE_IMAGE_COMMAND, {
        nodeKey: snapshot.key,
        expectedSrc: "/fixtures/photo.png",
        patch: { alt: "patched" },
      }),
    ).toBe(true);
    const getter = vi.fn(() => snapshot.key);
    const accessorPayload = Object.defineProperty(
      { patch: { alt: "unsafe" } },
      "nodeKey",
      { enumerable: true, get: getter },
    );
    expect(
      editor.dispatchCommand(UPDATE_IMAGE_COMMAND, accessorPayload as never),
    ).toBe(false);
    expect(getter).not.toHaveBeenCalled();
    expect(
      editor.dispatchCommand(UPDATE_IMAGE_COMMAND, {
        nodeKey: snapshot.key,
        patch: { unknown: true } as never,
      }),
    ).toBe(false);
    expect(
      editor.dispatchCommand(RESIZE_IMAGE_COMMAND, {
        targetKey: snapshot.key,
        initialWidth: 199,
        initialHeight: 100,
        width: 240,
        height: 120,
      }),
    ).toBe(false);
    expect(
      editor.dispatchCommand(RESIZE_IMAGE_COMMAND, {
        targetKey: snapshot.key,
        initialWidth: 200,
        initialHeight: 100,
        width: 240,
        height: 120,
      }),
    ).toBe(true);
    expect(
      editor.dispatchCommand(RESIZE_IMAGE_COMMAND, {
        targetKey: snapshot.key,
        initialWidth: 240,
        initialHeight: 120,
        width: 260,
        height: 130,
        unknown: true,
      } as never),
    ).toBe(false);
    expect(readOnlyImage(editor).definition).toMatchObject({
      width: 240,
      height: 120,
    });

    editor.setEditable(false);
    expect(
      editor.dispatchCommand(UPDATE_IMAGE_COMMAND, {
        nodeKey: snapshot.key,
        patch: { alt: "readonly" },
      }),
    ).toBe(false);
  });

  it("renders semantic DOM and commits one aspect-ratio resize after preview", async () => {
    const editor = keepEditor(createImageEditor(200, 100), cleanups);
    const root = document.createElement("div");
    document.body.append(root);
    const surface = attachDomSurface(editor, { mode: "dom", root });
    cleanups.push(() => surface.dispose());
    await surface.ready;

    const wrapper = root.querySelector<HTMLElement>(`[data-soeditor-image]`)!;
    const image = wrapper.querySelector("img")!;
    const handle = document.querySelector<HTMLElement>(
      `[${DOM_RESIZE_HANDLE_ATTRIBUTE}]`,
    )!;
    expect(image.alt).toBe("示例图片");
    expect(image.hasAttribute("title")).toBe(false);
    expect(wrapper.hasAttribute("title")).toBe(false);
    expect(image.style.objectFit).toBe("contain");
    expect(wrapper.hasAttribute("role")).toBe(false);
    expect(handle.getAttribute("aria-label")).toContain("调整大小");
    expect(
      wrapper.querySelector("[data-soeditor-image-resize-handle]"),
    ).toBeNull();
    vi.spyOn(image, "getBoundingClientRect").mockReturnValue({
      width: 200,
      height: 100,
    } as DOMRect);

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
    pointer(handle, "pointerdown", 100, 100, 7);
    pointer(handle, "pointermove", 140, 100, 7);
    pointer(handle, "pointercancel", 140, 100, 7);
    expect(readOnlyImage(editor).definition).toMatchObject({
      width: 200,
      height: 100,
    });
    expect(wrapper.style.getPropertyValue("--soeditor-image-width")).toBe(
      "200px",
    );
    expect(wrapper.style.getPropertyValue("--soeditor-image-ratio")).toBe("2");
    expect(commits).toEqual([]);

    const secondary = pointer(handle, "pointerdown", 100, 100, 8, {
      button: 2,
    });
    expect(secondary.defaultPrevented).toBe(false);
    pointer(handle, "pointermove", 150, 100, 8);
    pointer(handle, "pointerup", 150, 100, 8);
    expect(commits).toEqual([]);
    expect(wrapper.style.getPropertyValue("--soeditor-image-width")).toBe(
      "200px",
    );

    pointer(handle, "pointerdown", 100, 100, 9);
    pointer(handle, "pointermove", 140, 100, 9);
    document.dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }),
    );
    expect(wrapper.style.getPropertyValue("--soeditor-image-width")).toBe(
      "200px",
    );
    pointer(handle, "pointerup", 140, 100, 9);
    expect(commits).toEqual([]);

    pointer(handle, "pointerdown", 100, 100, 11);
    pointer(handle, "pointermove", 140, 100, 11);
    window.dispatchEvent(new Event("blur"));
    expect(wrapper.style.getPropertyValue("--soeditor-image-width")).toBe(
      "200px",
    );
    pointer(handle, "pointerup", 140, 100, 11);
    expect(commits).toEqual([]);

    pointer(handle, "pointerdown", 100, 100, 1);
    pointer(handle, "pointermove", 140, 100, 1);
    expect(readOnlyImage(editor).definition).toMatchObject({
      width: 200,
      height: 100,
    });
    expect(wrapper.style.getPropertyValue("--soeditor-image-width")).toBe(
      "200px",
    );
    expect(
      document.querySelector<HTMLImageElement>(
        "[data-soeditor-dom-resize-overlay] > img",
      )!.style.width,
    ).toBe("240px");
    expect(wrapper.style.getPropertyValue("--soeditor-image-ratio")).toBe("2");
    expect(
      document.querySelector<HTMLImageElement>(
        "[data-soeditor-dom-resize-overlay] > img",
      )!.style.height,
    ).toBe("120px");
    pointer(handle, "pointerup", 140, 100, 1);
    expect(readOnlyImage(editor).definition).toMatchObject({
      width: 240,
      height: 120,
    });
    expect(commits).toHaveLength(1);
    expect(
      editor.dispatchCommand(UPDATE_IMAGE_COMMAND, {
        nodeKey: readOnlyImage(editor).key,
        patch: { fit: "cover", title: "Updated title" },
      }),
    ).toBe(true);
    await Promise.resolve();
    expect(image.style.objectFit).toBe("cover");
    expect(wrapper.getAttribute(IMAGE_FIT_DOM_ATTRIBUTE)).toBe("cover");
    expect(image.title).toBe("Updated title");
    expect(wrapper.title).toBe("Updated title");
    expect(
      editor.dispatchCommand(UPDATE_IMAGE_COMMAND, {
        nodeKey: readOnlyImage(editor).key,
        patch: { title: "" },
      }),
    ).toBe(true);
    await Promise.resolve();
    expect(image.hasAttribute("title")).toBe(false);
    expect(wrapper.hasAttribute("title")).toBe(false);

    pointer(handle, "pointerdown", 100, 100, 10);
    pointer(handle, "pointermove", 140, 100, 10);
    surface.dispose();
    await surface.closed;
    expect(commits).toHaveLength(1);
    expect(wrapper.style.getPropertyValue("--soeditor-image-width")).toBe(
      "240px",
    );
    expect(
      document.querySelector("[data-soeditor-dom-resize-overlay]"),
    ).toBeNull();
  });

  it.each(["absent", "disabled", "enabled"] as const)(
    "keeps programmatic dimensions independent of the %s resize plugin",
    (mode) => {
      const editor = keepEditor(
        createTestEditor(
          mode === "absent"
            ? ImageExtension
            : configExtension(ImageResizePluginExtension, {
                enabled: mode === "enabled",
              }),
        ),
        cleanups,
      );
      let targetKey = "";
      editor.update(
        () => {
          const node = $createImageNode({
            src: "/photo.png",
            alt: "",
            width: 200,
            height: 100,
          });
          targetKey = node.getKey();
          $getRoot().clear().append($createParagraphNode().append(node));
        },
        { discrete: true },
      );
      const block = projectEditorStateForTest(editor).children[0];
      if (block?.kind !== "block") throw new Error("expected image block");
      const atom = block.children.find((child) => child.kind === "atom");
      if (atom?.kind !== "atom") throw new Error("expected image atom");
      expect(atom.resize !== undefined).toBe(mode === "enabled");
      expect(
        layoutEditorStateForTest(editor, { width: 400 }).blocks.some((block) =>
          block.atomRuns?.some((atom) => atom.key === targetKey),
        ),
      ).toBe(true);
      expect(
        editor.read(() => $nodesOfType(ImageNode)[0]!.exportJSON().asset.alt),
      ).toBe("");
      if (atom.resize !== undefined)
        expect(atom.resize.activation).toBe("selection");
      expect(
        editor.dispatchCommand(RESIZE_IMAGE_COMMAND, {
          targetKey,
          initialWidth: 200,
          initialHeight: 100,
          width: 240,
          height: 120,
        }),
      ).toBe(true);
      expect(readOnlyImage(editor).definition).toMatchObject({
        width: 240,
        height: 120,
      });
    },
  );

  it("projects one atomic Canvas image with flow alignment and resize policy", () => {
    const editor = keepEditor(createImageEditor(160, 90), cleanups);
    const projection = projectEditorStateForTest(editor);
    const block = projection.children[0];
    if (block?.kind !== "block") {
      throw new Error("expected image paragraph");
    }
    const atom = block.children.find((child) => child.kind === "atom");
    if (atom?.kind !== "atom") {
      throw new Error("expected image atom");
    }
    expect(atom.flowStyle).toBeUndefined();
    expect(atom.resize).toMatchObject({
      minimumWidth: 24,
      minimumHeight: 24,
      maximumWidth: 4096,
      maximumHeight: 4096,
      preserveAspectRatio: true,
      handleSize: 10,
    });
    expect(atom.visual).toMatchObject([
      {
        kind: "image",
        src: "/fixtures/photo.png",
        alt: "示例图片",
        width: 160,
        height: 90,
        fit: "contain",
        paintStyle: {
          background: { kind: "solid", color: "#ffffff" },
          border: {
            paint: { kind: "solid", color: "#cbd5e1" },
            width: 1,
          },
          borderRadius: 4,
        },
        transientStyle: {
          hover: {
            border: {
              paint: { kind: "solid", color: "#2563eb" },
              width: 1,
            },
            borderRadius: 4,
          },
        },
      },
    ]);

    const layout = layoutEditorStateForTest(editor, {
      width: 520,
      padding: 20,
    });
    const laidOutAtom = layout.blocks[0]?.atomRuns?.[0];
    const placeholder = layout.blocks[0]?.paragraph?.placeholders[0];
    expect(laidOutAtom?.rect.width).toBe(160);
    expect(placeholder?.rect.width).toBe(160);
    expect(laidOutAtom?.rect.x).toBe(
      placeholder!.rect.x + layout.blocks[0]!.paragraphOrigin!.x,
    );

    editor.update(
      () => {
        editor.dispatchCommand(SET_IMAGE_ALIGNMENT_COMMAND, {
          nodeKey: $nodesOfType(ImageNode)[0]!.getKey(),
          alignment: "start",
        });
      },
      { discrete: true },
    );
    expect(
      layoutEditorStateForTest(editor, {
        width: 520,
        padding: 20,
      }).blocks[0]?.atomRuns?.[0]?.rect.x,
    ).toBe(68);

    editor.update(
      () => {
        editor.dispatchCommand(SET_IMAGE_ALIGNMENT_COMMAND, {
          nodeKey: $nodesOfType(ImageNode)[0]!.getKey(),
          alignment: "end",
        });
      },
      { discrete: true },
    );
    expect(projectEditorStateForTest(editor).children[0]).toMatchObject({
      kind: "block",
      paragraphStyle: { textAlign: "right" },
    });

    editor.update(
      () => {
        const image = $nodesOfType(ImageNode)[0]!;
        editor.dispatchCommand(SET_IMAGE_ALIGNMENT_COMMAND, {
          nodeKey: image.getKey(),
          alignment: "start",
        });
        const paragraph = image.getParent();
        if (!$isElementNode(paragraph)) {
          throw new Error("expected image paragraph");
        }
        paragraph.setDirection("rtl");
      },
      { discrete: true },
    );
    const rtlProjection = projectEditorStateForTest(editor);
    expect(rtlProjection.children[0]).toMatchObject({
      kind: "block",
      paragraphStyle: { textDirection: "rtl" },
    });
    const rtlLayout = layoutEditorStateForTest(editor, {
      width: 520,
      padding: 20,
    });
    expect(rtlLayout.blocks[0]?.atomRuns?.[0]?.flowDirection).toBe("rtl");
    expect(rtlLayout.blocks[0]?.atomRuns?.[0]?.rect.x).toBe(
      rtlLayout.blocks[0]!.paragraphOrigin!.x +
        rtlLayout.blocks[0]!.paragraph!.placeholders[0]!.rect.x,
    );
  });

  it("previews a Canvas resize without mutating Lexical and commits once on pointerup", async () => {
    const editor = keepEditor(createImageEditor(160, 90), cleanups);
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
    const recorder = createCanvasContextRecorder();
    cleanups.push(stubCanvas2d(recorder.context));
    const container = document.createElement("div");
    Object.defineProperty(container, "clientWidth", { value: 520 });
    Object.defineProperty(container, "clientHeight", { value: 360 });
    document.body.append(container);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: {
        width: 520,
        height: 360,
        padding: 20,
        textStyle: { heightMultiplier: 24 / 16 },
      },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const canvas = container.querySelector("canvas");
    if (canvas === null) {
      throw new Error("expected mounted Canvas Surface");
    }
    const layout = layoutEditorStateForTest(editor, {
      width: 480,
      padding: 20,
      lineHeight: 24,
    });
    const atom = layout.blocks[0]?.atomRuns?.[0];
    if (atom === undefined) {
      throw new Error("expected laid-out image atom");
    }
    const startX = atom.rect.x + atom.rect.width;
    const startY = atom.rect.y + atom.rect.height;

    pointer(canvas, "pointerdown", startX, startY, 2);
    expect(canvas.style.cursor).toBe("nwse-resize");
    recorder.reset();
    pointer(canvas, "pointermove", startX + 40, startY, 2);
    expect(readOnlyImage(editor).definition).toMatchObject({
      width: 160,
      height: 90,
    });
    expect(commits).toEqual([]);
    await nextAnimationFrame();
    const focus = container.querySelector<HTMLElement>(
      "[data-soeditor-atom-resize-outline]",
    )!;
    expect(focus.style.width).toBe("200px");
    expect(focus.style.height).toBe("112.5px");
    expect(
      recorder.records.some(
        (record) =>
          record.kind === "fillRect" &&
          record.fillStyle === "#2563eb" &&
          record.width === 200 &&
          record.height === 2,
      ),
    ).toBe(false);

    pointer(canvas, "pointerup", startX + 40, startY, 2);
    expect(readOnlyImage(editor).definition).toMatchObject({
      width: 200,
      height: 112.5,
    });
    expect(commits).toHaveLength(1);
  });

  it("keeps immutable definition snapshots and avoids dirtying unchanged or invalid nodes", () => {
    const editor = keepEditor(createImageEditor(160, 90), cleanups);
    const state = editor.getEditorState();
    const definition = readOnlyImage(editor).definition;
    expect(readOnlyImage(editor).definition).toBe(definition);
    editor.update(
      () => {
        const node = $nodesOfType(ImageNode)[0]!;
        node.patchProperties({ width: 160, alt: "示例图片" });
        node.setProperties({ ...definition });
        expect(() => node.patchProperties({ width: -1 })).toThrow();
        expect(() =>
          node.setProperties({ ...definition, width: -1 }),
        ).toThrow();
      },
      { discrete: true },
    );
    expect(editor.getEditorState()).toBe(state);
    editor.update(
      () => {
        $nodesOfType(ImageNode)[0]!.patchProperties({ width: 200 });
      },
      { discrete: true },
    );
    expect(readOnlyImage(editor).definition.width).toBe(200);
    expect(state.read(() => $nodesOfType(ImageNode)[0]!.getProperties())).toBe(
      definition,
    );
    expect(definition.width).toBe(160);
  });

  it("rejects update and resize of a node detached in the current transaction", () => {
    const editor = keepEditor(createImageEditor(160, 90), cleanups);
    editor.update(
      () => {
        const node = $nodesOfType(ImageNode)[0]!;
        const key = node.getKey();
        node.remove();
        expect(
          editor.dispatchCommand(UPDATE_IMAGE_COMMAND, {
            nodeKey: key,
            patch: { alt: "Detached" },
          }),
        ).toBe(false);
        expect(
          editor.dispatchCommand(RESIZE_IMAGE_COMMAND, {
            targetKey: key,
            initialWidth: 160,
            initialHeight: 90,
            width: 200,
            height: 100,
          }),
        ).toBe(false);
        expect(node.getProperties()).toMatchObject({
          alt: "示例图片",
          width: 160,
          height: 90,
        });
      },
      { discrete: true },
    );
  });

  it("lets imported dimensions retain metadata edits while unavailable ratio resize is omitted", () => {
    const editor = keepEditor(createImageEditor(16384, 1), cleanups);
    const key = readOnlyImage(editor).key;
    const projectedImage = () => {
      const block = projectEditorStateForTest(editor).children[0];
      if (block?.kind !== "block") throw new Error("expected image paragraph");
      const atom = block.children.find((child) => child.kind === "atom");
      if (atom?.kind !== "atom") throw new Error("expected image atom");
      return atom;
    };
    expect(projectedImage().resize).toBeUndefined();
    expect(
      editor.dispatchCommand(UPDATE_IMAGE_COMMAND, {
        nodeKey: key,
        patch: { alt: "Imported", preserveAspectRatio: false },
      }),
    ).toBe(true);
    expect(readOnlyImage(editor).definition).toMatchObject({
      width: 16384,
      height: 1,
      alt: "Imported",
    });
    expect(projectedImage().resize?.preserveAspectRatio).toBe(false);
    expect(
      editor.dispatchCommand(UPDATE_IMAGE_COMMAND, {
        nodeKey: key,
        patch: { width: 5000 },
      }),
    ).toBe(false);
    expect(
      editor.dispatchCommand(RESIZE_IMAGE_COMMAND, {
        targetKey: key,
        initialWidth: 16384,
        initialHeight: 1,
        width: 400,
        height: 200,
      }),
    ).toBe(true);
  });

  it("imports only decimal HTML dimensions with exact attributes taking precedence", () => {
    const image = document.createElement("img");
    image.src = "/image.png";
    image.alt = "";
    image.setAttribute("width", "96");
    image.setAttribute("height", "0x100");
    image.setAttribute(IMAGE_WIDTH_DOM_ATTRIBUTE, "1.125e2");
    expect(imageInputFromDOM(image)).toMatchObject({
      width: 112.5,
      height: 180,
    });
    image.setAttribute(IMAGE_WIDTH_DOM_ATTRIBUTE, "0x100");
    expect(imageInputFromDOM(image)).toMatchObject({ width: 96 });
    image.setAttribute(IMAGE_WIDTH_DOM_ATTRIBUTE, "Infinity");
    image.setAttribute("width", "20000");
    expect(imageInputFromDOM(image)).toMatchObject({ width: 320 });
  });

  it("supports decorative alt text and rejects malformed definitions", () => {
    const editor = keepEditor(createTestEditor(ImageExtension), cleanups);
    editor.update(
      () => {
        expect(
          $createImageNode({
            src: "/decorative.png",
            alt: "",
          }).getAltText(),
        ).toBe("");
        expect(() =>
          $createImageNode({
            src: "",
            alt: "图片",
          }),
        ).toThrow(/src/u);
        expect(() =>
          $createImageNode({
            src: "/photo.png",
            alt: "invalid\nalt",
          }),
        ).toThrow(/alt/u);
      },
      { discrete: true },
    );
  });
});

function createImageEditor(
  width: number,
  height: number,
): LexicalEditorWithDispose {
  const editor = createTestEditor(ImageResizePluginExtension);
  editor.update(
    () => {
      $getRoot()
        .clear()
        .append(
          $createParagraphNode().append(
            $createTextNode("before"),
            $createImageNode({
              src: "/fixtures/photo.png",
              alt: "示例图片",
              width,
              height,

              preserveAspectRatio: true,
            }),
            $createTextNode("after"),
          ),
        );
      const selection = $createNodeSelection();
      selection.add($nodesOfType(ImageNode)[0]!.getKey());
      $setSelection(selection);
    },
    { discrete: true },
  );
  return editor;
}

function keepEditor<T extends LexicalEditorWithDispose>(
  editor: T,
  cleanups: Array<() => void>,
): T {
  cleanups.push(() => editor.dispose());
  return editor;
}

function findImportedImage(
  nodes: readonly import("lexical").LexicalNode[],
): ImageNode | undefined {
  for (const node of nodes) {
    if ($isImageNode(node)) {
      return node;
    }
    if ($isElementNode(node)) {
      const nested = findImportedImage(node.getChildren());
      if (nested !== undefined) {
        return nested;
      }
    }
  }
  return undefined;
}

function readOnlyImage(editor: LexicalEditor): {
  readonly key: string;
  readonly definition: ReturnType<ImageNode["getProperties"]>;
} {
  return editor.read(() => {
    const image = $nodesOfType(ImageNode)[0];
    if (image === undefined) {
      throw new Error("expected ImageNode");
    }
    return { key: image.getKey(), definition: image.getProperties() };
  });
}

function pointer(
  target: HTMLElement,
  type: "pointerdown" | "pointermove" | "pointerup" | "pointercancel",
  clientX: number,
  clientY: number,
  pointerId: number,
  options: Readonly<PointerEventInit> = {},
): PointerEvent {
  const event = new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX,
    clientY,
    pointerId,
    ...options,
  });
  target.dispatchEvent(event);
  return event;
}

function stubCanvas2d(
  context: ReturnType<typeof createCanvasContextRecorder>["context"],
): () => void {
  const original = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function getContext(id: string) {
    return id === "2d"
      ? (context as unknown as CanvasRenderingContext2D)
      : null;
  } as typeof HTMLCanvasElement.prototype.getContext;
  return () => {
    HTMLCanvasElement.prototype.getContext = original;
  };
}

async function nextAnimationFrame(): Promise<void> {
  await new Promise<void>((resolve) => {
    requestAnimationFrame(() => resolve());
  });
}
