import type { CanvasSourceKey as NodeKey } from "../flow/types.js";
import { encodeStableIdentity } from "../shared/stable-identity.js";
import { getCanvasFlowLayout } from "../flow/artifact.js";
import type { BlockLayout, FlowLayoutArtifact } from "../layout/types.js";
import { forcedBreakUnitIndexes } from "./linear-flow-source.js";
import type { IncrementalChange } from "./linear-flow-model.js";
import {
  DEFAULT_CANVAS_FRAGMENT_BREAK_POLICY,
  type CanvasFlowCursor,
  type CanvasFragmentBreakPolicy,
  type CanvasFragmentainerSpec,
  type CanvasFragmentationDiagnostic,
  type CanvasLinearFlowContinuation,
  type CanvasLinearFlowDependencyIndex,
  type CanvasLinearFlowFragment,
  type CanvasLinearFlowFragmentationArtifact,
} from "./types.js";

export function fragmentainerSequenceMatches(
  fragments: readonly CanvasLinearFlowFragment[],
  fragmentainerAt: (index: number) => CanvasFragmentainerSpec | null,
): boolean {
  return fragments.every((fragment, index) => {
    const current = fragmentainerAt(index);
    return (
      current !== null && sameFragmentainer(fragment.fragmentainer, current)
    );
  });
}

export function snapshotFragmentainer(
  spec: CanvasFragmentainerSpec,
): CanvasFragmentainerSpec {
  return Object.freeze({
    id: spec.id,
    rect: Object.freeze({ ...spec.rect }),
    blockSize: spec.blockSize,
    writingMode: spec.writingMode,
  });
}

export function boundaryBucketKey(fragment: CanvasLinearFlowFragment): string {
  return encodeStableIdentity([
    "linear-flow-boundary-bucket",
    fragment.endCursor?.fingerprint ?? null,
    fragment.nextCursor?.fingerprint ?? null,
    fragment.breakCause,
  ]);
}

export function lastMatchingBoundaryIndex(
  candidates: readonly number[] | undefined,
  fragments: readonly CanvasLinearFlowFragment[],
  current: CanvasLinearFlowFragment,
  minimumIndex: number,
): number | undefined {
  if (candidates === undefined) {
    return undefined;
  }
  for (let index = candidates.length - 1; index >= 0; index -= 1) {
    const candidateIndex = candidates[index]!;
    if (
      candidateIndex >= minimumIndex &&
      fragmentBoundariesEqual(fragments[candidateIndex]!, current)
    ) {
      return candidateIndex;
    }
  }
  return undefined;
}

export function acceptedTerminalStateMatches(
  previous: CanvasLinearFlowFragmentationArtifact,
  fragmentainerAt: (index: number) => CanvasFragmentainerSpec | null,
): boolean {
  if (previous.completed) {
    return previous.nextCursor === null;
  }
  return (
    previous.nextCursor !== null &&
    fragmentainerAt(previous.fragments.length) === null
  );
}

export function resolveIncrementalChange(
  previous: CanvasLinearFlowFragmentationArtifact,
  next: FlowLayoutArtifact,
  changedObjectKeys: ReadonlySet<string>,
): IncrementalChange | null {
  const previousLayout = getCanvasFlowLayout(previous.flow);
  if (previousLayout.contentWidth !== next.contentWidth) {
    return null;
  }

  // Fast path: unchanged block sequence length with explicit in-place edits.
  if (
    previousLayout.blocks.length === next.blocks.length &&
    changedObjectKeys.size > 0
  ) {
    let startFragmentainerIndex = Number.POSITIVE_INFINITY;
    let lastDirtyObjectIndex = -1;
    let relevantChange = false;
    let structuralMismatch = false;
    for (const key of changedObjectKeys) {
      const previousIndex = previousLayout.blockIndex.indexByKey.get(key);
      const nextIndex = next.blockIndex.indexByKey.get(key);
      if (previousIndex === undefined && nextIndex === undefined) {
        continue;
      }
      relevantChange = true;
      if (previousIndex === undefined || previousIndex !== nextIndex) {
        structuralMismatch = true;
        break;
      }
      const range = previous.dependencyIndex.get(key);
      if (range === undefined) {
        return null;
      }
      const firstFragment = previous.fragments[range.first];
      const canAffectPreviousBoundary =
        range.first > 0 && firstFragment?.startCursor?.objectKey === key;
      startFragmentainerIndex = Math.min(
        startFragmentainerIndex,
        canAffectPreviousBoundary ? range.first - 1 : range.first,
      );
      lastDirtyObjectIndex = Math.max(lastDirtyObjectIndex, nextIndex);
    }
    if (!structuralMismatch) {
      return relevantChange && Number.isFinite(startFragmentainerIndex)
        ? Object.freeze({
            startFragmentainerIndex,
            lastDirtyObjectIndex,
            minReusableSuffixFragmentainerIndex: startFragmentainerIndex,
          })
        : null;
    }
  }

  return resolveStructuralIncrementalChange(
    previous,
    previousLayout,
    next,
    changedObjectKeys,
  );
}

