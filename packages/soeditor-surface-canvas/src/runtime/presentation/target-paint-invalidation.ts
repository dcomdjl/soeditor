import {
  getCanvasFlowLayout,
  blockForKey,
  editableBlocksInBlocks,
  outerGridCellForBlockKey,
  canvasBlockDamageForBlockChange,
  canvasBlockPaintBoundsForBlock,
  selectionHighlightRects,
  canvasScenePlacementAddressKey,
} from "@soeditor/render-kernel";
import type {
  LayoutRect,
  CanvasVisualFragmentPlacement,
  CanvasVisualTarget,
  CanvasSceneModel,
  CanvasSceneTarget,
  CanvasBoxShadow,
} from "@soeditor/render-kernel";
import type { BlockGridSelectionView } from "../selection/selection-types.js";
import type { CanvasPresentationFrame } from "./presentation-frame.js";
import {
  optionalPresentationRectsEqual,
  presentationRectsEqual,
  presentationRectsOverlap,
} from "./presentation-geometry.js";
import {
  scenePlacementsForSelectionPaint,
  selectionPaintPlacementAddressKeys,
} from "./target-paint.js";

export interface TargetPaintDamage {
  /** Target space is shared across placements and is used only for tile culling. */
  readonly targetRects: readonly LayoutRect[];
  /** A single affine placement also supports incremental in-tile painting. */
  readonly sourceRects?: readonly LayoutRect[];
}

interface TargetPaintInvalidation {
  readonly repaintTargetIds: ReadonlySet<string> | null;
  readonly damageByTargetId: ReadonlyMap<string, TargetPaintDamage>;
}

export function deriveTargetPaintInvalidation(
  previous: CanvasPresentationFrame | null,
  next: CanvasPresentationFrame,
  changedBlockKeys: ReadonlySet<string>,
): TargetPaintInvalidation {
  if (
    previous === null ||
    previous.geometry.zoom !== next.geometry.zoom ||
    previous.geometry.dpr !== next.geometry.dpr ||
    previous.rasterPlan.dpr !== next.rasterPlan.dpr
  ) {
    return Object.freeze({
      repaintTargetIds: null,
      damageByTargetId: new Map(),
    });
  }
  if (draftGeometryTransitioned(previous, next)) {
    return Object.freeze({
      repaintTargetIds: null,
      damageByTargetId: new Map(),
    });
  }
  if (!sameBlockGridSelection(previous.gridSelection, next.gridSelection)) {
    return Object.freeze({
      repaintTargetIds: null,
      damageByTargetId: new Map(),
    });
  }
  const targetIds = new Set<string>();
  const stableTargetIds = new Set<string>();
  const previousTargets = previous.presented.targetsById;
  for (const target of next.presented.plan.targets) {
    const old = previousTargets.get(target.id);
    if (old === undefined || !sameVisualTarget(old.target, target)) {
      targetIds.add(target.id);
    } else {
      stableTargetIds.add(target.id);
    }
  }
  if (selectionAddressRepaintRequired(previous, next)) {
    for (const targetId of selectionAddressRepaintTargetIds(previous, next)) {
      targetIds.add(targetId);
      stableTargetIds.delete(targetId);
    }
  }

  const fullDamageBlockKeys = new Set(changedBlockKeys);
  if (previous.draft !== null) {
    fullDamageBlockKeys.add(previous.draft.blockKey);
  }
  if (next.draft !== null) {
    fullDamageBlockKeys.add(next.draft.blockKey);
  }
  const selectionDamageByBlockKey = deriveSelectionDamageByBlockKey(
    previous,
    next,
    fullDamageBlockKeys,
  );
  // A range selection covering a grid paints full cell rects (including cell
  // padding and empty cells). Promote changed grid-leaf selection damage to
  // the enclosing grid block so entering/leaving whole-table coverage leaves
  // no stale cell-tint pixels behind.
  for (const blockKey of selectionDamageByBlockKey.keys()) {
    for (const scene of [previous.presented, next.presented]) {
      const flowId = scene.flowIdByBlockKey.get(blockKey);
      const flow =
        flowId === undefined ? undefined : scene.flowsById.get(flowId);
      const outer =
        flow === undefined
          ? null
          : outerGridCellForBlockKey(getCanvasFlowLayout(flow), blockKey);
      if (outer !== null) {
        fullDamageBlockKeys.add(outer.gridBlock.key);
      }
    }
  }
  const paintBlockKeys = new Set([
    ...fullDamageBlockKeys,
    ...selectionDamageByBlockKey.keys(),
  ]);
  const affectedTargetIds = new Set<string>();
  addTargetsForBlocks(previous.presented, paintBlockKeys, affectedTargetIds);
  addTargetsForBlocks(next.presented, paintBlockKeys, affectedTargetIds);

  const stableDamageByTargetId = deriveStableTargetDamage(
    previous,
    next,
    paintBlockKeys,
    fullDamageBlockKeys,
    selectionDamageByBlockKey,
    affectedTargetIds,
    stableTargetIds,
  );
  for (const targetId of affectedTargetIds) {
    targetIds.add(targetId);
  }
  return Object.freeze({
    repaintTargetIds: targetIds,
    damageByTargetId: stableDamageByTargetId,
  });
}

