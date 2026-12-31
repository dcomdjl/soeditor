import {
  type LayoutPoint,
  type LayoutRect,
  GEOMETRY_EPSILON,
  freezeRect,
} from "../shared/geometry.js";
import { snapshotReadonlyMap } from "../shared/runtime-readonly-collections.js";
import { encodeStableIdentity } from "../shared/stable-identity.js";
import { getCanvasFlowLayout } from "../flow/artifact.js";
import type {
  CanvasPlacementPlan,
  CanvasVisualFragmentPlacement,
  CanvasVisualTargetAppearance,
} from "../composition/types.js";
import type { CanvasFlowArtifact } from "../flow/types.js";
import type { BlockLayout } from "../layout/types.js";
import { getCanvasFlowFragmentData } from "../flow/fragment-artifact.js";
import {
  blocksInVerticalRange,
  createBlockFlowIndex,
} from "../layout/flow-index.js";
import { translateBlockLayout } from "../layout/translate-layout.js";
import type { CanvasProjectionCapabilities } from "../projection/types.js";
import { normalizeCanvasColorToken } from "../style/color-token.js";
import { applySceneRenderScope } from "./render-scope.js";
import type {
  CanvasSceneAffineMatrix,
  CanvasSceneModel,
  CanvasScenePlacement,
  CanvasScenePlacementAddress,
  CanvasScenePlacementTransform,
  CanvasSceneStoryLayout,
  CanvasSceneSourceOccurrence,
  CanvasSceneTarget,
} from "./types.js";

/**
 * Build the final disposable scene from the current placement plan.
 *
 * Product composer plans are validated once at the Surface SPI boundary by
 * `validateCanvasPlacementPlan`; Kernel-derived plans are trusted. The scene
 * owns a shallow snapshot of target and placement records while retaining
 * immutable flow layout artifacts by reference.
 */
export function createCanvasSceneModel(
  flows: readonly CanvasFlowArtifact[],
  plan: CanvasPlacementPlan,
): CanvasSceneModel {
  const ownedFlows = Object.freeze([...flows]);
  const ownedPlan = snapshotPlan(plan);
  const flowsById = new Map(ownedFlows.map((flow) => [flow.id, flow]));
  const flowIdByBlockKey = new Map<string, string>();
  for (const flow of ownedFlows)
    for (const block of allLayoutBlocks(getCanvasFlowLayout(flow).blocks))
      flowIdByBlockKey.set(block.key, flow.id);
  const storyIdByFlowId = new Map(
    ownedFlows.map((flow) => [flow.id, flow.storyId]),
  );
  const stories = createStoryLayouts(ownedFlows);

  const targets: CanvasSceneTarget[] = [];
  const placementsByFlowId = new Map<string, CanvasScenePlacement[]>(
    ownedFlows.map((flow) => [flow.id, []]),
  );
  const placementsByAddressKey = new Map<string, CanvasScenePlacement>();
  const sourceOccurrencesByBlockKey = new Map<
    string,
    CanvasSceneSourceOccurrence[]
  >();
  let placementOrder = 0;

  ownedPlan.targets.forEach((target, targetOrder) => {
    const scenePlacements: CanvasScenePlacement[] = [];
    for (const placement of target.placements) {
      const flow = flowsById.get(placement.flowId);
      if (flow === undefined) {
        throw new Error(
          `Canvas scene placement ${placement.id} references unknown flow ${placement.flowId}`,
        );
      }
      const fragmentData =
        placement.fragment === undefined
          ? undefined
          : getCanvasFlowFragmentData(placement.fragment);
      const layout = applySceneRenderScope(
        fragmentData?.layout ?? getCanvasFlowLayout(flow),
        placement.renderScope,
      );
      const address = Object.freeze({
        targetId: target.id,
        placementId: placement.id,
        fragmentId: placement.fragmentId,
        flowId: flow.id,
        sourceRect: placement.sourceRect,
      }) satisfies CanvasScenePlacementAddress;
      const addressKey = canvasScenePlacementAddressKey(address);
      const scenePlacement = Object.freeze({
        address,
        flow,
        layout,
        placement,
        transform: createRectAffineTransform(
          placement.sourceRect,
          placement.rect,
        ),
        visibleRect: resolveVisibleRect(placement),
        order: placementOrder,
      }) satisfies CanvasScenePlacement;
      if (fragmentData !== undefined) {
        const renderedBlockKeys = new Set(
          allLayoutBlocks(layout.blocks).map((block) => block.key),
        );
        for (const occurrence of fragmentData.occurrences) {
          if (!renderedBlockKeys.has(occurrence.sourceBlock.key)) continue;
          if (!rectsIntersect(placement.sourceRect, occurrence.fragmentRect))
            continue;
          pushOccurrence(
            sourceOccurrencesByBlockKey,
            Object.freeze({ ...occurrence, placement: scenePlacement }),
          );
        }
      }
      placementOrder += 1;
      scenePlacements.push(scenePlacement);
      placementsByFlowId.get(flow.id)!.push(scenePlacement);
      placementsByAddressKey.set(addressKey, scenePlacement);
    }
    targets.push(
      Object.freeze({
        target,
        placements: Object.freeze(scenePlacements),
        order: targetOrder,
      }),
    );
  });

  indexCanonicalOccurrences(
    ownedFlows,
    placementsByFlowId,
    sourceOccurrencesByBlockKey,
  );

  const ownedTargets = Object.freeze(targets);
  return Object.freeze({
    flows: ownedFlows,
    plan: ownedPlan,
    targets: ownedTargets,
    flowsById: snapshotReadonlyMap(flowsById),
    flowIdByBlockKey: snapshotReadonlyMap(flowIdByBlockKey),
    storyIdByFlowId: snapshotReadonlyMap(storyIdByFlowId),
    stories,
    storiesById: snapshotReadonlyMap(
      new Map(stories.map((story) => [story.id, story])),
    ),
    targetsById: snapshotReadonlyMap(
      new Map(ownedTargets.map((target) => [target.target.id, target])),
    ),
    placementsByFlowId: snapshotReadonlyMap(placementsByFlowId),
    placementsByAddressKey: snapshotReadonlyMap(placementsByAddressKey),
    sourceOccurrencesByBlockKey: snapshotReadonlyMap(
      sourceOccurrencesByBlockKey,
    ),
  });
}

