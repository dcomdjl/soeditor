import {
  type LayoutRect,
  GEOMETRY_EPSILON,
  freezeRect,
} from "../shared/geometry.js";
import { assertCanvasSourceRange } from "../shared/source-range.js";
import { getCanvasFlowLayout } from "../flow/artifact.js";
import { getCanvasFlowFragmentData } from "../flow/fragment-artifact.js";
import type { CanvasFlowArtifact } from "../flow/types.js";
import type { BlockLayout } from "../layout/types.js";
import { allLayoutBlocks, rectContainsRect, rectsIntersect } from "./model.js";
import type { CanvasSceneModel, CanvasScenePlacement } from "./types.js";

interface CanvasSceneCoverageUnit {
  readonly id: string;
  readonly rect: LayoutRect;
  readonly blockKey: string;
  readonly lineIndex?: number;
  readonly structural: boolean;
}

/**
 * Test helper: assert the flow metadata and source-coverage invariants that
 * production Scene construction trusts. Every flow must be placed and every
 * measured source unit must be covered completely by exactly one canonical
 * visual instance.
 */
export function assertCanvasSceneInvariantsForTest(
  scene: CanvasSceneModel,
): void {
  const blockOwners = new Set<string>();
  for (const flow of scene.flows) {
    const layout = getCanvasFlowLayout(flow);
    if (flow.storyId.length === 0 || flow.source.rootKey.length === 0) {
      throw new Error(
        `Canvas scene flow ${flow.id} must have a story id and root key`,
      );
    }
    if (layout.coordinateSpace !== "flow-local") {
      throw new Error(
        `Canvas scene flow ${flow.id} must retain flow-local layout coordinates`,
      );
    }
    validateFlowMetadata(flow);
    for (const block of allLayoutBlocks(layout.blocks)) {
      for (const range of block.sourceRanges ?? [])
        assertCanvasSourceRange(range);
      if (blockOwners.has(block.key)) {
        throw new Error(
          `Canvas scene block key ${block.key} appears in more than one flow`,
        );
      }
      blockOwners.add(block.key);
    }
  }
  if (scene.flowsById.size !== scene.flows.length) {
    throw new Error("Canvas scene flow ids must be unique");
  }
  validateSourceCoverage(scene.flows, scene.placementsByFlowId);
}

function validateFlowMetadata(flow: CanvasFlowArtifact): void {
  if (!flow.dependencies.sourceNodeKeys.has(flow.source.rootKey)) {
    throw new Error(
      `Canvas scene flow ${flow.id} dependencies omit source root ${flow.source.rootKey}`,
    );
  }
  const unitKeys = new Set<string>();
  const objectKeys = new Set<string>();
  for (const unit of flow.source.units) {
    if (unit.key.length === 0 || unitKeys.has(unit.key)) {
      throw new Error(
        `Canvas scene flow ${flow.id} has a missing or duplicated source unit`,
      );
    }
    unitKeys.add(unit.key);
    for (const sourceKey of unit.sourceNodeKeys) {
      if (!flow.dependencies.sourceNodeKeys.has(sourceKey)) {
        throw new Error(
          `Canvas scene flow ${flow.id} dependency index omits source node ${sourceKey}`,
        );
      }
    }
    for (const objectKey of unit.objectKeys) {
      if (objectKeys.has(objectKey)) {
        throw new Error(
          `Canvas scene flow ${flow.id} has duplicated object metadata ${objectKey}`,
        );
      }
      objectKeys.add(objectKey);
      if (
        !flow.dependencies.objectKeys.has(objectKey) ||
        flow.dependencies.unitKeyByObjectKey.get(objectKey) !== unit.key
      ) {
        throw new Error(
          `Canvas scene flow ${flow.id} has inconsistent dependency metadata for ${objectKey}`,
        );
      }
    }
  }
  for (const block of allLayoutBlocks(getCanvasFlowLayout(flow).blocks)) {
    if (
      !objectKeys.has(block.key) ||
      !flow.dependencies.objectKeys.has(block.key)
    ) {
      throw new Error(
        `Canvas scene flow ${flow.id} layout object ${block.key} has no source ownership`,
      );
    }
  }
}

