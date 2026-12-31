import {
  $getNodeByKey,
  $getRoot,
  $isElementNode,
  type ElementNode,
  type EditorState,
  type LexicalNode,
  type RootNode,
} from "lexical";

import type {
  CanvasSurfaceRegistry,
  UnsupportedNodePolicy,
} from "../../extension/canvas-surface-extension.js";
import {
  snapshotReadonlyMap,
  snapshotReadonlySet,
  createCanvasFlowArtifact,
  getCanvasFlowLayout,
  encodeStableIdentity,
  createParagraphArtifactStore,
  composeCanvasFlowLayout,
  layoutCanvasProjectionUnit,
  atomVisualParagraphs,
  canvasFlowPaintBounds,
} from "@soeditor/render-kernel";
import type {
  CanvasFlowArtifact,
  StableIdentityValue,
  CanvasGraphicsProvider,
  ParagraphArtifactBuildContext,
  ParagraphArtifactCandidate,
  ParagraphStyleSpec,
  TextStyleSpec,
  CanvasFlowLayoutUnit,
  FlowLayoutArtifact,
  LayoutOptions,
  UnpositionedBlock,
  CanvasDocumentSource,
} from "@soeditor/render-kernel";
import { runSurfaceCleanupCallbacks } from "./canvas-surface-failure.js";
import { projectCanvasNodeUnit } from "../projection/project-editor-state.js";
import {
  type AnyCanvasDocumentComposerContribution,
  type CanvasDocumentSpecContext,
  type CanvasFlowRequest,
} from "../composition/types.js";

interface FlowSignature {
  readonly rootKey: string;
  readonly storyId: string;
  readonly contentWidth: number;
  readonly padding: number;
  readonly lineHeight: number;
  readonly blockGap: number;
  readonly fontRevision: number;
  readonly typographyFingerprint: string;
}

interface FlowUnitRecord {
  readonly rootKey: string;
  readonly rootType: string;
  readonly sourceKeys: ReadonlySet<string>;
  readonly layout: CanvasFlowLayoutUnit;
}

interface RetainedFlow {
  readonly flow: CanvasFlowArtifact;
  readonly signature: FlowSignature;
  readonly units: readonly FlowUnitRecord[];
}

interface FlowCandidate extends RetainedFlow {
  readonly changedBlockKeys: ReadonlySet<string>;
  readonly intrinsicChangedBlockKeys: ReadonlySet<string>;
  readonly projectedUnitCount: number;
}

export interface CanvasDocumentFlowCandidate {
  readonly editorState: EditorState;
  readonly composer: AnyCanvasDocumentComposerContribution | null;
  readonly source: CanvasDocumentSource<unknown>;
  readonly changedBlockKeys: ReadonlySet<string>;
  readonly intrinsicChangedBlockKeys: ReadonlySet<string>;
  readonly changedFlowIds: ReadonlySet<string>;
  readonly projectedUnitCount: number;
  readonly retainedFlowCount: number;
  /** Internal candidate state; only this engine may accept it. */
  readonly flowCandidates: readonly FlowCandidate[];
  /** Internal native paragraph candidate; only this engine may publish it. */
  readonly paragraphCandidate: ParagraphArtifactCandidate;
}

export interface CanvasDocumentDraftCandidate<T> {
  readonly value: T;
  /** Internal native paragraph candidate; only this engine may publish it. */
  readonly paragraphCandidate: ParagraphArtifactCandidate;
  /** Internal wrapper cleanup paired with the draft native lifetime. */
  readonly disposeValue: () => void;
}

/**
 * Incremental nested-flow owner used by pluggable document composers.
 * Unchanged direct children retain their projection and intrinsic line layout,
 * independently of how a composer later places fragments into visual targets.
 */
