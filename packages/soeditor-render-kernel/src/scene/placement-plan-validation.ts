import type { LayoutRect } from "../shared/geometry.js";
import { assertCanvasSourceRange } from "../shared/source-range.js";
import { getCanvasFlowLayout } from "../flow/artifact.js";
import {
  assertCanvasFlowFragmentArtifact,
  getCanvasFlowFragmentData,
} from "../flow/fragment-artifact.js";
import type {
  CanvasPlacementPlan,
  CanvasVisualFragmentPlacement,
  CanvasVisualTarget,
  CanvasVisualTargetAppearance,
} from "../composition/types.js";
import type { CanvasFlowArtifact } from "../flow/types.js";
import type { BlockLayout } from "../layout/types.js";
import { normalizeCanvasColorToken } from "../style/color-token.js";
import { snapshotSceneRenderScope } from "./render-scope.js";
import { allLayoutBlocks, rectContainsRect } from "./model.js";

const TARGET_KEYS = new Set([
  "id",
  "rect",
  "placements",
  "kind",
  "ariaLabel",
  "appearance",
]);
const PLACEMENT_KEYS = new Set([
  "id",
  "flowId",
  "fragmentId",
  "fragment",
  "renderScope",
  "selectionActivation",
  "activationHint",
  "interactionRect",
  "sourceRect",
  "clip",
  "overflow",
  "rect",
  "sourceOwnership",
  "textReplacements",
]);
const APPEARANCE_KEYS = new Set([
  "background",
  "border",
  "boxShadows",
  "decorations",
  "labels",
]);

/**
 * The single structural check for a product composer's placement plan. Surface
 * runs it once at the composer SPI boundary; Scene construction trusts the plan.
 */
export function validateCanvasPlacementPlan(
  flows: readonly CanvasFlowArtifact[],
  plan: CanvasPlacementPlan,
): void {
  const flowsById = new Map(flows.map((flow) => [flow.id, flow]));
  requireNonNegativeExtent(plan.width, "scene plan width");
  requireNonNegativeExtent(plan.height, "scene plan height");
  if (!Array.isArray(plan.targets))
    throw new TypeError("Canvas scene plan targets must be an array");
  const planRect = { x: 0, y: 0, width: plan.width, height: plan.height };
  const targetIds = new Set<string>();
  for (const target of plan.targets) {
    requireKnownKeys(target, TARGET_KEYS, "Canvas scene target");
    if (
      typeof target.id !== "string" ||
      target.id.length === 0 ||
      targetIds.has(target.id)
    ) {
      throw new Error(
        `Canvas scene target id is missing or duplicated: ${target.id}`,
      );
    }
    targetIds.add(target.id);
    requirePositiveRect(target.rect, `scene target ${target.id}`);
    requireContained(
      target.rect,
      planRect,
      `Canvas scene target ${target.id} escapes the plan extent`,
    );
    for (const value of [target.kind, target.ariaLabel]) {
      if (
        value !== undefined &&
        (typeof value !== "string" || /[\r\n]/u.test(value))
      )
        throw new TypeError(
          `Canvas scene target ${target.id} kind and aria label must be single-line strings`,
        );
    }
    if (target.appearance !== undefined)
      validateAppearance(target.appearance, target);
    if (!Array.isArray(target.placements))
      throw new TypeError(
        `Canvas scene target ${target.id} placements must be an array`,
      );
    const placementIds = new Set<string>();
    for (const placement of target.placements) {
      if (placementIds.has(placement.id)) {
        throw new Error(
          `Canvas scene placement id is missing or duplicated in target ${target.id}: ${placement.id}`,
        );
      }
      placementIds.add(placement.id);
      validatePlacement(placement, target, flowsById);
    }
  }
}

