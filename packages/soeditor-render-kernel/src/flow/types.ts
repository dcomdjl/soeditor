import type { CanvasSourceKey } from "../shared/source-key.js";

const canvasFlowArtifactBrand: unique symbol = Symbol(
  "@soeditor/render-kernel/CanvasFlowArtifact",
);

export type { CanvasSourceKey } from "../shared/source-key.js";

/** Stable source ownership captured while Lexical is readable. */
export interface CanvasFlowSourceUnit {
  readonly key: CanvasSourceKey;
  readonly nodeType: string;
  readonly sourceNodeKeys: readonly CanvasSourceKey[];
  readonly objectKeys: readonly CanvasSourceKey[];
}

export interface CanvasFlowSourceMetadata {
  readonly rootKey: CanvasSourceKey;
  readonly units: readonly CanvasFlowSourceUnit[];
}

/**
 * Product-neutral dependency index for invalidation and ownership queries.
 * It contains immutable identities only, never live Lexical nodes.
 */
export interface CanvasFlowDependencyMetadata {
  readonly sourceNodeKeys: ReadonlySet<CanvasSourceKey>;
  readonly objectKeys: ReadonlySet<CanvasSourceKey>;
  readonly unitKeyByObjectKey: ReadonlyMap<CanvasSourceKey, CanvasSourceKey>;
}

/** Product-safe structural geometry summary for one Kernel-owned flow layout. */
export interface CanvasFlowMetrics {
  readonly inlineSize: number;
  readonly blockSize: number;
  readonly lineHeight: number;
}

/**
 * Product-facing opaque flow handle. Raw layout backing is intentionally kept
 * out of this protocol module so fragmentation/composition types do not depend
 * back on layout implementation.
 */
export interface CanvasFlowArtifact {
  readonly [canvasFlowArtifactBrand]: true;
  readonly id: string;
  readonly storyId: string;
  readonly source: CanvasFlowSourceMetadata;
  readonly dependencies: CanvasFlowDependencyMetadata;
  readonly metrics: CanvasFlowMetrics;
}

export function createCanvasFlowProtocolSnapshot(input: {
  readonly id: string;
  readonly storyId: string;
  readonly source: CanvasFlowSourceMetadata;
  readonly dependencies: CanvasFlowDependencyMetadata;
  readonly metrics: CanvasFlowMetrics;
}): CanvasFlowArtifact {
  return Object.freeze({
    [canvasFlowArtifactBrand]: true as const,
    id: input.id,
    storyId: input.storyId,
    source: input.source,
    dependencies: input.dependencies,
    metrics: Object.freeze({
      inlineSize: input.metrics.inlineSize,
      blockSize: input.metrics.blockSize,
      lineHeight: input.metrics.lineHeight,
    }),
  });
}