export function createCanvasDocumentFlowEngine(options: {
  readonly registry: CanvasSurfaceRegistry;
  readonly unsupportedNodePolicy: UnsupportedNodePolicy;
  readonly graphicsProvider: CanvasGraphicsProvider;
  readonly textStyle: TextStyleSpec;
  readonly paragraphStyle?: ParagraphStyleSpec;
}): {
  derive(input: {
    readonly editorState: EditorState;
    readonly contentWidth: number;
    readonly padding: number;
    readonly lineHeight: number;
    readonly blockGap: number;
    readonly dirtyNodeKeys?: ReadonlySet<string>;
    readonly forceFull?: boolean;
  }): CanvasDocumentFlowCandidate;
  deriveDraft<T>(
    build: (context: ParagraphArtifactBuildContext) => T,
    disposeValue: (value: T) => void,
  ): CanvasDocumentDraftCandidate<T>;
  accept(candidate: CanvasDocumentFlowCandidate): boolean;
  acquireDraft(candidate: CanvasDocumentDraftCandidate<unknown>): boolean;
  discard(
    candidate:
      CanvasDocumentFlowCandidate | CanvasDocumentDraftCandidate<unknown>,
  ): void;
  invalidateCandidates(): void;
  releaseDraft(): void;
  reset(): void;
  dispose(): void;
} {
  let retained = new Map<string, RetainedFlow>();
  const paragraphStore = createParagraphArtifactStore(
    options.graphicsProvider.fontRevision,
  );
  const pendingFormalCandidates = new Set<CanvasDocumentFlowCandidate>();
  const pendingDraftCandidates = new Set<
    CanvasDocumentDraftCandidate<unknown>
  >();
  let presentedDraftCandidate: CanvasDocumentDraftCandidate<unknown> | null =
    null;

  const assertLive = (): void => {
    if (paragraphStore.disposed) {
      throw new Error("Canvas flow engine is disposed");
    }
  };

  const clearResources = (dispose: boolean): void => {
    const wrappers = collectRetainedParagraphWrappers(retained);
    for (const candidate of pendingFormalCandidates) {
      for (const wrapper of collectFlowCandidateParagraphWrappers(
        candidate.flowCandidates,
      )) {
        wrappers.add(wrapper);
      }
    }
    const drafts = [...pendingDraftCandidates];
    if (presentedDraftCandidate !== null) drafts.push(presentedDraftCandidate);
    // Revoke ownership before callbacks can re-enter the engine. The store
    // invalidates in-flight builds as well as already registered candidates.
    retained = new Map();
    pendingFormalCandidates.clear();
    pendingDraftCandidates.clear();
    presentedDraftCandidate = null;
    const errors = runSurfaceCleanupCallbacks([
      () => (dispose ? paragraphStore.dispose() : paragraphStore.reset()),
      ...[...wrappers].map((wrapper) => () => wrapper.dispose()),
      ...drafts.map((draft) => () => draft.disposeValue()),
    ]);
    if (errors.length > 0) {
      throw new AggregateError(errors, "Canvas flow resource cleanup failed");
    }
  };

  return {
    derive(input): CanvasDocumentFlowCandidate {
      assertLive();
      for (const stale of pendingFormalCandidates) {
        disposeCandidateOnlyParagraphWrappers(stale.flowCandidates, retained);
      }
      pendingFormalCandidates.clear();
      for (const stale of pendingDraftCandidates) {
        paragraphStore.discard(stale.paragraphCandidate);
        stale.disposeValue();
      }
      pendingDraftCandidates.clear();

      const flowCandidates: FlowCandidate[] = [];
      const requestedFlowIds = new Set<string>();
      let result:
        | {
            readonly composer: AnyCanvasDocumentComposerContribution | null;
            readonly source: CanvasDocumentSource<unknown>;
          }
        | undefined;
      let paragraphCandidate: ParagraphArtifactCandidate;
      try {
        paragraphCandidate = paragraphStore.derive(
          options.graphicsProvider.fontRevision,
          "formal",
          (paragraphArtifacts) => {
            result = input.editorState.read(() => {
              const root = $getRoot();
              const rootChildren = root.getChildren();
              const composer = selectDocumentComposer(
                rootChildren,
                options.registry,
              );
              const context: CanvasDocumentSpecContext = Object.freeze({
                requestFlow(request: CanvasFlowRequest): CanvasFlowArtifact {
                  validateFlowRequest(request, requestedFlowIds);
                  requestedFlowIds.add(request.id);
                  const candidate = deriveFlow(
                    request,
                    input,
                    input.forceFull === true
                      ? undefined
                      : retained.get(request.id),
                    options,
                    paragraphArtifacts,
                  );
                  flowCandidates.push(candidate);
                  return candidate.flow;
                },
              });

              const documentSpec =
                composer === null
                  ? createContinuousDocumentSpec(root, context, input)
                  : composer.createDocumentSpec(
                      rootChildren.filter($isElementNode),
                      context,
                    );
              const source = Object.freeze({
                spec: documentSpec,
                flows: Object.freeze(
                  flowCandidates.map((candidate) => candidate.flow),
                ),
              });
              return { composer, source };
            });
          },
        );
      } catch (error) {
        const errors = runSurfaceCleanupCallbacks([
          () => disposeCandidateOnlyParagraphWrappers(flowCandidates, retained),
        ]);
        if (errors.length > 0) {
          throw new AggregateError(
            [error, ...errors],
            "Canvas flow derivation cleanup failed",
          );
        }
        throw error;
      }
      if (result === undefined) {
        paragraphStore.discard(paragraphCandidate);
        throw new Error("Canvas flow derivation produced no document source");
      }

      const changedBlockKeys = new Set<string>();
      const intrinsicChangedBlockKeys = new Set<string>();
      const changedFlowIds = new Set<string>();
      let projectedUnitCount = 0;
      for (const flow of flowCandidates) {
        projectedUnitCount += flow.projectedUnitCount;
        if (flow.changedBlockKeys.size > 0) {
          changedFlowIds.add(flow.flow.id);
          flow.changedBlockKeys.forEach((key) => changedBlockKeys.add(key));
        }
        flow.intrinsicChangedBlockKeys.forEach((key) =>
          intrinsicChangedBlockKeys.add(key),
        );
      }
      for (const [flowId, previous] of retained) {
        if (!requestedFlowIds.has(flowId)) {
          changedFlowIds.add(flowId);
          const previousLayout = getCanvasFlowLayout(previous.flow);
          previousLayout.blocks.forEach((block) =>
            changedBlockKeys.add(block.key),
          );
          previousLayout.blocks.forEach((block) =>
            intrinsicChangedBlockKeys.add(block.key),
          );
        }
      }

      const candidate = Object.freeze({
        editorState: input.editorState,
        composer: result.composer,
        source: result.source,
        changedBlockKeys,
        intrinsicChangedBlockKeys,
        changedFlowIds,
        projectedUnitCount,
        retainedFlowCount: flowCandidates.length,
        flowCandidates: Object.freeze(flowCandidates),
        paragraphCandidate,
      });
      pendingFormalCandidates.add(candidate);
      return candidate;
    },

    deriveDraft<T>(
      build: (context: ParagraphArtifactBuildContext) => T,
      disposeValue: (value: T) => void,
    ): CanvasDocumentDraftCandidate<T> {
      assertLive();
      for (const stale of pendingDraftCandidates) {
        paragraphStore.discard(stale.paragraphCandidate);
        stale.disposeValue();
      }
      pendingDraftCandidates.clear();
      let value: T | undefined;
      let built = false;
      let paragraphCandidate: ParagraphArtifactCandidate;
      try {
        paragraphCandidate = paragraphStore.derive(
          options.graphicsProvider.fontRevision,
          "draft",
          (context) => {
            value = build(context);
            built = true;
          },
        );
      } catch (error) {
        if (built) {
          const errors = runSurfaceCleanupCallbacks([
            () => disposeValue(value as T),
          ]);
          if (errors.length > 0) {
            throw new AggregateError(
              [error, ...errors],
              "Canvas draft derivation cleanup failed",
            );
          }
        }
        throw error;
      }
      if (!built) {
        paragraphStore.discard(paragraphCandidate);
        throw new Error("Canvas draft derivation produced no value");
      }
      let disposedValue = false;
      const candidate = Object.freeze({
        value: value as T,
        paragraphCandidate,
        disposeValue: () => {
          if (disposedValue) {
            return;
          }
          disposedValue = true;
          disposeValue(value as T);
        },
      });
      pendingDraftCandidates.add(candidate);
      return candidate;
    },

    accept(candidate): boolean {
      if (!pendingFormalCandidates.has(candidate)) return false;
      const next = new Map(
        candidate.flowCandidates.map((flow) => [
          flow.flow.id,
          Object.freeze({
            flow: flow.flow,
            signature: flow.signature,
            units: flow.units,
          }),
        ]),
      );
      const previous = retained;
      const previousWrappers = collectRetainedParagraphWrappers(previous);
      const nextWrappers = collectRetainedParagraphWrappers(next);
      // The store publishes before retiring old native resources. Transfer
      // matching wrapper ownership before those release callbacks can reenter.
      pendingFormalCandidates.delete(candidate);
      retained = next;
      let accepted = false;
      const errors: unknown[] = [];
      try {
        accepted = paragraphStore.accept(candidate.paragraphCandidate);
      } catch (error) {
        errors.push(error);
      }
      const restorePrevious =
        !accepted && errors.length === 0 && retained === next;
      if (restorePrevious) retained = previous;
      const released = restorePrevious ? nextWrappers : previousWrappers;
      const preserved = restorePrevious ? previousWrappers : nextWrappers;
      errors.push(
        ...runSurfaceCleanupCallbacks(
          [...released]
            .filter((wrapper) => !preserved.has(wrapper))
            .map((wrapper) => () => wrapper.dispose()),
        ),
      );
      if (errors.length === 1) throw errors[0];
      if (errors.length > 1) {
        throw new AggregateError(errors, "Canvas flow acceptance failed", {
          cause: errors[0],
        });
      }
      return accepted && retained === next && !paragraphStore.disposed;
    },

    acquireDraft(candidate): boolean {
      if (!pendingDraftCandidates.has(candidate)) return false;
      const previous = presentedDraftCandidate;
      const previousLease = paragraphStore.getFrameLease();
      pendingDraftCandidates.delete(candidate);
      presentedDraftCandidate = candidate;
      let lease: ReturnType<typeof paragraphStore.acquireFrameLease> = null;
      const errors: unknown[] = [];
      try {
        lease = paragraphStore.acquireFrameLease(candidate.paragraphCandidate);
      } catch (error) {
        errors.push(error);
      }
      const acquired = lease !== null && presentedDraftCandidate === candidate;
      // A failed release may throw after the store has installed this lease.
      // Recover only our ticket; a reentrant newer lease belongs to its caller.
      if (errors.length > 0 && !paragraphStore.disposed) {
        const currentLease = paragraphStore.getFrameLease();
        if (currentLease?.ticket === candidate.paragraphCandidate.ticket)
          lease = currentLease;
      }
      const restorePrevious =
        !acquired &&
        presentedDraftCandidate === candidate &&
        previousLease !== null &&
        !previousLease.released;
      if (!acquired && presentedDraftCandidate === candidate)
        presentedDraftCandidate = restorePrevious ? previous : null;
      errors.push(
        ...runSurfaceCleanupCallbacks([
          () => {
            if (!acquired) lease?.release();
          },
          () => {
            if (!acquired) candidate.disposeValue();
          },
          () => {
            if (!restorePrevious) previous?.disposeValue();
          },
        ]),
      );
      if (errors.length === 1) throw errors[0];
      if (errors.length > 1) {
        throw new AggregateError(errors, "Canvas draft acquisition failed", {
          cause: errors[0],
        });
      }
      return (
        acquired &&
        presentedDraftCandidate === candidate &&
        !paragraphStore.disposed
      );
    },

    discard(candidate): void {
      paragraphStore.discard(candidate.paragraphCandidate);
      if ("flowCandidates" in candidate) {
        pendingFormalCandidates.delete(candidate);
        disposeCandidateOnlyParagraphWrappers(
          candidate.flowCandidates,
          retained,
        );
      } else {
        pendingDraftCandidates.delete(candidate);
        candidate.disposeValue();
      }
    },

    invalidateCandidates(): void {
      const formalCandidates = [...pendingFormalCandidates];
      const draftCandidates = [...pendingDraftCandidates];
      const retainedWrappers = collectRetainedParagraphWrappers(retained);
      const wrappers = collectFlowCandidateParagraphWrappers(
        formalCandidates.flatMap((candidate) => candidate.flowCandidates),
      );
      pendingFormalCandidates.clear();
      pendingDraftCandidates.clear();
      const errors = runSurfaceCleanupCallbacks([
        () => {
          if (!paragraphStore.disposed) paragraphStore.invalidateCandidates();
        },
        ...[...wrappers]
          .filter((wrapper) => !retainedWrappers.has(wrapper))
          .map((wrapper) => () => wrapper.dispose()),
        ...draftCandidates.map((candidate) => () => candidate.disposeValue()),
      ]);
      if (errors.length > 0) {
        throw new AggregateError(errors, "Canvas candidate cleanup failed");
      }
    },

    releaseDraft(): void {
      const previous = presentedDraftCandidate;
      presentedDraftCandidate = null;
      const errors = runSurfaceCleanupCallbacks([
        () => paragraphStore.releaseFrameLease(),
        () => previous?.disposeValue(),
      ]);
      if (errors.length > 0) {
        throw new AggregateError(errors, "Canvas draft cleanup failed");
      }
    },

    reset(): void {
      assertLive();
      clearResources(false);
    },

    dispose(): void {
      if (!paragraphStore.disposed) clearResources(true);
    },
  };
}