function validateSourceCoverage(
  flows: readonly CanvasFlowArtifact[],
  placementsByFlowId: ReadonlyMap<string, readonly CanvasScenePlacement[]>,
): void {
  for (const flow of flows) {
    const placements = placementsByFlowId.get(flow.id) ?? [];
    if (placements.length === 0) {
      throw new Error(`Canvas scene does not place flow ${flow.id}`);
    }
    const units = collectCoverageUnits(flow);
    const sourceBlocks = new Map(
      allLayoutBlocks(getCanvasFlowLayout(flow).blocks).map((block) => [
        block.key,
        block,
      ]),
    );
    const covered = new Set<CanvasSceneCoverageUnit>();
    const canonicalFragmentUnits = new Set<CanvasSceneCoverageUnit>();
    const contentUnitsByBlockKey = new Map<
      string,
      Map<number | undefined, CanvasSceneCoverageUnit>
    >();
    for (const unit of units) {
      if (unit.structural) continue;
      const byLine =
        contentUnitsByBlockKey.get(unit.blockKey) ??
        new Map<number | undefined, CanvasSceneCoverageUnit>();
      byLine.set(unit.lineIndex, unit);
      contentUnitsByBlockKey.set(unit.blockKey, byLine);
    }
    for (const scenePlacement of placements) {
      if (scenePlacement.placement.fragment !== undefined) {
        validateFragmentCoverage(
          sourceBlocks,
          scenePlacement,
          units,
          contentUnitsByBlockKey,
          covered,
          canonicalFragmentUnits,
        );
        continue;
      }
      const renderedKeys = new Set(
        allLayoutBlocks(scenePlacement.layout.blocks).map((block) => block.key),
      );
      for (const unit of units) {
        if (!renderedKeys.has(unit.blockKey)) continue;
        if (!rectsIntersect(scenePlacement.placement.sourceRect, unit.rect)) {
          continue;
        }
        if (!rectContainsRect(scenePlacement.placement.sourceRect, unit.rect)) {
          throw new Error(
            `Canvas scene placement ${scenePlacement.placement.id} source ${formatRect(scenePlacement.placement.sourceRect)} must contain every intersecting source unit completely; ${unit.id} is ${formatRect(unit.rect)}`,
          );
        }
        if (scenePlacement.placement.overflow === "clip") {
          // A forced-overflow placement is the canonical owner of the complete
          // source slice even though paint and hit-test expose only its clip.
          covered.add(unit);
          continue;
        }
        const targetBounds = scenePlacement.transform.sourceRectToTargetBounds(
          unit.rect,
        );
        if (!rectsIntersect(scenePlacement.visibleRect, targetBounds)) {
          continue;
        }
        if (!rectContainsRect(scenePlacement.visibleRect, targetBounds)) {
          // A placement clip is allowed to expose only part of an instance.
          // Such an instance cannot claim source coverage for this unit; a
          // different visual instance must cover it completely.
          continue;
        }
        covered.add(unit);
      }
    }
    const uncovered = units.find((unit) => !covered.has(unit));
    if (uncovered !== undefined) {
      throw new Error(
        `Canvas scene does not cover source unit ${uncovered.id} in flow ${flow.id}`,
      );
    }
  }
}

