import type { LayoutRect } from "../shared/geometry.js";
import type { CanvasBoxShadow } from "../style/types.js";
import type { CanvasFlowArtifact, CanvasSourceKey } from "../flow/types.js";
import type { CanvasFlowFragmentArtifact } from "../flow/fragment-artifact.js";
import type {
  CanvasLinearFlowFragmentationArtifact,
  CanvasLinearFlowFragmentationInput,
} from "../fragmentation/types.js";

export type {
  CanvasFlowArtifact,
  CanvasFlowDependencyMetadata,
  CanvasFlowMetrics,
  CanvasFlowSourceMetadata,
  CanvasFlowSourceUnit,
} from "../flow/types.js";
export {
  createCanvasFlowArtifact,
  getCanvasFlowLayout,
  getCanvasFlowVisualExtents,
} from "../flow/artifact.js";
export type { CanvasFlowVisualExtents } from "../flow/artifact.js";

export interface CanvasDocumentSource<TDocumentSpec> {
  readonly spec: TDocumentSpec;
  readonly flows: readonly CanvasFlowArtifact[];
}

export type CanvasPaintTextAlignment = "start" | "center" | "end";

/**
 * Instance-local text for an already laid-out atom. Replacement changes paint
 * only; source geometry and Lexical state remain unchanged.
 */
export interface CanvasPaintTextReplacement {
  readonly atomKey: CanvasSourceKey;
  readonly text: string;
  readonly alignment?: CanvasPaintTextAlignment;
}

/**
 * One logical source interval owned by a physical visual fragment.
 *
 * `start/end` are visual offsets in the source block that produced the range;
 * `sourceStart/sourceEnd` retain the corresponding Lexical-local interval
 * when the visual range was clipped from a larger source node. Keeping both
 * coordinate spaces lets Accepted Scene resolve a logical caret to the one
 * physical continuation that actually owns it without re-running product
 * fragmentation or inspecting live Lexical nodes.
 */
export interface CanvasVisualFragmentSourceRange {
  readonly key: CanvasSourceKey;
  readonly type: "text" | "element";
  readonly start: number;
  readonly end: number;
  readonly sourceStart: number;
  readonly sourceEnd: number;
  readonly mapping: "identity" | "anchor" | "node-boundary";
  readonly boundaryEdge?: "before" | "after";
}

/**
 * Product-neutral descendant-source ownership for one visual fragment.
 *
 * A structural object such as a grid can fragment one outer flow rectangle
 * while different descendant source ranges continue on different physical
 * targets. `sourceRect` remains the geometry authority; this sidecar only
 * answers which logical source identities are owned by this particular
 * visual instance.
 */
export interface CanvasVisualFragmentSourceOwnership {
  readonly ownerKey: CanvasSourceKey;
  readonly sourceRanges: readonly CanvasVisualFragmentSourceRange[];
}

export interface CanvasVisualFragmentPlacement {
  readonly id: string;
  readonly flowId: string;
  readonly fragmentId: string;
  /** Kernel-authenticated independent descendant layout for this visual instance. */
  readonly fragment?: CanvasFlowFragmentArtifact;
  /** Scene-owned paint/source partition; canonical flow geometry stays intact. */
  readonly renderScope?:
    | Readonly<{ readonly kind: "subtree"; readonly key: CanvasSourceKey }>
    | Readonly<{
        readonly kind: "exclude-subtrees";
        readonly keys: readonly CanvasSourceKey[];
      }>;
  /**
   * Optional selection-entry policy for this placed story instance.
   *
   * Omitted placements participate in the normal single-click selection
   * route. A composer may require a double click when the placed story is
   * visible but is not currently the active editing region. This affects
   * selection/input routing only and never changes layout or paint.
   */
  readonly selectionActivation?: "double-click";
  /** Optional plain-text hint shown while the selection-entry policy blocks input. */
  readonly activationHint?: string;
  /** Target-local whitespace activation bounds; never changes source/layout geometry. */
  readonly interactionRect?: LayoutRect;
  /** Immutable flow-local source slice. */
  readonly sourceRect: LayoutRect;
  /** Placement-local clip, if the complete placed fragment is not visible. */
  readonly clip?: LayoutRect;
  /**
   * Explicit forced-overflow policy.
   *
   * `"clip"` requires `clip`, permits `rect` to escape the target while the
   * resulting visible rect remains contained, and lets this canonical
   * placement own complete source coverage even when part of it is invisible.
   * Ordinary clipped instances retain strict visible-source coverage.
   */
  readonly overflow?: "clip";
  /** Target-local placement; the target's scene offset is composed later. */
  readonly rect: LayoutRect;
  /** Optional logical ownership for descendant continuations in this slice. */
  readonly sourceOwnership?: readonly CanvasVisualFragmentSourceOwnership[];
  readonly textReplacements?: readonly CanvasPaintTextReplacement[];
}

