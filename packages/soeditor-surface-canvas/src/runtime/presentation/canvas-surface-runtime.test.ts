import {
  configExtension,
  $createHorizontalRuleNode,
  defineExtension,
  getExtensionDependencyFromEditor,
  HorizontalRuleExtension,
  HorizontalRuleNode,
} from "@lexical/extension";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  $applyNodeReplacement,
  $createParagraphNode,
  $createTextNode,
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  $isTextNode,
  ElementNode,
  ParagraphNode,
  type EditorConfig,
  type NodeKey,
} from "lexical";

import { createCanvasTestEditor as createEditor } from "../../testing.js";
import { createCanvasKitGraphicsProvider } from "@soeditor/canvaskit";
import {
  createSoftwareSurfaceCanvas,
  loadDeterministicMixedTextFonts,
  resolveCanvasKitWasmPath,
  TEST_FONT_FAMILY,
  TEST_CJK_FONT_FAMILY,
} from "@soeditor/canvaskit/testing";
import { defineCanvasNodeAdapter } from "../../extension/canvas-node-adapter.js";
import { CanvasSurfaceExtension } from "../../extension/canvas-surface-extension.js";
import { attachCanvasSurface } from "../../index.js";
import type { CanvasAttachOptions, CanvasSurface } from "../../types.js";
import {
  attachTestSurface,
  projectEditorStateForTest,
  createDeterministicCanvasAttachOptions,
  createCanvasContextRecorder,
  createDeterministicCanvasGraphicsProvider,
} from "../../testing.js";
import { getCanvasFlowLayout } from "@soeditor/render-kernel";
import type {
  CanvasFlowArtifact,
  CanvasDocumentComposeContext,
  CanvasDocumentComposeInput,
  CanvasPlacementPlan,
} from "@soeditor/render-kernel";
import type {
  CanvasDocumentComposerContribution,
  CanvasDocumentSpecContext,
} from "../composition/types.js";
import { connectedContainer } from "../dom.test-support.js";

const synchronousImagePublication = vi.hoisted(() => ({
  enabled: false,
  published: false,
}));

vi.mock("../image-cache.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../image-cache.js")>();
  return {
    ...actual,
    createCanvasImageCache(
      document: Document,
      onImageLoaded: () => void,
      options: Parameters<typeof actual.createCanvasImageCache>[2] = {},
    ) {
      const cache = actual.createCanvasImageCache(
        document,
        onImageLoaded,
        options,
      );
      const source = document.createElement("canvas");
      return Object.freeze({
        resolve(src: string) {
          if (
            src === "asset:candidate-currentness" &&
            synchronousImagePublication.enabled
          ) {
            if (!synchronousImagePublication.published) {
              synchronousImagePublication.published = true;
              onImageLoaded();
            }
            return Object.freeze({
              source,
              naturalWidth: 16,
              naturalHeight: 16,
            });
          }
          return cache.resolve(src);
        },
        pending: cache.pending,
        dispose: () => cache.dispose(),
      });
    },
  };
});

function registerCanvasDocumentComposer<TNode extends ElementNode, TData>(
  editor: import("lexical").LexicalEditor,
  composer: CanvasDocumentComposerContribution<
    TNode,
    TData,
    Readonly<{ source: TData }>
  >,
): () => void {
  return getExtensionDependencyFromEditor(
    editor,
    CanvasSurfaceExtension,
  ).output.registerDocumentComposer(composer);
}

class ProviderOnlyNode extends ElementNode {
  static getType(): string {
    return "fixture-provider-only";
  }

  static clone(node: ProviderOnlyNode): ProviderOnlyNode {
    return new ProviderOnlyNode(node.getKey());
  }

  constructor(key: NodeKey | undefined = undefined) {
    super(key);
  }

  createDOM(_config: EditorConfig): HTMLElement {
    return document.createElement("section");
  }

  updateDOM(): false {
    return false;
  }
}

const ProviderOnlyNodeExtension = defineExtension({
  name: "fixture/provider-only-node",
  nodes: [ProviderOnlyNode],
});

const CandidateCurrentnessImageAdapter = defineCanvasNodeAdapter({
  id: "fixture/CandidateCurrentnessImage",
  node: HorizontalRuleNode,
  editing: "atomic",
  project(node, context) {
    return context.atom(node, {
      visual: [
        {
          kind: "image",
          src: "asset:candidate-currentness",
          alt: "Candidate currentness fixture",
          width: 16,
          height: 16,
        },
      ],
    });
  },
});

function $createProviderOnlyNode(): ProviderOnlyNode {
  return $applyNodeReplacement(new ProviderOnlyNode());
}

interface CanvasRecorderOptions {
  readonly onParagraphCompositeTarget?: (
    targetId: string | undefined,
    targetKind: string | undefined,
    rasterId: string | undefined,
  ) => void;
  readonly failContextAt?: number;
}

function stubCanvas2d(options: CanvasRecorderOptions = {}): {
  readonly recorder: ReturnType<typeof createCanvasContextRecorder>;
  restore(): void;
} {
  const { onParagraphCompositeTarget, failContextAt } = options;
  const recorder = createCanvasContextRecorder();
  const original = HTMLCanvasElement.prototype.getContext;
  let contextRequests = 0;
  HTMLCanvasElement.prototype.getContext = function getContext(
    this: HTMLCanvasElement,
    id: string,
  ) {
    if (id !== "2d") {
      return null;
    }
    contextRequests += 1;
    if (contextRequests === failContextAt) {
      return null;
    }
    if (onParagraphCompositeTarget === undefined) {
      return recorder.context as unknown as CanvasRenderingContext2D;
    }
    const target = this;
    const context = Object.create(recorder.context) as CanvasRenderingContext2D;
    context.drawImage = ((_image: CanvasImageSource): void => {
      onParagraphCompositeTarget(
        target.dataset.soeditorCanvasTarget,
        target.dataset.soeditorCanvasTargetKind,
        target.dataset.soeditorCanvasRaster,
      );
    }) as CanvasRenderingContext2D["drawImage"];
    return context;
  } as typeof HTMLCanvasElement.prototype.getContext;
  return {
    recorder,
    restore(): void {
      HTMLCanvasElement.prototype.getContext = original;
    },
  };
}

function installManualResizeObserver(): {
  readonly notify: () => void;
  readonly restore: () => void;
} {
  const descriptor = Object.getOwnPropertyDescriptor(window, "ResizeObserver");
  const callbacks: Array<() => void> = [];
  class ManualResizeObserver implements ResizeObserver {
    constructor(callback: ResizeObserverCallback) {
      callbacks.push(() => callback([], this));
    }

    observe(): void {}

    unobserve(): void {}

    disconnect(): void {}
  }
  Object.defineProperty(window, "ResizeObserver", {
    configurable: true,
    value: ManualResizeObserver,
  });
  return {
    notify(): void {
      callbacks.forEach((callback) => callback());
    },
    restore(): void {
      if (descriptor === undefined) {
        Reflect.deleteProperty(window, "ResizeObserver");
      } else {
        Object.defineProperty(window, "ResizeObserver", descriptor);
      }
    },
  };
}

function createParagraphProvider() {
  return {
    id: "fixture/paragraph-layout",
    ownerNode: ParagraphNode,
    createDocumentSpec(
      nodes: readonly ParagraphNode[],
      context: CanvasDocumentSpecContext,
    ): null {
      const root = nodes[0];
      if (root === undefined || nodes.length !== 1) {
        throw new Error("fixture provider expects one paragraph");
      }
      context.requestFlow({
        id: "fixture:flow",
        storyId: "fixture:story",
        root: $getRoot(),
        inlineSize: 320,
      });
      return null;
    },
    compose(
      input: CanvasDocumentComposeInput<null>,
      _previous: unknown,
      context: CanvasDocumentComposeContext,
    ) {
      const { flows } = input;
      const flow = flows[0];
      if (flow === undefined) {
        throw new Error("fixture provider lost its flow");
      }
      const width = Math.max(context.viewportWidth, flow.metrics.inlineSize);
      const height = Math.max(context.viewportHeight, flow.metrics.blockSize);
      return {
        placement: {
          width,
          height,
          targets: [
            {
              id: "fixture:target",
              kind: "fixture-provider",
              rect: { x: 0, y: 0, width, height },
              placements: [
                {
                  id: "fixture:fragment",
                  fragmentId: "fixture:fragment",
                  flowId: flow.id,
                  sourceRect: {
                    x: 0,
                    y: 0,
                    width: flow.metrics.inlineSize,
                    height: flow.metrics.blockSize,
                  },
                  rect: {
                    x: 0,
                    y: 0,
                    width: flow.metrics.inlineSize,
                    height: flow.metrics.blockSize,
                  },
                },
              ],
            },
          ],
        },
        artifact: { source: input.spec },
        diagnostics: Object.freeze([]),
      };
    },
  };
}

function createHorizontalScrollbarTransitionProvider() {
  return {
    id: "fixture/horizontal-scrollbar-transition",
    ownerNode: ParagraphNode,
    createDocumentSpec(
      nodes: readonly ParagraphNode[],
      context: CanvasDocumentSpecContext,
    ): "wide" | "fitting" {
      const root = nodes[0];
      if (root === undefined || nodes.length !== 1) {
        throw new Error("fixture provider expects one paragraph");
      }
      context.requestFlow({
        id: "fixture:scrollbar-flow",
        storyId: "fixture:scrollbar-story",
        root: $getRoot(),
        inlineSize: 320,
      });
      return root.getTextContent() === "wide" ? "wide" : "fitting";
    },
    compose(
      input: CanvasDocumentComposeInput<"wide" | "fitting">,
      _previous: unknown,
      context: CanvasDocumentComposeContext,
    ) {
      const { spec: data, flows } = input;
      const flow = flows[0];
      if (flow === undefined) {
        throw new Error("fixture provider lost its flow");
      }
      const width = data === "wide" ? 400 : 320;
      const height = Math.max(context.viewportHeight, flow.metrics.blockSize);
      return {
        placement: {
          width,
          height,
          targets: [
            {
              id: `fixture:scrollbar-target:${data}`,
              kind: "fixture-scrollbar-transition",
              rect: { x: 0, y: 0, width, height },
              placements: [
                {
                  id: "fixture:scrollbar-placement",
                  fragmentId: "fixture:scrollbar-fragment",
                  flowId: flow.id,
                  sourceRect: {
                    x: 0,
                    y: 0,
                    width: flow.metrics.inlineSize,
                    height: flow.metrics.blockSize,
                  },
                  rect: {
                    x: 0,
                    y: 0,
                    width: flow.metrics.inlineSize,
                    height: flow.metrics.blockSize,
                  },
                },
              ],
            },
          ],
        },
        artifact: { source: input.spec },
        diagnostics: Object.freeze([]),
      };
    },
  };
}

function createVerticalScrollbarAuthorityProvider() {
  return {
    id: "fixture/vertical-scrollbar-authority",
    ownerNode: ParagraphNode,
    createDocumentSpec(
      nodes: readonly ParagraphNode[],
      context: CanvasDocumentSpecContext,
    ): null {
      if (nodes.length !== 1) {
        throw new Error("fixture provider expects one paragraph");
      }
      context.requestFlow({
        id: "fixture:vertical-scrollbar-flow",
        storyId: "fixture:vertical-scrollbar-story",
        root: $getRoot(),
        inlineSize: 320,
      });
      return null;
    },
    compose(
      input: CanvasDocumentComposeInput<null>,
      _previous: unknown,
      context: CanvasDocumentComposeContext,
    ) {
      const { flows } = input;
      const flow = flows[0];
      if (flow === undefined) {
        throw new Error("fixture provider lost its flow");
      }
      // Reading the scrollport width here would toggle the target between a
      // vertically overflowing and fitting plan forever: 320 -> 305 -> 320.
      const height = context.viewportWidth >= 320 ? 200 : 100;
      return {
        placement: {
          width: 320,
          height,
          targets: [
            {
              id: "fixture:vertical-scrollbar-target",
              kind: "fixture-vertical-scrollbar-authority",
              rect: { x: 0, y: 0, width: 320, height },
              placements: [
                {
                  id: "fixture:vertical-scrollbar-placement",
                  fragmentId: "fixture:vertical-scrollbar-fragment",
                  flowId: flow.id,
                  sourceRect: {
                    x: 0,
                    y: 0,
                    width: flow.metrics.inlineSize,
                    height: flow.metrics.blockSize,
                  },
                  rect: {
                    x: 0,
                    y: 0,
                    width: flow.metrics.inlineSize,
                    height: flow.metrics.blockSize,
                  },
                },
              ],
            },
          ],
        },
        artifact: { source: input.spec },
        diagnostics: Object.freeze([]),
      };
    },
  };
}

function createProviderOnlyProvider() {
  return {
    id: "fixture/provider-only-layout",
    ownerNode: ProviderOnlyNode,
    createDocumentSpec(
      nodes: readonly ProviderOnlyNode[],
      context: CanvasDocumentSpecContext,
    ): null {
      const root = nodes[0];
      if (root === undefined || nodes.length !== 1) {
        throw new Error("fixture provider expects one provider-only root");
      }
      context.requestFlow({
        id: "fixture:provider-only-flow",
        storyId: "fixture:provider-only-story",
        root,
        inlineSize: 320,
      });
      return null;
    },
    compose(
      input: CanvasDocumentComposeInput<null>,
      _previous: unknown,
      context: CanvasDocumentComposeContext,
    ) {
      const { flows } = input;
      const flow = flows[0];
      if (flow === undefined) {
        throw new Error("fixture provider lost its provider-only flow");
      }
      const width = Math.max(context.viewportWidth, flow.metrics.inlineSize);
      const height = Math.max(context.viewportHeight, flow.metrics.blockSize);
      return {
        placement: {
          width,
          height,
          targets: [
            {
              id: "fixture:provider-only-target",
              kind: "fixture-provider-only",
              rect: { x: 0, y: 0, width, height },
              placements: [
                {
                  id: "fixture:provider-only-fragment",
                  fragmentId: "fixture:provider-only-fragment",
                  flowId: flow.id,
                  sourceRect: {
                    x: 0,
                    y: 0,
                    width: flow.metrics.inlineSize,
                    height: flow.metrics.blockSize,
                  },
                  rect: {
                    x: 0,
                    y: 0,
                    width: flow.metrics.inlineSize,
                    height: flow.metrics.blockSize,
                  },
                },
              ],
            },
          ],
        },
        artifact: { source: input.spec },
        diagnostics: Object.freeze([]),
      };
    },
  };
}

