import type { CanvasInlinePresentationSource } from "./canvas-inline-presentation.js";
import { defineExtension, safeCast } from "@lexical/extension";
import {
  mergeRegister,
  type ElementNode,
  type LexicalEditor,
  type LexicalNode,
} from "lexical";

import { BUILT_IN_CANVAS_NODE_ADAPTERS } from "../runtime/projection/built-in-adapters.js";
import type {
  AnyCanvasBlockBoxStyleResolver,
  AnyCanvasNodeAdapter,
  CanvasBlockBoxStyleResolver,
  CanvasNodeAdapter,
} from "../runtime/projection/types.js";
import type {
  AnyCanvasDocumentComposerContribution,
  CanvasDocumentComposerContribution,
} from "../runtime/composition/types.js";
import type {
  AnyCanvasDomOverlayRenderer,
  CanvasDomOverlayRenderer,
} from "./canvas-dom-overlay.js";
import { validateCanvasContributionId } from "./contribution-id.js";
import {
  snapshotCanvasTransientRangeOverlaySource,
  type CanvasTransientRangeOverlaySource,
} from "./canvas-transient-range-overlay.js";
import { installExceptionSafeEditorDisposeBridge } from "@soeditor/core/surface";
import { validateCanvasCommandToken } from "@soeditor/render-kernel";
import {
  snapshotCanvasInlineFocusSource,
  type CanvasInlineFocusSource,
} from "./inline-interaction.js";

export type UnsupportedNodePolicy = "error" | "readonly-diagnostic";

export interface CanvasSurfaceConfig {
  readonly unsupportedNodePolicy: UnsupportedNodePolicy;
}

export interface CanvasSurfaceExtensionOutput {
  registerInlinePresentationSource(
    source: CanvasInlinePresentationSource,
  ): () => void;
  registerNodeAdapter<TNode extends LexicalNode>(
    adapter: CanvasNodeAdapter<TNode>,
  ): () => void;
  registerBlockBoxStyleResolver<TNode extends ElementNode>(
    resolver: CanvasBlockBoxStyleResolver<TNode>,
  ): () => void;
  registerDomOverlayRenderer<TState>(
    renderer: CanvasDomOverlayRenderer<TState>,
  ): () => void;
  registerDocumentComposer<TNode extends ElementNode, TDocumentSpec, TArtifact>(
    composer: CanvasDocumentComposerContribution<
      TNode,
      TDocumentSpec,
      TArtifact
    >,
  ): () => void;
  /**
   * Register a dynamic read-only logical range source. Unlike structural
   * projection contributions this source may be added or removed while a
   * Canvas Surface is attached; the Surface owns all active subscriptions.
   */
  registerTransientRangeOverlaySource(
    source: CanvasTransientRangeOverlaySource,
  ): () => void;
}

/** @internal Immutable-at-runtime registry consumed by the Canvas pipeline. */
export interface CanvasSurfaceRegistry {
  getInlinePresentationSources(): readonly CanvasInlinePresentationSource[];
  getNodeAdapter(nodeType: string): AnyCanvasNodeAdapter | undefined;
  getNodeAdapters(): readonly AnyCanvasNodeAdapter[];
  getBlockBoxStyleResolver(
    nodeType: string,
  ): AnyCanvasBlockBoxStyleResolver | undefined;
  getBlockBoxStyleResolvers(): readonly AnyCanvasBlockBoxStyleResolver[];
  getDomOverlayRenderer(
    rendererId: string,
  ): AnyCanvasDomOverlayRenderer | undefined;
  getDomOverlayRenderers(): readonly AnyCanvasDomOverlayRenderer[];
  getDocumentComposer(
    nodeType: string,
  ): AnyCanvasDocumentComposerContribution | undefined;
  getDocumentComposers(): readonly AnyCanvasDocumentComposerContribution[];
  getTransientRangeOverlaySources(): readonly CanvasTransientRangeOverlaySource[];
  subscribeTransientRangeOverlaySources(listener: () => void): () => void;
  seal(): void;
}

const registriesByEditor = new WeakMap<LexicalEditor, CanvasSurfaceRegistry>();
const registryDisposers = new WeakMap<
  CanvasSurfaceExtensionOutput,
  () => void
>();