/**
 * Typed uniform border painted once inside the complete target bounds by the
 * authoritative target-background command. It is target chrome only and never
 * owns source, layout, hit-test, or placement geometry.
 */
export interface CanvasTargetBorder {
  /** One normalized render color token. */
  readonly color: string;
  /** Positive finite stroke width in target-local logical pixels. */
  readonly width: number;
}

/** Non-interactive target-local filled rectangle, independent of source layout. */
export interface CanvasTargetDecoration {
  /** Omitted decorations paint below content; foreground paints after content. */
  readonly layer?: "foreground";
  readonly opacity?: number;
  readonly rect: LayoutRect;
  readonly color: string;
}

export interface CanvasVisualTargetAppearance {
  /** Non-interactive native view labels, excluded from raster exports. */
  readonly labels?: readonly CanvasTargetLabel[];
  /** Background-pass decorations; clipped to the target raster and damage. */
  readonly decorations?: readonly CanvasTargetDecoration[];
  /** One normalized render color token; gradients and url() are not accepted. */
  readonly background?: string;
  /** Border painted inside the target bounds by the target shell pass. */
  readonly border?: CanvasTargetBorder;
  /**
   * Surface-materialized outer shadows for the complete target shell.
   *
   * Shadows remain outside the target content/raster bounds, but their recipe
   * is backend-neutral, validated and immutable. Target background and all
   * source-backed content continue to be owned by the authoritative display
   * list.
   */
  readonly boxShadows?: readonly CanvasBoxShadow[];
}

export interface CanvasTargetLabel {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly placement: "above" | "below";
  readonly color: string;
  readonly background: string;
}

export interface CanvasVisualTarget {
  readonly id: string;
  readonly rect: LayoutRect;
  readonly placements: readonly CanvasVisualFragmentPlacement[];
  readonly kind?: string;
  readonly ariaLabel?: string;
  readonly appearance?: CanvasVisualTargetAppearance;
}

/** Pure, disposable visual placement. It contains no Lexical document state. */
export interface CanvasPlacementPlan {
  readonly width: number;
  readonly height: number;
  readonly targets: readonly CanvasVisualTarget[];
}

export interface CanvasDocumentComposeContext {
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  /** Preferred semantic chunk before raster tiling is fully decoupled. */
  readonly preferredTargetBlockSize: number;
  readonly changedObjectKeys: ReadonlySet<string>;
  readonly intrinsicChangedObjectKeys: ReadonlySet<string>;
  fragmentLinearFlow(
    input: CanvasLinearFlowFragmentationInput,
  ): CanvasLinearFlowFragmentationArtifact;
}

export interface CanvasDocumentComposeInput<TDocumentSpec> {
  readonly spec: TDocumentSpec;
  readonly flows: readonly CanvasFlowArtifact[];
}

export interface CanvasDocumentComposeDiagnostic {
  /** Only diagnostics explicitly preserving content may enter formal output. */
  readonly outputIntegrity: "complete" | "degraded" | "incomplete";
  /** Stable `[A-Z][A-Z0-9_]{0,127}` identifier published by Surface diagnostics. */
  readonly code: string;
  /** Internal authoring detail; Surfaces must not republish it verbatim to hosts. */
  readonly message: string;
  readonly ownerKey?: CanvasSourceKey;
}

export interface CanvasDocumentComposeCandidate<TArtifact> {
  readonly placement: CanvasPlacementPlan;
  readonly artifact: TArtifact;
  readonly diagnostics: readonly CanvasDocumentComposeDiagnostic[];
}