function createSameStoryMultiFlowProvider() {
  return {
    id: "fixture/same-story-multi-flow-layout",
    ownerNode: ProviderOnlyNode,
    createDocumentSpec(
      nodes: readonly ProviderOnlyNode[],
      context: CanvasDocumentSpecContext,
    ): null {
      if (nodes.length !== 2) {
        throw new Error("fixture provider expects two flow roots");
      }
      nodes.forEach((root, index) =>
        context.requestFlow({
          id: `fixture:same-story-flow:${index.toString()}`,
          storyId: "fixture:shared-story",
          root,
          inlineSize: 160,
        }),
      );
      return null;
    },
    compose(
      input: CanvasDocumentComposeInput<null>,
      _previous: unknown,
      context: CanvasDocumentComposeContext,
    ) {
      const { flows } = input;
      let y = 0;
      const targets = flows.map((flow, index) => {
        const height = flow.metrics.blockSize;
        const target = {
          id: `fixture:same-story-target:${index.toString()}`,
          kind: "fixture-same-story-flow",
          rect: {
            x: 0,
            y,
            width: flow.metrics.inlineSize,
            height,
          },
          placements: [
            {
              id: `fixture:same-story-placement:${index.toString()}`,
              fragmentId: `fixture:same-story-fragment:${index.toString()}`,
              flowId: flow.id,
              sourceRect: {
                x: 0,
                y: 0,
                width: flow.metrics.inlineSize,
                height,
              },
              rect: {
                x: 0,
                y: 0,
                width: flow.metrics.inlineSize,
                height,
              },
            },
          ],
        };
        y += height + 20;
        return target;
      });
      return {
        placement: {
          width: Math.max(
            context.viewportWidth,
            ...flows.map((flow) => flow.metrics.inlineSize),
          ),
          height: Math.max(context.viewportHeight, Math.max(0, y - 20)),
          targets,
        },
        artifact: { source: input.spec },
        diagnostics: Object.freeze([]),
      };
    },
  };
}