function sameBlockGridSelection(
  left: BlockGridSelectionView | null,
  right: BlockGridSelectionView | null,
): boolean {
  return (
    left === right ||
    (left !== null &&
      right !== null &&
      left.gridKey === right.gridKey &&
      left.cellKeys.length === right.cellKeys.length &&
      left.cellKeys.every((key, index) => key === right.cellKeys[index]))
  );
}

function sameSelectionAddress(
  left: CanvasPresentationFrame["selectionAddress"],
  right: CanvasPresentationFrame["selectionAddress"],
): boolean {
  return (
    left === right ||
    (left !== null &&
      right !== null &&
      left.targetId === right.targetId &&
      left.placementId === right.placementId)
  );
}

/**
 * Selection paint exists only while the frame carries selection coverage.
 * Address changes without any selection or grid selection cannot change paint
 * and must not force repaints.
 */
function selectionAddressRepaintRequired(
  previous: CanvasPresentationFrame,
  next: CanvasPresentationFrame,
): boolean {
  if (sameSelectionAddress(previous.selectionAddress, next.selectionAddress)) {
    return false;
  }
  return (
    previous.selectionSegments.length > 0 ||
    next.selectionSegments.length > 0 ||
    previous.gridSelection !== null ||
    next.gridSelection !== null
  );
}

/**
 * The selection address moves the scene-wide per-placement paint allowlist.
 * Every target whose own allowed placement keys changed under the new
 * address must repaint so stale selection paint is never reused for a
 * placement that stopped owning it. The allowlist clusters across targets,
 * so a replica overlap on another page can flip this target's ownership
 * without any local segment change. Targets with unchanged allowlists
 * (including single-placement targets, which always own their selection)
 * keep bounded damage reuse.
 */