export const CanvasSurfaceExtension = defineExtension({
  name: "@soeditor/surface-canvas/CanvasSurface",
  config: safeCast<CanvasSurfaceConfig>({
    unsupportedNodePolicy: "error",
  }),
  build(editor, config): CanvasSurfaceExtensionOutput {
    validateUnsupportedNodePolicy(config.unsupportedNodePolicy);
    const registry = createAdapterRegistry(editor);
    registriesByEditor.set(editor, registry.registry);
    return registry.output;
  },
  register(editor, _config, state) {
    const registry = state.getOutput();
    const unregisterBuiltIns = mergeRegister(
      ...BUILT_IN_CANVAS_NODE_ADAPTERS.filter((adapter) =>
        editor.hasNodes([adapter.node]),
      ).map((adapter) =>
        registry.registerNodeAdapter(
          adapter as unknown as AnyCanvasNodeAdapter,
        ),
      ),
    );
    let disposed = false;
    const dispose = (): void => {
      if (disposed) {
        return;
      }
      disposed = true;
      try {
        unregisterBuiltIns();
      } finally {
        registryDisposers.get(registry)?.();
      }
    };
    installExceptionSafeEditorDisposeBridge(editor, [dispose]);
    return dispose;
  },
});

function createAdapterRegistry(editor: LexicalEditor): {
  readonly output: CanvasSurfaceExtensionOutput;
  readonly registry: CanvasSurfaceRegistry;
} {
  const inlinePresentationSources = new Map<
    string,
    CanvasInlinePresentationSource
  >();
  const adapters = new Map<string, AnyCanvasNodeAdapter>();
  const adaptersById = new Map<string, AnyCanvasNodeAdapter>();
  const focusSources = new WeakMap<
    CanvasInlineFocusSource,
    CanvasInlineFocusSource
  >();
  const blockBoxStyleResolvers = new Map<
    string,
    AnyCanvasBlockBoxStyleResolver
  >();
  const blockBoxStyleResolversById = new Map<
    string,
    AnyCanvasBlockBoxStyleResolver
  >();
  const domOverlayRenderers = new Map<string, AnyCanvasDomOverlayRenderer>();
  const documentComposers = new Map<
    string,
    AnyCanvasDocumentComposerContribution
  >();
  const documentComposersById = new Map<
    string,
    AnyCanvasDocumentComposerContribution
  >();
  const transientRangeOverlaySources = new Map<
    string,
    CanvasTransientRangeOverlaySource
  >();
  const transientRangeOverlaySourceListeners = new Set<() => void>();
  let sealed = false;
  let disposed = false;

  const assertWritable = (): void => {
    if (disposed) {
      throw new Error(
        "Cannot contribute Canvas extensions after the editor has been disposed",
      );
    }
    if (sealed) {
      throw new Error(
        "Cannot contribute Canvas extensions after the first Canvas surface attachment",
      );
    }
  };

  const output: CanvasSurfaceExtensionOutput = {
    registerNodeAdapter<TNode extends LexicalNode>(
      adapter: CanvasNodeAdapter<TNode>,
    ): () => void {
      assertWritable();
      const adapterId = validateCanvasContributionId(
        adapter.id,
        "Canvas node adapter id",
      );
      if (
        adapter.editing !== "text" &&
        adapter.editing !== "atomic" &&
        adapter.editing !== "children" &&
        adapter.editing !== "readonly"
      ) {
        throw new TypeError(
          `Canvas node adapter ${adapterId} editing must be "text", "atomic", "children", or "readonly"; received ${String(adapter.editing)}`,
        );
      }
      if (typeof adapter.project !== "function") {
        throw new TypeError(
          `Canvas node adapter ${adapterId} project must be a function`,
        );
      }
      if (
        adapter.getEditingMode !== undefined &&
        typeof adapter.getEditingMode !== "function"
      ) {
        throw new TypeError(
          `Canvas node adapter ${adapterId} getEditingMode must be a function`,
        );
      }
      if (!editor.hasNodes([adapter.node])) {
        throw new Error(
          `Canvas node adapter ${adapterId} targets unregistered node ${adapter.node.getType()}`,
        );
      }

      const nodeType = adapter.node.getType();
      const existing = adapters.get(nodeType);
      if (existing !== undefined) {
        throw new Error(
          `Canvas node type ${nodeType} already has adapter ${existing.id}; cannot register ${adapterId}`,
        );
      }
      const existingId = adaptersById.get(adapterId);
      if (existingId !== undefined) {
        throw new Error(
          `Canvas node adapter id ${adapterId} is already registered for node ${existingId.node.getType()}`,
        );
      }

      if (adapter.navigationCommand !== undefined)
        validateCanvasCommandToken(
          adapter.navigationCommand,
          "navigationCommand",
          adapterId,
          nodeType,
        );
      let focusSource =
        adapter.focusSource === undefined
          ? undefined
          : focusSources.get(adapter.focusSource);
      if (focusSource === undefined && adapter.focusSource !== undefined) {
        focusSource = snapshotCanvasInlineFocusSource(adapter.focusSource);
        focusSources.set(adapter.focusSource, focusSource);
      }
      const snapshot = Object.freeze({
        id: adapterId,
        node: adapter.node,
        editing: adapter.editing,
        ...(adapter.navigationCommand === undefined
          ? {}
          : { navigationCommand: adapter.navigationCommand }),
        ...(focusSource === undefined ? {} : { focusSource }),
        ...(adapter.getEditingMode === undefined
          ? {}
          : { getEditingMode: adapter.getEditingMode }),
        project: adapter.project,
      }) as unknown as AnyCanvasNodeAdapter;
      adapters.set(nodeType, snapshot);
      adaptersById.set(snapshot.id, snapshot);

      let active = true;
      return () => {
        if (!active) {
          return;
        }
        if (disposed) {
          active = false;
          return;
        }
        if (sealed) {
          active = false;
          return;
        }
        active = false;
        if (adapters.get(nodeType) === snapshot) {
          adapters.delete(nodeType);
        }
        if (adaptersById.get(snapshot.id) === snapshot) {
          adaptersById.delete(snapshot.id);
        }
      };
    },

    registerBlockBoxStyleResolver<TNode extends ElementNode>(
      resolver: CanvasBlockBoxStyleResolver<TNode>,
    ): () => void {
      assertWritable();
      const resolverId = validateCanvasContributionId(
        resolver.id,
        "Canvas block-box style resolver id",
      );
      if (typeof resolver.resolve !== "function") {
        throw new TypeError(
          `Canvas block-box style resolver ${resolverId} resolve must be a function`,
        );
      }
      if (!editor.hasNodes([resolver.node])) {
        throw new Error(
          `Canvas block-box style resolver ${resolverId} targets unregistered node ${resolver.node.getType()}`,
        );
      }

      const nodeType = resolver.node.getType();
      const existing = blockBoxStyleResolvers.get(nodeType);
      if (existing !== undefined) {
        throw new Error(
          `Canvas node type ${nodeType} already has block-box style resolver ${existing.id}; cannot register ${resolverId}`,
        );
      }
      const existingId = blockBoxStyleResolversById.get(resolverId);
      if (existingId !== undefined) {
        throw new Error(
          `Canvas block-box style resolver id ${resolverId} is already registered for node ${existingId.node.getType()}`,
        );
      }

      const snapshot = Object.freeze({
        id: resolverId,
        node: resolver.node,
        resolve: resolver.resolve,
      }) as unknown as AnyCanvasBlockBoxStyleResolver;
      blockBoxStyleResolvers.set(nodeType, snapshot);
      blockBoxStyleResolversById.set(snapshot.id, snapshot);

      let active = true;
      return () => {
        if (!active) {
          return;
        }
        if (disposed || sealed) {
          active = false;
          return;
        }
        active = false;
        if (blockBoxStyleResolvers.get(nodeType) === snapshot) {
          blockBoxStyleResolvers.delete(nodeType);
        }
        if (blockBoxStyleResolversById.get(snapshot.id) === snapshot) {
          blockBoxStyleResolversById.delete(snapshot.id);
        }
      };
    },

    registerDomOverlayRenderer<TState>(
      renderer: CanvasDomOverlayRenderer<TState>,
    ): () => void {
      assertWritable();
      const rendererId = validateCanvasContributionId(
        renderer.id,
        "Canvas DOM overlay renderer id",
      );
      if (typeof renderer.mount !== "function") {
        throw new TypeError(
          `Canvas DOM overlay renderer ${rendererId} mount must be a function`,
        );
      }
      if (domOverlayRenderers.has(rendererId)) {
        throw new Error(
          `Canvas DOM overlay renderer id ${rendererId} is already registered`,
        );
      }

      const snapshot = Object.freeze({
        id: rendererId,
        mount: renderer.mount,
      }) as AnyCanvasDomOverlayRenderer;
      domOverlayRenderers.set(snapshot.id, snapshot);

      let active = true;
      return () => {
        if (!active) {
          return;
        }
        if (disposed || sealed) {
          active = false;
          return;
        }
        active = false;
        if (domOverlayRenderers.get(snapshot.id) === snapshot) {
          domOverlayRenderers.delete(snapshot.id);
        }
      };
    },

    registerDocumentComposer<
      TNode extends ElementNode,
      TDocumentSpec,
      TArtifact,
    >(
      composer: CanvasDocumentComposerContribution<
        TNode,
        TDocumentSpec,
        TArtifact
      >,
    ): () => void {
      assertWritable();
      const composerId = validateCanvasContributionId(
        composer.id,
        "Canvas document composer id",
      );
      if (
        typeof composer.createDocumentSpec !== "function" ||
        typeof composer.compose !== "function"
      ) {
        throw new TypeError(
          `Canvas document composer ${composerId} must define createDocumentSpec and compose`,
        );
      }
      if (
        composer.onAcceptedArtifact !== undefined &&
        typeof composer.onAcceptedArtifact !== "function"
      ) {
        throw new TypeError(
          `Canvas document composer ${composerId} onAcceptedArtifact must be a function`,
        );
      }
      if (!editor.hasNodes([composer.ownerNode])) {
        throw new Error(
          `Canvas document composer ${composerId} targets unregistered node ${composer.ownerNode.getType()}`,
        );
      }

      if (
        composer.getSelectionKey !== undefined &&
        typeof composer.getSelectionKey !== "function"
      )
        throw new TypeError(
          `Canvas document composer ${composerId} getSelectionKey must be a function`,
        );
      const nodeType = composer.ownerNode.getType();
      const existing = documentComposers.get(nodeType);
      if (existing !== undefined) {
        throw new Error(
          `Canvas document node type ${nodeType} already has composer ${existing.id}; cannot register ${composerId}`,
        );
      }
      const existingId = documentComposersById.get(composerId);
      if (existingId !== undefined) {
        throw new Error(
          `Canvas document composer id ${composerId} is already registered for node ${existingId.ownerNode.getType()}`,
        );
      }

      const snapshot = Object.freeze({
        id: composerId,
        ownerNode: composer.ownerNode,
        ...(composer.getSelectionKey === undefined
          ? {}
          : { getSelectionKey: composer.getSelectionKey }),
        createDocumentSpec: composer.createDocumentSpec,
        compose: composer.compose,
        ...(composer.onAcceptedArtifact === undefined
          ? {}
          : { onAcceptedArtifact: composer.onAcceptedArtifact }),
      }) as unknown as AnyCanvasDocumentComposerContribution;
      documentComposers.set(nodeType, snapshot);
      documentComposersById.set(snapshot.id, snapshot);

      let active = true;
      return () => {
        if (!active) {
          return;
        }
        if (disposed) {
          active = false;
          return;
        }
        if (sealed) {
          active = false;
          return;
        }
        active = false;
        if (documentComposers.get(nodeType) === snapshot) {
          documentComposers.delete(nodeType);
        }
        if (documentComposersById.get(snapshot.id) === snapshot) {
          documentComposersById.delete(snapshot.id);
        }
      };
    },

    registerInlinePresentationSource(source) {
      assertWritable();
      const id = validateCanvasContributionId(source.id, "inline presentation");
      if (inlinePresentationSources.has(id))
        throw new Error(
          `Canvas inline presentation ${id} is already registered`,
        );
      if (
        typeof source.$read !== "function" ||
        typeof source.subscribe !== "function"
      )
        throw new TypeError(
          "Canvas inline presentation requires read and subscribe functions",
        );
      const snapshot = Object.freeze({
        id,
        $read: source.$read,
        subscribe: source.subscribe,
      });
      inlinePresentationSources.set(id, snapshot);
      return () => {
        if (!sealed && inlinePresentationSources.get(id) === snapshot)
          inlinePresentationSources.delete(id);
      };
    },

    registerTransientRangeOverlaySource(
      source: CanvasTransientRangeOverlaySource,
    ): () => void {
      if (disposed) {
        throw new Error(
          "Cannot contribute Canvas extensions after the editor has been disposed",
        );
      }
      const snapshot = snapshotCanvasTransientRangeOverlaySource(source);
      if (transientRangeOverlaySources.has(snapshot.id)) {
        throw new Error(
          `Canvas transient range overlay source id ${snapshot.id} is already registered`,
        );
      }
      transientRangeOverlaySources.set(snapshot.id, snapshot);
      try {
        notifyTransientRangeOverlaySourceListeners(
          transientRangeOverlaySourceListeners,
        );
      } catch (error) {
        transientRangeOverlaySources.delete(snapshot.id);
        try {
          notifyTransientRangeOverlaySourceListeners(
            transientRangeOverlaySourceListeners,
          );
        } catch (rollbackError) {
          throw new AggregateError(
            [error, rollbackError],
            `Canvas transient range overlay source ${snapshot.id} registration and rollback both failed`,
          );
        }
        throw error;
      }

      let active = true;
      return () => {
        if (!active) {
          return;
        }
        active = false;
        if (disposed) {
          return;
        }
        if (transientRangeOverlaySources.get(snapshot.id) === snapshot) {
          transientRangeOverlaySources.delete(snapshot.id);
          notifyTransientRangeOverlaySourceListeners(
            transientRangeOverlaySourceListeners,
          );
        }
      };
    },
  };

  const registry: CanvasSurfaceRegistry = {
    getInlinePresentationSources: () =>
      Object.freeze([...inlinePresentationSources.values()]),
    getNodeAdapter(nodeType): AnyCanvasNodeAdapter | undefined {
      return adapters.get(nodeType);
    },

    getNodeAdapters(): readonly AnyCanvasNodeAdapter[] {
      return Object.freeze([...adapters.values()]);
    },

    getBlockBoxStyleResolver(nodeType) {
      return blockBoxStyleResolvers.get(nodeType);
    },

    getBlockBoxStyleResolvers() {
      return Object.freeze([...blockBoxStyleResolvers.values()]);
    },

    getDomOverlayRenderer(rendererId) {
      return domOverlayRenderers.get(rendererId);
    },

    getDomOverlayRenderers() {
      return Object.freeze([...domOverlayRenderers.values()]);
    },

    getDocumentComposer(nodeType) {
      return documentComposers.get(nodeType);
    },

    getDocumentComposers() {
      return Object.freeze([...documentComposers.values()]);
    },

    getTransientRangeOverlaySources() {
      return Object.freeze([...transientRangeOverlaySources.values()]);
    },

    subscribeTransientRangeOverlaySources(listener) {
      if (disposed) {
        throw new Error(
          "Cannot subscribe to Canvas transient range overlay sources after the editor has been disposed",
        );
      }
      if (typeof listener !== "function") {
        throw new TypeError(
          "Canvas transient range overlay source listener must be a function",
        );
      }
      transientRangeOverlaySourceListeners.add(listener);
      let active = true;
      return () => {
        if (!active) {
          return;
        }
        active = false;
        transientRangeOverlaySourceListeners.delete(listener);
      };
    },

    seal(): void {
      if (disposed) {
        throw new Error(
          "Cannot seal the Canvas registry after the editor has been disposed",
        );
      }
      sealed = true;
    },
  };

  registryDisposers.set(output, () => {
    if (disposed) {
      return;
    }
    disposed = true;
    inlinePresentationSources.clear();
    adapters.clear();
    adaptersById.clear();
    blockBoxStyleResolvers.clear();
    blockBoxStyleResolversById.clear();
    domOverlayRenderers.clear();
    documentComposers.clear();
    documentComposersById.clear();
    transientRangeOverlaySources.clear();
    transientRangeOverlaySourceListeners.clear();
    registryDisposers.delete(output);
    registriesByEditor.delete(editor);
  });
  return Object.freeze({ output: Object.freeze(output), registry });
}

function notifyTransientRangeOverlaySourceListeners(
  listeners: ReadonlySet<() => void>,
): void {
  for (const listener of [...listeners]) {
    listener();
  }
}

function validateUnsupportedNodePolicy(
  policy: unknown,
): asserts policy is UnsupportedNodePolicy {
  if (policy !== "error" && policy !== "readonly-diagnostic") {
    throw new TypeError(
      `Canvas unsupportedNodePolicy must be "error" or "readonly-diagnostic"; received ${String(
        policy,
      )}`,
    );
  }
}

/** @internal Seal and read the registry before a Canvas runtime is created. */
export function sealCanvasSurfaceRegistry(
  editor: LexicalEditor,
): CanvasSurfaceRegistry {
  const registry = registriesByEditor.get(editor);
  if (registry === undefined) {
    throw new Error("Editor is not configured with CanvasSurfaceExtension");
  }
  registry.seal();
  return registry;
}

/** @internal Read-only registry access for Core testing helpers. */
export function getCanvasSurfaceRegistry(
  editor: LexicalEditor,
): CanvasSurfaceRegistry | undefined {
  return registriesByEditor.get(editor);
}