function selectDocumentComposer(
  rootChildren: readonly LexicalNode[],
  registry: CanvasSurfaceRegistry,
): AnyCanvasDocumentComposerContribution | null {
  const composers = registry.getDocumentComposers();
  if (composers.length === 0 || rootChildren.length === 0) {
    return null;
  }
  const matched = new Set<AnyCanvasDocumentComposerContribution>();
  for (const child of rootChildren) {
    const composer = registry.getDocumentComposer(child.getType());
    if (composer !== undefined) {
      matched.add(composer);
    }
  }
  if (matched.size === 0) {
    return null;
  }
  if (matched.size !== 1) {
    throw new Error(
      "Canvas Root children resolve to more than one document layout provider",
    );
  }
  const composer = [...matched][0]!;
  if (rootChildren.some((child) => !(child instanceof composer.ownerNode))) {
    throw new Error(
      `Canvas document composer ${composer.id} requires every Root child to be ${composer.ownerNode.getType()}`,
    );
  }
  return composer;
}

function createContinuousDocumentSpec(
  root: RootNode,
  context: CanvasDocumentSpecContext,
  input: {
    readonly contentWidth: number;
    readonly padding: number;
  },
): null {
  context.requestFlow({
    id: "core:continuous",
    storyId: "core:body",
    root,
    inlineSize: input.contentWidth,
    padding: input.padding,
  });
  return null;
}