function selectionAddressRepaintTargetIds(
  previous: CanvasPresentationFrame,
  next: CanvasPresentationFrame,
): ReadonlySet<string> {
  const nextAllowed = selectionPaintPlacementAddressKeys(
    scenePlacementsForSelectionPaint(next.presented),
    next.selectionAddress,
  );
  const previousAllowed = selectionPaintPlacementAddressKeys(
    scenePlacementsForSelectionPaint(previous.presented),
    previous.selectionAddress,
  );
  const repaint = new Set<string>();
  for (const frame of [previous, next]) {
    const sourceKeys = new Set(
      frame.selectionSegments.map((segment) => segment.blockKey),
    );
    if (frame.gridSelection !== null) {
      const selection = frame.gridSelection;
      const flowId = frame.presented.flowIdByBlockKey.get(selection.gridKey);
      const flow =
        flowId === undefined
          ? undefined
          : frame.presented.flowsById.get(flowId);
      const grid =
        flow === undefined
          ? undefined
          : blockForKey(getCanvasFlowLayout(flow), selection.gridKey)?.grid;
      for (const cell of grid?.cells ?? []) {
        if (!selection.cellKeys.includes(cell.source.key)) continue;
        for (const block of editableBlocksInBlocks(cell.blocks))
          sourceKeys.add(block.key);
      }
    }
    for (const sourceKey of sourceKeys) {
      const occurrences =
        frame.presented.sourceOccurrencesByBlockKey.get(sourceKey) ?? [];
      if (!occurrences.some((occurrence) => occurrence.role === "replica"))
        continue;
      for (const occurrence of occurrences)
        repaint.add(occurrence.placement.address.targetId);
    }
  }
  const previousTargets = previous.presented.targetsById;
  for (const sceneTarget of next.presented.targetsById.values()) {
    const old = previousTargets.get(sceneTarget.target.id);
    if (old === undefined) {
      continue;
    }
    const nextKeys = allowedKeysForTarget(sceneTarget, nextAllowed);
    const previousKeys = allowedKeysForTarget(old, previousAllowed);
    if (!sameKeySet(previousKeys, nextKeys)) {
      repaint.add(sceneTarget.target.id);
    }
  }
  return repaint;
}

function allowedKeysForTarget(
  sceneTarget: CanvasSceneTarget,
  allowed: ReadonlySet<string>,
): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const placement of sceneTarget.placements) {
    const key = canvasScenePlacementAddressKey(placement.address);
    if (allowed.has(key)) {
      keys.add(key);
    }
  }
  return keys;
}

function sameKeySet(
  left: ReadonlySet<string>,
  right: ReadonlySet<string>,
): boolean {
  if (left.size !== right.size) {
    return false;
  }
  for (const value of left) {
    if (!right.has(value)) {
      return false;
    }
  }
  return true;
}

function draftGeometryTransitioned(
  previous: CanvasPresentationFrame,
  next: CanvasPresentationFrame,
): boolean {
  const draftBlockKeys = new Set<string>();
  if (previous.draft !== null) {
    draftBlockKeys.add(previous.draft.blockKey);
  }
  if (next.draft !== null) {
    draftBlockKeys.add(next.draft.blockKey);
  }
  for (const blockKey of draftBlockKeys) {
    const previousFlowId = previous.presented.flowIdByBlockKey.get(blockKey);
    const nextFlowId = next.presented.flowIdByBlockKey.get(blockKey);
    if (
      previousFlowId === undefined ||
      nextFlowId === undefined ||
      previousFlowId !== nextFlowId
    ) {
      return true;
    }
    const previousFlow = previous.presented.flowsById.get(previousFlowId);
    const nextFlow = next.presented.flowsById.get(nextFlowId);
    const previousBlock =
      previousFlow === undefined
        ? undefined
        : blockForKey(getCanvasFlowLayout(previousFlow), blockKey);
    const nextBlock =
      nextFlow === undefined
        ? undefined
        : blockForKey(getCanvasFlowLayout(nextFlow), blockKey);
    if (
      previousFlow === undefined ||
      nextFlow === undefined ||
      previousBlock === undefined ||
      nextBlock === undefined ||
      !presentationRectsEqual(
        previousBlock.box.marginBox,
        nextBlock.box.marginBox,
      ) ||
      getCanvasFlowLayout(previousFlow).width !==
        getCanvasFlowLayout(nextFlow).width ||
      getCanvasFlowLayout(previousFlow).height !==
        getCanvasFlowLayout(nextFlow).height
    ) {
      return true;
    }
  }
  return false;
}

