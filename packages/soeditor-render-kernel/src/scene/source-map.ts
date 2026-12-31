import {
  type LayoutPoint,
  type LayoutRect,
  GEOMETRY_EPSILON,
} from "../shared/geometry.js";
import { getCanvasFlowFragmentData } from "../flow/fragment-artifact.js";
import { getCanvasFlowLayout } from "../flow/artifact.js";
import { sceneScopeOwnsPoint } from "./render-scope.js";
import type { CanvasNodeBoundaryAnchor } from "../projection/types.js";
import type { BlockSourceRange } from "../layout/types.js";
import { clipSourceRanges } from "../layout/source-range-clipping.js";
import { blockForKey } from "../layout/flow-index.js";
import {
  paragraphOwnsLine,
  type BlockCaretOccurrence,
} from "../layout/offset-geometry.js";
import type {
  CanvasSceneModel,
  CanvasScenePlacement,
  CanvasScenePlacementAddress,
  CanvasSceneSourceOccurrence,
  CanvasSceneTarget,
} from "./types.js";

export interface CanvasSceneVisualPreference {
  readonly targetId?: string;
  readonly placementId?: string;
  readonly fragmentId?: string;
}

export interface CanvasSceneLogicalSourcePoint {
  readonly key: string;
  readonly type: "text" | "element";
  readonly offset: number;
}

/** Logical content or an explicitly projected surrounding-node boundary. */
export type CanvasSceneCaretSource =
  CanvasSceneLogicalSourcePoint | CanvasNodeBoundaryAnchor;

export interface CanvasSceneSourcePreference {
  readonly storyId?: string;
  readonly flowId?: string;
  readonly placementId?: string;
}

export interface CanvasSceneVisualPoint {
  readonly address: CanvasScenePlacementAddress;
  readonly target: CanvasSceneTarget;
  readonly placement: CanvasScenePlacement;
  /** Target-local point. */
  readonly targetPoint: LayoutPoint;
  /** Scene-local point, including the visual target's scene offset. */
  readonly scenePoint: LayoutPoint;
  /** Map canonical source geometry through this exact content occurrence. */
  sourceRectToTargetBounds(rect: LayoutRect): LayoutRect;
}

export interface CanvasSceneSourcePoint {
  readonly address: CanvasScenePlacementAddress;
  readonly target: CanvasSceneTarget;
  readonly placement: CanvasScenePlacement;
  /** Placement-layout-local point, including fragment-local geometry. */
  readonly sourcePoint: LayoutPoint;
  /** Canonical flow point for logical navigation; absent when a fragment has no content occurrence. */
  readonly flowPoint: LayoutPoint | null;
  /** Clamped target-local visual point used for the inverse mapping. */
  readonly targetPoint: LayoutPoint;
}

/**
 * Return every visible instance of a flow-local source point in stable scene
 * paint order. Repeated fragment ids and repeated source rectangles are valid.
 *
 * Source ownership is a half-open window: fragments are only cut along
 * SkParagraph visual line boundaries, so a source point lying exactly on a
 * fragment seam belongs to the placement whose source window starts there,
 * never to the placement it ends. Visibility clipping keeps inclusive
 * containment.
 */
export function visualPlacementsForSceneSourcePoint(
  scene: CanvasSceneModel,
  flowId: string,
  sourcePoint: LayoutPoint,
): readonly CanvasSceneVisualPoint[] {
  const result: CanvasSceneVisualPoint[] = [];
  for (const placement of scene.placementsByFlowId.get(flowId) ?? []) {
    if (!rectHasVisibleArea(placement.visibleRect)) {
      continue;
    }
    const originalLayout =
      placement.placement.fragment === undefined
        ? getCanvasFlowLayout(placement.flow)
        : getCanvasFlowFragmentData(placement.placement.fragment).layout;
    if (!sceneScopeOwnsPoint(placement, sourcePoint, originalLayout)) continue;
    if (placement.placement.fragment !== undefined) {
      const target = scene.targetsById.get(placement.address.targetId);
      if (target !== undefined) {
        for (const occurrence of getCanvasFlowFragmentData(
          placement.placement.fragment,
        ).occurrences) {
          if (!rectOwnsSourcePoint(occurrence.sourceRect, sourcePoint))
            continue;
          const visual = sceneVisualPoint(
            target,
            placement,
            sourcePoint,
            occurrence,
          );
          if (rectContainsPoint(placement.visibleRect, visual.targetPoint))
            result.push(visual);
        }
      }
      continue;
    }
    if (!rectOwnsSourcePoint(placement.placement.sourceRect, sourcePoint)) {
      continue;
    }
    const targetPoint = placement.transform.sourcePointToTarget(sourcePoint);
    if (!rectContainsPoint(placement.visibleRect, targetPoint)) {
      continue;
    }
    const target = scene.targetsById.get(placement.address.targetId);
    if (target === undefined) {
      continue;
    }
    result.push(
      Object.freeze({
        address: placement.address,
        target,
        placement,
        targetPoint,
        scenePoint: Object.freeze({
          x: target.target.rect.x + targetPoint.x,
          y: target.target.rect.y + targetPoint.y,
        }),
        sourceRectToTargetBounds: (rect: LayoutRect) =>
          placement.transform.sourceRectToTargetBounds(rect),
      }),
    );
  }
  return Object.freeze(result);
}