function resolveStructuralIncrementalChange(
  previous: CanvasLinearFlowFragmentationArtifact,
  previousLayout: FlowLayoutArtifact,
  next: FlowLayoutArtifact,
  changedObjectKeys: ReadonlySet<string>,
): IncrementalChange | null {
  const prevBlocks = previousLayout.blocks;
  const nextBlocks = next.blocks;
  if (prevBlocks.length === 0 || nextBlocks.length === 0) {
    return null;
  }

  let prefixCount = 0;
  while (
    prefixCount < prevBlocks.length &&
    prefixCount < nextBlocks.length &&
    prevBlocks[prefixCount]!.key === nextBlocks[prefixCount]!.key &&
    !changedObjectKeys.has(prevBlocks[prefixCount]!.key)
  ) {
    prefixCount += 1;
  }

  // Float exclusions can pull earlier blocks into previousUnitEnd lookback;
  // back the clean prefix out of any trailing float chain.
  while (
    prefixCount > 0 &&
    (prevBlocks[prefixCount - 1]!.float !== undefined ||
      prevBlocks[prefixCount - 1]!.floatWrapped === true)
  ) {
    prefixCount -= 1;
  }

  let suffixCount = 0;
  while (
    suffixCount < prevBlocks.length - prefixCount &&
    suffixCount < nextBlocks.length - prefixCount
  ) {
    const prevBlock = prevBlocks[prevBlocks.length - 1 - suffixCount]!;
    const nextBlock = nextBlocks[nextBlocks.length - 1 - suffixCount]!;
    if (
      prevBlock.key !== nextBlock.key ||
      changedObjectKeys.has(prevBlock.key)
    ) {
      break;
    }
    suffixCount += 1;
  }

  while (suffixCount > 0) {
    const prevSuffixStart = prevBlocks[prevBlocks.length - suffixCount]!;
    const nextSuffixStart = nextBlocks[nextBlocks.length - suffixCount]!;
    if (
      prevSuffixStart.float === undefined &&
      prevSuffixStart.floatWrapped !== true &&
      nextSuffixStart.float === undefined &&
      nextSuffixStart.floatWrapped !== true
    ) {
      break;
    }
    suffixCount -= 1;
  }

  if (prefixCount === prevBlocks.length && prefixCount === nextBlocks.length) {
    return null;
  }

  let startFragmentainerIndex: number;
  if (prefixCount === 0) {
    startFragmentainerIndex = 0;
  } else if (prefixCount === prevBlocks.length) {
    const tailRange = previous.dependencyIndex.get(
      prevBlocks[prevBlocks.length - 1]!.key,
    );
    if (tailRange === undefined) {
      return null;
    }
    startFragmentainerIndex = tailRange.last;
  } else {
    const cleanRange = previous.dependencyIndex.get(
      prevBlocks[prefixCount - 1]!.key,
    );
    const dirtyRange = previous.dependencyIndex.get(
      prevBlocks[prefixCount]!.key,
    );
    if (cleanRange === undefined || dirtyRange === undefined) {
      return null;
    }
    startFragmentainerIndex = Math.min(cleanRange.last, dirtyRange.first);
  }

  const lastDirtyObjectIndex = nextBlocks.length - 1 - suffixCount;
  const lastDirtyPrevIndex = prevBlocks.length - 1 - suffixCount;
  let minReusableSuffixFragmentainerIndex = startFragmentainerIndex;
  if (lastDirtyPrevIndex < 0) {
    minReusableSuffixFragmentainerIndex = 0;
  } else {
    const lastDirtyPrevRange = previous.dependencyIndex.get(
      prevBlocks[lastDirtyPrevIndex]!.key,
    );
    if (lastDirtyPrevRange !== undefined) {
      minReusableSuffixFragmentainerIndex = lastDirtyPrevRange.last;
    }
  }

  return Object.freeze({
    startFragmentainerIndex,
    lastDirtyObjectIndex,
    minReusableSuffixFragmentainerIndex,
  });
}