function validatePlacement(
  placement: CanvasVisualFragmentPlacement,
  target: CanvasVisualTarget,
  flowsById: ReadonlyMap<string, CanvasFlowArtifact>,
): void {
  requireKnownKeys(placement, PLACEMENT_KEYS, "Canvas scene placement");
  if (typeof placement.id !== "string" || placement.id.length === 0) {
    throw new Error(
      `Canvas scene placement id is missing or duplicated in target ${target.id}: ${placement.id}`,
    );
  }
  if (
    typeof placement.fragmentId !== "string" ||
    placement.fragmentId.length === 0
  ) {
    throw new Error(
      `Canvas scene placement ${placement.id} has a missing fragment id`,
    );
  }
  if (
    placement.selectionActivation !== undefined &&
    placement.selectionActivation !== "double-click"
  ) {
    throw new Error(
      `Canvas scene placement ${placement.id} has an unsupported selection activation policy`,
    );
  }
  if (
    placement.activationHint !== undefined &&
    (typeof placement.activationHint !== "string" ||
      placement.activationHint.trim().length === 0 ||
      placement.activationHint.length > 256)
  )
    throw new TypeError(
      "Canvas scene activation hint must be a non-empty string of at most 256 characters",
    );
  const targetLocalRect = {
    x: 0,
    y: 0,
    width: target.rect.width,
    height: target.rect.height,
  };
  if (placement.interactionRect !== undefined) {
    requireNonNegativeRect(
      placement.interactionRect,
      "placement interaction rect",
    );
    requireContained(
      placement.interactionRect,
      targetLocalRect,
      "placement interaction rect escapes target",
    );
  }
  const flow = flowsById.get(placement.flowId);
  if (flow === undefined) {
    throw new Error(
      `Canvas scene placement ${placement.id} references unknown flow ${placement.flowId}`,
    );
  }
  const flowLayout = getCanvasFlowLayout(flow);
  if (placement.fragment !== undefined) {
    assertCanvasFlowFragmentArtifact(placement.fragment, flow.id);
    const fragmentData = getCanvasFlowFragmentData(placement.fragment);
    if (
      fragmentData.flow.id !== flow.id ||
      getCanvasFlowLayout(fragmentData.flow) !== flowLayout
    ) {
      throw new Error(
        `Canvas scene placement ${placement.id} has a fragment from a different flow revision`,
      );
    }
  }
  if (placement.renderScope !== undefined)
    snapshotSceneRenderScope(placement.renderScope);
  const originalLayout =
    placement.fragment === undefined
      ? flowLayout
      : getCanvasFlowFragmentData(placement.fragment).layout;
  requirePositiveRect(
    placement.sourceRect,
    `scene placement ${placement.id} source`,
  );
  if (placement.overflow === "clip") {
    requirePositiveSizeRect(
      placement.rect,
      `scene placement ${placement.id} overflow target`,
    );
  } else {
    requirePositiveRect(
      placement.rect,
      `scene placement ${placement.id} target`,
    );
  }
  requireContained(
    placement.sourceRect,
    {
      x: 0,
      y: 0,
      width: originalLayout.width,
      height: originalLayout.height,
    },
    `Canvas scene placement ${placement.id} source escapes flow ${flow.id}`,
  );
  const visibleRect = validateClip(placement);
  requireContained(
    placement.overflow === "clip" ? visibleRect : placement.rect,
    targetLocalRect,
    placement.overflow === "clip"
      ? `Canvas scene placement ${placement.id} visible rect escapes scene target ${target.id}`
      : `Canvas scene placement ${placement.id} target escapes scene target ${target.id}`,
  );
  validateSourceOwnership(placement, flow);
  validateTextReplacements(placement, flowLayout.blocks, flow.id);
}