/**
 * Resolve the preferred visible instance of a source point. A non-empty
 * preference first selects the candidate whose address matches every supplied
 * field, then falls back to any candidate sharing its target id (visual
 * continuity while keyboard-navigating or typing inside a replica overlap),
 * and finally to stable placement-plan order. An empty preference never
 * performs an exact-address match.
 */
export function preferredVisualPlacementForSceneSourcePoint(
  scene: CanvasSceneModel,
  flowId: string,
  sourcePoint: LayoutPoint,
  preference: CanvasSceneVisualPreference = {},
  logicalSourcePoint?: CanvasSceneCaretSource,
): CanvasSceneVisualPoint | null {
  const geometricCandidates = visualPlacementsForSceneSourcePoint(
    scene,
    flowId,
    sourcePoint,
  );
  const candidates =
    logicalSourcePoint === undefined
      ? geometricCandidates
      : logicalVisualCandidatesForSceneSourcePoint(
          scene,
          flowId,
          sourcePoint,
          logicalSourcePoint,
        );
  return preferredVisualCandidate(candidates, preference);
}

/**
 * A native caret's top can precede its structural line. Resolve placement
 * membership from the complete owning line, then map the unchanged native
 * geometry. The retained line identity must belong to this scene's flow.
 */
export function visualPlacementsForSceneCaretOccurrence(
  scene: CanvasSceneModel,
  flowId: string,
  occurrence: BlockCaretOccurrence,
  logicalSourcePoint?: CanvasSceneCaretSource,
): readonly CanvasSceneVisualPoint[] {
  const flow = scene.flowsById.get(flowId);
  const block =
    flow === undefined
      ? undefined
      : blockForKey(getCanvasFlowLayout(flow), occurrence.blockKey);
  if (
    block === undefined ||
    (block.visualLines ?? block.lines)[occurrence.lineIndex] !==
      occurrence.line ||
    block.paragraph === undefined ||
    block.paragraph.disposed ||
    !paragraphOwnsLine(block.paragraph, occurrence.line)
  ) {
    return Object.freeze([]);
  }
  const visuals: CanvasSceneVisualPoint[] = [];
  for (const receipt of scene.sourceOccurrencesByBlockKey.get(block.key) ??
    []) {
    const placement = receipt.placement;
    if (
      placement.address.flowId !== flowId ||
      !rectHasVisibleArea(placement.visibleRect)
    )
      continue;
    const target = scene.targetsById.get(placement.address.targetId);
    if (target === undefined) continue;
    if (receipt.sourceBlock !== block) continue;
    const sourceLine =
      receipt.sourceLineIndex === undefined
        ? undefined
        : block.lines[receipt.sourceLineIndex];
    if (
      sourceLine === undefined ||
      (sourceLine !== occurrence.line &&
        !(
          occurrence.line.startOffset >= sourceLine.startOffset &&
          occurrence.line.endOffset <= sourceLine.endOffset &&
          occurrence.line.y >= sourceLine.y - GEOMETRY_EPSILON &&
          occurrence.line.y < sourceLine.y + sourceLine.height
        ))
    )
      continue;
    if (
      logicalSourcePoint !== undefined &&
      !fragmentReceiptOwnsLogicalSourcePoint(receipt, logicalSourcePoint, true)
    ) {
      continue;
    }
    const visual = sceneVisualPoint(
      target,
      placement,
      occurrence.rect,
      receipt,
    );
    const rect = visual.sourceRectToTargetBounds(occurrence.rect);
    if (
      rect.y < placement.visibleRect.y + placement.visibleRect.height &&
      rect.y + rect.height > placement.visibleRect.y
    )
      visuals.push(visual);
  }
  return Object.freeze(
    visuals
      .sort((left, right) => left.placement.order - right.placement.order)
      .filter((visual) => {
        const caret = visual.sourceRectToTargetBounds(occurrence.rect);
        const visible = visual.placement.visibleRect;
        return (
          caret.x <= visible.x + visible.width + GEOMETRY_EPSILON &&
          caret.x + caret.width >= visible.x - GEOMETRY_EPSILON &&
          caret.y < visible.y + visible.height &&
          caret.y + caret.height > visible.y
        );
      }),
  );
}

