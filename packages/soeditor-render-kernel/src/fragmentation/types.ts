import type { CanvasFlowArtifact, CanvasSourceKey } from "../flow/types.js";
import type { CanvasFlowFragmentArtifact } from "../flow/fragment-artifact.js";
import type {
  GridContinuation,
  GridFragmentDiagnostic,
} from "./grid-fragment-types.js";

/** Whether a boundary after a placed fragment is optional or mandatory. */
export type CanvasBreakOpportunityKind = "automatic" | "forced";

/**
 * A product-neutral finite or unbounded layout container.
 *
 * `rect` is expressed in the eventual target's local logical coordinates.
 * An unbounded fragmentainer still has a finite inline size; its block extent
 * is resolved from placed fragments.
 */
export interface CanvasFragmentainerSpec {
  readonly id: string;
  readonly rect: Readonly<{
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  }>;
  readonly blockSize: number | "unbounded";
  readonly writingMode: "horizontal-tb";
}

/**
 * Opaque, versioned continuation owned by one node fragmentation protocol.
 *
 * The payload is disposable derived state. It must not contain a live
 * LexicalNode, DOM object, Canvas object, or backend resource wrapper.
 */
export interface CanvasContinuationToken<TPayload = unknown> {
  readonly ownerKey: CanvasSourceKey;
  readonly protocol: string;
  readonly version: number;
  readonly fingerprint: string;
  readonly payload: TPayload;
}

/**
 * Stable logical position in one flow. The source implementation owns the
 * meaning of `opportunityId`; Core only validates identity and progress.
 */
export interface CanvasFlowCursor<TContinuation = unknown> {
  readonly flowId: string;
  readonly objectKey: CanvasSourceKey;
  readonly opportunityId: string;
  readonly fingerprint: string;
  readonly continuation?: CanvasContinuationToken<TContinuation>;
}

/**
 * Generic break constraints. Product packages may persist their own richer
 * policy and project it to this DTO for the fragmentation engine.
 */
export interface CanvasFragmentBreakPolicy {
  readonly breakBefore: "auto" | "forced";
  readonly breakInside: "auto" | "avoid";
  readonly keepWithNext: boolean;
  readonly minimumStartUnits: number;
  readonly minimumEndUnits: number;
}

export const DEFAULT_CANVAS_FRAGMENT_BREAK_POLICY: CanvasFragmentBreakPolicy =
  Object.freeze({
    breakBefore: "auto",
    breakInside: "auto",
    keepWithNext: false,
    minimumStartUnits: 1,
    minimumEndUnits: 1,
  });

/**
 * One node-owned local fragment. `payload` is interpreted by the scene/layout
 * layer that produced the source; the generic engine only owns sequencing and
 * block-size accounting.
 */
export interface CanvasLayoutFragment<TPayload = unknown> {
  readonly id: string;
  readonly flowId: string;
  readonly ownerKey: CanvasSourceKey;
  readonly blockSize: number;
  readonly payload: TPayload;
}

export interface CanvasNodeFragmentRequest<TContinuation = unknown> {
  readonly cursor: CanvasFlowCursor<TContinuation>;
  readonly fragmentainer: CanvasFragmentainerSpec;
  readonly remainingBlockSize: number | "unbounded";
  readonly isFragmentainerEmpty: boolean;
  /**
   * Core sets this only after an empty fragmentainer received `defer`.
   * The fragmenter must then return a placed overflow fragment or throw.
   */
  readonly forcePlacement: boolean;
}

export type CanvasNodeFragmentResult<
  TFragmentPayload = unknown,
  TContinuation = unknown,
> =
  | Readonly<{
      readonly kind: "placed";
      readonly fragment: CanvasLayoutFragment<TFragmentPayload>;
      readonly nextCursor: CanvasFlowCursor<TContinuation> | null;
      readonly breakAfter?: CanvasBreakOpportunityKind;
      /**
       * True only when forced placement on an empty finite fragmentainer
       * intentionally exceeds the remaining block size.
       */
      readonly overflow?: boolean;
    }>
  | Readonly<{
      readonly kind: "defer";
      readonly minimumBlockSize: number;
      readonly reason?: string;
      /** Why a non-empty fragmentainer must close before this object. */
      readonly breakBefore?: "constraint" | "forced";
    }>;