/** Collision-safe map key for an explicit scene placement address. */
export function canvasScenePlacementAddressKey(
  address: Pick<
    CanvasScenePlacementAddress,
    "targetId" | "placementId" | "fragmentId" | "flowId"
  >,
): string {
  return encodeStableIdentity([
    address.targetId,
    address.placementId,
    address.fragmentId,
    address.flowId,
  ]);
}

function pushOccurrence(
  index: Map<string, CanvasSceneSourceOccurrence[]>,
  occurrence: CanvasSceneSourceOccurrence,
): void {
  const key = occurrence.sourceBlock.key;
  const indexed = index.get(key);
  if (indexed === undefined) index.set(key, [occurrence]);
  else indexed.push(occurrence);
}

/**
 * Rectangular (receipt-less) placements own every complete measured content
 * unit they render. Index them after fragment receipts, in flow and placement
 * order, so source queries see the same canonical occurrence order.
 */
function indexCanonicalOccurrences(
  flows: readonly CanvasFlowArtifact[],
  placementsByFlowId: ReadonlyMap<string, readonly CanvasScenePlacement[]>,
  index: Map<string, CanvasSceneSourceOccurrence[]>,
): void {
  for (const flow of flows) {
    const placements = (placementsByFlowId.get(flow.id) ?? []).filter(
      (placement) => placement.placement.fragment === undefined,
    );
    if (placements.length === 0) continue;
    const layout = getCanvasFlowLayout(flow);
    const overscan = placements.length > 1 ? sourceOverhang(layout.blocks) : 0;
    for (const scenePlacement of placements) {
      const { sourceRect, renderScope } = scenePlacement.placement;
      const blocks =
        placements.length === 1
          ? layout.blocks
          : blocksInVerticalRange(
              layout,
              sourceRect.y - overscan,
              sourceRect.y + sourceRect.height + overscan,
            );
      const renderedKeys =
        renderScope === undefined
          ? undefined
          : new Set(
              allLayoutBlocks(scenePlacement.layout.blocks).map(
                (block) => block.key,
              ),
            );
      const record = (block: BlockLayout, lineIndex?: number): void => {
        const line =
          lineIndex === undefined ? undefined : block.lines[lineIndex];
        const bounds = line ?? block.box.marginBox;
        if (!rectsIntersect(sourceRect, bounds)) return;
        const rect = freezeRect(bounds);
        pushOccurrence(
          index,
          Object.freeze({
            sourceBlock: block,
            sourceRect: rect,
            fragmentRect: rect,
            ...(lineIndex === undefined
              ? {}
              : { sourceLineIndex: lineIndex, fragmentLineIndex: lineIndex }),
            startOffset: line?.startOffset ?? 0,
            endOffset: line?.endOffset ?? block.text.length,
            role: "canonical" as const,
            placement: scenePlacement,
          }),
        );
      };
      for (const block of allLayoutBlocks(blocks)) {
        if (renderedKeys !== undefined && !renderedKeys.has(block.key))
          continue;
        block.lines.forEach((_, lineIndex) => record(block, lineIndex));
        if (block.lines.length === 0 && block.grid === undefined) record(block);
      }
    }
  }
}