function deriveFlow(
  request: CanvasFlowRequest,
  input: {
    readonly lineHeight: number;
    readonly blockGap: number;
    readonly dirtyNodeKeys?: ReadonlySet<string>;
  },
  previous: RetainedFlow | undefined,
  options: {
    readonly registry: CanvasSurfaceRegistry;
    readonly unsupportedNodePolicy: UnsupportedNodePolicy;
    readonly graphicsProvider: CanvasGraphicsProvider;
    readonly textStyle: TextStyleSpec;
    readonly paragraphStyle?: ParagraphStyleSpec;
  },
  paragraphArtifacts: ParagraphArtifactBuildContext,
): FlowCandidate {
  const padding = request.padding ?? 0;
  const signature: FlowSignature = Object.freeze({
    rootKey: request.root.getKey(),
    storyId: request.storyId,
    contentWidth: request.inlineSize,
    padding,
    lineHeight: input.lineHeight,
    blockGap: input.blockGap,
    fontRevision: options.graphicsProvider.fontRevision,
    typographyFingerprint: encodeStableIdentity({
      textStyle: options.textStyle,
      paragraphStyle: options.paragraphStyle ?? null,
    } as unknown as StableIdentityValue),
  });
  const compatible =
    previous !== undefined && sameFlowSignature(previous.signature, signature);
  const previousUnits = compatible
    ? new Map(previous.units.map((unit) => [unit.rootKey, unit]))
    : new Map<string, FlowUnitRecord>();
  const layoutOptions: LayoutOptions = {
    contentWidth: request.inlineSize,
    padding,
    lineHeight: input.lineHeight,
    blockGap: input.blockGap,
    graphicsProvider: options.graphicsProvider,
    paragraphArtifacts,
    textStyle: options.textStyle,
    ...(options.paragraphStyle === undefined
      ? {}
      : { paragraphStyle: options.paragraphStyle }),
  };
  const records: FlowUnitRecord[] = [];
  const changedBlockKeys = new Set<string>();
  const dirtyUnitRootKeys = compatible
    ? resolveDirtyFlowUnitRootKeys(
        request.root,
        previous!.units,
        input.dirtyNodeKeys,
      )
    : EMPTY_DIRTY_UNIT_ROOT_KEYS;
  let projectedUnitCount = 0;

  for (const child of request.root.getChildren()) {
    const old = previousUnits.get(child.getKey());
    if (
      old !== undefined &&
      old.rootType === child.getType() &&
      !dirtyUnitRootKeys.has(child.getKey())
    ) {
      retainParagraphResources(old.layout.blocks, paragraphArtifacts);
      records.push(old);
      previousUnits.delete(child.getKey());
      continue;
    }
    old?.layout.blocks.forEach((block) => changedBlockKeys.add(block.key));
    const layout = layoutCanvasProjectionUnit(
      projectCanvasNodeUnit(
        child,
        options.registry,
        options.unsupportedNodePolicy,
      ),
      layoutOptions,
      old?.rootType === child.getType() &&
        old.layout.projection.projection.kind === "block-grid" &&
        input.dirtyNodeKeys !== undefined
        ? {
            unit: old.layout,
            dirtyNodeKeys: input.dirtyNodeKeys,
            retainParagraphResources: (blocks) =>
              retainParagraphResources(blocks, paragraphArtifacts),
          }
        : undefined,
    );
    layout.blocks.forEach((block) => changedBlockKeys.add(block.key));
    records.push(
      Object.freeze({
        rootKey: child.getKey(),
        rootType: child.getType(),
        sourceKeys: collectSubtreeKeys(child),
        layout,
      }),
    );
    previousUnits.delete(child.getKey());
    projectedUnitCount += 1;
  }
  previousUnits.forEach((record) =>
    record.layout.blocks.forEach((block) => changedBlockKeys.add(block.key)),
  );

  const units = Object.freeze(records.map((record) => record.layout));
  const previousFlowLayout =
    previous === undefined ? undefined : getCanvasFlowLayout(previous.flow);
  const unchangedFlow =
    compatible &&
    projectedUnitCount === 0 &&
    previousUnits.size === 0 &&
    sameUnitOrder(previous!.units, records);
  if (unchangedFlow && previousFlowLayout !== undefined) {
    retainFloatWrappedParagraphResources(
      previousFlowLayout.blocks,
      paragraphArtifacts,
    );
  }
  const layout = unchangedFlow
    ? previousFlowLayout!
    : composeCanvasFlowLayout(
        units,
        layoutOptions,
        compatible
          ? {
              units: previous!.units.map((unit) => unit.layout),
              layout: previousFlowLayout!,
            }
          : undefined,
      );
  if (!compatible) {
    previousFlowLayout?.blocks.forEach((block) =>
      changedBlockKeys.add(block.key),
    );
    layout.blocks.forEach((block) => changedBlockKeys.add(block.key));
  }
  const intrinsicChangedBlockKeys = new Set(changedBlockKeys);
  if (compatible && layout !== previousFlowLayout) {
    markMovedBlocks(previousFlowLayout!, layout, changedBlockKeys);
    for (const block of layout.blocks) {
      const prevIndex = previousFlowLayout!.blockIndex.indexByKey.get(
        block.key,
      );
      const prevBlock =
        prevIndex === undefined
          ? undefined
          : previousFlowLayout!.blocks[prevIndex];
      if (
        prevBlock !== undefined &&
        (prevBlock.paragraph !== block.paragraph ||
          prevBlock.floatWrapped !== block.floatWrapped)
      ) {
        intrinsicChangedBlockKeys.add(block.key);
      }
    }
  }
  const source = createFlowSourceMetadata(request.root.getKey(), records);
  const dependencies = createFlowDependencyMetadata(source);

  return Object.freeze({
    flow: createCanvasFlowArtifact({
      id: request.id,
      storyId: request.storyId,
      source,
      dependencies,
      layout,
      visualExtents: Object.freeze({
        bounds: canvasFlowPaintBounds(layout),
      }),
    }),
    signature,
    units: Object.freeze(records),
    changedBlockKeys,
    intrinsicChangedBlockKeys,
    projectedUnitCount,
  });
}

