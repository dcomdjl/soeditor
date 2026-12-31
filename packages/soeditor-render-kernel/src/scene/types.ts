import type { LayoutPoint, LayoutRect } from "../shared/geometry.js";
import type {
  CanvasFlowArtifact,
  CanvasPlacementPlan,
  CanvasVisualFragmentPlacement,
  CanvasVisualTarget,
} from "../composition/types.js";
import type { CanvasFragmentSourceOccurrence } from "../flow/fragment-artifact.js";
import type { DocumentLayout } from "../layout/types.js";

/**
 * Stable identity for one visual instance of one flow fragment.
 *
 * `placementId` is target-local identity. `fragmentId` may deliberately repeat
 * when the same logical source fragment has more than one visual instance.
 */
export interface CanvasScenePlacementAddress {
  readonly targetId: string;
  readonly placementId: string;
  readonly fragmentId: string;
  readonly flowId: string;
  readonly sourceRect: LayoutRect;
}

export interface CanvasSceneAffineMatrix {
  readonly a: number;
  readonly b: number;
  readonly c: number;
  readonly d: number;
  readonly e: number;
  readonly f: number;
}

/**
 * Reversible flow-local source ↔ target-local visual mapping.
 *
 * Scene consumers use this behavior instead of assuming source and target
 * rectangles differ only by a translation. The initial implementation is
 * rect-affine; later fragment types may provide another reversible transform
 * without changing source-map callers.
 */
export interface CanvasScenePlacementTransform {
  readonly kind: string;
  readonly sourceToTargetMatrix?: CanvasSceneAffineMatrix;
  readonly targetToSourceMatrix?: CanvasSceneAffineMatrix;
  sourcePointToTarget(point: LayoutPoint): LayoutPoint;
  targetPointToSource(point: LayoutPoint): LayoutPoint;
  sourceRectToTargetBounds(rect: LayoutRect): LayoutRect;
  targetRectToSourceBounds(rect: LayoutRect): LayoutRect;
}

export interface CanvasScenePlacement {
  readonly address: CanvasScenePlacementAddress;
  readonly flow: CanvasFlowArtifact;
  /** Placement-local physical geometry; logical story geometry remains on flow. */
  readonly layout: DocumentLayout;
  readonly placement: CanvasVisualFragmentPlacement;
  readonly transform: CanvasScenePlacementTransform;
  /** Target-local visible bounds after applying the optional placement clip. */
  readonly visibleRect: LayoutRect;
  /** Global paint order across every target in the placement plan. */
  readonly order: number;
}

export interface CanvasSceneSourceOccurrence extends CanvasFragmentSourceOccurrence {
  readonly placement: CanvasScenePlacement;
}

export interface CanvasSceneTarget {
  readonly target: CanvasVisualTarget;
  readonly placements: readonly CanvasScenePlacement[];
  readonly order: number;
}

export interface CanvasSceneStoryLayout {
  readonly id: string;
  readonly flowIds: readonly string[];
  /**
   * Scene-owned virtual story geometry for logical selection/navigation.
   * It may compose multiple flow-local artifacts, but is never stored back
   * into any CanvasFlowArtifact and contains no target/page offsets.
   */
  readonly layout: DocumentLayout;
}

/**
 * Immutable, disposable scene derived from accepted flow artifacts and a
 * placement plan. It contains no Lexical document state and no backend object.
 */
export interface CanvasSceneModel {
  readonly flows: readonly CanvasFlowArtifact[];
  readonly plan: CanvasPlacementPlan;
  readonly targets: readonly CanvasSceneTarget[];
  readonly flowsById: ReadonlyMap<string, CanvasFlowArtifact>;
  readonly flowIdByBlockKey: ReadonlyMap<string, string>;
  readonly storyIdByFlowId: ReadonlyMap<string, string>;
  readonly stories: readonly CanvasSceneStoryLayout[];
  readonly storiesById: ReadonlyMap<string, CanvasSceneStoryLayout>;
  readonly targetsById: ReadonlyMap<string, CanvasSceneTarget>;
  readonly placementsByFlowId: ReadonlyMap<
    string,
    readonly CanvasScenePlacement[]
  >;
  /** Accepted physical occurrences indexed by opaque logical source identity. */
  readonly sourceOccurrencesByBlockKey: ReadonlyMap<
    string,
    readonly CanvasSceneSourceOccurrence[]
  >;
  readonly placementsByAddressKey: ReadonlyMap<string, CanvasScenePlacement>;
}