/**
 * The flow index covers top-level margin boxes. Explicit heights can let
 * descendant lines extend past them. Pad the broad query once per flow and
 * leave exact ownership (including zero-size edges) to rectsIntersect.
 */
function sourceOverhang(blocks: readonly BlockLayout[]): number {
  let overhang = 0;
  const visit = (block: BlockLayout, top: number, bottom: number): void => {
    for (const line of block.lines) {
      overhang = Math.max(
        overhang,
        top - line.y,
        line.y + line.height - bottom,
      );
    }
    if (block.lines.length === 0 && block.grid === undefined) {
      const box = block.box.marginBox;
      overhang = Math.max(overhang, top - box.y, box.y + box.height - bottom);
    }
    for (const cell of block.grid?.cells ?? []) {
      for (const child of cell.blocks) visit(child, top, bottom);
    }
  };
  for (const block of blocks) {
    const { y, height } = block.box.marginBox;
    visit(block, y, y + height);
  }
  return overhang + 2 * GEOMETRY_EPSILON;
}

function snapshotPlan(plan: CanvasPlacementPlan): CanvasPlacementPlan {
  return Object.freeze({
    width: plan.width,
    height: plan.height,
    targets: Object.freeze(
      plan.targets.map((target) =>
        Object.freeze({
          ...target,
          placements: Object.freeze(
            target.placements.map((placement) =>
              Object.freeze({ ...placement }),
            ),
          ),
          ...(target.appearance === undefined
            ? {}
            : { appearance: normalizeAppearance(target.appearance) }),
        }),
      ),
    ),
  });
}

/** Normalize color tokens once so every paint backend sees identical colors. */
function normalizeAppearance(
  appearance: CanvasVisualTargetAppearance,
): CanvasVisualTargetAppearance {
  return Object.freeze({
    ...appearance,
    ...(appearance.labels === undefined
      ? {}
      : {
          labels: appearance.labels.map((label) => ({
            ...label,
            color: normalizeCanvasColorToken(label.color),
            background: normalizeCanvasColorToken(label.background),
          })),
        }),
    ...(appearance.background === undefined
      ? {}
      : { background: normalizeCanvasColorToken(appearance.background) }),
    ...(appearance.decorations === undefined
      ? {}
      : {
          decorations: appearance.decorations.map((decoration) => ({
            ...decoration,
            color: normalizeCanvasColorToken(decoration.color),
          })),
        }),
    ...(appearance.border === undefined
      ? {}
      : {
          border: {
            color: normalizeCanvasColorToken(appearance.border.color),
            width: appearance.border.width,
          },
        }),
    ...(appearance.boxShadows === undefined
      ? {}
      : {
          boxShadows: appearance.boxShadows.map((shadow) => ({
            ...shadow,
            color: normalizeCanvasColorToken(shadow.color),
          })),
        }),
  });
}

function createStoryLayouts(
  flows: readonly CanvasFlowArtifact[],
): readonly CanvasSceneStoryLayout[] {
  const flowsByStory = new Map<string, CanvasFlowArtifact[]>();
  for (const flow of flows) {
    const group = flowsByStory.get(flow.storyId) ?? [];
    group.push(flow);
    flowsByStory.set(flow.storyId, group);
  }
  return Object.freeze(
    [...flowsByStory].map(([storyId, storyFlows]) =>
      Object.freeze({
        id: storyId,
        flowIds: Object.freeze(storyFlows.map((flow) => flow.id)),
        layout: composeStoryLayout(storyFlows),
      }),
    ),
  );
}