function deriveStableTargetDamage(
  previous: CanvasPresentationFrame,
  next: CanvasPresentationFrame,
  blockKeys: ReadonlySet<string>,
  fullDamageBlockKeys: ReadonlySet<string>,
  selectionDamageByBlockKey: ReadonlyMap<string, readonly LayoutRect[]>,
  affectedTargetIds: ReadonlySet<string>,
  stableTargetIds: ReadonlySet<string>,
): ReadonlyMap<string, TargetPaintDamage> {
  const blockDamage = new Map<string, readonly LayoutRect[]>();
  for (const blockKey of blockKeys) {
    const previousFlowId = previous.presented.flowIdByBlockKey.get(blockKey);
    const nextFlowId = next.presented.flowIdByBlockKey.get(blockKey);
    const previousFlow =
      previousFlowId === undefined
        ? undefined
        : previous.presented.flowsById.get(previousFlowId);
    const nextFlow =
      nextFlowId === undefined
        ? undefined
        : next.presented.flowsById.get(nextFlowId);
    const previousBlock =
      previousFlow === undefined
        ? undefined
        : blockForKey(getCanvasFlowLayout(previousFlow), blockKey);
    const nextBlock =
      nextFlow === undefined
        ? undefined
        : blockForKey(getCanvasFlowLayout(nextFlow), blockKey);
    if (
      previousFlowId === undefined ||
      previousFlowId !== nextFlowId ||
      previousBlock === undefined ||
      nextBlock === undefined ||
      !presentationRectsEqual(
        previousBlock.box.marginBox,
        nextBlock.box.marginBox,
      )
    ) {
      return new Map();
    }
    blockDamage.set(
      blockKey,
      fullDamageBlockKeys.has(blockKey)
        ? Object.freeze([
            canvasBlockDamageForBlockChange(previousBlock, nextBlock),
          ])
        : (selectionDamageByBlockKey.get(blockKey) ?? Object.freeze([])),
    );
  }

  const nextTargets = next.presented.targetsById;
  const damageByTargetId = new Map<string, TargetPaintDamage>();
  for (const targetId of affectedTargetIds) {
    const sceneTarget = nextTargets.get(targetId);
    if (!sceneTarget || !stableTargetIds.has(targetId)) continue;
    const targetRects: LayoutRect[] = [];
    const sourceRects: LayoutRect[] = [];
    let safe = true;
    for (const { placement, transform } of sceneTarget.placements) {
      for (const [key, rects] of blockDamage) {
        if (next.presented.flowIdByBlockKey.get(key) !== placement.flowId)
          continue;
        // A continued grid may lay out cells independently. Its canonical
        // source rect is not proof of fragment-local damage.
        if (placement.fragment !== undefined) {
          safe = false;
          break;
        }
        for (const rect of rects) {
          if (
            rect.y + rect.height < placement.sourceRect.y ||
            rect.y > placement.sourceRect.y + placement.sourceRect.height
          )
            continue;
          targetRects.push(transform.sourceRectToTargetBounds(rect));
          if (sceneTarget.placements.length === 1) sourceRects.push(rect);
        }
      }
      if (!safe) break;
    }
    if (safe && targetRects.length > 0) {
      damageByTargetId.set(
        targetId,
        Object.freeze({
          targetRects: Object.freeze(targetRects),
          ...(sourceRects.length
            ? { sourceRects: Object.freeze(sourceRects) }
            : {}),
        }),
      );
    }
  }
  return damageByTargetId;
}

/**
 * Selection tint is overlay-only state. Repaint only geometry whose visual
 * coverage changed instead of invalidating every block touched by the old and
 * new ranges. Equal SkParagraph rects cancel one another, so extending a long
 * drag by one line damages only the moving edge.
 */
function deriveSelectionDamageByBlockKey(
  previous: CanvasPresentationFrame,
  next: CanvasPresentationFrame,
  fullDamageBlockKeys: ReadonlySet<string>,
): ReadonlyMap<string, readonly LayoutRect[]> {
  const previousSegments = selectionSegmentsByBlockKey(
    previous,
    fullDamageBlockKeys,
  );
  const nextSegments = selectionSegmentsByBlockKey(next, fullDamageBlockKeys);
  const blockKeys = new Set([
    ...previousSegments.keys(),
    ...nextSegments.keys(),
  ]);
  const damage = new Map<string, readonly LayoutRect[]>();
  for (const blockKey of blockKeys) {
    const previousBlockSegments =
      previousSegments.get(blockKey) ?? Object.freeze([]);
    const nextBlockSegments = nextSegments.get(blockKey) ?? Object.freeze([]);
    if (selectionSegmentsEqual(previousBlockSegments, nextBlockSegments)) {
      continue;
    }
    const changedRects = symmetricRectDifference(
      selectionRectsForBlock(previous, blockKey, previousBlockSegments),
      selectionRectsForBlock(next, blockKey, nextBlockSegments),
    );
    if (changedRects.length > 0) {
      damage.set(blockKey, changedRects);
    }
  }
  return damage;
}