function validateClip(placement: CanvasVisualFragmentPlacement): LayoutRect {
  if (placement.overflow !== undefined && placement.overflow !== "clip") {
    throw new Error(
      `Canvas scene placement ${placement.id} has an unsupported overflow policy`,
    );
  }
  if (placement.clip === undefined) {
    if (placement.overflow === "clip") {
      throw new Error(
        `Canvas scene placement ${placement.id} overflow clip policy requires a clip`,
      );
    }
    return placement.rect;
  }
  if (placement.overflow === "clip") {
    requireNonNegativeRect(
      placement.clip,
      `scene placement ${placement.id} overflow clip`,
    );
  } else {
    requirePositiveRect(placement.clip, `scene placement ${placement.id} clip`);
  }
  requireContained(
    placement.clip,
    { x: 0, y: 0, width: placement.rect.width, height: placement.rect.height },
    `Canvas scene placement ${placement.id} clip escapes its local fragment`,
  );
  return {
    x: placement.rect.x + placement.clip.x,
    y: placement.rect.y + placement.clip.y,
    width: placement.clip.width,
    height: placement.clip.height,
  };
}

function validateAppearance(
  appearance: CanvasVisualTargetAppearance,
  target: CanvasVisualTarget,
): void {
  requireKnownKeys(appearance, APPEARANCE_KEYS, "Canvas target appearance");
  if (appearance.background !== undefined)
    normalizeCanvasColorToken(appearance.background);
  for (const label of appearance.labels ?? []) {
    if (
      typeof label.text !== "string" ||
      label.text.trim().length === 0 ||
      label.text.length > 256 ||
      !Number.isFinite(label.x) ||
      !Number.isFinite(label.y) ||
      label.x < 0 ||
      label.y < 0 ||
      label.x > target.rect.width ||
      label.y > target.rect.height ||
      (label.placement !== "above" && label.placement !== "below")
    )
      throw new TypeError("Invalid target label");
    normalizeCanvasColorToken(label.color);
    normalizeCanvasColorToken(label.background);
  }
  for (const { rect, color, layer, opacity } of appearance.decorations ?? []) {
    requireNonNegativeRect(rect, "target decoration");
    if (layer !== undefined && layer !== "foreground")
      throw new Error("Invalid decoration layer");
    if (
      opacity !== undefined &&
      (!Number.isFinite(opacity) || opacity < 0 || opacity > 1)
    )
      throw new Error("Invalid decoration opacity");
    normalizeCanvasColorToken(color);
  }
  const border = appearance.border;
  if (border !== undefined) {
    if (
      typeof border !== "object" ||
      border === null ||
      !Number.isFinite(border.width) ||
      border.width <= 0 ||
      border.width > 10_000
    ) {
      throw new RangeError(
        "Canvas target border width must be positive, finite and no greater than 10000",
      );
    }
    normalizeCanvasColorToken(border.color);
  }
  for (const shadow of appearance.boxShadows ?? []) {
    if (
      !Number.isFinite(shadow.offsetX) ||
      !Number.isFinite(shadow.offsetY) ||
      !Number.isFinite(shadow.blurRadius) ||
      shadow.blurRadius < 0 ||
      (shadow.spreadRadius !== undefined &&
        !Number.isFinite(shadow.spreadRadius))
    )
      throw new RangeError(
        "Canvas target box shadow geometry must be finite with a non-negative blur radius",
      );
    normalizeCanvasColorToken(shadow.color);
  }
}

function validateSourceOwnership(
  placement: CanvasVisualFragmentPlacement,
  flow: CanvasFlowArtifact,
): void {
  for (const owner of placement.sourceOwnership ?? []) {
    if (
      !flow.dependencies.sourceNodeKeys.has(owner.ownerKey) &&
      !flow.dependencies.objectKeys.has(owner.ownerKey)
    ) {
      throw new Error(
        `Canvas scene placement ${placement.id} source ownership references unknown owner ${owner.ownerKey}`,
      );
    }
    for (const range of owner.sourceRanges) {
      assertCanvasSourceRange(range);
      if (!flow.dependencies.sourceNodeKeys.has(range.key)) {
        throw new Error(
          `Canvas scene placement ${placement.id} source ownership references unknown source ${range.key}`,
        );
      }
    }
  }
}