function composeStoryLayout(
  flows: readonly CanvasFlowArtifact[],
): CanvasSceneStoryLayout["layout"] {
  if (flows.length === 1) {
    return getCanvasFlowLayout(flows[0]!);
  }
  const blocks: BlockLayout[] = [];
  let y = 0;
  let width = 0;
  let contentWidth = 0;
  const capabilities: CanvasProjectionCapabilities[] = [];
  const unsupportedNodes: Array<
    NonNullable<CanvasSceneStoryLayout["layout"]["unsupportedNodes"]>[number]
  > = [];
  const readonlyNodeKeys: string[] = [];
  const imeUnsupportedNodeKeys: string[] = [];
  for (let flowIndex = 0; flowIndex < flows.length; flowIndex += 1) {
    const flow = flows[flowIndex]!;
    const layout = getCanvasFlowLayout(flow);
    const firstTop = layout.blocks[0]?.box.marginBox.y ?? 0;
    const dy = y - firstTop;
    const translated = layout.blocks.map((block) =>
      translateBlockLayout(block, 0, dy),
    );
    blocks.push(...translated);
    const bottom = translated.reduce(
      (maximum, block) =>
        Math.max(maximum, block.box.marginBox.y + block.box.marginBox.height),
      y,
    );
    const followingGap = flowIndex + 1 < flows.length ? layout.blockGap : 0;
    y = bottom + followingGap;
    width = Math.max(width, layout.width);
    contentWidth = Math.max(contentWidth, layout.contentWidth);
    if (layout.capabilities !== undefined) {
      capabilities.push(layout.capabilities);
    }
    unsupportedNodes.push(...(layout.unsupportedNodes ?? []));
    readonlyNodeKeys.push(...(layout.readonlyNodeKeys ?? []));
    imeUnsupportedNodeKeys.push(...(layout.imeUnsupportedNodeKeys ?? []));
  }
  const first = getCanvasFlowLayout(flows[0]!);
  return Object.freeze({
    contentWidth,
    width,
    height: Math.max(first.lineHeight, y),
    blocks: Object.freeze(blocks),
    blockIndex: createBlockFlowIndex(blocks),
    padding: 0,
    lineHeight: first.lineHeight,
    blockGap: first.blockGap,
    textStyle: first.textStyle,
    ...(first.paragraphStyle === undefined
      ? {}
      : { paragraphStyle: first.paragraphStyle }),
    capabilities: mergeCapabilities(capabilities),
    readonlyNodeKeys: Object.freeze(readonlyNodeKeys),
    imeUnsupportedNodeKeys: Object.freeze(imeUnsupportedNodeKeys),
    ...(unsupportedNodes.length === 0
      ? {}
      : { unsupportedNodes: Object.freeze(unsupportedNodes) }),
  });
}

function mergeCapabilities(
  values: readonly CanvasProjectionCapabilities[],
): CanvasProjectionCapabilities {
  const readonlyNodeTypes = new Set<string>();
  const imeUnsupportedNodeTypes = new Set<string>();
  let hasEditable = false;
  let hasReadonly = false;
  let hasTextIme = false;
  for (const value of values) {
    hasEditable ||= value.editing !== "readonly";
    hasReadonly ||= value.editing !== "editable";
    hasTextIme ||= value.ime !== "unsupported";
    value.readonlyNodeTypes.forEach((type) => readonlyNodeTypes.add(type));
    value.imeUnsupportedNodeTypes.forEach((type) =>
      imeUnsupportedNodeTypes.add(type),
    );
  }
  return Object.freeze({
    editing:
      values.length === 0 || !hasReadonly
        ? "editable"
        : hasEditable
          ? "partial"
          : "readonly",
    ime:
      !hasTextIme || values.length === 0
        ? "unsupported"
        : imeUnsupportedNodeTypes.size === 0
          ? "text"
          : "partial",
    readonlyNodeTypes: Object.freeze([...readonlyNodeTypes]),
    imeUnsupportedNodeTypes: Object.freeze([...imeUnsupportedNodeTypes]),
  });
}

function resolveVisibleRect(
  placement: CanvasVisualFragmentPlacement,
): LayoutRect {
  if (placement.clip === undefined) return placement.rect;
  return freezeRect({
    x: placement.rect.x + placement.clip.x,
    y: placement.rect.y + placement.clip.y,
    width: placement.clip.width,
    height: placement.clip.height,
  });
}