type PresentationSelectionSegment =
  CanvasPresentationFrame["selectionSegments"][number];

function selectionSegmentsByBlockKey(
  frame: CanvasPresentationFrame,
  excludedBlockKeys: ReadonlySet<string>,
): ReadonlyMap<string, readonly PresentationSelectionSegment[]> {
  const segmentsByBlockKey = new Map<string, PresentationSelectionSegment[]>();
  for (const segment of frame.selectionSegments) {
    if (excludedBlockKeys.has(segment.blockKey)) {
      continue;
    }
    const segments = segmentsByBlockKey.get(segment.blockKey) ?? [];
    segments.push(segment);
    segmentsByBlockKey.set(segment.blockKey, segments);
  }
  return new Map(
    [...segmentsByBlockKey].map(([blockKey, segments]) => [
      blockKey,
      Object.freeze(segments),
    ]),
  );
}

function selectionSegmentsEqual(
  previous: readonly PresentationSelectionSegment[],
  next: readonly PresentationSelectionSegment[],
): boolean {
  return (
    previous.length === next.length &&
    previous.every((segment, index) => {
      const candidate = next[index];
      return (
        candidate !== undefined &&
        segment.start === candidate.start &&
        segment.end === candidate.end &&
        segment.includesBlockBreak === candidate.includesBlockBreak
      );
    })
  );
}

function selectionRectsForBlock(
  frame: CanvasPresentationFrame,
  blockKey: string,
  segments: readonly PresentationSelectionSegment[],
): readonly LayoutRect[] {
  if (segments.length === 0) {
    return Object.freeze([]);
  }
  const flowId = frame.presented.flowIdByBlockKey.get(blockKey);
  const flow =
    flowId === undefined ? undefined : frame.presented.flowsById.get(flowId);
  const block =
    flow === undefined
      ? undefined
      : blockForKey(getCanvasFlowLayout(flow), blockKey);
  return block === undefined
    ? Object.freeze([])
    : Object.freeze(
        segments.flatMap((segment) =>
          selectionHighlightRects(
            block,
            segment.start,
            segment.end,
            segment.includesBlockBreak,
          ),
        ),
      );
}

function symmetricRectDifference(
  previous: readonly LayoutRect[],
  next: readonly LayoutRect[],
): readonly LayoutRect[] {
  const counts = new Map<
    string,
    { readonly rect: LayoutRect; previous: number; next: number }
  >();
  for (const [side, rects] of [
    ["previous", previous],
    ["next", next],
  ] as const) {
    for (const rect of rects) {
      const key = rectIdentity(rect);
      const current = counts.get(key) ?? { rect, previous: 0, next: 0 };
      current[side] += 1;
      counts.set(key, current);
    }
  }
  return Object.freeze(
    [...counts.values()]
      .filter((entry) => entry.previous !== entry.next)
      .map((entry) => entry.rect),
  );
}

function rectIdentity(rect: LayoutRect): string {
  return `${rect.x}\u0000${rect.y}\u0000${rect.width}\u0000${rect.height}`;
}

