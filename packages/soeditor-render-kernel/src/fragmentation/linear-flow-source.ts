import type { CanvasSourceKey as NodeKey } from "../flow/types.js";
import { encodeStableIdentity } from "../shared/stable-identity.js";
import type { BlockLayout, FlowLayoutArtifact } from "../layout/types.js";
import {
  DEFAULT_CANVAS_FRAGMENT_BREAK_POLICY,
  type CanvasFragmentBreakPolicy,
} from "./types.js";
import {
  type LinearObject,
  type LinearObjectSource,
  type LinearUnit,
} from "./linear-flow-model.js";

/** Compile laid-out blocks into the generic linear units consumed by break selection. */
export function createLinearObjects(
  layout: FlowLayoutArtifact,
  policies: ReadonlyMap<NodeKey, CanvasFragmentBreakPolicy>,
  forcedBreakSourceKeys: ReadonlySet<NodeKey>,
): LinearObjectSource {
  const unresolvedForcedBreaks = new Set(forcedBreakSourceKeys);
  const unresolvedPolicies = new Set(policies.keys());
  const objects = layout.blocks.map((block) => {
    if (block.grid !== undefined) {
      const owned = nestedSourceKeys(block);
      const nestedForcedBreakSourceKeys = new Set(
        [...forcedBreakSourceKeys].filter((key) => owned.has(key)),
      );
      nestedForcedBreakSourceKeys.forEach((key) =>
        unresolvedForcedBreaks.delete(key),
      );
      const policy = policies.get(block.key);
      if (policy !== undefined) unresolvedPolicies.delete(block.key);
      return Object.freeze({
        block,
        units: Object.freeze([
          Object.freeze({
            id: linearUnitIdentity(block.key, "whole"),
            sourceStart: block.box.marginBox.y,
            sourceEnd: block.box.marginBox.y + block.box.marginBox.height,
          }),
        ]),
        policy: policy ?? DEFAULT_CANVAS_FRAGMENT_BREAK_POLICY,
        forcedBreakUnitIndexes: Object.freeze([]),
        nestedForcedBreakSourceKeys,
      });
    }
    const forcedLineIndexes = forcedBreakUnitIndexes(
      block,
      forcedBreakSourceKeys,
      unresolvedForcedBreaks,
    );
    const units = linearUnitsForBlock(block, forcedLineIndexes);
    const policy = policies.get(block.key);
    if (policy !== undefined) {
      unresolvedPolicies.delete(block.key);
    }
    const forcedIndexes = units.flatMap((unit, index) =>
      unit.breakAfter === "forced" ? [index] : [],
    );
    return Object.freeze({
      block,
      units,
      policy: policy ?? DEFAULT_CANVAS_FRAGMENT_BREAK_POLICY,
      forcedBreakUnitIndexes: Object.freeze(forcedIndexes),
    });
  });
  if (unresolvedForcedBreaks.size > 0) {
    throw new Error(
      `Canvas linear flow could not resolve forced-break source identities: ${[
        ...unresolvedForcedBreaks,
      ].join(", ")}`,
    );
  }
  if (unresolvedPolicies.size > 0) {
    throw new Error(
      `Canvas linear flow could not resolve break-policy owner identities: ${[
        ...unresolvedPolicies,
      ].join(", ")}`,
    );
  }
  return Object.freeze({
    length: objects.length,
    indexByKey: layout.blockIndex.indexByKey,
    get(index: number): LinearObject {
      const object = objects[index];
      if (object === undefined) {
        throw new RangeError(`Canvas linear object index ${index} is invalid`);
      }
      return object;
    },
  });
}

function nestedSourceKeys(block: BlockLayout): ReadonlySet<string> {
  const keys = new Set<string>();
  const visit = (current: BlockLayout): void => {
    keys.add(current.key);
    for (const range of current.sourceRanges ?? []) keys.add(range.key);
    for (const cell of current.grid?.cells ?? []) {
      keys.add(cell.source.key);
      cell.blocks.forEach(visit);
    }
  };
  visit(block);
  return keys;
}

export function forcedBreakUnitIndexes(
  block: BlockLayout,
  forcedBreakSourceKeys: ReadonlySet<NodeKey>,
  unresolved: Set<NodeKey>,
): ReadonlySet<number> {
  const indexes = new Set<number>();
  if (forcedBreakSourceKeys.size === 0 || block.lines.length === 0) {
    return indexes;
  }
  const lines = [...block.lines].sort((left, right) => left.y - right.y);
  for (const range of block.sourceRanges ?? []) {
    if (!forcedBreakSourceKeys.has(range.key)) {
      continue;
    }
    const lineIndex = lines.findIndex(
      (line) => range.start >= line.startOffset && range.end <= line.endOffset,
    );
    if (lineIndex !== -1) {
      indexes.add(lineIndex);
      unresolved.delete(range.key);
    }
  }
  return indexes;
}

function linearUnitsForBlock(
  block: BlockLayout,
  forcedLineIndexes: ReadonlySet<number>,
): readonly LinearUnit[] {
  if (block.lines.length > 0) {
    const lines = [...block.lines].sort((left, right) => left.y - right.y);
    return Object.freeze(
      lines.map((line, index) => {
        const nextLine = lines[index + 1];
        return Object.freeze({
          id: linearUnitIdentity(block.key, "line", line.startOffset, index),
          sourceStart: index === 0 ? block.box.marginBox.y : line.y,
          sourceEnd:
            index === lines.length - 1
              ? block.box.marginBox.y + block.box.marginBox.height
              : nextLine!.y,
          ...(forcedLineIndexes.has(index)
            ? { breakAfter: "forced" as const }
            : {}),
        });
      }),
    );
  }
  return Object.freeze([
    Object.freeze({
      id: linearUnitIdentity(block.key, "whole"),
      sourceStart: block.box.marginBox.y,
      sourceEnd: block.box.marginBox.y + block.box.marginBox.height,
    }),
  ]);
}

function linearUnitIdentity(
  blockKey: NodeKey,
  kind: "line" | "whole",
  ...coordinates: readonly number[]
): string {
  return encodeStableIdentity([
    "linear-flow-unit",
    blockKey,
    kind,
    ...coordinates,
  ]);
}