function createRectAffineTransform(
  sourceRect: LayoutRect,
  targetRect: LayoutRect,
): CanvasScenePlacementTransform {
  const scaleX = targetRect.width / sourceRect.width;
  const scaleY = targetRect.height / sourceRect.height;
  const sourceToTargetMatrix = freezeMatrix({
    a: scaleX,
    b: 0,
    c: 0,
    d: scaleY,
    e: targetRect.x - sourceRect.x * scaleX,
    f: targetRect.y - sourceRect.y * scaleY,
  });
  const targetToSourceMatrix = freezeMatrix({
    a: 1 / scaleX,
    b: 0,
    c: 0,
    d: 1 / scaleY,
    e: sourceRect.x - targetRect.x / scaleX,
    f: sourceRect.y - targetRect.y / scaleY,
  });
  return Object.freeze({
    kind: "rect-affine",
    sourceToTargetMatrix,
    targetToSourceMatrix,
    sourcePointToTarget(point: LayoutPoint): LayoutPoint {
      return transformPoint(sourceToTargetMatrix, point);
    },
    targetPointToSource(point: LayoutPoint): LayoutPoint {
      return transformPoint(targetToSourceMatrix, point);
    },
    sourceRectToTargetBounds(rect: LayoutRect): LayoutRect {
      return transformRectBounds(sourceToTargetMatrix, rect);
    },
    targetRectToSourceBounds(rect: LayoutRect): LayoutRect {
      return transformRectBounds(targetToSourceMatrix, rect);
    },
  });
}

function transformPoint(
  matrix: CanvasSceneAffineMatrix,
  point: LayoutPoint,
): LayoutPoint {
  return Object.freeze({
    x: matrix.a * point.x + matrix.c * point.y + matrix.e,
    y: matrix.b * point.x + matrix.d * point.y + matrix.f,
  });
}

function transformRectBounds(
  matrix: CanvasSceneAffineMatrix,
  rect: LayoutRect,
): LayoutRect {
  const corners = [
    transformPoint(matrix, { x: rect.x, y: rect.y }),
    transformPoint(matrix, { x: rect.x + rect.width, y: rect.y }),
    transformPoint(matrix, { x: rect.x, y: rect.y + rect.height }),
    transformPoint(matrix, {
      x: rect.x + rect.width,
      y: rect.y + rect.height,
    }),
  ];
  const xs = corners.map((point) => point.x);
  const ys = corners.map((point) => point.y);
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  return freezeRect({
    x: left,
    y: top,
    width: Math.max(...xs) - left,
    height: Math.max(...ys) - top,
  });
}

export function allLayoutBlocks(
  blocks: readonly BlockLayout[],
): readonly BlockLayout[] {
  const result: BlockLayout[] = [];
  const visit = (block: BlockLayout): void => {
    result.push(block);
    for (const cell of block.grid?.cells ?? []) {
      cell.blocks.forEach(visit);
    }
  };
  blocks.forEach(visit);
  return result;
}

export function rectContainsRect(
  outer: LayoutRect,
  inner: LayoutRect,
): boolean {
  return (
    inner.x >= outer.x - GEOMETRY_EPSILON &&
    inner.y >= outer.y - GEOMETRY_EPSILON &&
    inner.x + inner.width <= outer.x + outer.width + GEOMETRY_EPSILON &&
    inner.y + inner.height <= outer.y + outer.height + GEOMETRY_EPSILON
  );
}

export function rectsIntersect(left: LayoutRect, right: LayoutRect): boolean {
  const xIntersects =
    right.width <= GEOMETRY_EPSILON
      ? right.x >= left.x - GEOMETRY_EPSILON &&
        right.x <= left.x + left.width + GEOMETRY_EPSILON
      : left.width <= GEOMETRY_EPSILON
        ? left.x >= right.x - GEOMETRY_EPSILON &&
          left.x <= right.x + right.width + GEOMETRY_EPSILON
        : right.x + right.width > left.x + GEOMETRY_EPSILON &&
          right.x < left.x + left.width - GEOMETRY_EPSILON;
  const yIntersects =
    right.height <= GEOMETRY_EPSILON
      ? right.y >= left.y - GEOMETRY_EPSILON &&
        right.y <= left.y + left.height + GEOMETRY_EPSILON
      : left.height <= GEOMETRY_EPSILON
        ? left.y >= right.y - GEOMETRY_EPSILON &&
          left.y <= right.y + right.height + GEOMETRY_EPSILON
        : right.y + right.height > left.y + GEOMETRY_EPSILON &&
          right.y < left.y + left.height - GEOMETRY_EPSILON;
  return xIntersects && yIntersects;
}

function freezeMatrix(
  matrix: CanvasSceneAffineMatrix,
): CanvasSceneAffineMatrix {
  return Object.freeze({ ...matrix });
}