describe("unified Canvas Surface runtime", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()!();
    }
    synchronousImagePublication.enabled = false;
    synchronousImagePublication.published = false;
    document.body.replaceChildren();
  });

  it.each(["refresh", "input", "partial"])(
    "accepts newly registered glyphs on %s after a missing-font failure",
    async (trigger) => {
      const canvas = stubCanvas2d();
      cleanups.push(() => canvas.restore());
      const raster = createSoftwareSurfaceCanvas();
      cleanups.push(() => raster.restoreImageData());
      const fonts = await loadDeterministicMixedTextFonts();
      const latin = fonts.find((font) => font.family === TEST_FONT_FAMILY)!;
      const cjk = fonts.find((font) => font.family === TEST_CJK_FONT_FAMILY)!;
      const provider = await createCanvasKitGraphicsProvider({
        locateFile: resolveCanvasKitWasmPath,
        fonts: [latin],
      });
      cleanups.push(() => provider.dispose());
      const createRaster = provider.createRasterSurface.bind(provider);
      vi.spyOn(provider, "createRasterSurface").mockImplementation(
        (_, width, height) => createRaster(raster.canvas, width, height),
      );
      const create = vi.spyOn(provider, "createParagraph");
      const editor = createEditor();
      cleanups.push(() => editor.dispose());
      editor.update(
        () => {
          const text = $createTextNode("A");
          $getRoot().clear().append($createParagraphNode().append(text));
          text.selectEnd();
        },
        { discrete: true },
      );
      const container = connectedContainer(320, 200);
      const surface = attachCanvasSurface(editor, {
        mode: "canvas",
        container,
        options: createDeterministicCanvasAttachOptions({
          graphicsProvider: provider,
          textStyle: { fontFamilies: [TEST_FONT_FAMILY] },
        }),
      });
      cleanups.push(() => surface.dispose());
      await surface.ready;
      const input = container.querySelector("textarea")!;
      const insert = (data: string) =>
        input.dispatchEvent(
          new InputEvent("beforeinput", {
            bubbles: true,
            cancelable: true,
            inputType: "insertText",
            data,
          }),
        );
      insert("中");
      expect(surface.getDiagnostics()[0]?.code).toBe("PRESENTATION_FAILED");
      expect(surface.getCapabilities().editing).toBe("readonly");
      if (trigger === "partial") {
        provider.appendFonts!([
          fonts.find(
            (font) =>
              font.family === TEST_FONT_FAMILY && font.style?.weight === 700,
          )!,
        ]);
        surface.refresh();
        expect(surface.getDiagnostics()[0]?.code).toBe("PRESENTATION_FAILED");
        insert("blocked");
        expect(
          editor.getEditorState().read(() => $getRoot().getTextContent()),
        ).toBe("A中");
      }
      const nextRevision = provider.appendFonts!([
        { ...cjk, family: TEST_FONT_FAMILY },
      ]);
      if (trigger === "refresh") surface.refresh();
      insert("B");
      expect(
        editor.getEditorState().read(() => $getRoot().getTextContent()),
      ).toBe("A中B");
      expect(surface.getCapabilities().editing).toBe("editable");
      expect(surface.getDiagnostics()).toEqual([]);
      expect(create.mock.results.at(-1)?.value).toMatchObject({
        fontRevision: nextRevision,
        unresolvedCodepoints: [],
        text: "A中B",
      });
      provider.appendFonts!([{ ...cjk, family: "Extra", id: "extra" }]);
      expect(surface.getCapabilities().editing).toBe("editable");
      expect(create.mock.results.at(-1)?.value).toMatchObject({
        fontRevision: provider.fontRevision,
      });
    },
  );

  it("seals provider contributions before the first Canvas frame", async () => {
    const canvas = stubCanvas2d();
    cleanups.push(() => canvas.restore());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append($createParagraphNode().append($createTextNode("late")));
      },
      { discrete: true },
    );
    const container = connectedContainer(320, 100);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 320, height: 100, padding: 0 },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    expect(
      container.querySelector("canvas")?.dataset.soeditorCanvasTargetKind,
    ).toBe("continuous");

    const output = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    ).output;
    expect(() =>
      registerCanvasDocumentComposer(editor, createParagraphProvider()),
    ).toThrow(/first Canvas surface attachment/i);
    expect(surface.getCapabilities().editing).toBe("editable");
    expect(surface.getDiagnostics()).toEqual([]);
    expect(
      container.querySelector("canvas")?.dataset.soeditorCanvasTargetKind,
    ).toBe("continuous");
  });

  it("rolls back the transient registry listener when initial subscription fails", () => {
    const canvas = stubCanvas2d();
    cleanups.push(() => canvas.restore());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    const output = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    ).output;
    const unregisterBrokenSource = output.registerTransientRangeOverlaySource({
      id: "fixture/attach-subscription-failure",
      getSnapshot: () => [],
      subscribe() {
        throw new Error("initial transient subscription failed");
      },
    });
    cleanups.push(unregisterBrokenSource);
    const container = connectedContainer(320, 100);

    expect(() =>
      attachTestSurface(editor, {
        mode: "canvas",
        container,
      }),
    ).toThrow(/initial transient subscription failed/i);
    expect(container.childNodes).toHaveLength(0);
    expect(() =>
      registerCanvasDocumentComposer(editor, createParagraphProvider()),
    ).toThrow(/first Canvas surface attachment/i);

    unregisterBrokenSource();
    const subscribeAfterFailedAttach = vi.fn(() => () => {});
    const unregisterHealthySource = output.registerTransientRangeOverlaySource({
      id: "fixture/after-failed-attach",
      getSnapshot: () => [],
      subscribe: subscribeAfterFailedAttach,
    });
    cleanups.push(unregisterHealthySource);
    expect(subscribeAfterFailedAttach).not.toHaveBeenCalled();
  });

  it("uses a provider contributed before Canvas attachment", async () => {
    const canvas = stubCanvas2d();
    cleanups.push(() => canvas.restore());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append($createParagraphNode().append($createTextNode("initial")));
      },
      { discrete: true },
    );
    const unregister = registerCanvasDocumentComposer(
      editor,
      createParagraphProvider(),
    );
    cleanups.push(unregister);
    const container = connectedContainer(320, 100);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 320, height: 100, padding: 0 },
    });
    cleanups.push(() => surface.dispose());

    await surface.ready;
    expect(
      container.querySelector("canvas")?.dataset.soeditorCanvasTargetKind,
    ).toBe("fixture-provider");
  });

  it("rebases range selection without rerunning layout or document composition", async () => {
    const canvas = stubCanvas2d();
    cleanups.push(() => canvas.restore());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    let textKey = "";
    editor.update(
      () => {
        const text = $createTextNode("selection fast path");
        textKey = text.getKey();
        $getRoot().clear().append($createParagraphNode().append(text));
        text.select(0, 0);
      },
      { discrete: true },
    );
    const provider = createParagraphProvider();
    const createDocumentSpec = vi.fn(provider.createDocumentSpec);
    const compose = vi.fn(provider.compose);
    cleanups.push(
      registerCanvasDocumentComposer(editor, {
        ...provider,
        createDocumentSpec,
        compose,
      }),
    );
    const container = connectedContainer(320, 100);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 320, height: 100, padding: 0 },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    createDocumentSpec.mockClear();
    compose.mockClear();

    editor.update(
      () => {
        const text = $getNodeByKey(textKey);
        if (!$isTextNode(text)) {
          throw new Error("expected live selection fixture text");
        }
        text.select(0, 9);
      },
      { discrete: true },
    );
    surface.getCapabilities();

    expect(createDocumentSpec).not.toHaveBeenCalled();
    expect(compose).not.toHaveBeenCalled();
    expect(surface.getCapabilities().editing).toBe("editable");
  });

  it("coalesces consecutive pointer selection moves into one animation-frame paint", async () => {
    let paragraphComposites = 0;
    const canvas = stubCanvas2d({
      onParagraphCompositeTarget() {
        paragraphComposites += 1;
      },
    });
    cleanups.push(() => canvas.restore());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const text = $createTextNode("selection pointer coalescing");
        $getRoot().clear().append($createParagraphNode().append(text));
        text.select(0, 0);
      },
      { discrete: true },
    );
    const container = connectedContainer(320, 100);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 320, height: 100, padding: 0 },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    paragraphComposites = 0;
    const target = container.querySelector("canvas")!;
    const pointer = (type: "pointerdown" | "pointermove", clientX: number) =>
      target.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          cancelable: true,
          clientX,
          clientY: 10,
          pointerId: 31,
        }),
      );

    pointer("pointerdown", 2);
    pointer("pointermove", 30);
    pointer("pointermove", 60);
    pointer("pointermove", 90);

    expect(paragraphComposites).toBe(0);
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => resolve()),
    );
    // One paragraph-layer composite plus its one-pixel WebKit visibility fence.
    expect(paragraphComposites).toBe(2);
    editor.getEditorState().read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if ($isRangeSelection(selection)) {
        expect(selection.isCollapsed()).toBe(false);
      }
    });
    // A scroll in the same frame must not demote a pending selection paint.
    paragraphComposites = 0;
    pointer("pointermove", 60);
    container.firstElementChild!.dispatchEvent(new Event("scroll"));
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => resolve()),
    );
    expect(paragraphComposites).toBe(2);
  });

  it("accepts a new plan when its horizontal scrollbar changes the scrollport height", async () => {
    const canvas = stubCanvas2d();
    cleanups.push(() => canvas.restore());
    const onAcceptedArtifact = vi.fn();
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    let textKey = "";
    editor.update(
      () => {
        const text = $createTextNode("wide");
        textKey = text.getKey();
        $getRoot().clear().append($createParagraphNode().append(text));
      },
      { discrete: true },
    );
    cleanups.push(
      registerCanvasDocumentComposer(editor, {
        ...createHorizontalScrollbarTransitionProvider(),
        onAcceptedArtifact,
      }),
    );
    const container = connectedContainer(320, 100);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { padding: 0 },
    });
    cleanups.push(() => surface.dispose());
    const host = container.firstElementChild as HTMLDivElement;
    Object.defineProperty(host, "clientWidth", {
      configurable: true,
      value: 320,
    });
    Object.defineProperty(host, "offsetHeight", {
      configurable: true,
      value: 100,
    });
    Object.defineProperty(host, "clientHeight", {
      configurable: true,
      get: () => (host.style.overflowX === "auto" ? 85 : 100),
    });

    await surface.ready;
    expect(host.style.overflowX).toBe("auto");
    expect(onAcceptedArtifact).toHaveBeenLastCalledWith({ source: "wide" });

    editor.update(
      () => {
        const text = $getNodeByKey(textKey);
        if (!$isTextNode(text)) {
          throw new Error("expected live scrollbar fixture text");
        }
        text.setTextContent("fitting");
      },
      { discrete: true },
    );
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => resolve()),
    );

    expect(host.style.overflowX).toBe("hidden");
    expect(onAcceptedArtifact).toHaveBeenLastCalledWith({ source: "fitting" });
    expect(surface.getCapabilities().editing).toBe("editable");
    expect(surface.getDiagnostics()).toEqual([]);
  });

  it("keeps layout width independent from plan-controlled vertical scrollbars", async () => {
    const canvas = stubCanvas2d();
    cleanups.push(() => canvas.restore());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append($createParagraphNode().append($createTextNode("stable")));
      },
      { discrete: true },
    );
    const provider = createVerticalScrollbarAuthorityProvider();
    const compose = vi.fn(provider.compose);
    cleanups.push(
      registerCanvasDocumentComposer(editor, { ...provider, compose }),
    );
    const container = connectedContainer(320, 100);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { padding: 0 },
    });
    cleanups.push(() => surface.dispose());
    const host = container.firstElementChild as HTMLDivElement;
    Object.defineProperties(host, {
      offsetWidth: { configurable: true, value: 320 },
      offsetHeight: { configurable: true, value: 100 },
      clientWidth: {
        configurable: true,
        get: () => (host.style.overflowY === "auto" ? 305 : 320),
      },
      clientHeight: { configurable: true, value: 100 },
    });

    await surface.ready;

    expect(host.style.overflowY).toBe("auto");
    expect(compose).toHaveBeenCalledTimes(1);
    expect(surface.getCapabilities().editing).toBe("editable");
  });

  it("snapshots the terminal error observer at attach time", async () => {
    const canvas = stubCanvas2d();
    cleanups.push(() => canvas.restore());
    const graphicsProvider = createDeterministicCanvasGraphicsProvider();
    cleanups.push(() => graphicsProvider.dispose());
    const firstObserver = vi.fn();
    const replacementObserver = vi.fn();
    const baseOptions = createDeterministicCanvasAttachOptions({
      graphicsProvider,
    });
    const options: CanvasAttachOptions = {
      ...baseOptions,
      onError: firstObserver,
    };
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append($createParagraphNode().append($createTextNode("observer")));
      },
      { discrete: true },
    );
    const container = connectedContainer(320, 100);
    const surface = attachCanvasSurface(editor, {
      mode: "canvas",
      container,
      options,
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;

    (options as { onError?: (error: unknown) => void }).onError =
      replacementObserver;
    container.replaceChildren();
    await surface.closed;

    expect(firstObserver).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        diagnosticCode: "SURFACE_OWNERSHIP_LOST",
        stage: "ownership",
      }),
    );
    expect(replacementObserver).not.toHaveBeenCalled();
  });

  it("releases every transient range subscription when one cleanup fails", async () => {
    const canvas = stubCanvas2d();
    cleanups.push(() => canvas.restore());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append($createParagraphNode().append($createTextNode("ranges")));
      },
      { discrete: true },
    );
    const output = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    ).output;
    const releaseFirst = vi.fn();
    const releaseSecond = vi.fn(() => {
      throw new Error("second source cleanup failed");
    });
    cleanups.push(
      output.registerTransientRangeOverlaySource({
        id: "fixture/range-cleanup-first",
        getSnapshot: () => [],
        subscribe: () => releaseFirst,
      }),
      output.registerTransientRangeOverlaySource({
        id: "fixture/range-cleanup-second",
        getSnapshot: () => [],
        subscribe: () => releaseSecond,
      }),
    );
    const container = connectedContainer(320, 100);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
    });
    cleanups.push(() => {
      try {
        surface.dispose();
      } catch {
        // The assertion below owns the injected cleanup failure.
      }
    });
    await surface.ready;

    expect(() => surface.dispose()).toThrow(/Surface cleanup failed/);
    await surface.closed;
    expect(releaseSecond).toHaveBeenCalledOnce();
    expect(releaseFirst).toHaveBeenCalledOnce();
    expect(container.childNodes).toHaveLength(0);
  });

  it("does not revoke accepted input for a scrollport-only resize notification", async () => {
    const resizeObservers = installManualResizeObserver();
    cleanups.push(resizeObservers.restore);
    const canvas = stubCanvas2d();
    cleanups.push(() => canvas.restore());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const text = $createTextNode("input");
        $getRoot().clear().append($createParagraphNode().append(text));
        text.selectEnd();
      },
      { discrete: true },
    );
    const provider = createParagraphProvider();
    const compose = vi.fn(provider.compose);
    cleanups.push(
      registerCanvasDocumentComposer(editor, { ...provider, compose }),
    );
    const container = connectedContainer(320, 100);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { padding: 0 },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    surface.focus();
    surface.refresh();

    const host = container.firstElementChild as HTMLDivElement;
    const acceptedArrangeCount = compose.mock.calls.length;
    resizeObservers.notify();
    host.dispatchEvent(new Event("scroll"));

    expect(surface.getCapabilities().editing).toBe("editable");
    expect(compose).toHaveBeenCalledTimes(acceptedArrangeCount);
    host.querySelector("textarea")!.dispatchEvent(
      new InputEvent("beforeinput", {
        bubbles: true,
        cancelable: true,
        inputType: "insertText",
        data: "!",
      }),
    );
    expect(
      editor.getEditorState().read(() => $getRoot().getTextContent()),
    ).toBe("input!");
  });

  it("hit-tests the exact flow-local layout when one story owns multiple flows", async () => {
    const canvas = stubCanvas2d();
    cleanups.push(() => canvas.restore());
    const editor = createEditor({ extensions: [ProviderOnlyNodeExtension] });
    cleanups.push(() => editor.dispose());
    let secondTextKey!: NodeKey;
    editor.update(
      () => {
        const firstText = $createTextNode("first flow");
        const secondText = $createTextNode("second flow");
        secondTextKey = secondText.getKey();
        $getRoot()
          .clear()
          .append(
            $createProviderOnlyNode().append(
              $createParagraphNode().append(firstText),
            ),
            $createProviderOnlyNode().append(
              $createParagraphNode().append(secondText),
            ),
          );
        firstText.selectStart();
      },
      { discrete: true },
    );
    cleanups.push(
      registerCanvasDocumentComposer(
        editor,
        createSameStoryMultiFlowProvider(),
      ),
    );
    const container = connectedContainer(320, 240);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 320, height: 240, padding: 0 },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;

    const secondTarget = container.querySelector<HTMLCanvasElement>(
      '[data-soeditor-canvas-target="fixture:same-story-target:1"]',
    );
    expect(secondTarget).not.toBeNull();
    secondTarget!.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        clientX: 12,
        clientY: 10,
        pointerId: 17,
      }),
    );

    editor.getEditorState().read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if ($isRangeSelection(selection)) {
        expect(selection.focus.key).toBe(secondTextKey);
      }
    });
  });

  it("reports a recoverable candidate failure once without retrying diagnostic or input queries", async () => {
    const canvas = stubCanvas2d();
    cleanups.push(() => canvas.restore());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append($createParagraphNode().append($createTextNode("before")));
      },
      { discrete: true },
    );
    const baseProvider = createDeterministicCanvasGraphicsProvider();
    cleanups.push(() => baseProvider.dispose());
    const createParagraph = baseProvider.createParagraph.bind(baseProvider);
    let rejectParagraph = false;
    const create = vi.fn<typeof createParagraph>((input) => {
      if (rejectParagraph)
        throw new Error("private document content must not be diagnosed");
      return createParagraph(input);
    });
    const graphicsProvider = { ...baseProvider, createParagraph: create };
    const onError = vi.fn(() => {
      throw new Error("host observer failed");
    });
    const container = connectedContainer(320, 200);
    const surface = attachCanvasSurface(editor, {
      mode: "canvas",
      container,
      options: createDeterministicCanvasAttachOptions({
        graphicsProvider,
        attach: { onError },
      }),
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    rejectParagraph = true;
    editor.update(
      () => {
        const text = $getRoot().getFirstDescendant();
        if (!$isTextNode(text)) throw new Error("expected text fixture");
        text.setTextContent("after");
      },
      { discrete: true },
    );
    surface.refresh();
    const attempts = create.mock.calls.length;
    expect(onError).toHaveBeenCalledTimes(1);
    expect(surface.getDiagnostics()).toEqual([
      expect.objectContaining({
        code: "PRESENTATION_FAILED",
        diagnosticCode: "SURFACE_RENDER_FAILED",
        message: "Canvas surface frame derivation failed",
        stage: "layout",
      }),
    ]);
    expect(surface.getCapabilities().editing).toBe("readonly");
    expect(surface.getDiagnostics()).toHaveLength(1);
    expect(create).toHaveBeenCalledTimes(attempts);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(container.querySelector("canvas")).not.toBeNull();

    surface.refresh();
    expect(onError).toHaveBeenCalledTimes(2);
    rejectParagraph = false;
    surface.refresh();
    expect(surface.getDiagnostics()).toEqual([]);
    expect(surface.getCapabilities().editing).toBe("editable");
  });

  it("automatically recovers a stale frame after an invalid overlay source publishes a valid snapshot", async () => {
    const canvas = stubCanvas2d();
    cleanups.push(() => canvas.restore());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    let textKey = "";
    editor.update(
      () => {
        const text = $createTextNode("before");
        textKey = text.getKey();
        $getRoot().clear().append($createParagraphNode().append(text));
      },
      { discrete: true },
    );
    let valid = true;
    let publish = () => {};
    const getSnapshot = vi.fn(() =>
      valid
        ? []
        : [
            {
              id: "invalid-point",
              anchor: { key: textKey, offset: -1, type: "text" as const },
              focus: { key: textKey, offset: 1, type: "text" as const },
              style: { selectionColor: "#ff0000", caretColor: "#ff0000" },
            },
          ],
    );
    const output = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    ).output;
    cleanups.push(
      output.registerTransientRangeOverlaySource({
        id: "fixture/recoverable-overlay",
        getSnapshot,
        subscribe(listener) {
          publish = listener;
          return () => {
            publish = () => {};
          };
        },
      }),
    );
    const onError = vi.fn();
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container: connectedContainer(320, 100),
      options: { width: 320, height: 100, padding: 0, onError },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;

    valid = false;
    editor.update(
      () => {
        const text = $getNodeByKey(textKey);
        if (!$isTextNode(text)) throw new Error("expected text fixture");
        text.setTextContent("after");
      },
      { discrete: true },
    );
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => resolve()),
    );
    expect(surface.getDiagnostics()).toEqual([
      expect.objectContaining({ code: "PRESENTATION_FAILED" }),
    ]);
    expect(surface.getCapabilities().editing).toBe("readonly");
    expect(onError).toHaveBeenCalledTimes(1);
    const attempts = getSnapshot.mock.calls.length;
    const editorState = editor.getEditorState();

    valid = true;
    publish();
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => resolve()),
    );
    expect(getSnapshot.mock.calls.length).toBeGreaterThan(attempts);
    expect(editor.getEditorState()).toBe(editorState);
    expect(surface.getDiagnostics()).toEqual([]);
    expect(surface.getCapabilities().editing).toBe("editable");
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it.each(["create", "release"] as const)(
    "releases all paragraphs when a provider %s callback disposes the Surface",
    async (phase) => {
      const canvas = stubCanvas2d();
      cleanups.push(() => canvas.restore());
      const editor = createEditor();
      cleanups.push(() => editor.dispose());
      editor.update(
        () => {
          $getRoot()
            .clear()
            .append($createParagraphNode().append($createTextNode("before")));
        },
        { discrete: true },
      );
      const baseProvider = createDeterministicCanvasGraphicsProvider();
      cleanups.push(() => baseProvider.dispose());
      const createParagraph = baseProvider.createParagraph.bind(baseProvider);
      const paragraphs: ReturnType<typeof createParagraph>[] = [];
      let disposeDuringBuild = false;
      let surface: CanvasSurface;
      const graphicsProvider = {
        ...baseProvider,
        createParagraph(input: Parameters<typeof createParagraph>[0]) {
          const paragraph = createParagraph(input);
          paragraphs.push(paragraph);
          if (disposeDuringBuild && phase === "create") surface.dispose();
          return new Proxy(paragraph, {
            get(target, property) {
              if (property === "dispose")
                return () => {
                  target.dispose();
                  if (disposeDuringBuild && phase === "release")
                    surface.dispose();
                };
              const value = Reflect.get(target, property);
              return typeof value === "function" ? value.bind(target) : value;
            },
          });
        },
      };
      const container = connectedContainer(320, 200);
      surface = attachCanvasSurface(editor, {
        mode: "canvas",
        container,
        options: createDeterministicCanvasAttachOptions({ graphicsProvider }),
      });
      cleanups.push(() => surface.dispose());
      await surface.ready;
      disposeDuringBuild = true;
      editor.update(
        () => {
          const text = $getRoot().getFirstDescendant();
          if (!$isTextNode(text)) throw new Error("expected text fixture");
          text.setTextContent("after");
        },
        { discrete: true },
      );
      surface.refresh();
      await surface.closed;
      expect(paragraphs).toHaveLength(2);
      expect(paragraphs.every((paragraph) => paragraph.disposed)).toBe(true);
      expect(container.childNodes).toHaveLength(0);
    },
  );

  it("keeps source-backed diagnostic text editable and blocks both outputs until repaired", async () => {
    const canvas = stubCanvas2d();
    cleanups.push(() => canvas.restore());
    const encode = vi
      .spyOn(HTMLCanvasElement.prototype, "toDataURL")
      .mockReturnValue("data:image/png;base64,ok");
    cleanups.push(() => encode.mockRestore());
    const editor = createEditor({
      extensions: [
        configExtension(CanvasSurfaceExtension, {
          unsupportedNodePolicy: "readonly-diagnostic",
        }),
      ],
    });
    cleanups.push(() => editor.dispose());
    cleanups.push(
      registerCanvasDocumentComposer(editor, createParagraphProvider()),
    );
    let key = "";
    editor.update(
      () => {
        const text = $createTextNode("A😀BC")
          .toggleFormat("lowercase")
          .toggleFormat("bold")
          .setStyle("text-underline-offset: 2px; color: #112233");
        key = text.getKey();
        $getRoot().clear().append($createParagraphNode().append(text));
        text.select(3, 4);
      },
      { discrete: true },
    );
    const before = editor.getEditorState();
    const container = connectedContainer();
    const surface = attachTestSurface(editor, { mode: "canvas", container });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    expect(editor.getEditorState()).toBe(before);
    expect(surface.getCapabilities()).toMatchObject({
      editing: "editable",
      ime: "text",
      unsupportedNodeTypes: [],
    });
    expect(surface.getDiagnostics()).toMatchObject([
      {
        code: "DEGRADED_TEXT",
        nodeKey: key,
        diagnosticCode: "UNSUPPORTED_CANVAS_TEXT_STYLE",
        outputIntegrity: "degraded",
      },
    ]);
    expect(JSON.stringify(surface.getDiagnostics())).not.toMatch(/112233|😀/);
    const begin = vi.fn();
    await expect(surface.captureTargets()).rejects.toThrow(/output integrity/i);
    expect(() => surface.renderTargets(begin)).toThrow(/output integrity/i);
    expect(begin).not.toHaveBeenCalled();
    expect(encode).not.toHaveBeenCalled();
    container.querySelector("textarea")!.dispatchEvent(
      new InputEvent("beforeinput", {
        inputType: "insertText",
        data: "Z",
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(
      editor.getEditorState().read(() => $getRoot().getTextContent()),
    ).toBe("A😀ZC");
    editor.update(
      () => {
        for (const t of $getRoot().getAllTextNodes())
          t.setFormat(0).setStyle("");
      },
      { discrete: true },
    );
    expect(surface.getCapabilities().editing).toBe("editable");
    expect(surface.getDiagnostics()).toEqual([]);
    await expect(surface.captureTargets()).resolves.toHaveLength(1);
  });

  it("keeps a diagnostic policy strict for a broken recursive projection", async () => {
    const canvas = stubCanvas2d();
    cleanups.push(() => canvas.restore());
    const editor = createEditor({
      extensions: [
        configExtension(CanvasSurfaceExtension, {
          unsupportedNodePolicy: "readonly-diagnostic",
        }),
      ],
    });
    cleanups.push(() => editor.dispose());
    const output = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    ).output;
    cleanups.push(
      output.registerBlockBoxStyleResolver({
        id: "fixture/broken",
        node: ParagraphNode,
        resolve() {
          throw new Error("private");
        },
      }),
    );
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append($createParagraphNode().append($createTextNode("private")));
      },
      { discrete: true },
    );
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container: connectedContainer(),
    });
    await expect(surface.ready).rejects.toMatchObject({
      diagnosticCode: "INVALID_CANVAS_ADAPTER_PROJECTION",
    });
    await surface.closed;
    expect(JSON.stringify(surface.getDiagnostics())).not.toContain("private");
  });

  it("isolates a failed atomic adapter without committing its exception or freezing adjacent text", async () => {
    const canvas = stubCanvas2d();
    cleanups.push(() => canvas.restore());
    const editor = createEditor({
      extensions: [
        HorizontalRuleExtension,
        configExtension(CanvasSurfaceExtension, {
          unsupportedNodePolicy: "readonly-diagnostic",
        }),
      ],
    });
    cleanups.push(() => editor.dispose());
    let broken = false;
    const output = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    ).output;
    cleanups.push(
      output.registerNodeAdapter(
        defineCanvasNodeAdapter({
          node: HorizontalRuleNode,
          id: "fixture/atomic",
          editing: "atomic",
          project(node, context) {
            if (broken) throw new Error("private payload data");
            return context.atom(node, { text: "OK" });
          },
        }),
      ),
    );
    cleanups.push(
      registerCanvasDocumentComposer(editor, createParagraphProvider()),
    );
    let key = "";
    editor.update(
      () => {
        const t = $createTextNode("left");
        const atom = $createHorizontalRuleNode();
        key = atom.getKey();
        $getRoot()
          .clear()
          .append(
            $createParagraphNode().append(t, atom, $createTextNode("right")),
          );
        t.selectEnd();
      },
      { discrete: true },
    );
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container: connectedContainer(),
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    broken = true;
    surface.refresh();
    expect(surface.getCapabilities()).toMatchObject({
      editing: "partial",
      ime: "partial",
    });
    expect(surface.getDiagnostics()).toMatchObject([
      {
        nodeKey: key,
        adapterId: "fixture/atomic",
        diagnosticCode: "INVALID_CANVAS_ADAPTER_PROJECTION",
        outputIntegrity: "incomplete",
      },
    ]);
    expect(projectEditorStateForTest(editor).children[0]).toMatchObject({
      kind: "block",
      children: [
        { text: "left" },
        {
          kind: "atom",
          key,
          text: "[Unavailable content]",
          ownerSelection: "whole",
        },
        { text: "right" },
      ],
    });
    expect(JSON.stringify(surface.getDiagnostics())).not.toContain("payload");
    await expect(surface.captureTargets()).rejects.toThrow(/output integrity/i);
    broken = false;
    surface.refresh();
    expect(surface.getCapabilities().editing).toBe("editable");
    expect(surface.getDiagnostics()).toEqual([]);
  });

  it("publishes diagnostics from the accepted formal composer frame", async () => {
    const canvas = stubCanvas2d();
    cleanups.push(() => canvas.restore());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append($createParagraphNode().append($createTextNode("diagnostic")));
      },
      { discrete: true },
    );
    const base = createParagraphProvider();
    const provider = {
      ...base,
      compose(...args: Parameters<typeof base.compose>) {
        return {
          ...base.compose(...args),
          diagnostics: Object.freeze([
            Object.freeze({
              outputIntegrity: "incomplete" as const,
              code: "FIXTURE_OVERFLOW",
              message:
                "fixture overflow at https://example.test/private?token=secret",
              ownerKey: "root",
            }),
          ]),
        };
      },
    };
    cleanups.push(registerCanvasDocumentComposer(editor, provider));
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container: connectedContainer(320, 100),
      options: { width: 320, height: 100, padding: 0 },
    });
    cleanups.push(() => surface.dispose());

    await surface.ready;
    expect(surface.getDiagnostics()).toContainEqual({
      code: "COMPOSER_DIAGNOSTIC",
      message: "Canvas document composer reported a diagnostic",
      composerId: provider.id,
      outputIntegrity: "incomplete",
      diagnosticCode: "FIXTURE_OVERFLOW",
      ownerKey: "root",
    });
    expect(JSON.stringify(surface.getDiagnostics())).not.toContain("secret");
    const begin = vi.fn();
    expect(() => surface.renderTargets(begin)).toThrow(/output integrity/i);
    expect(begin).not.toHaveBeenCalled();
    await expect(surface.captureTargets()).rejects.toThrow(/output integrity/i);
  });

  it("publishes safe structured metadata for invalid composer placement DTOs", async () => {
    const canvas = stubCanvas2d();
    cleanups.push(() => canvas.restore());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append(
            $createParagraphNode().append($createTextNode("private text")),
          );
      },
      { discrete: true },
    );
    const base = createParagraphProvider();
    const provider = {
      ...base,
      id: "fixture/invalid-composition",
      compose(...args: Parameters<typeof base.compose>) {
        const plan = base.compose(...args).placement;
        return {
          placement: {
            ...plan,
            targets: plan.targets.map((target, index) =>
              index === 0
                ? ({ ...target, privatePayload: "private text" } as never)
                : target,
            ),
          },
          artifact: { source: args[0].spec },
          diagnostics: Object.freeze([]),
        };
      },
    };
    cleanups.push(registerCanvasDocumentComposer(editor, provider));
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container: connectedContainer(320, 100),
      options: { width: 320, height: 100, padding: 0 },
    });
    cleanups.push(() => surface.dispose());

    await expect(surface.ready).rejects.toMatchObject({
      diagnosticCode: "INVALID_CANVAS_DOCUMENT_COMPOSITION",
      stage: "composition",
      capability: "canvas-document-composition",
      details: { composerId: provider.id },
      property: "placement",
    });
    expect(surface.getDiagnostics()).toContainEqual(
      expect.objectContaining({
        code: "SURFACE_FAILED",
        diagnosticCode: "INVALID_CANVAS_DOCUMENT_COMPOSITION",
        composerId: provider.id,
      }),
    );
    expect(JSON.stringify(surface.getDiagnostics())).not.toContain("private");
  });

  it("exposes composer invalidation collections as runtime-readonly snapshots", async () => {
    const canvas = stubCanvas2d();
    cleanups.push(() => canvas.restore());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append($createParagraphNode().append($createTextNode("readonly")));
      },
      { discrete: true },
    );
    const baseProvider = createParagraphProvider();
    const compose = vi.fn(
      (
        data: Parameters<typeof baseProvider.compose>[0],
        flows: Parameters<typeof baseProvider.compose>[1],
        context: Parameters<typeof baseProvider.compose>[2],
      ) => {
        expect(
          (context.changedObjectKeys as unknown as { add?: unknown }).add,
        ).toBeUndefined();
        expect(
          (
            context.intrinsicChangedObjectKeys as unknown as {
              clear?: unknown;
            }
          ).clear,
        ).toBeUndefined();
        return baseProvider.compose(data, flows, context);
      },
    );
    cleanups.push(
      registerCanvasDocumentComposer(editor, { ...baseProvider, compose }),
    );
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container: connectedContainer(320, 100),
      options: { width: 320, height: 100, padding: 0 },
    });
    cleanups.push(() => surface.dispose());

    await surface.ready;
    expect(compose).toHaveBeenCalled();
  });

  it("arranges a provider only once when no IME draft presentation is needed", async () => {
    const canvas = stubCanvas2d();
    cleanups.push(() => canvas.restore());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append($createParagraphNode().append($createTextNode("single")));
      },
      { discrete: true },
    );
    const baseProvider = createParagraphProvider();
    const compose = vi.fn(baseProvider.compose);
    const unregister = registerCanvasDocumentComposer(editor, {
      ...baseProvider,
      compose,
    });
    cleanups.push(unregister);
    const container = connectedContainer(320, 100);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 320, height: 100, padding: 0 },
    });
    cleanups.push(() => surface.dispose());

    await surface.ready;
    expect(compose).toHaveBeenCalledTimes(1);
  });

  it("rejects an outer candidate when a provider reentrantly refreshes the Surface", async () => {
    const canvas = stubCanvas2d();
    cleanups.push(() => canvas.restore());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append($createParagraphNode().append($createTextNode("refresh")));
      },
      { discrete: true },
    );
    const baseProvider = createParagraphProvider();
    let configuration = "old";
    let refreshOnce = true;
    let surface!: CanvasSurface;
    const unregister = registerCanvasDocumentComposer(editor, {
      ...baseProvider,
      createDocumentSpec(nodes, context) {
        baseProvider.createDocumentSpec(nodes, context);
        const capturedConfiguration = configuration;
        if (refreshOnce) {
          refreshOnce = false;
          configuration = "new";
          surface.refresh();
        }

        return capturedConfiguration;
      },
      compose(
        input: CanvasDocumentComposeInput<string>,
        _previous: unknown,
        context: CanvasDocumentComposeContext,
      ) {
        const { spec: data, flows } = input;
        const plan = baseProvider.compose(
          { spec: null, flows: flows },
          null,
          context,
        ).placement;
        const target = plan.targets[0]!;
        if (data === "old") {
          return {
            placement: {
              ...plan,
              width: 100_000_000,
              targets: [
                {
                  ...target,
                  rect: { ...target.rect, width: 100_000_000 },
                },
              ],
            },
            artifact: { source: input.spec },
            diagnostics: Object.freeze([]),
          };
        }
        return {
          placement: {
            ...plan,
            targets: plan.targets.map((target) => ({
              ...target,
              kind: `fixture-provider-${data}`,
            })),
          },
          artifact: { source: input.spec },
          diagnostics: Object.freeze([]),
        };
      },
    });
    cleanups.push(unregister);
    const container = connectedContainer(320, 100);
    surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 320, height: 100, padding: 0 },
    });
    cleanups.push(() => surface.dispose());

    await surface.ready;
    expect(
      container.querySelector("canvas")?.dataset.soeditorCanvasTargetKind,
    ).toBe("fixture-provider-new");
    expect(surface.getDiagnostics()).toEqual([]);
  });

  it("revalidates after a transient overlay source reentrantly publishes a newer frame", async () => {
    const paintedKinds: Array<string | undefined> = [];
    const canvas = stubCanvas2d({
      onParagraphCompositeTarget(_targetId, targetKind) {
        paintedKinds.push(targetKind);
      },
    });
    cleanups.push(() => canvas.restore());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append($createParagraphNode().append($createTextNode("overlay")));
      },
      { discrete: true },
    );
    const baseProvider = createParagraphProvider();
    const acceptedSources: Array<string | null> = [];
    let configuration = "initial";
    let reenterBeforeTargetMutation = false;
    let surface!: CanvasSurface;
    cleanups.push(
      registerCanvasDocumentComposer(editor, {
        ...baseProvider,
        onAcceptedArtifact(artifact: Readonly<{ source: string }> | null) {
          acceptedSources.push(artifact?.source ?? null);
        },
        createDocumentSpec(nodes, context) {
          baseProvider.createDocumentSpec(nodes, context);

          return configuration;
        },
        compose(
          input: CanvasDocumentComposeInput<string>,
          _previous: unknown,
          context: CanvasDocumentComposeContext,
        ) {
          const { spec: data, flows } = input;
          const plan = baseProvider.compose(
            { spec: null, flows: flows },
            null,
            context,
          ).placement;
          return {
            placement: {
              ...plan,
              targets: plan.targets.map((target) => ({
                ...target,
                kind: `fixture-provider-${data}`,
              })),
            },
            artifact: { source: input.spec },
            diagnostics: Object.freeze([]),
          };
        },
      }),
    );
    const output = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    ).output;
    cleanups.push(
      output.registerTransientRangeOverlaySource({
        id: "fixture/reentrant-candidate-currentness",
        getSnapshot() {
          if (reenterBeforeTargetMutation) {
            reenterBeforeTargetMutation = false;
            configuration = "inner";
            surface.refresh();
          }
          return [];
        },
        subscribe: () => () => {},
      }),
    );
    const container = connectedContainer(320, 100);
    surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 320, height: 100, padding: 0 },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;

    paintedKinds.length = 0;
    configuration = "outer";
    reenterBeforeTargetMutation = true;
    surface.refresh();

    expect(acceptedSources).toEqual(["initial", "inner"]);
    expect(paintedKinds).toContain("fixture-provider-inner");
    expect(paintedKinds).not.toContain("fixture-provider-outer");
    expect(
      container.querySelector("canvas")?.dataset.soeditorCanvasTargetKind,
    ).toBe("fixture-provider-inner");
    expect(surface.getDiagnostics()).toEqual([]);
  });

  it.each(["repaint", "edit", "degradation", "load failure", "paint failure"])(
    "waits for pending capture images and checks the document after %s",
    async (cause) => {
      const canvas = stubCanvas2d();
      cleanups.push(() => canvas.restore());
      const encode = vi
        .spyOn(HTMLCanvasElement.prototype, "toDataURL")
        .mockReturnValue("data:image/png;base64,ready");
      cleanups.push(() => encode.mockRestore());
      const editor = createEditor({
        extensions: [ProviderOnlyNodeExtension, HorizontalRuleExtension],
      });
      cleanups.push(() => editor.dispose());
      const output = getExtensionDependencyFromEditor(
        editor,
        CanvasSurfaceExtension,
      ).output;
      cleanups.push(
        output.registerNodeAdapter(CandidateCurrentnessImageAdapter),
      );
      const base = createProviderOnlyProvider();
      let degraded = false;
      cleanups.push(
        registerCanvasDocumentComposer(editor, {
          ...base,
          compose(...args: Parameters<typeof base.compose>) {
            return {
              ...base.compose(...args),
              diagnostics: [
                {
                  code: "FIXTURE_NOTE",
                  message: "note",
                  outputIntegrity: degraded
                    ? ("degraded" as const)
                    : ("complete" as const),
                },
              ],
            };
          },
        }),
      );
      editor.update(
        () => {
          $getRoot()
            .clear()
            .append(
              $createProviderOnlyNode().append($createHorizontalRuleNode()),
            );
        },
        { discrete: true },
      );
      let finish!: () => void;
      const waiting = new Promise<void>((resolve) => {
        finish = resolve;
      });
      const source = document.createElement("canvas");
      if (cause === "paint failure") {
        const draw = vi
          .spyOn(canvas.recorder.context, "drawImage")
          .mockImplementation((image) => {
            if (image === source) throw new Error("decode failed");
          });
        cleanups.push(() => draw.mockRestore());
      }
      const imageLoader = vi.fn(async () => {
        await waiting;
        if (cause === "load failure") throw new Error("unavailable");
        return {
          source,
          naturalWidth: 16,
          naturalHeight: 16,
        };
      });
      const options = createDeterministicCanvasAttachOptions({
        attach: { imageLoader, width: 320, height: 100 },
      });
      cleanups.push(() => options.graphicsProvider.dispose());
      const surface = attachCanvasSurface(editor, {
        mode: "canvas",
        container: connectedContainer(320, 100),
        options,
      });
      cleanups.push(() => surface.dispose());
      await surface.ready;
      const capture = surface.captureTargets();
      expect(encode).not.toHaveBeenCalled();
      if (cause === "edit") {
        editor.update(
          () => {
            const root = $getRoot().getFirstChildOrThrow();
            if (!(root instanceof ProviderOnlyNode))
              throw new Error("Missing fixture root");
            root.append(
              $createParagraphNode().append($createTextNode("Changed")),
            );
          },
          { discrete: true },
        );
      } else if (cause === "repaint" || cause === "degradation") {
        degraded = cause === "degradation";
        surface.refresh();
      }
      finish();
      if (cause !== "repaint") {
        await expect(capture).rejects.toThrow(
          cause === "edit"
            ? /stale/
            : cause === "degradation"
              ? /output integrity/i
              : /image/i,
        );
        expect(encode).not.toHaveBeenCalled();
      } else {
        await expect(capture).resolves.toMatchObject([
          {
            targetId: "fixture:provider-only-target",
            dataUrl: "data:image/png;base64,ready",
          },
        ]);
        expect(encode).toHaveBeenCalledTimes(1);
      }
      expect(imageLoader).toHaveBeenCalledTimes(1);
    },
  );

  it("rolls back a candidate when image publication advances during target paint", async () => {
    synchronousImagePublication.enabled = true;
    const canvas = stubCanvas2d();
    cleanups.push(() => canvas.restore());
    const editor = createEditor({
      extensions: [ProviderOnlyNodeExtension, HorizontalRuleExtension],
    });
    cleanups.push(() => editor.dispose());
    const output = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    ).output;
    cleanups.push(output.registerNodeAdapter(CandidateCurrentnessImageAdapter));
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append(
            $createProviderOnlyNode().append($createHorizontalRuleNode()),
          );
      },
      { discrete: true },
    );
    const onAcceptedArtifact = vi.fn();
    cleanups.push(
      registerCanvasDocumentComposer(editor, {
        ...createProviderOnlyProvider(),
        onAcceptedArtifact,
      }),
    );
    const container = connectedContainer(320, 100);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 320, height: 100, padding: 0 },
    });
    cleanups.push(() => surface.dispose());

    await surface.ready;
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => resolve()),
    );

    expect(synchronousImagePublication.published).toBe(true);
    expect(onAcceptedArtifact).toHaveBeenCalledTimes(1);
    expect(surface.getCapabilities().editing).toBe("editable");
    expect(surface.getDiagnostics()).toEqual([]);
  });

  it("attempts a throwing stale-candidate rollback only once before terminal teardown", async () => {
    const canvas = stubCanvas2d();
    cleanups.push(() => canvas.restore());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append($createParagraphNode().append($createTextNode("rollback")));
      },
      { discrete: true },
    );
    const baseProvider = createParagraphProvider();
    const candidateWrapperDispose = vi.fn(() => {
      throw new Error("stale candidate wrapper cleanup failed");
    });
    let makeCandidateStale = false;
    let surface!: CanvasSurface;
    const unregister = registerCanvasDocumentComposer(editor, {
      ...baseProvider,
      createDocumentSpec(nodes, context) {
        const flow = context.requestFlow({
          id: "fixture:flow",
          storyId: "fixture:story",
          root: $getRoot(),
          inlineSize: 320,
        });
        if (makeCandidateStale) {
          makeCandidateStale = false;
          const paragraph =
            flow === undefined
              ? undefined
              : getCanvasFlowLayout(flow).blocks[0]?.paragraph;
          if (paragraph === undefined) {
            throw new Error("expected paragraph wrapper fixture");
          }
          Object.defineProperty(paragraph, "dispose", {
            configurable: true,
            value: candidateWrapperDispose,
          });
          // Change candidate authority without synchronously invalidating the
          // flow candidate. The explicit stale path must consume rollback once
          // even though its first cleanup attempt throws.
          surface.setZoom(1.25);
        }
        return null;
      },
    });
    cleanups.push(unregister);
    const container = connectedContainer(320, 100);
    surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 320, height: 100, padding: 0 },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;

    makeCandidateStale = true;
    surface.refresh();

    await surface.closed;
    // Rollback consumes the candidate before cleanup. Terminal teardown must
    // not release the same wrapper again, even when its cleanup throws.
    expect(candidateWrapperDispose).toHaveBeenCalledTimes(1);
    expect(surface.getDiagnostics()).toEqual([
      expect.objectContaining({
        code: "SURFACE_FAILED",
        diagnosticCode: "SURFACE_RENDER_FAILED",
        stage: "layout",
      }),
    ]);
    expect(container.childNodes).toHaveLength(0);
  });

  it("does not let a stale outer failure revoke a reentrantly accepted frame", async () => {
    const canvas = stubCanvas2d();
    cleanups.push(() => canvas.restore());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append($createParagraphNode().append($createTextNode("initial")));
      },
      { discrete: true },
    );
    const baseProvider = createParagraphProvider();
    let configuration = "initial";
    let reenterAndFailOuter = false;
    let surface!: CanvasSurface;
    const unregister = registerCanvasDocumentComposer(editor, {
      ...baseProvider,
      createDocumentSpec(nodes, context) {
        baseProvider.createDocumentSpec(nodes, context);
        const capturedConfiguration = configuration;
        if (reenterAndFailOuter) {
          reenterAndFailOuter = false;
          configuration = "inner";
          surface.refresh();
          throw new Error("stale outer provider failed");
        }

        return capturedConfiguration;
      },
      compose(
        input: CanvasDocumentComposeInput<string>,
        _previous: unknown,
        context: CanvasDocumentComposeContext,
      ) {
        const { spec: data, flows } = input;
        const plan = baseProvider.compose(
          { spec: null, flows: flows },
          null,
          context,
        ).placement;
        return {
          placement: {
            ...plan,
            targets: plan.targets.map((target) => ({
              ...target,
              kind: `fixture-provider-${data}`,
            })),
          },
          artifact: { source: input.spec },
          diagnostics: Object.freeze([]),
        };
      },
    });
    cleanups.push(unregister);
    const container = connectedContainer(320, 100);
    surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 320, height: 100, padding: 0 },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;

    configuration = "outer";
    reenterAndFailOuter = true;
    surface.refresh();

    expect(
      container.querySelector("canvas")?.dataset.soeditorCanvasTargetKind,
    ).toBe("fixture-provider-inner");
    expect(surface.getCapabilities().editing).toBe("editable");
    expect(surface.getDiagnostics()).toEqual([]);
  });

  it("preserves an inner frame accepted by a reentrant artifact hook when the outer hook throws", async () => {
    const canvas = stubCanvas2d();
    cleanups.push(() => canvas.restore());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append($createParagraphNode().append($createTextNode("artifact")));
      },
      { discrete: true },
    );
    const baseProvider = createParagraphProvider();
    const acceptedSources: Array<string | null> = [];
    let configuration = "initial";
    let surface!: CanvasSurface;
    const unregister = registerCanvasDocumentComposer(editor, {
      ...baseProvider,
      onAcceptedArtifact(artifact: Readonly<{ source: string }> | null) {
        acceptedSources.push(artifact?.source ?? null);
        if (artifact?.source === "outer") {
          configuration = "inner";
          surface.refresh();
          throw new Error("superseded outer accepted hook failed");
        }
      },
      createDocumentSpec(nodes, context) {
        baseProvider.createDocumentSpec(nodes, context);

        return configuration;
      },
      compose(
        input: CanvasDocumentComposeInput<string>,
        _previous: unknown,
        context: CanvasDocumentComposeContext,
      ) {
        const { spec: data, flows } = input;
        const plan = baseProvider.compose(
          { spec: null, flows: flows },
          null,
          context,
        ).placement;
        return {
          placement: {
            ...plan,
            targets: plan.targets.map((target) => ({
              ...target,
              kind: `fixture-provider-${data}`,
            })),
          },
          artifact: { source: input.spec },
          diagnostics: Object.freeze([]),
        };
      },
    });
    cleanups.push(unregister);
    const container = connectedContainer(320, 100);
    surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 320, height: 100, padding: 0 },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;

    configuration = "outer";
    surface.refresh();

    expect(acceptedSources).toEqual(["initial", "outer", "inner"]);
    expect(
      container.querySelector("canvas")?.dataset.soeditorCanvasTargetKind,
    ).toBe("fixture-provider-inner");
    expect(surface.getCapabilities().editing).toBe("editable");
    expect(surface.getDiagnostics()).toEqual([]);
  });

  it("keeps the sealed provider snapshot for the Surface lifetime", async () => {
    const canvas = stubCanvas2d();
    cleanups.push(() => canvas.restore());
    const editor = createEditor({ extensions: [ProviderOnlyNodeExtension] });
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append(
            $createProviderOnlyNode().append(
              $createParagraphNode().append($createTextNode("provider-only")),
            ),
          );
      },
      { discrete: true },
    );
    const unregister = registerCanvasDocumentComposer(
      editor,
      createProviderOnlyProvider(),
    );
    cleanups.push(unregister);
    const container = connectedContainer(320, 100);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 320, height: 100, padding: 0 },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    expect(
      container.querySelector("canvas")?.dataset.soeditorCanvasTargetKind,
    ).toBe("fixture-provider-only");

    unregister();
    expect(surface.getCapabilities().editing).toBe("editable");
    expect(surface.getDiagnostics()).toEqual([]);
    expect(
      container.querySelector("canvas")?.dataset.soeditorCanvasTargetKind,
    ).toBe("fixture-provider-only");
    expect(() =>
      registerCanvasDocumentComposer(editor, createProviderOnlyProvider()),
    ).toThrow(/first Canvas surface attachment/i);
  });

  it("returns safely to continuous flow when the sealed provider no longer matches", async () => {
    const canvas = stubCanvas2d();
    cleanups.push(() => canvas.restore());
    const editor = createEditor({ extensions: [ProviderOnlyNodeExtension] });
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append(
            $createProviderOnlyNode().append(
              $createParagraphNode().append($createTextNode("provider-only")),
            ),
          );
      },
      { discrete: true },
    );
    const unregister = registerCanvasDocumentComposer(
      editor,
      createProviderOnlyProvider(),
    );
    cleanups.push(unregister);
    const container = connectedContainer(320, 100);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 320, height: 100, padding: 0 },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;

    editor.update(
      () => {
        $getRoot()
          .clear()
          .append($createParagraphNode().append($createTextNode("continuous")));
      },
      { discrete: true },
    );
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => resolve()),
    );
    expect(surface.getDiagnostics()).toEqual([]);
    expect(
      container.querySelector("canvas")?.dataset.soeditorCanvasTargetKind,
    ).toBe("continuous");

    unregister();
    expect(surface.getCapabilities().editing).toBe("editable");
    expect(surface.getDiagnostics()).toEqual([]);
    expect(container.childNodes).toHaveLength(1);
  });

  it("reports and restores the scroll-host offset through the surface API", async () => {
    const canvas = stubCanvas2d();
    cleanups.push(() => canvas.restore());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const text = $createTextNode("scroll");
        $getRoot().clear().append($createParagraphNode().append(text));
        text.selectStart();
      },
      { discrete: true },
    );
    const container = connectedContainer(320, 100);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 320, height: 100, padding: 0 },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;

    expect(surface.getScrollOffset()).toEqual({ x: 0, y: 0 });
    surface.setScrollOffset({ x: 12, y: 40 });
    const host = container.firstElementChild as HTMLDivElement;
    expect(host.scrollLeft).toBe(12);
    expect(host.scrollTop).toBe(40);
    expect(surface.getScrollOffset()).toEqual({ x: 12, y: 40 });
    surface.setScrollOffset({ x: 0, y: 0 });
    expect(host.scrollTop).toBe(0);
    expect(() => surface.setScrollOffset({ x: Number.NaN, y: 0 })).toThrow(
      TypeError,
    );
    expect(() =>
      surface.setScrollOffset({ x: 0, y: Number.POSITIVE_INFINITY }),
    ).toThrow(TypeError);
  });

  it("maps the host background below a short target to the document end", async () => {
    const canvas = stubCanvas2d();
    cleanups.push(() => canvas.restore());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const text = $createTextNode("short");
        $getRoot().clear().append($createParagraphNode().append(text));
        text.selectStart();
      },
      { discrete: true },
    );
    const container = connectedContainer(320, 100);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: {
        width: 320,
        height: 100,
        padding: 0,
        textStyle: { heightMultiplier: 20 / 16 },
      },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const host = container.firstElementChild as HTMLDivElement;
    const target = host.querySelector("canvas")!;
    expect(Number.parseFloat(target.style.height)).toBeLessThan(100);
    expect(host.style.background).toBe("#ffffff");

    host.dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        clientX: 20,
        clientY: 90,
        pointerId: 7,
      }),
    );

    editor.getEditorState().read(() => {
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if ($isRangeSelection(selection)) {
        expect(selection.focus.offset).toBe(5);
      }
    });
  });

  it("repaints every mounted continuous target moved by IME draft geometry", async () => {
    const paintedTargetIds: Array<string | undefined> = [];
    const canvas = stubCanvas2d({
      onParagraphCompositeTarget(_targetId, _targetKind, targetId) {
        paintedTargetIds.push(targetId);
      },
    });
    cleanups.push(() => canvas.restore());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const root = $getRoot();
        const start = $createTextNode("start");
        root
          .clear()
          .append(
            $createParagraphNode().append(start),
            $createParagraphNode().append(
              $createTextNode("body ".repeat(2_000)),
            ),
          );
        start.selectEnd();
      },
      { discrete: true },
    );
    const container = connectedContainer(320, 300);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: {
        width: 320,
        height: 300,
        padding: 0,
        textStyle: { heightMultiplier: 20 / 16 },
      },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    expect(container.querySelectorAll("canvas").length).toBeGreaterThanOrEqual(
      2,
    );
    const targetGeometry = (): Map<string, string> =>
      new Map(
        [...container.querySelectorAll<HTMLCanvasElement>("canvas")].map(
          (target) => [
            target.dataset.soeditorCanvasRaster!,
            `${target.style.left}|${target.style.top}|${target.style.width}|${target.style.height}`,
          ],
        ),
      );
    const stableLaterTargetIds = (
      previous: ReadonlyMap<string, string>,
    ): readonly string[] =>
      [...container.querySelectorAll<HTMLCanvasElement>("canvas")]
        .filter(
          (target) =>
            Number.parseFloat(target.style.top) > 0 &&
            previous.get(target.dataset.soeditorCanvasRaster!) ===
              `${target.style.left}|${target.style.top}|${target.style.width}|${target.style.height}`,
        )
        .map((target) => target.dataset.soeditorCanvasRaster!);
    const initialTargetGeometry = targetGeometry();
    const ime = container.querySelector("textarea")!;
    const compositionEvent = (
      type: "compositionstart" | "compositionupdate" | "compositionend",
      data: string,
    ): CompositionEvent => {
      const event = new CompositionEvent(type);
      Object.defineProperty(event, "data", { value: data });
      return event;
    };

    canvas.recorder.reset();
    paintedTargetIds.length = 0;
    ime.dispatchEvent(compositionEvent("compositionstart", ""));
    ime.dispatchEvent(
      compositionEvent("compositionupdate", "draft".repeat(30)),
    );
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => resolve()),
    );
    const stableAfterDraft = stableLaterTargetIds(initialTargetGeometry);
    expect(stableAfterDraft.length).toBeGreaterThan(0);
    expect(
      stableAfterDraft.some((targetId) => paintedTargetIds.includes(targetId)),
    ).toBe(true);
    expect(
      editor.getEditorState().read(() => $getRoot().getTextContent()),
    ).not.toContain("draft");

    const draftTargetGeometry = targetGeometry();
    canvas.recorder.reset();
    paintedTargetIds.length = 0;
    ime.dispatchEvent(compositionEvent("compositionend", ""));
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => resolve()),
    );
    const stableAfterCancel = stableLaterTargetIds(draftTargetGeometry);
    expect(stableAfterCancel.length).toBeGreaterThan(0);
    expect(
      stableAfterCancel.some((targetId) => paintedTargetIds.includes(targetId)),
    ).toBe(true);
  });

  it("anchors native text input to a replacement composition draft line box", async () => {
    const canvas = stubCanvas2d();
    cleanups.push(() => canvas.restore());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const text = $createTextNode("abcdef");
        $getRoot().clear().append($createParagraphNode().append(text));
        text.select(1, 4);
      },
      { discrete: true },
    );
    const container = connectedContainer(96, 120);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: {
        width: 96,
        height: 120,
        padding: 0,
        textStyle: { heightMultiplier: 20 / 16 },
      },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    surface.focus();

    const textarea = container.querySelector("textarea")!;
    expect(textarea.dataset.soeditorTextInputGeometry).toBe("accepted");
    expect(textarea.style.height).toBe("20px");
    expect(textarea.style.left).toBe("8px");
    expect(
      container.querySelector<HTMLElement>("[data-soeditor-caret-overlay]")!
        .style.display,
    ).toBe("none");
    const compositionEvent = (
      type: "compositionstart" | "compositionupdate" | "compositionend",
      data: string,
    ): CompositionEvent => {
      const event = new CompositionEvent(type);
      Object.defineProperty(event, "data", { value: data });
      return event;
    };

    textarea.dispatchEvent(compositionEvent("compositionstart", ""));
    textarea.dispatchEvent(
      compositionEvent("compositionupdate", "draft".repeat(30)),
    );
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => resolve()),
    );

    expect(Number.parseFloat(textarea.style.top)).toBeGreaterThan(0);
    expect(Number.parseFloat(textarea.style.height)).toBeCloseTo(20);
    expect(textarea.style.lineHeight).toBe(textarea.style.height);
    expect(textarea.dataset.soeditorTextInputGeometry).toBe("accepted");
    expect(
      container.querySelector<HTMLElement>("[data-soeditor-caret-overlay]")!
        .style.display,
    ).toBe("none");
    editor.getEditorState().read(() => {
      expect($getRoot().getTextContent()).toBe("abcdef");
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if ($isRangeSelection(selection)) {
        expect(selection.isCollapsed()).toBe(false);
        expect(selection.anchor.offset).toBe(1);
        expect(selection.focus.offset).toBe(4);
      }
    });

    textarea.dispatchEvent(compositionEvent("compositionend", ""));
  });

  it("uses one accepted draft anchor for the visible caret and native text input", async () => {
    const canvas = stubCanvas2d();
    cleanups.push(() => canvas.restore());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const text = $createTextNode("abcdef");
        $getRoot().clear().append($createParagraphNode().append(text));
        text.select(3, 3);
      },
      { discrete: true },
    );
    const container = connectedContainer(96, 120);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: {
        width: 96,
        height: 120,
        padding: 0,
        textStyle: { heightMultiplier: 20 / 16 },
      },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    surface.focus();

    const textarea = container.querySelector("textarea")!;
    const caretOverlay = container.querySelector<HTMLElement>(
      "[data-soeditor-caret-overlay]",
    )!;
    const compositionEvent = (
      type: "compositionstart" | "compositionupdate" | "compositionend",
      data: string,
    ): CompositionEvent => {
      const event = new CompositionEvent(type);
      Object.defineProperty(event, "data", { value: data });
      return event;
    };

    textarea.dispatchEvent(compositionEvent("compositionstart", ""));
    textarea.dispatchEvent(
      compositionEvent("compositionupdate", "draft".repeat(30)),
    );

    // Native text services query the textarea before the browser gets another
    // animation frame. Both DOM consumers must already reflect the accepted
    // draft when the composition event returns.
    expect(textarea.dataset.soeditorTextInputGeometry).toBe("accepted");
    expect(caretOverlay.style.display).toBe("block");
    expect(caretOverlay.style.left).toBe(textarea.style.left);
    expect(caretOverlay.style.top).toBe(textarea.style.top);
    expect(caretOverlay.style.width).toBe(textarea.style.width);
    expect(caretOverlay.style.height).toBe(textarea.style.height);
    editor.getEditorState().read(() => {
      expect($getRoot().getTextContent()).toBe("abcdef");
      const selection = $getSelection();
      expect($isRangeSelection(selection)).toBe(true);
      if ($isRangeSelection(selection)) {
        expect(selection.isCollapsed()).toBe(true);
        expect(selection.focus.offset).toBe(3);
      }
    });
    const immediateGeometry = Object.freeze({
      left: textarea.style.left,
      top: textarea.style.top,
      width: textarea.style.width,
      height: textarea.style.height,
    });

    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => resolve()),
    );
    expect(textarea.style.left).toBe(immediateGeometry.left);
    expect(textarea.style.top).toBe(immediateGeometry.top);
    expect(textarea.style.width).toBe(immediateGeometry.width);
    expect(textarea.style.height).toBe(immediateGeometry.height);

    textarea.dispatchEvent(compositionEvent("compositionend", ""));
  });

  it.each([false, true])(
    "settles native input authority after a stale composition candidate (newer accepted: %s)",
    async (publishNewerFrame) => {
      const canvas = stubCanvas2d();
      cleanups.push(() => canvas.restore());
      const editor = createEditor();
      cleanups.push(() => editor.dispose());
      editor.update(
        () => {
          const text = $createTextNode("abcdef");
          $getRoot().clear().append($createParagraphNode().append(text));
          text.select(3, 3);
        },
        { discrete: true },
      );
      const baseProvider = createDeterministicCanvasGraphicsProvider();
      cleanups.push(() => baseProvider.dispose());
      let invalidateDraft = false;
      let surface!: CanvasSurface;
      const graphicsProvider: typeof baseProvider = {
        get fontRevision() {
          return baseProvider.fontRevision;
        },
        get disposed() {
          return baseProvider.disposed;
        },
        createParagraph(input) {
          const paragraph = baseProvider.createParagraph(input);
          if (invalidateDraft) {
            invalidateDraft = false;
            surface.setZoom(2);
            if (publishNewerFrame) {
              surface.refresh();
            }
          }
          return paragraph;
        },
        createRasterSurface(canvas, width, height) {
          return baseProvider.createRasterSurface(canvas, width, height);
        },
        dispose() {
          baseProvider.dispose();
        },
        [Symbol.dispose]() {
          baseProvider.dispose();
        },
      };
      const container = connectedContainer(96, 120);
      surface = attachTestSurface(editor, {
        mode: "canvas",
        container,
        options: {
          width: 96,
          height: 120,
          padding: 0,
          textStyle: { heightMultiplier: 20 / 16 },
          graphicsProvider,
        },
      });
      cleanups.push(() => surface.dispose());
      await surface.ready;
      surface.focus();
      const textarea = container.querySelector("textarea")!;
      const caret = container.querySelector<HTMLElement>(
        "[data-soeditor-caret-overlay]",
      )!;
      textarea.dispatchEvent(new CompositionEvent("compositionstart"));
      const previousHeight = Number.parseFloat(textarea.style.height);
      invalidateDraft = true;
      const updateEvent = new CompositionEvent("compositionupdate");
      Object.defineProperty(updateEvent, "data", {
        value: "draft".repeat(30),
      });
      textarea.dispatchEvent(updateEvent);

      // A rejected synchronous render may schedule a later retry, but native
      // text services must never observe its preceding stale geometry. A newer
      // accepted frame published reentrantly must retain its input authority.
      expect(invalidateDraft).toBe(false);
      if (publishNewerFrame) {
        expect(textarea.dataset.soeditorTextInputGeometry).toBe("accepted");
        expect(Number.parseFloat(textarea.style.height)).toBe(
          previousHeight * 2,
        );
        expect(caret.style.display).toBe("block");
        expect(caret.style.top).toBe(textarea.style.top);
        expect(caret.style.left).toBe(textarea.style.left);
      } else {
        expect(textarea.dataset.soeditorTextInputGeometry).toBeUndefined();
        expect(textarea.style.top).toBe("0px");
        expect(textarea.style.height).toBe("1px");
        expect(caret.style.display).toBe("none");

        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => resolve()),
        );
        expect(textarea.dataset.soeditorTextInputGeometry).toBe("accepted");
        expect(Number.parseFloat(textarea.style.height)).toBe(
          previousHeight * 2,
        );
        expect(caret.style.display).toBe("block");
        expect(caret.style.top).toBe(textarea.style.top);
      }
      expect(surface.getDiagnostics()).toEqual([]);
    },
  );

  it("repaints at a new device-pixel ratio without requiring a container resize", async () => {
    let dpr = 1;
    const resolutionQueries: EventTarget[] = [];
    const originalDpr = Object.getOwnPropertyDescriptor(
      window,
      "devicePixelRatio",
    );
    const originalMatchMedia = Object.getOwnPropertyDescriptor(
      window,
      "matchMedia",
    );
    Object.defineProperty(window, "devicePixelRatio", {
      configurable: true,
      get: () => dpr,
    });
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: () => {
        const query = new EventTarget();
        resolutionQueries.push(query);
        return query;
      },
    });
    cleanups.push(() => {
      if (originalDpr === undefined) {
        delete (window as { devicePixelRatio?: number }).devicePixelRatio;
      } else {
        Object.defineProperty(window, "devicePixelRatio", originalDpr);
      }
      if (originalMatchMedia === undefined) {
        delete (window as { matchMedia?: Window["matchMedia"] }).matchMedia;
      } else {
        Object.defineProperty(window, "matchMedia", originalMatchMedia);
      }
    });
    const paintedTargetIds: Array<string | undefined> = [];
    const canvas = stubCanvas2d({
      onParagraphCompositeTarget(targetId) {
        paintedTargetIds.push(targetId);
      },
    });
    cleanups.push(() => canvas.restore());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append(
            $createParagraphNode().append($createTextNode("DPR ".repeat(500))),
          );
      },
      { discrete: true },
    );
    const container = connectedContainer(320, 300);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: {
        width: 320,
        height: 300,
        padding: 0,
        textStyle: { heightMultiplier: 20 / 16 },
      },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const initialBackings = new Map(
      [...container.querySelectorAll("canvas")].map((target) => [
        target.dataset.soeditorCanvasRaster!,
        { width: target.width, height: target.height },
      ]),
    );
    expect(initialBackings.size).toBeGreaterThan(1);

    canvas.recorder.reset();
    paintedTargetIds.length = 0;
    const removeInitialResolutionListener = vi.spyOn(
      resolutionQueries[0]!,
      "removeEventListener",
    );
    dpr = 2;
    resolutionQueries[0]!.dispatchEvent(new Event("change"));
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => resolve()),
    );

    expect(resolutionQueries).toHaveLength(2);
    expect(removeInitialResolutionListener).toHaveBeenCalledWith(
      "change",
      expect.any(Function),
    );
    for (const target of container.querySelectorAll("canvas")) {
      const initial = initialBackings.get(
        target.dataset.soeditorCanvasRaster!,
      )!;
      expect(target.width).toBe(initial.width * 2);
      expect(target.height).toBe(initial.height * 2);
      expect(paintedTargetIds).toContain(target.dataset.soeditorCanvasTarget);
    }
    expect(surface.getCapabilities().editing).toBe("editable");

    const removeActiveResolutionListener = vi.spyOn(
      resolutionQueries[1]!,
      "removeEventListener",
    );
    surface.dispose();
    expect(removeActiveResolutionListener).toHaveBeenCalledWith(
      "change",
      expect.any(Function),
    );
  });

  it("ignores document font events for an immutable graphics provider", async () => {
    const originalFonts = Object.getOwnPropertyDescriptor(document, "fonts");
    const fonts = new EventTarget();
    const addFontListener = vi.spyOn(fonts, "addEventListener");
    const removeFontListener = vi.spyOn(fonts, "removeEventListener");
    Object.defineProperty(document, "fonts", {
      configurable: true,
      value: fonts,
    });
    cleanups.push(() => {
      if (originalFonts === undefined) {
        delete (document as { fonts?: FontFaceSet }).fonts;
      } else {
        Object.defineProperty(document, "fonts", originalFonts);
      }
    });
    let glyphWidth = 4;
    let measurementCount = 0;
    const graphicsProvider = createDeterministicCanvasGraphicsProvider({
      measureText(text): number {
        measurementCount += 1;
        return text.length * glyphWidth;
      },
    });
    cleanups.push(() => graphicsProvider.dispose());
    const canvas = stubCanvas2d();
    cleanups.push(() => canvas.restore());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append(
            $createParagraphNode().append(
              $createTextNode("font-sensitive ".repeat(40)),
            ),
          );
      },
      { discrete: true },
    );
    const container = connectedContainer(320, 100);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: {
        width: 320,
        height: 100,
        padding: 0,
        textStyle: { heightMultiplier: 20 / 16 },
        graphicsProvider,
      },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const extent = container.querySelector<HTMLElement>(
      "[data-soeditor-canvas-extent]",
    )!;
    const initialHeight = Number.parseFloat(extent.style.height);

    canvas.recorder.reset();
    measurementCount = 0;
    glyphWidth = 16;
    fonts.dispatchEvent(new Event("loadingdone"));
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => resolve()),
    );

    expect(Number.parseFloat(extent.style.height)).toBe(initialHeight);
    expect(measurementCount).toBe(0);
    expect(canvas.recorder.records).toEqual([]);
    expect(surface.getCapabilities().editing).toBe("editable");

    canvas.recorder.reset();
    measurementCount = 0;
    fonts.dispatchEvent(new Event("loadingdone"));
    surface.dispose();
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => resolve()),
    );
    expect(canvas.recorder.records).toEqual([]);
    expect(measurementCount).toBe(0);
    expect(addFontListener).not.toHaveBeenCalled();
    expect(removeFontListener).not.toHaveBeenCalled();
  });

  it.each([100_000, 100_000_000])(
    "tiles provider targets but rejects pathological grids, width %s",
    async (width) => {
      const canvas = stubCanvas2d();
      cleanups.push(() => canvas.restore());
      const onAcceptedArtifact = vi.fn();
      const editor = createEditor();
      cleanups.push(() => editor.dispose());
      editor.update(
        () => {
          $getRoot()
            .clear()
            .append($createParagraphNode().append($createTextNode("provider")));
        },
        { discrete: true },
      );
      const baseProvider = createParagraphProvider();
      const unregister = registerCanvasDocumentComposer(editor, {
        ...baseProvider,
        onAcceptedArtifact,
        compose(
          input: CanvasDocumentComposeInput<null>,
          _previous: unknown,
          context: CanvasDocumentComposeContext,
        ) {
          const { spec: data, flows } = input;
          const plan = baseProvider.compose(
            { spec: data, flows: flows },
            null,
            context,
          ).placement;
          const target = plan.targets[0]!;
          return {
            placement: {
              width,
              height: plan.height,
              targets: [
                {
                  ...target,
                  kind: "continuous",
                  rect: { ...target.rect, width },
                },
              ],
            },
            artifact: { source: input.spec },
            diagnostics: Object.freeze([]),
          };
        },
      });
      cleanups.push(unregister);
      const container = connectedContainer(320, 100);
      const surface = attachTestSurface(editor, {
        mode: "canvas",
        container,
        options: { width: 320, height: 100, padding: 0 },
      });
      cleanups.push(() => surface.dispose());

      if (width === 100_000) {
        await surface.ready;
        expect(surface.getDiagnostics()).toEqual([]);
        expect(onAcceptedArtifact).toHaveBeenCalledOnce();
        const canvas = container.querySelector("canvas")!;
        expect(canvas.width).toBeLessThanOrEqual(2048);
        expect(canvas.dataset.soeditorCanvasRaster).not.toBe(
          canvas.dataset.soeditorCanvasTarget,
        );
        await expect(surface.captureTargets()).rejects.toThrow(/raster budget/);
        return;
      }
      await expect(surface.ready).rejects.toMatchObject({
        message: "Canvas raster budget was exceeded",
        diagnosticCode: "CANVAS_RASTER_BUDGET_EXCEEDED",
        stage: "resource",
        capability: "canvas-raster-budget",
      });
      expect(container.childNodes).toHaveLength(0);
      expect(surface.getDiagnostics()).toEqual([
        expect.objectContaining({
          code: "SURFACE_FAILED",
          diagnosticCode: "CANVAS_RASTER_BUDGET_EXCEEDED",
          stage: "resource",
        }),
      ]);
      expect(onAcceptedArtifact).not.toHaveBeenCalled();
    },
  );

  it("does not publish a composer artifact when Core flow acceptance fails", async () => {
    const canvas = stubCanvas2d();
    cleanups.push(() => canvas.restore());
    const baseGraphicsProvider = createDeterministicCanvasGraphicsProvider();
    cleanups.push(() => baseGraphicsProvider.dispose());
    let rejectNextParagraphDispose = false;
    const graphicsProvider: typeof baseGraphicsProvider = {
      get fontRevision() {
        return baseGraphicsProvider.fontRevision;
      },
      get disposed() {
        return baseGraphicsProvider.disposed;
      },
      createParagraph(input) {
        const paragraph = baseGraphicsProvider.createParagraph(input);
        return new Proxy({} as typeof paragraph, {
          get(_target, property) {
            if (property === "dispose") {
              return () => {
                if (rejectNextParagraphDispose) {
                  rejectNextParagraphDispose = false;
                  throw new Error("injected Core flow accept failure");
                }
                paragraph.dispose();
              };
            }
            const value = Reflect.get(paragraph, property, paragraph);
            return typeof value === "function" ? value.bind(paragraph) : value;
          },
        });
      },
      createRasterSurface(canvas, width, height) {
        return baseGraphicsProvider.createRasterSurface(canvas, width, height);
      },
      dispose() {
        baseGraphicsProvider.dispose();
      },
      [Symbol.dispose]() {
        baseGraphicsProvider.dispose();
      },
    };
    const onAcceptedArtifact = vi.fn();
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append($createParagraphNode().append($createTextNode("first")));
      },
      { discrete: true },
    );
    const unregister = registerCanvasDocumentComposer(editor, {
      ...createParagraphProvider(),
      onAcceptedArtifact,
    });
    cleanups.push(unregister);
    const container = connectedContainer(320, 100);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: {
        width: 320,
        height: 100,
        padding: 0,
        graphicsProvider,
      },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    expect(onAcceptedArtifact).toHaveBeenCalledTimes(1);

    onAcceptedArtifact.mockClear();
    rejectNextParagraphDispose = true;
    editor.update(
      () => {
        const text = $getRoot().getFirstDescendant();
        if (!$isTextNode(text)) {
          throw new Error("expected TextNode fixture");
        }
        text.setTextContent("second");
      },
      { discrete: true },
    );

    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => resolve()),
    );
    expect(surface.getDiagnostics()).toEqual([
      expect.objectContaining({
        code: "SURFACE_FAILED",
        message: "Canvas surface frame derivation failed",
        diagnosticCode: "SURFACE_RENDER_FAILED",
        stage: "layout",
        capability: "canvas-frame",
      }),
    ]);
    // Terminal teardown clears the previously accepted product state, but the
    // rejected candidate itself was never published.
    expect(onAcceptedArtifact).toHaveBeenCalledExactlyOnceWith(null);
    expect(container.childNodes).toHaveLength(0);
  });

  it("reaches terminal failure when candidate rollback cleanup also fails", async () => {
    const canvas = stubCanvas2d();
    cleanups.push(() => canvas.restore());
    const baseGraphicsProvider = createDeterministicCanvasGraphicsProvider();
    cleanups.push(() => baseGraphicsProvider.dispose());
    const graphicsProvider: typeof baseGraphicsProvider = {
      get fontRevision() {
        return baseGraphicsProvider.fontRevision;
      },
      get disposed() {
        return baseGraphicsProvider.disposed;
      },
      createParagraph(input) {
        const paragraph = baseGraphicsProvider.createParagraph(input);
        if (!input.text.includes("second")) {
          return paragraph;
        }
        return new Proxy({} as typeof paragraph, {
          get(_target, property) {
            if (property === "dispose") {
              return () => {
                throw new Error("candidate paragraph cleanup failed");
              };
            }
            const value = Reflect.get(paragraph, property, paragraph);
            return typeof value === "function" ? value.bind(paragraph) : value;
          },
        });
      },
      createRasterSurface(canvas, width, height) {
        return baseGraphicsProvider.createRasterSurface(canvas, width, height);
      },
      dispose() {
        baseGraphicsProvider.dispose();
      },
      [Symbol.dispose]() {
        baseGraphicsProvider.dispose();
      },
    };
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append($createParagraphNode().append($createTextNode("first")));
      },
      { discrete: true },
    );
    const baseProvider = createParagraphProvider();
    let rejectCandidateArrangement = false;
    const unregister = registerCanvasDocumentComposer(editor, {
      ...baseProvider,
      compose(
        input: CanvasDocumentComposeInput<null>,
        _previous: unknown,
        context: CanvasDocumentComposeContext,
      ) {
        const { spec: data, flows } = input;
        if (rejectCandidateArrangement) {
          throw new Error("candidate arrangement failed");
        }
        return {
          placement: baseProvider.compose(
            { spec: data, flows: flows },
            null,
            context,
          ).placement,
          artifact: { source: input.spec },
          diagnostics: Object.freeze([]),
        };
      },
    });
    cleanups.push(unregister);
    const container = connectedContainer(320, 100);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: {
        width: 320,
        height: 100,
        padding: 0,
        graphicsProvider,
      },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;

    rejectCandidateArrangement = true;
    editor.update(
      () => {
        const text = $getRoot().getFirstDescendant();
        if (!$isTextNode(text)) {
          throw new Error("expected TextNode fixture");
        }
        text.setTextContent("second");
      },
      { discrete: true },
    );

    expect(() => surface.getDiagnostics()).not.toThrow();
    await surface.closed;
    expect(surface.getDiagnostics()).toEqual([
      expect.objectContaining({
        code: "SURFACE_FAILED",
        diagnosticCode: "SURFACE_RENDER_FAILED",
        stage: "layout",
      }),
    ]);
    expect(container.childNodes).toHaveLength(0);
  });

  it("lazily tiles an indivisible oversized line without changing semantic target identity", async () => {
    const paintedTargetIds: Array<string | undefined> = [];
    const canvas = stubCanvas2d({
      onParagraphCompositeTarget(targetId) {
        paintedTargetIds.push(targetId);
      },
    });
    cleanups.push(() => canvas.restore());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        const text = $createTextNode("t");
        text.setStyle("font-size: 100000px");
        $getRoot().clear().append($createParagraphNode().append(text));
      },
      { discrete: true },
    );
    const container = connectedContainer(320, 100);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 320, height: 100, padding: 0 },
    });
    cleanups.push(() => surface.dispose());

    await surface.ready;
    expect(surface.getDiagnostics()).toEqual([]);
    expect(surface.getCapabilities().editing).toBe("editable");
    const host = container.firstElementChild as HTMLDivElement;
    const extent = host.querySelector<HTMLElement>(
      "[data-soeditor-canvas-extent]",
    )!;
    const initialCanvases = [...host.querySelectorAll("canvas")];
    expect(Number.parseFloat(extent.style.height)).toBeGreaterThan(16_384);
    expect(initialCanvases.length).toBeGreaterThanOrEqual(1);
    expect(initialCanvases.length).toBeLessThan(3);
    expect(
      initialCanvases.every(
        (target) =>
          target.width <= 16_384 &&
          target.height <= 16_384 &&
          target.width * target.height <= 64 * 1024 * 1024,
      ),
    ).toBe(true);
    const semanticTargetId = initialCanvases[0]?.dataset.soeditorCanvasTarget;
    const initialTop = Number.parseFloat(initialCanvases[0]!.style.top);

    canvas.recorder.reset();
    paintedTargetIds.length = 0;
    host.scrollTop = Number.parseFloat(extent.style.height) - 100;
    host.dispatchEvent(new Event("scroll"));
    const scrolledCanvases = [...host.querySelectorAll("canvas")];
    expect(scrolledCanvases.length).toBeGreaterThanOrEqual(1);
    expect(scrolledCanvases.length).toBeLessThan(3);
    expect(scrolledCanvases[0]?.dataset.soeditorCanvasTarget).toBe(
      semanticTargetId,
    );
    expect(Number.parseFloat(scrolledCanvases[0]!.style.top)).toBeGreaterThan(
      initialTop,
    );
    expect(paintedTargetIds).toContain(semanticTargetId);
    expect(
      canvas.recorder.records.some(
        (record) =>
          record.kind === "setTransform" && record.values[5] < -16_384,
      ),
    ).toBe(true);
  });

  it("lazily tiles indivisible oversized width in two dimensions", async () => {
    const paintedTargetIds: Array<string | undefined> = [];
    const canvas = stubCanvas2d({
      onParagraphCompositeTarget(targetId) {
        paintedTargetIds.push(targetId);
      },
    });
    cleanups.push(() => canvas.restore());
    const graphicsProvider = createDeterministicCanvasGraphicsProvider({
      measureText: (text) => (text === "W" ? 100_000 : text.length * 8),
    });
    cleanups.push(() => graphicsProvider.dispose());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append($createParagraphNode().append($createTextNode("W")));
      },
      { discrete: true },
    );
    const container = connectedContainer(320, 100);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: {
        width: 320,
        height: 100,
        padding: 0,
        graphicsProvider,
      },
    });
    cleanups.push(() => surface.dispose());

    await surface.ready;
    expect(surface.getDiagnostics()).toEqual([]);
    const host = container.firstElementChild as HTMLDivElement;
    const extent = host.querySelector<HTMLElement>(
      "[data-soeditor-canvas-extent]",
    )!;
    const initialCanvases = [...host.querySelectorAll("canvas")];
    expect(Number.parseFloat(extent.style.width)).toBeGreaterThan(16_384);
    expect(initialCanvases).toHaveLength(1);
    expect(
      initialCanvases.every(
        (target) =>
          target.width <= 16_384 &&
          target.height <= 16_384 &&
          target.width * target.height <= 64 * 1024 * 1024,
      ),
    ).toBe(true);
    const semanticTargetId = initialCanvases[0]?.dataset.soeditorCanvasTarget;
    const initialLeft = Number.parseFloat(initialCanvases[0]!.style.left);

    canvas.recorder.reset();
    paintedTargetIds.length = 0;
    host.scrollLeft = Number.parseFloat(extent.style.width) - 320;
    host.dispatchEvent(new Event("scroll"));
    const scrolledCanvases = [...host.querySelectorAll("canvas")];
    expect(scrolledCanvases).toHaveLength(1);
    expect(scrolledCanvases[0]?.dataset.soeditorCanvasTarget).toBe(
      semanticTargetId,
    );
    expect(Number.parseFloat(scrolledCanvases[0]!.style.left)).toBeGreaterThan(
      initialLeft,
    );
    expect(paintedTargetIds).toContain(semanticTargetId);
    expect(
      canvas.recorder.records.some(
        (record) =>
          record.kind === "setTransform" && record.values[4] < -16_384,
      ),
    ).toBe(true);
  });

  it("fails closed when a lazily materialized raster cannot acquire Canvas2D", async () => {
    const canvas = stubCanvas2d({
      failContextAt: 3,
    });
    cleanups.push(() => canvas.restore());
    const graphicsProvider = createDeterministicCanvasGraphicsProvider({
      measureText: (text) => (text === "W" ? 100_000 : text.length * 8),
    });
    cleanups.push(() => graphicsProvider.dispose());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append($createParagraphNode().append($createTextNode("W")));
      },
      { discrete: true },
    );
    const container = connectedContainer(320, 100);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: {
        width: 320,
        height: 100,
        padding: 0,
        graphicsProvider,
      },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;

    const host = container.firstElementChild as HTMLDivElement;
    const extent = host.querySelector<HTMLElement>(
      "[data-soeditor-canvas-extent]",
    )!;
    host.scrollLeft = Number.parseFloat(extent.style.width) - 320;
    host.dispatchEvent(new Event("scroll"));

    await surface.closed;
    expect(container.childNodes).toHaveLength(0);
    expect(surface.getDiagnostics()).toEqual([
      expect.objectContaining({
        code: "SURFACE_FAILED",
        message: "Canvas raster target update failed",
        diagnosticCode: "SURFACE_RENDER_FAILED",
        stage: "paint",
        capability: "canvas-raster-paint",
      }),
    ]);
  });

  it("keeps ordinary continuous backing stores viewport-bounded and lazily paints offscreen edits", async () => {
    const paintedTargetIds: Array<string | undefined> = [];
    const canvas = stubCanvas2d({
      onParagraphCompositeTarget(targetId) {
        paintedTargetIds.push(targetId);
      },
    });
    cleanups.push(() => canvas.restore());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    let tailTextKey = "";
    editor.update(
      () => {
        const root = $getRoot();
        root.clear();
        for (let index = 0; index < 300; index += 1) {
          const text = $createTextNode(
            index === 299 ? "tail-old" : `paragraph-${index}`,
          );
          if (index === 299) {
            tailTextKey = text.getKey();
          }
          root.append($createParagraphNode().append(text));
        }
      },
      { discrete: true },
    );
    const container = connectedContainer(320, 100);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: {
        width: 320,
        height: 100,
        padding: 0,
        textStyle: { heightMultiplier: 20 / 16 },
      },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;

    const host = container.firstElementChild as HTMLDivElement;
    const extent = host.querySelector<HTMLElement>(
      "[data-soeditor-canvas-extent]",
    )!;
    const initialTargetIds = new Set(
      [...host.querySelectorAll("canvas")].map(
        (target) => target.dataset.soeditorCanvasRaster,
      ),
    );
    expect(Number.parseFloat(extent.style.height)).toBeGreaterThan(5_000);
    const initialCanvases = [...host.querySelectorAll("canvas")];
    expect(initialCanvases.length).toBeGreaterThanOrEqual(1);
    expect(initialCanvases.length).toBeLessThan(6);
    expect(
      Math.max(...initialCanvases.map((target) => target.height)),
    ).toBeLessThanOrEqual(520 * window.devicePixelRatio);
    expect(
      initialCanvases.every(
        (target) =>
          target.width <= 16_384 &&
          target.height <= 16_384 &&
          target.width * target.height <= 64 * 1024 * 1024,
      ),
    ).toBe(true);
    expect(
      initialCanvases.reduce(
        (pixels, target) => pixels + target.width * target.height,
        0,
      ),
    ).toBeLessThanOrEqual(64 * 1024 * 1024);

    canvas.recorder.reset();
    paintedTargetIds.length = 0;
    editor.update(
      () => {
        const tail = $getNodeByKey(tailTextKey);
        if (!$isTextNode(tail)) {
          throw new Error("expected tail text");
        }
        tail.setTextContent("tail-new");
      },
      { discrete: true },
    );
    surface.getCapabilities();
    expect(paintedTargetIds).toEqual([]);

    canvas.recorder.reset();
    paintedTargetIds.length = 0;
    host.scrollTop = Number.parseFloat(extent.style.height) - 100;
    host.dispatchEvent(new Event("scroll"));
    const scrolledTargetIds = new Set(
      [...host.querySelectorAll("canvas")].map(
        (target) => target.dataset.soeditorCanvasRaster,
      ),
    );
    expect(scrolledTargetIds).not.toEqual(initialTargetIds);
    expect(host.querySelectorAll("canvas").length).toBeLessThan(6);
    expect(paintedTargetIds.length).toBeGreaterThan(0);
    // The mount callback has already painted the newly visible rasters. The
    // scheduled scroll frame moves input/overlays without drawing them again.
    paintedTargetIds.length = 0;
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => resolve()),
    );
    expect(paintedTargetIds).toEqual([]);

    host.scrollTop -= 1;
    host.dispatchEvent(new Event("scroll"));
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => resolve()),
    );
    expect(
      new Set(
        [...host.querySelectorAll("canvas")].map(
          (target) => target.dataset.soeditorCanvasRaster,
        ),
      ),
    ).toEqual(scrolledTargetIds);
    expect(paintedTargetIds).toEqual([]);
  });

  it("resolves explicit, omitted, and zero attach block gaps before layout", async () => {
    const canvas = stubCanvas2d();
    cleanups.push(() => canvas.restore());
    const editor = createEditor();
    cleanups.push(() => editor.dispose());
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append(
            $createParagraphNode().append($createTextNode("first")),
            $createParagraphNode().append($createTextNode("second")),
          );
      },
      { discrete: true },
    );
    let acceptedBlockSize: number | undefined;
    cleanups.push(
      registerCanvasDocumentComposer(editor, {
        id: "fixture/host-block-gap",
        ownerNode: ParagraphNode,
        createDocumentSpec(
          nodes: readonly ParagraphNode[],
          context: CanvasDocumentSpecContext,
        ): null {
          if (nodes.length !== 2) {
            throw new Error("fixture expects two paragraphs");
          }
          context.requestFlow({
            id: "fixture:block-gap-flow",
            storyId: "fixture:block-gap-story",
            root: $getRoot(),
            inlineSize: 320,
          });
          return null;
        },
        compose(
          input: CanvasDocumentComposeInput<null>,
          _previous: unknown,
          context: CanvasDocumentComposeContext,
        ) {
          const { flows } = input;
          const flow = flows[0];
          if (flow === undefined) {
            throw new Error("fixture lost its flow");
          }
          acceptedBlockSize = flow.metrics.blockSize;
          const width = Math.max(
            context.viewportWidth,
            flow.metrics.inlineSize,
          );
          const height = Math.max(
            context.viewportHeight,
            flow.metrics.blockSize,
          );
          return {
            placement: {
              width,
              height,
              targets: [
                {
                  id: "fixture:block-gap-target",
                  rect: { x: 0, y: 0, width, height },
                  placements: [
                    {
                      id: "fixture:block-gap-placement",
                      fragmentId: "fixture:block-gap-fragment",
                      flowId: flow.id,
                      sourceRect: {
                        x: 0,
                        y: 0,
                        width: flow.metrics.inlineSize,
                        height: flow.metrics.blockSize,
                      },
                      rect: {
                        x: 0,
                        y: 0,
                        width: flow.metrics.inlineSize,
                        height: flow.metrics.blockSize,
                      },
                    },
                  ],
                },
              ],
            },
            artifact: { source: input.spec },
            diagnostics: Object.freeze([]),
          };
        },
      }),
    );
    const container = connectedContainer(320, 100);
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: {
        width: 320,
        height: 100,
        padding: 0,
        textStyle: { heightMultiplier: 20 / 16 },
        blockGap: 11,
      },
    });
    cleanups.push(() => surface.dispose());

    await surface.ready;

    expect(acceptedBlockSize).toBe(51);

    surface.dispose();
    await surface.closed;
    acceptedBlockSize = undefined;
    const defaultGapSurface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: {
        width: 320,
        height: 100,
        padding: 0,
        textStyle: { heightMultiplier: 20 / 16 },
      },
    });
    cleanups.push(() => defaultGapSurface.dispose());
    await defaultGapSurface.ready;

    expect(acceptedBlockSize).toBe(47);

    defaultGapSurface.dispose();
    await defaultGapSurface.closed;
    acceptedBlockSize = undefined;
    const zeroGapSurface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: {
        width: 320,
        height: 100,
        padding: 0,
        textStyle: { heightMultiplier: 20 / 16 },
        blockGap: 0,
      },
    });
    cleanups.push(() => zeroGapSurface.dispose());
    await zeroGapSurface.ready;

    expect(acceptedBlockSize).toBe(40);
  });
});
