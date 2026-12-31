import {
  buildEditorFromExtensions,
  configExtension,
  declarePeerDependency,
  defineExtension,
  getExtensionDependencyFromEditor,
  type LexicalEditorWithDispose,
} from "@lexical/extension";
import { HeadingNode } from "@lexical/rich-text";
import { describe, expect, it } from "vitest";
import { ParagraphNode, TextNode } from "lexical";

import { createEditor as createCoreEditor } from "@soeditor/core";
import { createCanvasTestEditor as createEditor } from "./testing.js";
import { SoeditorExtension, SurfaceBridgeExtension } from "@soeditor/core";
import { defineCanvasNodeAdapter } from "./extension/canvas-node-adapter.js";
import { defineCanvasDomOverlayRenderer } from "./extension/canvas-dom-overlay.js";
import { defineCanvasBlockBoxStyleResolver } from "./extension/canvas-block-box-style-resolver.js";
import type { CanvasBlockBoxStyleResolver } from "./runtime/projection/types.js";
import type { CanvasDocumentComposerContribution } from "./runtime/composition/types.js";
import {
  CanvasSurfaceExtension,
  getCanvasSurfaceRegistry,
} from "./extension/canvas-surface-extension.js";
import { mountEditorSurface } from "@soeditor/core/surface";

function mountFixtureSurface(editor: ReturnType<typeof createEditor>) {
  return mountEditorSurface(
    editor,
    { kind: "dom", storage: "native-editor-state" },
    (composition) => {
      let disposed = false;
      let resolveClosed!: () => void;
      const closed = new Promise<void>((resolve) => {
        resolveClosed = resolve;
      });
      return {
        kind: "dom" as const,
        ready: Promise.resolve(),
        closed,
        dispose() {
          if (disposed) return;
          disposed = true;
          composition.dispose();
          resolveClosed();
        },
      };
    },
  );
}

class FixtureTextNode extends TextNode {
  static getType(): string {
    return "fixture-text";
  }

  static clone(node: FixtureTextNode): FixtureTextNode {
    return new FixtureTextNode(node.getTextContent(), node.getKey());
  }
}

class UnregisteredFixtureNode extends TextNode {
  static getType(): string {
    return "unregistered-fixture";
  }

  static clone(node: UnregisteredFixtureNode): UnregisteredFixtureNode {
    return new UnregisteredFixtureNode(node.getTextContent(), node.getKey());
  }
}

class SecondFixtureTextNode extends TextNode {
  static getType(): string {
    return "second-fixture-text";
  }

  static clone(node: SecondFixtureTextNode): SecondFixtureTextNode {
    return new SecondFixtureTextNode(node.getTextContent(), node.getKey());
  }
}

const FixtureTextAdapter = defineCanvasNodeAdapter({
  id: "fixture/FixtureTextNode",
  node: FixtureTextNode,
  editing: "text",
  project(node, context) {
    return context.text(node);
  },
});

const SecondFixtureTextAdapter = defineCanvasNodeAdapter({
  id: FixtureTextAdapter.id,
  node: SecondFixtureTextNode,
  editing: "text",
  project(node, context) {
    return context.text(node);
  },
});

const FixtureNodeExtension = defineExtension({
  name: "fixture/node",
  nodes: [FixtureTextNode, SecondFixtureTextNode],
});

const FixtureCanvasExtension = defineExtension({
  name: "fixture/canvas",
  dependencies: [FixtureNodeExtension],
  peerDependencies: [
    declarePeerDependency<typeof CanvasSurfaceExtension>(
      CanvasSurfaceExtension.name,
    ),
  ],
  register(_editor, _config, state) {
    const canvas = state.getPeer<typeof CanvasSurfaceExtension>(
      CanvasSurfaceExtension.name,
    );
    return canvas?.output.registerNodeAdapter(FixtureTextAdapter) ?? (() => {});
  },
});