function validateTextReplacements(
  placement: CanvasVisualFragmentPlacement,
  blocks: readonly BlockLayout[],
  flowId: string,
): void {
  if (placement.textReplacements === undefined) return;
  const atomByKey = new Map(
    allLayoutBlocks(blocks)
      .flatMap((block) => block.atomRuns ?? [])
      .map((atom) => [atom.key, atom]),
  );
  const replacementKeys = new Set<string>();
  for (const replacement of placement.textReplacements) {
    if (
      typeof replacement.atomKey !== "string" ||
      replacement.atomKey.length === 0 ||
      replacementKeys.has(replacement.atomKey)
    ) {
      throw new Error(
        `Canvas scene placement ${placement.id} has a missing or duplicated atom text replacement key`,
      );
    }
    replacementKeys.add(replacement.atomKey);
    if (
      typeof replacement.text !== "string" ||
      replacement.text.length > 1_024 ||
      /[\r\n]/.test(replacement.text)
    ) {
      throw new Error(
        `Canvas scene placement ${placement.id} replacement ${replacement.atomKey} must be single-line text no longer than 1024 UTF-16 units`,
      );
    }
    if (
      replacement.alignment !== undefined &&
      replacement.alignment !== "start" &&
      replacement.alignment !== "center" &&
      replacement.alignment !== "end"
    ) {
      throw new Error(
        `Canvas scene placement ${placement.id} replacement ${replacement.atomKey} has an invalid alignment`,
      );
    }
    const atom = atomByKey.get(replacement.atomKey);
    if (atom === undefined) {
      throw new Error(
        `Canvas scene placement ${placement.id} replacement ${replacement.atomKey} does not reference an atom in flow ${flowId}`,
      );
    }
    if (
      atom.visualLayout.parts.length !== 1 ||
      atom.visualLayout.parts[0]?.kind !== "text"
    ) {
      throw new Error(
        `Canvas scene placement ${placement.id} replacement ${replacement.atomKey} requires an atom with exactly one text visual`,
      );
    }
    requireContained(
      atom.rect,
      placement.sourceRect,
      `Canvas scene placement ${placement.id} replacement ${replacement.atomKey} escapes its source slice`,
    );
  }
}

function requireKnownKeys(
  value: object,
  allowed: ReadonlySet<string>,
  label: string,
): void {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new TypeError(`${label} must be a plain object`);
  const unknown = Object.keys(value).filter((key) => !allowed.has(key));
  if (unknown.length > 0)
    throw new TypeError(
      `${label} has unsupported properties: ${unknown.join(", ")}`,
    );
}

function isFiniteRect(rect: LayoutRect): boolean {
  return (
    typeof rect === "object" &&
    rect !== null &&
    [rect.x, rect.y, rect.width, rect.height].every(Number.isFinite)
  );
}

function requirePositiveRect(rect: LayoutRect, label: string): void {
  if (
    !isFiniteRect(rect) ||
    rect.x < 0 ||
    rect.y < 0 ||
    rect.width <= 0 ||
    rect.height <= 0
  ) {
    throw new RangeError(`${label} must be finite with positive size`);
  }
}

function requirePositiveSizeRect(rect: LayoutRect, label: string): void {
  if (!isFiniteRect(rect) || rect.width <= 0 || rect.height <= 0) {
    throw new RangeError(`${label} must be finite with positive size`);
  }
}

function requireNonNegativeRect(rect: LayoutRect, label: string): void {
  if (
    !isFiniteRect(rect) ||
    rect.x < 0 ||
    rect.y < 0 ||
    rect.width < 0 ||
    rect.height < 0
  ) {
    throw new RangeError(
      `${label} must be finite with non-negative coordinates and size`,
    );
  }
}

function requireNonNegativeExtent(value: number, label: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${label} must be non-negative and finite`);
  }
}

function requireContained(
  inner: LayoutRect,
  outer: LayoutRect,
  message: string,
): void {
  if (!rectContainsRect(outer, inner)) {
    throw new Error(message);
  }
}