const EMPTY_DIRTY_UNIT_ROOT_KEYS: ReadonlySet<string> = Object.freeze(
  new Set<string>(),
);

/** Resolve dirty Lexical identities to this flow's independently reusable units once. */
function resolveDirtyFlowUnitRootKeys(
  flowRoot: ElementNode,
  previousUnits: readonly FlowUnitRecord[],
  dirtyNodeKeys: ReadonlySet<string> | undefined,
): ReadonlySet<string> {
  if (dirtyNodeKeys === undefined || dirtyNodeKeys.size === 0) {
    return EMPTY_DIRTY_UNIT_ROOT_KEYS;
  }
  const unitKeys = new Set<string>();
  let previousUnitBySourceKey: Map<string, string> | undefined;
  for (const key of dirtyNodeKeys) {
    const liveUnitKey = directFlowChildKeyForNode($getNodeByKey(key), flowRoot);
    if (liveUnitKey !== null) {
      unitKeys.add(liveUnitKey);
    }
    // A moved node can belong to a different live unit while its previous unit
    // still needs invalidation. Resolve both owners without re-iterating the
    // caller's dirty set once per document unit.
    if (previousUnitBySourceKey === undefined) {
      previousUnitBySourceKey = new Map();
      for (const unit of previousUnits) {
        for (const sourceKey of unit.sourceKeys) {
          previousUnitBySourceKey.set(sourceKey, unit.rootKey);
        }
      }
    }
    const previousUnitKey = previousUnitBySourceKey.get(key);
    if (previousUnitKey !== undefined) {
      unitKeys.add(previousUnitKey);
    }
  }
  return unitKeys;
}