describe("Lexical-native extension integration", () => {
  it("registers immutable Canvas DOM overlay renderers in the sealed capability graph", () => {
    const editor = createEditor({ extensions: [FixtureNodeExtension] });
    const output = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    ).output;
    const registry = getCanvasSurfaceRegistry(editor)!;
    const renderer = defineCanvasDomOverlayRenderer({
      id: "fixture/video",
      mount() {
        return { update() {}, dispose() {} };
      },
    });
    try {
      const unregister = output.registerDomOverlayRenderer(renderer);
      const registered = registry.getDomOverlayRenderer(renderer.id);
      expect(registered).toEqual(renderer);
      expect(registered).not.toBe(renderer);
      expect(Object.isFrozen(registered)).toBe(true);
      expect(() => output.registerDomOverlayRenderer(renderer)).toThrow(
        /already registered/i,
      );
      unregister();
      expect(registry.getDomOverlayRenderer(renderer.id)).toBeUndefined();
    } finally {
      editor.dispose();
    }
  });

  it("can mount a Surface lease without the default RichText/History preset", async () => {
    const editor = buildEditorFromExtensions(SurfaceBridgeExtension);
    const surface = mountFixtureSurface(editor);
    try {
      await expect(surface.ready).resolves.toBeUndefined();
      expect(surface.kind).toBe("dom");
      expect(getCanvasSurfaceRegistry(editor)).toBeUndefined();
    } finally {
      surface.dispose();
      editor.dispose();
    }
  });

  it("builds a real Lexical editor and registers custom nodes before creation", () => {
    const editor = createEditor({ extensions: [FixtureNodeExtension] });
    try {
      expect(editor).not.toHaveProperty("lexical");
      expect(editor.hasNodes([FixtureTextNode])).toBe(true);

      editor.update(() => {}, { discrete: true, tag: "fixture" });
    } finally {
      editor.dispose();
    }
  });

  it("uses one Lexical extension graph for optional Canvas contributions", () => {
    const editor = buildEditorFromExtensions(
      SoeditorExtension,
      CanvasSurfaceExtension,
      FixtureCanvasExtension,
    );
    const output = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    ).output;
    const registry = getCanvasSurfaceRegistry(editor)!;

    expect(editor.hasNodes([FixtureTextNode])).toBe(true);
    const registeredAdapter = registry.getNodeAdapter(
      FixtureTextNode.getType(),
    );
    expect(registeredAdapter).toEqual(FixtureTextAdapter);
    expect(registeredAdapter).not.toBe(FixtureTextAdapter);
    expect(Object.isFrozen(registeredAdapter)).toBe(true);
    expect(registeredAdapter?.editing).toBe("text");

    editor.dispose();

    expect(getCanvasSurfaceRegistry(editor)).toBeUndefined();
    expect(() => output.registerNodeAdapter(FixtureTextAdapter)).toThrow(
      /editor has been disposed/i,
    );
  });

  it("fails fast for duplicate or unregistered adapter ownership", () => {
    const editor = createEditor({ extensions: [FixtureNodeExtension] });
    const output = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    ).output;
    try {
      const unregister = output.registerNodeAdapter(FixtureTextAdapter);
      expect(() =>
        output.registerNodeAdapter({
          ...FixtureTextAdapter,
          id: "fixture/duplicate",
        }),
      ).toThrow(
        /already has adapter.*fixture\/FixtureTextNode.*fixture\/duplicate/i,
      );

      expect(() =>
        output.registerNodeAdapter({
          ...FixtureTextAdapter,
          id: "fixture/unregistered",
          node: UnregisteredFixtureNode,
        }),
      ).toThrow(/unregistered node/i);

      unregister();
      unregister();

      const unregisterReusedId = output.registerNodeAdapter(
        SecondFixtureTextAdapter,
      );
      unregisterReusedId();
    } finally {
      editor.dispose();
    }
  });

  it("rejects an invalid static adapter editing mode at registration", () => {
    const editor = createEditor({ extensions: [FixtureNodeExtension] });
    const output = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    ).output;
    const registry = getCanvasSurfaceRegistry(editor)!;
    try {
      expect(() =>
        output.registerNodeAdapter({
          ...FixtureTextAdapter,
          editing: "editable" as never,
        }),
      ).toThrow(
        /editing must be "text", "atomic", "children", or "readonly"; received editable/i,
      );
      expect(
        registry.getNodeAdapter(FixtureTextNode.getType()),
      ).toBeUndefined();
    } finally {
      editor.dispose();
    }
  });

  it("requires adapter ids to be unique across node owners", () => {
    const editor = createEditor({ extensions: [FixtureNodeExtension] });
    const output = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    ).output;
    try {
      const unregister = output.registerNodeAdapter(FixtureTextAdapter);

      expect(() =>
        output.registerNodeAdapter(SecondFixtureTextAdapter),
      ).toThrow(
        /adapter id fixture\/FixtureTextNode is already registered for node fixture-text/i,
      );

      unregister();
    } finally {
      editor.dispose();
    }
  });

  it("applies one bounded safe identity contract to Canvas contributions", () => {
    const editor = createEditor({ extensions: [FixtureNodeExtension] });
    const output = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    ).output;
    try {
      expect(() =>
        output.registerNodeAdapter({
          ...FixtureTextAdapter,
          id: "fixture/unsafe\nadapter",
        }),
      ).toThrow(/non-empty single-line string/i);
      expect(() =>
        output.registerBlockBoxStyleResolver({
          id: "x".repeat(257),
          node: ParagraphNode,
          resolve: () => undefined,
        }),
      ).toThrow(/no longer than 256/i);
      expect(() =>
        defineCanvasDomOverlayRenderer({
          id: "fixture/unsafe\trenderer",
          mount() {
            throw new Error("must not mount");
          },
        }),
      ).toThrow(/single-line string/i);
      expect(() =>
        output.registerTransientRangeOverlaySource({
          id: "fixture/unsafe\u0000ranges",
          getSnapshot: () => [],
          subscribe: () => () => {},
        }),
      ).toThrow(/single-line string/i);
    } finally {
      editor.dispose();
    }
  });

  it("rejects an unsupported Canvas policy before the editor is built", () => {
    expect(() =>
      createCoreEditor({
        extensions: [
          configExtension(CanvasSurfaceExtension, {
            unsupportedNodePolicy: "silent-fallback" as never,
          }),
        ],
      }),
    ).toThrow(
      /unsupportedNodePolicy must be "error" or "readonly-diagnostic".*silent-fallback/i,
    );
  });

  it("snapshots mutable adapter declarations at registration", () => {
    const editor = createEditor({ extensions: [FixtureNodeExtension] });
    const output = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    ).output;
    try {
      const mutableAdapter = {
        id: "fixture/mutable-adapter",
        node: FixtureTextNode,
        editing: "text" as const,
        project(node: FixtureTextNode) {
          return {
            kind: "text" as const,
            key: node.getKey(),
            text: node.getTextContent(),
            format: node.getFormat(),
            style: node.getStyle(),
          };
        },
      };
      const unregister = output.registerNodeAdapter(mutableAdapter);
      const registry = getCanvasSurfaceRegistry(editor)!;
      const snapshot = registry.getNodeAdapter(FixtureTextNode.getType())!;
      const originalProject = snapshot.project;

      Object.assign(mutableAdapter, {
        id: "fixture/mutated-after-register",
        editing: "atomic",
        project: () => {
          throw new Error("mutated project must not be observed");
        },
      });

      expect(registry.getNodeAdapter(FixtureTextNode.getType())).toBe(snapshot);
      expect(snapshot).toMatchObject({
        id: "fixture/mutable-adapter",
        editing: "text",
      });
      expect(snapshot.project).toBe(originalProject);
      unregister();
    } finally {
      editor.dispose();
    }
  });

  it("seals Canvas contributions into an immutable runtime registry", () => {
    const editor = createEditor({ extensions: [FixtureNodeExtension] });
    const output = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    ).output;
    const registry = getCanvasSurfaceRegistry(editor)!;
    try {
      const unregister = output.registerNodeAdapter(FixtureTextAdapter);
      registry.seal();
      expect(() =>
        output.registerNodeAdapter({
          ...FixtureTextAdapter,
          id: "fixture/late-adapter",
        }),
      ).toThrow(/first Canvas surface attachment/i);
      unregister();
      expect(registry.getNodeAdapter(FixtureTextNode.getType())).toBeDefined();
    } finally {
      editor.dispose();
    }
  });

  it("registers one immutable block-box style resolver per node type", () => {
    const editor = createEditor();
    const output = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    ).output;
    const registry = getCanvasSurfaceRegistry(editor)!;
    const resolver = defineCanvasBlockBoxStyleResolver({
      id: "fixture/paragraph-box",
      node: ParagraphNode,
      resolve() {
        return Object.freeze({
          margin: Object.freeze({ top: 0, right: 8, bottom: 0, left: 16 }),
        });
      },
    }) satisfies CanvasBlockBoxStyleResolver<ParagraphNode>;
    try {
      const unregister = output.registerBlockBoxStyleResolver(resolver);
      const snapshot = registry.getBlockBoxStyleResolver("paragraph");
      expect(snapshot).not.toBe(resolver);
      expect(snapshot).toMatchObject({
        id: "fixture/paragraph-box",
        node: ParagraphNode,
      });
      expect(Object.isFrozen(snapshot)).toBe(true);
      expect(registry.getBlockBoxStyleResolvers()).toEqual([snapshot]);
      expect(() =>
        output.registerBlockBoxStyleResolver({
          ...resolver,
          id: "fixture/duplicate-paragraph-box",
        }),
      ).toThrow(/already has block-box style resolver/i);

      unregister();
      unregister();
      expect(registry.getBlockBoxStyleResolver("paragraph")).toBeUndefined();
    } finally {
      editor.dispose();
    }
  });

  it("releases Core resources even when another extension cleanup throws", async () => {
    const ExplodingCleanupExtension = defineExtension({
      name: "fixture/exploding-cleanup",
      register() {
        return () => {
          throw new Error("cleanup exploded");
        };
      },
    });
    const editor = buildEditorFromExtensions(
      SoeditorExtension,
      CanvasSurfaceExtension,
      ExplodingCleanupExtension,
    );
    const output = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    ).output;
    const surface = mountFixtureSurface(editor);
    await surface.ready;

    expect(() => editor.dispose()).toThrow(/cleanup exploded/i);
    await expect(surface.closed).resolves.toBeUndefined();
    expect(getCanvasSurfaceRegistry(editor)).toBeUndefined();
    expect(() => output.registerNodeAdapter(FixtureTextAdapter)).toThrow(
      /disposed/i,
    );
    expect(() => editor.dispose()).not.toThrow();
  });

  it("interoperates with a later editor.dispose wrapper that chains upstream", () => {
    let wrapperCalls = 0;
    const ChainedDisposeExtension = defineExtension({
      name: "fixture/chained-dispose",
      dependencies: [SoeditorExtension, CanvasSurfaceExtension],
      register(editor) {
        const disposableEditor = editor as LexicalEditorWithDispose;
        const upstreamDispose = disposableEditor.dispose.bind(disposableEditor);
        Object.defineProperty(disposableEditor, "dispose", {
          configurable: true,
          writable: true,
          value() {
            wrapperCalls += 1;
            upstreamDispose();
          },
        });
        return () => {};
      },
    });
    const editor = buildEditorFromExtensions(ChainedDisposeExtension);
    const output = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    ).output;

    editor.dispose();

    expect(wrapperCalls).toBe(1);
    expect(getCanvasSurfaceRegistry(editor)).toBeUndefined();
    expect(() => output.registerNodeAdapter(FixtureTextAdapter)).toThrow(
      /disposed/i,
    );
  });

  it("registers one immutable document composer per Root child type", () => {
    const editor = createEditor();
    const onAcceptedArtifact = (): void => {};
    const composer = {
      id: "fixture/paragraph-document-composer",
      ownerNode: ParagraphNode,
      onAcceptedArtifact,
      createDocumentSpec(nodes, context) {
        nodes.forEach((node) => {
          context.requestFlow({
            id: `fixture:${node.getKey()}`,
            storyId: "fixture:body",
            root: node,
            inlineSize: 320,
          });
        });
        return null;
      },
      compose(_input, _previous, context) {
        return {
          placement: {
            width: context.viewportWidth,
            height: context.viewportHeight,
            targets: [],
          },
          artifact: null,
          diagnostics: [],
        };
      },
    } satisfies CanvasDocumentComposerContribution<ParagraphNode, null, null>;
    const output = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    ).output;
    const registry = getCanvasSurfaceRegistry(editor)!;
    try {
      expect(() =>
        output.registerDocumentComposer({
          ...composer,
          id: "fixture/unsafe\ncomposer",
        }),
      ).toThrow(/non-empty single-line string/i);
      expect(() =>
        output.registerDocumentComposer({
          ...composer,
          id: "x".repeat(257),
        }),
      ).toThrow(/no longer than 256/i);
      const unregister = output.registerDocumentComposer(composer);
      const snapshot = registry.getDocumentComposer("paragraph");
      expect(snapshot).not.toBe(composer);
      expect(snapshot).toMatchObject({
        id: "fixture/paragraph-document-composer",
        ownerNode: ParagraphNode,
        onAcceptedArtifact,
      });
      expect(Object.isFrozen(snapshot)).toBe(true);
      expect(registry.getDocumentComposers()).toEqual([snapshot]);
      expect(() =>
        output.registerDocumentComposer({
          ...composer,
          id: "fixture/invalid-composer-hook",
          onAcceptedArtifact: "invalid" as never,
        }),
      ).toThrow(/onAcceptedArtifact must be a function/i);
      expect(() =>
        output.registerDocumentComposer({
          ...composer,
          id: "fixture/duplicate-composer",
        }),
      ).toThrow(/already has composer/i);

      unregister();
      unregister();
      expect(registry.getDocumentComposer("paragraph")).toBeUndefined();

      const headingComposer = {
        id: composer.id,
        ownerNode: HeadingNode,
        createDocumentSpec() {
          return null;
        },
        compose(_input, _previous, context) {
          return {
            placement: {
              width: context.viewportWidth,
              height: context.viewportHeight,
              targets: [],
            },
            artifact: null,
            diagnostics: [],
          };
        },
      } satisfies CanvasDocumentComposerContribution<HeadingNode, null, null>;
      const unregisterHeading =
        output.registerDocumentComposer(headingComposer);
      unregisterHeading();
    } finally {
      editor.dispose();
    }
  });

  it("requires document composer ids to be unique across owner types", () => {
    const editor = createEditor();
    const output = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    ).output;
    const paragraphComposer = {
      id: "fixture/shared-composer-id",
      ownerNode: ParagraphNode,
      createDocumentSpec() {
        return null;
      },
      compose(_input, _previous, context) {
        return {
          placement: {
            width: context.viewportWidth,
            height: context.viewportHeight,
            targets: [],
          },
          artifact: null,
          diagnostics: [],
        };
      },
    } satisfies CanvasDocumentComposerContribution<ParagraphNode, null, null>;
    const headingComposer = {
      ...paragraphComposer,
      ownerNode: HeadingNode,
    } satisfies CanvasDocumentComposerContribution<HeadingNode, null, null>;
    try {
      const unregister = output.registerDocumentComposer(paragraphComposer);

      expect(() => output.registerDocumentComposer(headingComposer)).toThrow(
        /composer id fixture\/shared-composer-id is already registered for node paragraph/i,
      );

      unregister();
      const unregisterReusedId =
        output.registerDocumentComposer(headingComposer);
      unregisterReusedId();
    } finally {
      editor.dispose();
    }
  });

  it("registers dynamic immutable transient range overlay sources after sealing", () => {
    const editor = createEditor();
    const output = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    ).output;
    const registry = getCanvasSurfaceRegistry(editor)!;
    let listenerCalls = 0;
    const unregisterListener = registry.subscribeTransientRangeOverlaySources(
      () => {
        listenerCalls += 1;
      },
    );
    const mutablePoint = { key: "text-key", offset: 2, type: "text" as const };
    const source = {
      id: "fixture/remote-ranges",
      getSnapshot() {
        return [
          {
            id: "participant-1",
            anchor: mutablePoint,
            focus: mutablePoint,
            style: {
              selectionColor: "rgba(255, 0, 0, 0.2)",
              caretColor: "#ff0000",
            },
            label: "Ada",
          },
        ];
      },
      subscribe() {
        return () => {};
      },
    };
    try {
      registry.seal();
      const unregister = output.registerTransientRangeOverlaySource(source);
      expect(listenerCalls).toBe(1);
      const registered = registry.getTransientRangeOverlaySources()[0]!;
      expect(registered).not.toBe(source);
      expect(Object.isFrozen(registered)).toBe(true);

      const snapshot = registered.getSnapshot();
      expect(snapshot).toEqual([
        {
          id: "participant-1",
          anchor: { key: "text-key", offset: 2, type: "text" },
          focus: { key: "text-key", offset: 2, type: "text" },
          style: {
            selectionColor: "rgba(255, 0, 0, 0.2)",
            caretColor: "#ff0000",
          },
          label: "Ada",
        },
      ]);
      expect(Object.isFrozen(snapshot)).toBe(true);
      expect(Object.isFrozen(snapshot[0])).toBe(true);
      expect(Object.isFrozen(snapshot[0]!.anchor)).toBe(true);
      expect(() => output.registerTransientRangeOverlaySource(source)).toThrow(
        /already registered/i,
      );

      unregister();
      unregister();
      expect(listenerCalls).toBe(2);
      expect(registry.getTransientRangeOverlaySources()).toEqual([]);
    } finally {
      unregisterListener();
      editor.dispose();
    }
  });

  it("rejects invalid transient range snapshots at their read boundary", () => {
    const editor = createEditor();
    const output = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    ).output;
    const registry = getCanvasSurfaceRegistry(editor)!;
    try {
      output.registerTransientRangeOverlaySource({
        id: "fixture/invalid-ranges",
        getSnapshot() {
          return [
            {
              id: "duplicate",
              anchor: { key: "text", offset: -1, type: "text" },
              focus: { key: "text", offset: 0, type: "text" },
              style: {
                selectionColor: "#ff0000",
                caretColor: "#ff0000",
              },
            },
          ];
        },
        subscribe() {
          return () => {};
        },
      });
      expect(() =>
        registry.getTransientRangeOverlaySources()[0]!.getSnapshot(),
      ).toThrow(/offset must be a non-negative safe integer/i);
    } finally {
      editor.dispose();
    }
  });

  it("preflights and bounds transient range snapshots before reading fields", () => {
    const editor = createEditor();
    const output = getExtensionDependencyFromEditor(
      editor,
      CanvasSurfaceExtension,
    ).output;
    const registry = getCanvasSurfaceRegistry(editor)!;
    let accessorReads = 0;
    try {
      output.registerTransientRangeOverlaySource({
        id: "fixture/untrusted-ranges",
        getSnapshot() {
          return [
            Object.defineProperty({}, "id", {
              enumerable: true,
              get() {
                accessorReads += 1;
                return "accessor";
              },
            }) as never,
          ];
        },
        subscribe() {
          return () => {};
        },
      });

      expect(() =>
        registry.getTransientRangeOverlaySources()[0]!.getSnapshot(),
      ).toThrow(/data-only object without accessors/i);
      expect(accessorReads).toBe(0);

      output.registerTransientRangeOverlaySource({
        id: "fixture/unknown-range-field",
        getSnapshot() {
          return [
            {
              id: "participant",
              anchor: { key: "text", offset: 0, type: "text" as const },
              focus: { key: "text", offset: 0, type: "text" as const },
              style: {
                selectionColor: "#ff0000",
                caretColor: "#ff0000",
              },
              productPayload: "must not be ignored",
            },
          ];
        },
        subscribe() {
          return () => {};
        },
      });
      expect(() =>
        registry.getTransientRangeOverlaySources()[1]!.getSnapshot(),
      ).toThrow(/unknown field productPayload/i);
    } finally {
      editor.dispose();
    }
  });
});