export function canReuseFragmentationGeometry(
  previous: FlowLayoutArtifact,
  next: FlowLayoutArtifact,
  changedObjectKeys: ReadonlySet<string>,
  forcedBreakSourceKeys: ReadonlySet<NodeKey>,
): boolean {
  if (previous === next) {
    return true;
  }
  if (
    previous.contentWidth !== next.contentWidth ||
    previous.height !== next.height ||
    previous.blocks.length !== next.blocks.length ||
    changedObjectKeys.size === 0
  ) {
    return false;
  }
  let relevantChange = false;
  for (const key of changedObjectKeys) {
    const previousIndex = previous.blockIndex.indexByKey.get(key);
    const nextIndex = next.blockIndex.indexByKey.get(key);
    if (previousIndex === undefined && nextIndex === undefined) {
      continue;
    }
    relevantChange = true;
    if (previousIndex !== nextIndex) {
      return false;
    }
    const left =
      previousIndex === undefined ? undefined : previous.blocks[previousIndex];
    const right = nextIndex === undefined ? undefined : next.blocks[nextIndex];
    if (
      left === undefined ||
      right === undefined ||
      !sameFragmentationObjectGeometry(left, right, forcedBreakSourceKeys)
    ) {
      return false;
    }
  }
  return relevantChange;
}

export function changedForcedBreakObjectKeys(
  previousLayout: FlowLayoutArtifact,
  nextLayout: FlowLayoutArtifact,
  previousKeys: ReadonlySet<NodeKey>,
  nextKeys: ReadonlySet<NodeKey>,
): ReadonlySet<string> | null {
  if (stringSetsEqual(previousKeys, nextKeys)) {
    return new Set();
  }
  const changedKeys = new Set([...previousKeys, ...nextKeys]);
  const objectKeys = new Set<string>();
  for (const sourceKey of changedKeys) {
    if (previousKeys.has(sourceKey) === nextKeys.has(sourceKey)) {
      continue;
    }
    if (previousKeys.has(sourceKey)) {
      const objectKey = objectKeyForSource(previousLayout, sourceKey);
      if (objectKey === null) {
        return null;
      }
      objectKeys.add(objectKey);
    }
    if (nextKeys.has(sourceKey)) {
      const objectKey = objectKeyForSource(nextLayout, sourceKey);
      if (objectKey === null) {
        return null;
      }
      objectKeys.add(objectKey);
    }
  }
  return objectKeys;
}

export function fragmentBreakPolicyMapsEqual(
  left: ReadonlyMap<NodeKey, CanvasFragmentBreakPolicy>,
  right: ReadonlyMap<NodeKey, CanvasFragmentBreakPolicy>,
): boolean {
  if (left === right) {
    return true;
  }
  if (left.size !== right.size) {
    return false;
  }
  for (const [key, policy] of left) {
    const candidate = right.get(key);
    if (
      candidate === undefined ||
      !fragmentBreakPoliciesEqual(policy, candidate)
    ) {
      return false;
    }
  }
  return true;
}

export function changedFragmentBreakPolicyKeys(
  previous: ReadonlyMap<NodeKey, CanvasFragmentBreakPolicy>,
  next: ReadonlyMap<NodeKey, CanvasFragmentBreakPolicy>,
): ReadonlySet<string> {
  const changed = new Set<string>();
  for (const key of new Set([...previous.keys(), ...next.keys()])) {
    if (
      !fragmentBreakPoliciesEqual(
        previous.get(key) ?? DEFAULT_CANVAS_FRAGMENT_BREAK_POLICY,
        next.get(key) ?? DEFAULT_CANVAS_FRAGMENT_BREAK_POLICY,
      )
    ) {
      changed.add(key);
    }
  }
  return changed;
}

export function stringSetsEqual(
  left: ReadonlySet<string>,
  right: ReadonlySet<string>,
): boolean {
  return (
    left === right ||
    (left.size === right.size && [...left].every((value) => right.has(value)))
  );
}

export function preserveReusedDiagnostics(
  previous: readonly CanvasFragmentationDiagnostic[],
  previousDependencyIndex: CanvasLinearFlowDependencyIndex,
  prefixEnd: number,
  suffixStart: number,
  next: CanvasFragmentationDiagnostic[],
  retainedFragmentainers?: ReadonlyMap<string, string>,
): void {
  const retained = previous.flatMap((diagnostic) => {
    if (
      diagnostic.fragmentainerId !== undefined &&
      retainedFragmentainers !== undefined
    ) {
      const fragmentainerId = retainedFragmentainers.get(
        diagnostic.fragmentainerId,
      );
      return fragmentainerId === undefined
        ? []
        : [Object.freeze({ ...diagnostic, fragmentainerId })];
    }
    if (diagnostic.ownerKey === undefined) {
      return [diagnostic];
    }
    const range = previousDependencyIndex.get(diagnostic.ownerKey);
    return range !== undefined &&
      (range.last < prefixEnd || range.first >= suffixStart)
      ? [diagnostic]
      : [];
  });
  next.unshift(...retained);
}