export function preferredVisualPlacementForSceneCaretOccurrence(
  scene: CanvasSceneModel,
  flowId: string,
  occurrence: BlockCaretOccurrence,
  preference: CanvasSceneVisualPreference = {},
  logicalSourcePoint?: CanvasSceneCaretSource,
): CanvasSceneVisualPoint | null {
  return preferredVisualCandidate(
    visualPlacementsForSceneCaretOccurrence(
      scene,
      flowId,
      occurrence,
      logicalSourcePoint,
    ),
    preference,
  );
}

function preferredVisualCandidate(
  candidates: readonly CanvasSceneVisualPoint[],
  preference: CanvasSceneVisualPreference,
): CanvasSceneVisualPoint | null {
  const hasAddressPreference =
    preference.targetId !== undefined ||
    preference.placementId !== undefined ||
    preference.fragmentId !== undefined;
  if (hasAddressPreference) {
    const exact = candidates.find((candidate) =>
      addressMatchesPreference(candidate.address, preference),
    );
    if (exact !== undefined) {
      return exact;
    }
  }
  if (preference.targetId !== undefined) {
    const sameTarget = candidates.find(
      (candidate) => candidate.address.targetId === preference.targetId,
    );
    if (sameTarget !== undefined) {
      return sameTarget;
    }
  }
  return candidates[0] ?? null;
}

/**
 * Resolve physical instances from declared logical source ownership before
 * consulting flow geometry. Fragmentation is allowed to use structural line
 * boxes while caret geometry comes from the native paragraph artifact, so a
 * caret rect may sit slightly outside the structural sourceRect of the page
 * that actually owns its TextNode offset. In that case geometry must not pull
 * the caret back onto an adjacent page.
 *
 * Kernel fragment receipts and placement source ownership are authoritative:
 * rectangular placements receive the same proof from complete measured lines.
 * Unknown logical keys and offsets return an empty result.
 */
function logicalVisualCandidatesForSceneSourcePoint(
  scene: CanvasSceneModel,
  flowId: string,
  sourcePoint: LayoutPoint,
  point: CanvasSceneCaretSource,
): readonly CanvasSceneVisualPoint[] {
  const receipts = [...scene.sourceOccurrencesByBlockKey.values()]
    .flat()
    .filter(
      (receipt) =>
        receipt.placement.address.flowId === flowId &&
        rectHasVisibleArea(receipt.placement.visibleRect),
    );
  const owned = receipts.filter((receipt) =>
    fragmentReceiptOwnsLogicalSourcePoint(receipt, point, false),
  );
  const selected =
    owned.length > 0
      ? owned
      : receipts.filter((receipt) =>
          fragmentReceiptOwnsLogicalSourcePoint(receipt, point, true),
        );
  const visuals = selected.flatMap((receipt) => {
    const target = scene.targetsById.get(receipt.placement.address.targetId);
    return target === undefined
      ? []
      : [sceneVisualPoint(target, receipt.placement, sourcePoint, receipt)];
  });
  return Object.freeze(
    visuals.sort((left, right) => left.placement.order - right.placement.order),
  );
}

function fragmentReceiptOwnsLogicalSourcePoint(
  receipt: CanvasSceneSourceOccurrence,
  point: CanvasSceneCaretSource,
  includeTrailingEnd: boolean,
): boolean {
  if (
    receipt.placement.placement.sourceOwnership !== undefined &&
    !placementOwnsLogicalSourcePoint(
      receipt.placement,
      point,
      includeTrailingEnd,
    )
  )
    return false;
  return sourceRangesOwnLogicalPoint(
    clipSourceRanges(
      receipt.sourceBlock.sourceRanges ?? [],
      receipt.startOffset,
      receipt.endOffset,
      receipt.endOffset === receipt.sourceBlock.text.length,
    ),
    point,
    includeTrailingEnd,
  );
}