function directFlowChildKeyForNode(
  node: LexicalNode | null,
  flowRoot: ElementNode,
): string | null {
  let current = node;
  while (current !== null) {
    const parent = current.getParent();
    if (parent?.getKey() === flowRoot.getKey()) {
      return current.getKey();
    }
    current = parent;
  }
  return null;
}

function collectSubtreeKeys(root: LexicalNode): ReadonlySet<string> {
  const keys = new Set<string>();
  const visit = (node: LexicalNode): void => {
    keys.add(node.getKey());
    if ($isElementNode(node)) {
      node.getChildren().forEach(visit);
    }
  };
  visit(root);
  return keys;
}

function markMovedBlocks(
  previous: FlowLayoutArtifact,
  next: FlowLayoutArtifact,
  changed: Set<string>,
): void {
  const previousByKey = new Map(
    previous.blocks.map((block) => [block.key, block]),
  );
  for (const block of next.blocks) {
    const old = previousByKey.get(block.key);
    if (
      old === undefined ||
      old.box.marginBox.x !== block.box.marginBox.x ||
      old.box.marginBox.y !== block.box.marginBox.y ||
      old.box.marginBox.width !== block.box.marginBox.width ||
      old.box.marginBox.height !== block.box.marginBox.height
    ) {
      changed.add(block.key);
    }
    previousByKey.delete(block.key);
  }
  previousByKey.forEach((block) => changed.add(block.key));
}