function addTargetsForBlocks(
  presentation: CanvasSceneModel,
  blockKeys: ReadonlySet<string>,
  targetIds: Set<string>,
): void {
  for (const blockKey of blockKeys) {
    const flowId = presentation.flowIdByBlockKey.get(blockKey);
    const flow =
      flowId === undefined ? undefined : presentation.flowsById.get(flowId);
    const block =
      flow === undefined
        ? undefined
        : blockForKey(getCanvasFlowLayout(flow), blockKey);
    if (flowId === undefined || flow === undefined || block === undefined) {
      continue;
    }
    const placements = presentation.placementsByFlowId
      .get(flowId)
      ?.filter((placement) => {
        if (placement.placement.fragment !== undefined)
          return blockForKey(placement.layout, blockKey) !== undefined;
        const target = presentation.targetsById.get(
          placement.address.targetId,
        )?.target;
        const blockBounds =
          target?.kind === "continuous"
            ? canvasBlockPaintBoundsForBlock(block)
            : block.box.marginBox;
        return presentationRectsOverlap(
          placement.placement.sourceRect,
          blockBounds,
        );
      });
    for (const placement of placements ?? []) {
      targetIds.add(placement.address.targetId);
    }
  }
}

function sameVisualTarget(
  left: CanvasVisualTarget,
  right: CanvasVisualTarget,
): boolean {
  return (
    presentationRectsEqual(left.rect, right.rect) &&
    left.placements.length === right.placements.length &&
    left.placements.every((placement, index) => {
      const candidate = right.placements[index];
      return (
        candidate !== undefined &&
        placement.id === candidate.id &&
        placement.fragmentId === candidate.fragmentId &&
        placement.flowId === candidate.flowId &&
        placement.fragment === candidate.fragment &&
        placement.selectionActivation === candidate.selectionActivation &&
        placement.activationHint === candidate.activationHint &&
        optionalPresentationRectsEqual(
          placement.interactionRect,
          candidate.interactionRect,
        ) &&
        presentationRectsEqual(placement.sourceRect, candidate.sourceRect) &&
        presentationRectsEqual(placement.rect, candidate.rect) &&
        optionalPresentationRectsEqual(placement.clip, candidate.clip) &&
        placement.overflow === candidate.overflow &&
        sameTextReplacements(
          placement.textReplacements,
          candidate.textReplacements,
        )
      );
    }) &&
    left.appearance?.background === right.appearance?.background &&
    left.appearance?.border?.width === right.appearance?.border?.width &&
    left.appearance?.border?.color === right.appearance?.border?.color &&
    sameTargetDecorations(
      left.appearance?.decorations,
      right.appearance?.decorations,
    ) &&
    sameTargetBoxShadows(
      left.appearance?.boxShadows,
      right.appearance?.boxShadows,
    )
  );
}

function sameTargetDecorations(
  left: NonNullable<CanvasVisualTarget["appearance"]>["decorations"],
  right: NonNullable<CanvasVisualTarget["appearance"]>["decorations"],
): boolean {
  const a = left ?? [];
  const b = right ?? [];
  return (
    a.length === b.length &&
    a.every(
      (item, index) =>
        item.color === b[index]!.color &&
        item.layer === b[index]!.layer &&
        item.opacity === b[index]!.opacity &&
        presentationRectsEqual(item.rect, b[index]!.rect),
    )
  );
}

function sameTargetBoxShadows(
  left: readonly CanvasBoxShadow[] | undefined,
  right: readonly CanvasBoxShadow[] | undefined,
): boolean {
  const leftValues = left ?? [];
  const rightValues = right ?? [];
  return (
    leftValues.length === rightValues.length &&
    leftValues.every((shadow, index) => {
      const candidate = rightValues[index];
      return (
        candidate !== undefined &&
        shadow.color === candidate.color &&
        shadow.offsetX === candidate.offsetX &&
        shadow.offsetY === candidate.offsetY &&
        shadow.blurRadius === candidate.blurRadius &&
        shadow.spreadRadius === candidate.spreadRadius
      );
    })
  );
}

function sameTextReplacements(
  left: CanvasVisualFragmentPlacement["textReplacements"] | undefined,
  right: CanvasVisualFragmentPlacement["textReplacements"] | undefined,
): boolean {
  const leftValues = left ?? [];
  const rightValues = right ?? [];
  return (
    leftValues.length === rightValues.length &&
    leftValues.every((value, index) => {
      const candidate = rightValues[index];
      return (
        candidate !== undefined &&
        value.atomKey === candidate.atomKey &&
        value.text === candidate.text &&
        value.alignment === candidate.alignment
      );
    })
  );
}