function sceneVisualPoint(
  target: CanvasSceneTarget,
  placement: CanvasScenePlacement,
  sourcePoint: LayoutPoint,
  occurrence?: {
    readonly sourceRect: LayoutRect;
    readonly fragmentRect: LayoutRect;
  },
): CanvasSceneVisualPoint {
  const dx =
    occurrence === undefined
      ? 0
      : occurrence.fragmentRect.x - occurrence.sourceRect.x;
  const dy =
    occurrence === undefined
      ? 0
      : occurrence.fragmentRect.y - occurrence.sourceRect.y;
  const targetPoint = placement.transform.sourcePointToTarget({
    x: sourcePoint.x + dx,
    y: sourcePoint.y + dy,
  });
  return Object.freeze({
    address: placement.address,
    target,
    placement,
    targetPoint,
    sourceRectToTargetBounds: (rect: LayoutRect) =>
      placement.transform.sourceRectToTargetBounds({
        ...rect,
        x: rect.x + dx,
        y: rect.y + dy,
      }),
    scenePoint: Object.freeze({
      x: target.target.rect.x + targetPoint.x,
      y: target.target.rect.y + targetPoint.y,
    }),
  });
}

function placementOwnsLogicalSourcePoint(
  placement: CanvasScenePlacement,
  point: CanvasSceneCaretSource,
  includeTrailingEnd: boolean,
): boolean {
  return (placement.placement.sourceOwnership ?? []).some((owner) =>
    sourceRangesOwnLogicalPoint(owner.sourceRanges, point, includeTrailingEnd),
  );
}