function createFlowSourceMetadata(
  rootKey: string,
  records: readonly FlowUnitRecord[],
): CanvasFlowArtifact["source"] {
  return Object.freeze({
    rootKey,
    units: Object.freeze(
      records.map((record) =>
        Object.freeze({
          key: record.rootKey,
          nodeType: record.rootType,
          sourceNodeKeys: Object.freeze([...record.sourceKeys]),
          objectKeys: Object.freeze(
            collectLayoutObjectKeys(record.layout.blocks),
          ),
        }),
      ),
    ),
  });
}

function createFlowDependencyMetadata(
  source: CanvasFlowArtifact["source"],
): CanvasFlowArtifact["dependencies"] {
  const sourceNodeKeys = new Set<string>([source.rootKey]);
  const objectKeys = new Set<string>();
  const unitKeyByObjectKey = new Map<string, string>();
  for (const unit of source.units) {
    unit.sourceNodeKeys.forEach((key) => sourceNodeKeys.add(key));
    for (const objectKey of unit.objectKeys) {
      const previousOwner = unitKeyByObjectKey.get(objectKey);
      if (previousOwner !== undefined) {
        throw new Error(
          `Canvas flow object ${objectKey} belongs to both ${previousOwner} and ${unit.key}`,
        );
      }
      objectKeys.add(objectKey);
      unitKeyByObjectKey.set(objectKey, unit.key);
    }
  }
  return Object.freeze({
    sourceNodeKeys: snapshotReadonlySet(sourceNodeKeys),
    objectKeys: snapshotReadonlySet(objectKeys),
    unitKeyByObjectKey: snapshotReadonlyMap(unitKeyByObjectKey),
  });
}

function collectLayoutObjectKeys(
  blocks: readonly UnpositionedBlock[],
): string[] {
  const result: string[] = [];
  const visit = (block: UnpositionedBlock): void => {
    result.push(block.key);
    for (const cell of block.grid?.cells ?? []) {
      cell.intrinsicBlocks.forEach(visit);
    }
  };
  blocks.forEach(visit);
  return result;
}

function sameUnitOrder(
  previous: readonly FlowUnitRecord[],
  next: readonly FlowUnitRecord[],
): boolean {
  return (
    previous.length === next.length &&
    previous.every((unit, index) => unit === next[index])
  );
}

function sameFlowSignature(left: FlowSignature, right: FlowSignature): boolean {
  return (
    left.rootKey === right.rootKey &&
    left.storyId === right.storyId &&
    left.contentWidth === right.contentWidth &&
    left.padding === right.padding &&
    left.lineHeight === right.lineHeight &&
    left.blockGap === right.blockGap &&
    left.fontRevision === right.fontRevision &&
    left.typographyFingerprint === right.typographyFingerprint
  );
}

function validateFlowRequest(
  request: CanvasFlowRequest,
  requestedIds: ReadonlySet<string>,
): void {
  if (request.id.trim().length === 0 || request.storyId.trim().length === 0) {
    throw new Error("Canvas layout flow id and storyId must not be empty");
  }
  if (requestedIds.has(request.id)) {
    throw new Error(`Canvas layout flow id ${request.id} is duplicated`);
  }
  if (!Number.isFinite(request.inlineSize) || request.inlineSize <= 0) {
    throw new RangeError(
      `Canvas layout flow ${request.id} inlineSize must be positive and finite`,
    );
  }
  if (
    request.padding !== undefined &&
    (!Number.isFinite(request.padding) || request.padding < 0)
  ) {
    throw new RangeError(
      `Canvas layout flow ${request.id} padding must be non-negative and finite`,
    );
  }
}

function retainParagraphResources(
  blocks: readonly UnpositionedBlock[],
  context: ParagraphArtifactBuildContext,
): void {
  const retain = (resource: UnpositionedBlock["paragraphResource"]): void => {
    if (resource === undefined) {
      return;
    }
    const artifact = context.reuse(resource.key, resource.fingerprint);
    if (artifact !== resource.artifact) {
      throw new Error(
        `Accepted paragraph resource ${resource.key} is unavailable for an unchanged Canvas flow unit`,
      );
    }
  };
  const retainInline = (
    paragraph: NonNullable<UnpositionedBlock["paragraph"]>,
  ): void => {
    for (const band of paragraph.bands ?? []) {
      retain(band.paragraphResource);
      retainInline(band.paragraph);
    }
    for (const context of paragraph.inlineContexts ?? []) {
      retain(context.paragraphResource);
      retainInline(context.paragraph);
    }
  };
  const visit = (block: UnpositionedBlock): void => {
    retain(block.paragraphResource);
    if (block.paragraph !== undefined) retainInline(block.paragraph);
    retain(block.marker?.paragraphResource);
    for (const atom of block.atomRuns ?? []) {
      for (const paragraph of atomVisualParagraphs(atom.visualLayout)) {
        retain(paragraph.paragraphResource);
      }
    }
    for (const cell of block.grid?.cells ?? []) {
      cell.intrinsicBlocks.forEach(visit);
    }
  };
  blocks.forEach(visit);
}