/**
 * Immutable logical flow facade consumed by the generic engine.
 *
 * The source callback is supplied by a sealed Core/default or product node
 * fragmentation contribution. It must be pure for the same request.
 */
export interface CanvasFragmentationSource<
  TFragmentPayload = unknown,
  TContinuation = unknown,
> {
  readonly flowId: string;
  initialCursor(): CanvasFlowCursor<TContinuation> | null;
  fragment(
    request: CanvasNodeFragmentRequest<TContinuation>,
  ): CanvasNodeFragmentResult<TFragmentPayload, TContinuation>;
}

export interface CanvasFragmentationDiagnostic {
  readonly code:
    | "FRAGMENT_OVERFLOW"
    | "FRAGMENTAINER_EXHAUSTED"
    | "FRAGMENT_CONSTRAINT"
    | GridFragmentDiagnostic["code"];
  readonly message: string;
  readonly flowId: string;
  readonly fragmentainerId?: string;
  readonly ownerKey?: CanvasSourceKey;
  readonly constraint?: "keep-together" | "keep-with-next" | "minimum-units";
}

export interface CanvasFragmentainerResult<
  TFragmentPayload = unknown,
  TContinuation = unknown,
> {
  readonly spec: CanvasFragmentainerSpec;
  readonly fragments: readonly CanvasLayoutFragment<TFragmentPayload>[];
  readonly usedBlockSize: number;
  readonly breakCause:
    "content-complete" | "capacity" | "constraint" | "deferred" | "forced";
  readonly startCursor: CanvasFlowCursor<TContinuation>;
  readonly nextCursor: CanvasFlowCursor<TContinuation> | null;
}

/** Disposable result suitable for storage inside a composer artifact. */
export interface CanvasFragmentationArtifact<
  TFragmentPayload = unknown,
  TContinuation = unknown,
> {
  readonly flowId: string;
  readonly fragmentainers: readonly CanvasFragmentainerResult<
    TFragmentPayload,
    TContinuation
  >[];
  readonly diagnostics: readonly CanvasFragmentationDiagnostic[];
  readonly completed: boolean;
  readonly nextCursor: CanvasFlowCursor<TContinuation> | null;
}

export interface CanvasFragmentFlowInput<
  TFragmentPayload = unknown,
  TContinuation = unknown,
> {
  readonly source: CanvasFragmentationSource<TFragmentPayload, TContinuation>;
  fragmentainerAt(index: number): CanvasFragmentainerSpec | null;
  /**
   * Product-neutral incremental stop hook. Returning false accepts the current
   * fragmentainer checkpoint and leaves the artifact incomplete at
   * `result.nextCursor`, without reporting fragmentainer exhaustion.
   */
  shouldContinueAfterFragmentainer?(
    result: CanvasFragmentainerResult<TFragmentPayload, TContinuation>,
    index: number,
  ): boolean;
  /** Defensive limits for malformed third-party fragmenters. */
  readonly maximumFragmentainers?: number;
  readonly maximumFragments?: number;
}

export interface CanvasLinearFlowContinuation {
  readonly objectIndex: number;
  readonly unitIndex: number;
  /** Independent progress of parallel descendants; opaque to composers. */
  readonly grid?: GridContinuation;
}

export interface CanvasLinearFlowFragmentPayload {
  readonly layoutFragment?: CanvasFlowFragmentArtifact;
  readonly sourceStart: number;
  readonly sourceEnd: number;
  readonly startCursor: CanvasFlowCursor<CanvasLinearFlowContinuation>;
  readonly endCursor: CanvasFlowCursor<CanvasLinearFlowContinuation>;
}