function sourceRangesOwnLogicalPoint(
  ranges: readonly BlockSourceRange[],
  point: CanvasSceneCaretSource,
  includeTrailingEnd: boolean,
): boolean {
  for (const range of ranges) {
    if (point.type === "node-boundary") {
      if (
        range.key === point.key &&
        range.mapping === "node-boundary" &&
        range.boundaryEdge === point.edge
      )
        return true;
      continue;
    }
    if (range.key !== point.key || range.type !== point.type) {
      continue;
    }
    const sourceStart = range.sourceStart;
    const sourceEnd = range.sourceEnd;
    if (
      range.mapping === "anchor" ||
      Math.abs(sourceEnd - sourceStart) <= GEOMETRY_EPSILON
    ) {
      if (Math.abs(point.offset - sourceStart) <= GEOMETRY_EPSILON) {
        return true;
      }
      continue;
    }
    if (
      point.offset >= sourceStart - GEOMETRY_EPSILON &&
      (point.offset < sourceEnd - GEOMETRY_EPSILON ||
        (includeTrailingEnd &&
          Math.abs(point.offset - sourceEnd) <= GEOMETRY_EPSILON))
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Map a target-local point back to flow-local source geometry.
 *
 * Later overlapping placements are treated as topmost. Outside every visible
 * placement, the nearest clipped visual bound is used so caret positioning at
 * whitespace remains deterministic.
 */
export function sourcePointForSceneTargetPoint(
  scene: CanvasSceneModel,
  targetId: string,
  targetPoint: LayoutPoint,
  preference: CanvasSceneSourcePreference = {},
): CanvasSceneSourcePoint | null {
  const target = scene.targetsById.get(targetId);
  if (target === undefined || target.placements.length === 0) {
    return null;
  }
  const candidates = target.placements
    .filter(
      (placement) =>
        rectHasVisibleArea(placement.visibleRect) &&
        (preference.storyId === undefined ||
          placement.flow.storyId === preference.storyId) &&
        (preference.flowId === undefined ||
          placement.address.flowId === preference.flowId) &&
        (preference.placementId === undefined ||
          placement.address.placementId === preference.placementId),
    )
    .map((placement) =>
      Object.freeze({
        placement,
        visibleDistance: squaredDistanceToRect(
          targetPoint,
          placement.visibleRect,
        ),
        distance: squaredDistanceToRect(
          targetPoint,
          placement.placement.interactionRect ?? placement.visibleRect,
        ),
      }),
    );
  const selected =
    candidates.filter((candidate) => candidate.visibleDistance === 0).at(-1) ??
    candidates.filter((candidate) => candidate.distance === 0).at(-1) ??
    candidates.reduce<
      | {
          readonly placement: CanvasScenePlacement;
          readonly distance: number;
        }
      | undefined
    >((nearest, candidate) => {
      if (nearest === undefined || candidate.distance < nearest.distance) {
        return candidate;
      }
      return nearest;
    }, undefined);
  if (selected === undefined) {
    return null;
  }

  const clampedTargetPoint = Object.freeze({
    x: clamp(
      targetPoint.x,
      selected.placement.visibleRect.x,
      selected.placement.visibleRect.x + selected.placement.visibleRect.width,
    ),
    y: clamp(
      targetPoint.y,
      selected.placement.visibleRect.y,
      selected.placement.visibleRect.y + selected.placement.visibleRect.height,
    ),
  });
  const mappedSourcePoint =
    selected.placement.transform.targetPointToSource(clampedTargetPoint);
  const sourceRect = selected.placement.placement.sourceRect;
  const layoutPoint = Object.freeze({
    x: clamp(
      mappedSourcePoint.x,
      sourceRect.x,
      sourceRect.x + sourceRect.width,
    ),
    y: clamp(
      mappedSourcePoint.y,
      sourceRect.y,
      sourceRect.y + sourceRect.height,
    ),
  });
  const artifact = selected.placement.placement.fragment;
  const nearestOccurrence =
    artifact === undefined
      ? undefined
      : getCanvasFlowFragmentData(artifact).occurrences.reduce<
          | ReturnType<typeof getCanvasFlowFragmentData>["occurrences"][number]
          | undefined
        >(
          (nearest, current) =>
            nearest === undefined ||
            squaredDistanceToRect(layoutPoint, current.fragmentRect) <
              squaredDistanceToRect(layoutPoint, nearest.fragmentRect)
              ? current
              : nearest,
          undefined,
        );
  const flowPoint =
    artifact === undefined
      ? layoutPoint
      : nearestOccurrence === undefined
        ? null
        : Object.freeze({
            x:
              layoutPoint.x +
              nearestOccurrence.sourceRect.x -
              nearestOccurrence.fragmentRect.x,
            y:
              layoutPoint.y +
              nearestOccurrence.sourceRect.y -
              nearestOccurrence.fragmentRect.y,
          });
  return Object.freeze({
    address: selected.placement.address,
    target,
    placement: selected.placement,
    sourcePoint: layoutPoint,
    flowPoint,
    targetPoint: clampedTargetPoint,
  });
}

function addressMatchesPreference(
  address: CanvasScenePlacementAddress,
  preference: CanvasSceneVisualPreference,
): boolean {
  return (
    (preference.targetId === undefined ||
      preference.targetId === address.targetId) &&
    (preference.placementId === undefined ||
      preference.placementId === address.placementId) &&
    (preference.fragmentId === undefined ||
      preference.fragmentId === address.fragmentId)
  );
}

function squaredDistanceToRect(point: LayoutPoint, rect: LayoutRect): number {
  const dx =
    point.x < rect.x
      ? rect.x - point.x
      : point.x > rect.x + rect.width
        ? point.x - rect.x - rect.width
        : 0;
  const dy =
    point.y < rect.y
      ? rect.y - point.y
      : point.y > rect.y + rect.height
        ? point.y - rect.y - rect.height
        : 0;
  return dx * dx + dy * dy;
}

function rectContainsPoint(rect: LayoutRect, point: LayoutPoint): boolean {
  return (
    point.x >= rect.x - GEOMETRY_EPSILON &&
    point.x <= rect.x + rect.width + GEOMETRY_EPSILON &&
    point.y >= rect.y - GEOMETRY_EPSILON &&
    point.y <= rect.y + rect.height + GEOMETRY_EPSILON
  );
}

function rectOwnsSourcePoint(rect: LayoutRect, point: LayoutPoint): boolean {
  return (
    point.x >= rect.x - GEOMETRY_EPSILON &&
    point.x < rect.x + rect.width &&
    point.y >= rect.y - GEOMETRY_EPSILON &&
    point.y < rect.y + rect.height
  );
}

function rectHasVisibleArea(rect: LayoutRect): boolean {
  return rect.width > GEOMETRY_EPSILON && rect.height > GEOMETRY_EPSILON;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}