export function sameFragmentainer(
  left: CanvasFragmentainerSpec,
  right: CanvasFragmentainerSpec,
): boolean {
  return left.id === right.id && sameFragmentainerGeometry(left, right);
}

/** Reindexed suffixes may change identity, but never their accepted capacity. */
export function sameFragmentainerGeometry(
  left: CanvasFragmentainerSpec,
  right: CanvasFragmentainerSpec,
): boolean {
  return (
    left.blockSize === right.blockSize &&
    left.writingMode === right.writingMode &&
    left.rect.x === right.rect.x &&
    left.rect.y === right.rect.y &&
    left.rect.width === right.rect.width &&
    left.rect.height === right.rect.height
  );
}

function fragmentBoundariesEqual(
  left: CanvasLinearFlowFragment,
  right: CanvasLinearFlowFragment,
): boolean {
  return (
    cursorsHaveSameIdentity(left.endCursor, right.endCursor) &&
    cursorsHaveSameIdentity(left.nextCursor, right.nextCursor) &&
    left.breakCause === right.breakCause
  );
}

function cursorsHaveSameIdentity(
  left: CanvasFlowCursor<CanvasLinearFlowContinuation> | null,
  right: CanvasFlowCursor<CanvasLinearFlowContinuation> | null,
): boolean {
  const leftIdentity = cursorIdentity(left);
  const rightIdentity = cursorIdentity(right);
  return (
    leftIdentity === rightIdentity ||
    (leftIdentity !== null &&
      rightIdentity !== null &&
      leftIdentity.objectKey === rightIdentity.objectKey &&
      leftIdentity.opportunityId === rightIdentity.opportunityId &&
      leftIdentity.fingerprint === rightIdentity.fingerprint)
  );
}

function cursorIdentity(
  cursor: CanvasFlowCursor<CanvasLinearFlowContinuation> | null,
): null | Readonly<{
  readonly objectKey: string;
  readonly opportunityId: string;
  readonly fingerprint: string;
}> {
  return cursor === null
    ? null
    : {
        objectKey: cursor.objectKey,
        opportunityId: cursor.opportunityId,
        fingerprint: cursor.fingerprint,
      };
}

function sameFragmentationObjectGeometry(
  left: BlockLayout,
  right: BlockLayout,
  forcedBreakSourceKeys: ReadonlySet<NodeKey>,
): boolean {
  return (
    left.box.marginBox.x === right.box.marginBox.x &&
    left.box.marginBox.y === right.box.marginBox.y &&
    left.box.marginBox.width === right.box.marginBox.width &&
    left.box.marginBox.height === right.box.marginBox.height &&
    left.lines.length === right.lines.length &&
    left.lines.every((line, index) => {
      const candidate = right.lines[index];
      return (
        candidate !== undefined &&
        line.y === candidate.y &&
        line.height === candidate.height
      );
    }) &&
    // Grid internals are proven only by the identical measured source object.
    (left.grid === undefined ? right.grid === undefined : left === right) &&
    numberSetsEqual(
      forcedBreakUnitIndexes(left, forcedBreakSourceKeys, new Set()),
      forcedBreakUnitIndexes(right, forcedBreakSourceKeys, new Set()),
    )
  );
}

function objectKeyForSource(
  layout: FlowLayoutArtifact,
  sourceKey: NodeKey,
): string | null {
  return (
    layout.blocks.find((block) =>
      (block.sourceRanges ?? []).some((range) => range.key === sourceKey),
    )?.key ?? null
  );
}

function fragmentBreakPoliciesEqual(
  left: CanvasFragmentBreakPolicy,
  right: CanvasFragmentBreakPolicy,
): boolean {
  return (
    left === right ||
    (left.breakBefore === right.breakBefore &&
      left.breakInside === right.breakInside &&
      left.keepWithNext === right.keepWithNext &&
      left.minimumStartUnits === right.minimumStartUnits &&
      left.minimumEndUnits === right.minimumEndUnits)
  );
}

function numberSetsEqual(
  left: ReadonlySet<number>,
  right: ReadonlySet<number>,
): boolean {
  return (
    left.size === right.size && [...left].every((value) => right.has(value))
  );
}