export interface CanvasLinearFlowFragment {
  /** Complete physical fragment geometry, including any repeated prefix. */
  readonly layoutFragment?: CanvasFlowFragmentArtifact;
  readonly id: string;
  readonly fragmentainer: CanvasFragmentainerSpec;
  readonly sourceStart: number;
  readonly sourceEnd: number;
  readonly startCursor: CanvasFlowCursor<CanvasLinearFlowContinuation> | null;
  readonly endCursor: CanvasFlowCursor<CanvasLinearFlowContinuation> | null;
  readonly nextCursor: CanvasFlowCursor<CanvasLinearFlowContinuation> | null;
  readonly breakCause: CanvasFragmentainerResult["breakCause"];
}

export interface CanvasLinearFlowCheckpoint {
  readonly layoutFragment?: CanvasFlowFragmentArtifact;
  readonly fragmentainerId: string;
  readonly startCursor: CanvasFlowCursor<CanvasLinearFlowContinuation> | null;
  readonly endCursor: CanvasFlowCursor<CanvasLinearFlowContinuation> | null;
  readonly nextCursor: CanvasFlowCursor<CanvasLinearFlowContinuation> | null;
  readonly breakCause: CanvasFragmentainerResult["breakCause"];
}

export interface CanvasLinearFlowObjectRange {
  readonly first: number;
  readonly last: number;
}

export interface CanvasLinearFlowDependencyIndex {
  get(objectKey: CanvasSourceKey): CanvasLinearFlowObjectRange | undefined;
}

export type CanvasLinearFlowFragmentationMode =
  "full" | "exact-cache" | "geometry-reuse" | "incremental" | "full-fallback";

export interface CanvasLinearFlowFragmentationStats {
  readonly mode: CanvasLinearFlowFragmentationMode;
  readonly totalFragmentainers: number;
  readonly reusedPrefixFragmentainers: number;
  readonly recomputedFragmentainers: number;
  readonly reusedSuffixFragmentainers: number;
  readonly scannedObjects: number;
  readonly scannedUnits: number;
  readonly stablePointReached: boolean;
}

/**
 * Accepted incremental artifact for one flow-local layout.
 * Consumers treat cursor continuations as opaque. Fragmentainer and page
 * positions are never written into the Kernel-owned flow layout.
 */
export interface CanvasLinearFlowFragmentationArtifact {
  readonly flowId: string;
  readonly flow: CanvasFlowArtifact;
  readonly breakPolicies: ReadonlyMap<
    CanvasSourceKey,
    CanvasFragmentBreakPolicy
  >;
  readonly forcedBreakSourceKeys: ReadonlySet<CanvasSourceKey>;
  readonly fragments: readonly CanvasLinearFlowFragment[];
  readonly checkpoints: readonly CanvasLinearFlowCheckpoint[];
  readonly diagnostics: readonly CanvasFragmentationDiagnostic[];
  /** True only when every source unit was consumed by the accepted artifact. */
  readonly completed: boolean;
  /** Opaque resume position when the fragmentainer sequence was exhausted. */
  readonly nextCursor: CanvasFlowCursor<CanvasLinearFlowContinuation> | null;
  readonly dependencyIndex: CanvasLinearFlowDependencyIndex;
  readonly stats: CanvasLinearFlowFragmentationStats;
}

export interface CanvasLinearFlowFragmentationInput {
  readonly flow: CanvasFlowArtifact;
  fragmentainerAt(index: number): CanvasFragmentainerSpec | null;
  /**
   * Optional upper bound on total fragmentainers produced by this pass.
   * Enables viewport-first and time-sliced progressive pagination: callers can
   * pass the returned incomplete artifact as `previousAcceptedArtifact` with a
   * larger budget (or `undefined`) to resume without recomputing earlier pages.
   */
  readonly maxFragmentainers?: number;
  readonly breakPolicies?: ReadonlyMap<
    CanvasSourceKey,
    CanvasFragmentBreakPolicy
  >;
  readonly forcedBreakSourceKeys?: ReadonlySet<CanvasSourceKey>;
  readonly intrinsicChangedObjectKeys?: ReadonlySet<string>;
  readonly previousAcceptedArtifact?: CanvasLinearFlowFragmentationArtifact | null;
}

export type CanvasLinearFlowFragmenter = (
  input: CanvasLinearFlowFragmentationInput,
) => CanvasLinearFlowFragmentationArtifact;