/** Kernel receipts prove content ownership without requiring a grid-wide source cut. */
function validateFragmentCoverage(
  sourceBlocks: ReadonlyMap<string, BlockLayout>,
  placement: CanvasScenePlacement,
  units: readonly CanvasSceneCoverageUnit[],
  contentUnitsByBlockKey: ReadonlyMap<
    string,
    ReadonlyMap<number | undefined, CanvasSceneCoverageUnit>
  >,
  covered: Set<CanvasSceneCoverageUnit>,
  canonical: Set<CanvasSceneCoverageUnit>,
): void {
  const data = getCanvasFlowFragmentData(placement.placement.fragment!);
  const fragmentBlocks = new Map<string, BlockLayout[]>();
  const fragmentLines = new Map<
    string,
    Map<
      number,
      Array<{ readonly block: BlockLayout; readonly lineIndex: number }>
    >
  >();
  for (const block of allLayoutBlocks(placement.layout.blocks)) {
    const blocks = fragmentBlocks.get(block.key) ?? [];
    blocks.push(block);
    fragmentBlocks.set(block.key, blocks);
    const lines =
      fragmentLines.get(block.key) ??
      new Map<
        number,
        Array<{ readonly block: BlockLayout; readonly lineIndex: number }>
      >();
    block.lines.forEach((line, lineIndex) => {
      const entries = lines.get(line.startOffset) ?? [];
      entries.push({ block, lineIndex });
      lines.set(line.startOffset, entries);
    });
    fragmentLines.set(block.key, lines);
  }
  for (const unit of units) {
    if (unit.structural && fragmentBlocks.has(unit.blockKey)) {
      covered.add(unit);
    }
  }
  for (const occurrence of data.occurrences) {
    if (!fragmentBlocks.has(occurrence.sourceBlock.key)) continue;
    if (
      !rectsIntersect(placement.placement.sourceRect, occurrence.fragmentRect)
    )
      continue;
    if (
      !rectContainsRect(placement.placement.sourceRect, occurrence.fragmentRect)
    ) {
      throw new Error(
        `Canvas scene placement ${placement.placement.id} must contain every intersecting fragment occurrence completely`,
      );
    }
    const sourceBlock = sourceBlocks.get(occurrence.sourceBlock.key);
    if (sourceBlock !== occurrence.sourceBlock) {
      throw new Error(
        `Canvas scene fragment ${placement.address.fragmentId} has a stale source block`,
      );
    }
    const unit = contentUnitsByBlockKey
      .get(sourceBlock.key)
      ?.get(occurrence.sourceLineIndex);
    if (unit === undefined || !sameRect(unit.rect, occurrence.sourceRect)) {
      throw new Error(
        `Canvas scene fragment ${placement.address.fragmentId} has an invalid source occurrence`,
      );
    }
    // A spanning cell can contain several pieces of the same paragraph in
    // one physical fragment. Match the exact source range, not the first key.
    const matchesFragment =
      occurrence.sourceLineIndex === undefined
        ? fragmentBlocks
            .get(sourceBlock.key)
            ?.some((block) =>
              sameRect(block.box.marginBox, occurrence.fragmentRect),
            ) === true
        : fragmentLines
            .get(sourceBlock.key)
            ?.get(occurrence.startOffset)
            ?.some(({ block, lineIndex }) => {
              const line = block.lines[lineIndex]!;
              return (
                lineIndex === occurrence.fragmentLineIndex &&
                sameRect(line, occurrence.fragmentRect) &&
                line.endOffset === occurrence.endOffset
              );
            }) === true;
    if (!matchesFragment) {
      throw new Error(
        `Canvas scene fragment ${placement.address.fragmentId} has a detached fragment occurrence`,
      );
    }
    if (
      Math.abs(occurrence.sourceRect.width - occurrence.fragmentRect.width) >
        GEOMETRY_EPSILON ||
      Math.abs(occurrence.sourceRect.height - occurrence.fragmentRect.height) >
        GEOMETRY_EPSILON
    ) {
      throw new Error(
        `Canvas scene fragment ${placement.address.fragmentId} changes a source unit's size`,
      );
    }
    if (
      !rectContainsRect(placement.placement.sourceRect, occurrence.fragmentRect)
    ) {
      throw new Error(
        `Canvas scene fragment ${placement.address.fragmentId} clips a source occurrence`,
      );
    }
    if (occurrence.role === "replica") continue;
    if (canonical.has(unit)) {
      throw new Error(
        `Canvas scene fragment content duplicates canonical source unit ${unit.id}`,
      );
    }
    canonical.add(unit);
    const visual = placement.transform.sourceRectToTargetBounds(
      occurrence.fragmentRect,
    );
    if (
      placement.placement.overflow === "clip" ||
      rectContainsRect(placement.visibleRect, visual)
    ) {
      covered.add(unit);
    }
  }
}

function sameRect(left: LayoutRect, right: LayoutRect): boolean {
  return (
    Math.abs(left.x - right.x) <= GEOMETRY_EPSILON &&
    Math.abs(left.y - right.y) <= GEOMETRY_EPSILON &&
    Math.abs(left.width - right.width) <= GEOMETRY_EPSILON &&
    Math.abs(left.height - right.height) <= GEOMETRY_EPSILON
  );
}

function formatRect(rect: LayoutRect): string {
  return `[${rect.x},${rect.y},${rect.width},${rect.height}]`;
}

function collectCoverageUnits(
  flow: CanvasFlowArtifact,
): readonly CanvasSceneCoverageUnit[] {
  const result: CanvasSceneCoverageUnit[] = [];
  let sequence = 0;
  const append = (
    id: string,
    rect: LayoutRect,
    blockKey: string,
    structural = false,
    lineIndex?: number,
  ): void => {
    result.push(
      Object.freeze({
        id: `${id}:${sequence}`,
        rect: freezeRect(rect),
        blockKey,
        structural,
        ...(lineIndex === undefined ? {} : { lineIndex }),
      }),
    );
    sequence += 1;
  };
  const visit = (block: BlockLayout): void => {
    block.lines.forEach((line, index) => {
      append(
        `line:${block.key}:${index}`,
        {
          x: line.x,
          y: line.y,
          width: line.width,
          height: line.height,
        },
        block.key,
        false,
        index,
      );
    });

    if (block.grid !== undefined) {
      append(`structure:${block.key}:0`, block.box.marginBox, block.key, true);
    } else if (block.lines.length === 0) {
      append(`block:${block.key}`, block.box.marginBox, block.key);
    }

    for (const cell of block.grid?.cells ?? []) {
      cell.blocks.forEach(visit);
    }
  };
  getCanvasFlowLayout(flow).blocks.forEach(visit);
  return Object.freeze(result);
}