function retainFloatWrappedParagraphResources(
  blocks: readonly FlowLayoutArtifact["blocks"][number][],
  context: ParagraphArtifactBuildContext,
): void {
  const retain = (resource: UnpositionedBlock["paragraphResource"]): void => {
    if (resource === undefined) return;
    const artifact = context.reuse(resource.key, resource.fingerprint);
    if (artifact !== resource.artifact) {
      throw new Error(
        `Accepted paragraph resource ${resource.key} is unavailable for an unchanged float-wrapped Canvas block`,
      );
    }
  };
  const retainNested = (
    paragraph: NonNullable<UnpositionedBlock["paragraph"]>,
  ): void => {
    for (const band of paragraph.bands ?? []) {
      retain(band.paragraphResource);
      retainNested(band.paragraph);
    }
    for (const inline of paragraph.inlineContexts ?? []) {
      retain(inline.paragraphResource);
      retainNested(inline.paragraph);
    }
  };
  for (const block of blocks) {
    if (block.floatWrapped !== true || block.paragraph === undefined) continue;
    retain(block.paragraphResource);
    retainNested(block.paragraph);
  }
}

type RetainedParagraphWrapper = NonNullable<UnpositionedBlock["paragraph"]>;

function collectFlowCandidateParagraphWrappers(
  candidates: readonly FlowCandidate[],
): Set<RetainedParagraphWrapper> {
  const wrappers = collectFlowUnitParagraphWrappers(
    candidates.flatMap((candidate) => candidate.units),
  );
  for (const candidate of candidates) {
    addPositionedFloatWrappers(getCanvasFlowLayout(candidate.flow), wrappers);
  }
  return wrappers;
}

function collectRetainedParagraphWrappers(
  flows: ReadonlyMap<string, RetainedFlow>,
): Set<RetainedParagraphWrapper> {
  const wrappers = collectFlowUnitParagraphWrappers(
    [...flows.values()].flatMap((flow) => flow.units),
  );
  for (const flow of flows.values()) {
    addPositionedFloatWrappers(getCanvasFlowLayout(flow.flow), wrappers);
  }
  return wrappers;
}

function addPositionedFloatWrappers(
  layout: FlowLayoutArtifact,
  wrappers: Set<RetainedParagraphWrapper>,
): void {
  const addParagraph = (paragraph: RetainedParagraphWrapper): void => {
    wrappers.add(paragraph);
    for (const band of paragraph.bands ?? []) addParagraph(band.paragraph);
    for (const context of paragraph.inlineContexts ?? [])
      addParagraph(context.paragraph);
  };
  for (const block of layout.blocks) {
    if (block.floatWrapped === true && block.paragraph !== undefined) {
      addParagraph(block.paragraph);
    }
  }
}

function collectFlowUnitParagraphWrappers(
  records: readonly FlowUnitRecord[],
): Set<RetainedParagraphWrapper> {
  const wrappers = new Set<RetainedParagraphWrapper>();
  const addParagraph = (paragraph: RetainedParagraphWrapper): void => {
    wrappers.add(paragraph);
    for (const band of paragraph.bands ?? []) addParagraph(band.paragraph);
    for (const context of paragraph.inlineContexts ?? [])
      addParagraph(context.paragraph);
  };
  const visit = (block: UnpositionedBlock): void => {
    if (block.paragraph !== undefined) {
      addParagraph(block.paragraph);
    }
    if (block.marker !== undefined) {
      wrappers.add(block.marker.paragraph);
    }
    for (const atom of block.atomRuns ?? []) {
      for (const paragraph of atomVisualParagraphs(atom.visualLayout)) {
        wrappers.add(paragraph.paragraph);
      }
    }
    for (const cell of block.grid?.cells ?? []) {
      cell.intrinsicBlocks.forEach(visit);
    }
  };
  for (const record of records) {
    record.layout.blocks.forEach(visit);
  }
  return wrappers;
}

function disposeCandidateOnlyParagraphWrappers(
  candidates: readonly FlowCandidate[],
  retained: ReadonlyMap<string, RetainedFlow>,
): void {
  const retainedWrappers = collectRetainedParagraphWrappers(retained);
  for (const wrapper of collectFlowCandidateParagraphWrappers(candidates)) {
    if (!retainedWrappers.has(wrapper)) {
      wrapper.dispose();
    }
  }
}
