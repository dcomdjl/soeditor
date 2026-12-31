import { GEOMETRY_EPSILON } from "../shared/geometry.js";
import type { CanvasSourceKey as NodeKey } from "../flow/types.js";
import { encodeStableIdentity } from "../shared/stable-identity.js";

import {
  snapshotReadonlyMap,
  snapshotReadonlySet,
} from "../shared/runtime-readonly-collections.js";
import { getCanvasFlowLayout } from "../flow/artifact.js";
import { getCanvasFlowFragmentData } from "../flow/fragment-artifact.js";
import type { CanvasFlowArtifact } from "../flow/types.js";
import type { BlockLayout, FlowLayoutArtifact } from "../layout/types.js";
import { fragmentCanvasFlow } from "./fragmentation-engine.js";
import {
  type CanvasFlowCursor,
  type CanvasFragmentBreakPolicy,
  type CanvasFragmentainerResult,
  type CanvasFragmentainerSpec,
  type CanvasFragmentationDiagnostic,
  type CanvasFragmentationSource,
  type CanvasLinearFlowCheckpoint,
  type CanvasLinearFlowContinuation,
  type CanvasLinearFlowDependencyIndex,
  type CanvasLinearFlowFragment,
  type CanvasLinearFlowFragmentationArtifact,
  type CanvasLinearFlowFragmentationInput,
  type CanvasLinearFlowFragmentationMode,
  type CanvasLinearFlowFragmentationStats,
  type CanvasLinearFlowFragmentPayload,
  type CanvasNodeFragmentRequest,
} from "./types.js";
import {
  LINEAR_FLOW_PROTOCOL,
  type IncrementalChange,
  type LinearObject,
  type LinearObjectSource,
  type ResolvedCursor,
  type ResolvedLinearFlowFragmentationInput,
} from "./linear-flow-model.js";
import { createLinearObjects } from "./linear-flow-source.js";
import {
  createLinearPageFragmentLayout,
  rebindLinearFragmentLayout,
} from "./linear-fragment-layout.js";
import {
  fragmentLinearGrid,
  gridLinearCursor,
  isGridCursorCurrent,
} from "./linear-grid-source.js";
import {
  acceptedTerminalStateMatches,
  boundaryBucketKey,
  canReuseFragmentationGeometry,
  changedForcedBreakObjectKeys,
  changedFragmentBreakPolicyKeys,
  fragmentainerSequenceMatches,
  fragmentBreakPolicyMapsEqual,
  lastMatchingBoundaryIndex,
  preserveReusedDiagnostics,
  resolveIncrementalChange,
  sameFragmentainer,
  sameFragmentainerGeometry,
  snapshotFragmentainer,
  stringSetsEqual,
} from "./linear-flow-reuse.js";

/**
 * Fragment one vertically stacked flow-local layout through the generic
 * cursor/continuation engine. Paragraph lines and structural block offsets are
 * normalized to the same sequence of product-neutral units.
 */
export function fragmentCanvasLinearFlow(
  publicInput: CanvasLinearFlowFragmentationInput,
): CanvasLinearFlowFragmentationArtifact {
  const flowLayout = getCanvasFlowLayout(publicInput.flow);
  const maxFragmentainers = publicInput.maxFragmentainers;
  if (
    maxFragmentainers !== undefined &&
    (!Number.isInteger(maxFragmentainers) || maxFragmentainers < 1)
  ) {
    throw new RangeError(
      `Canvas linear flow maxFragmentainers must be a positive integer, received ${String(maxFragmentainers)}`,
    );
  }
  const boundedFragmentainerAt: CanvasLinearFlowFragmentationInput["fragmentainerAt"] =
    maxFragmentainers === undefined
      ? publicInput.fragmentainerAt
      : (index) =>
          index < maxFragmentainers ? publicInput.fragmentainerAt(index) : null;
  const input: ResolvedLinearFlowFragmentationInput = Object.freeze({
    ...publicInput,
    fragmentainerAt: boundedFragmentainerAt,
    flowId: publicInput.flow.id,
    flowLayout,
  });
  if (input.flowId.trim().length === 0) {
    throw new Error("Canvas linear flow id must be non-empty");
  }
  if (input.flowLayout.coordinateSpace !== "flow-local") {
    throw new Error(
      `Canvas linear flow ${input.flowId} requires flow-local layout coordinates`,
    );
  }
  const breakPolicies = snapshotReadonlyMap<NodeKey, CanvasFragmentBreakPolicy>(
    input.breakPolicies ?? [],
  );
  const forcedBreakSourceKeys = snapshotReadonlySet<NodeKey>(
    input.forcedBreakSourceKeys ?? [],
  );
  const previous =
    input.previousAcceptedArtifact?.flowId === input.flowId
      ? input.previousAcceptedArtifact
      : null;
  const previousLayout =
    previous === null ? null : getCanvasFlowLayout(previous.flow);
  const previousGeometryReusable =
    previous !== null &&
    acceptedTerminalStateMatches(previous, input.fragmentainerAt) &&
    fragmentainerSequenceMatches(previous.fragments, input.fragmentainerAt);
  const intrinsicChangedObjectKeys =
    input.intrinsicChangedObjectKeys ?? new Set<string>();

  if (
    previous !== null &&
    previousGeometryReusable &&
    previousLayout === input.flowLayout &&
    fragmentBreakPolicyMapsEqual(previous.breakPolicies, breakPolicies) &&
    stringSetsEqual(previous.forcedBreakSourceKeys, forcedBreakSourceKeys)
  ) {
    return snapshotArtifact(
      previous,
      input.flow,
      breakPolicies,
      forcedBreakSourceKeys,
      previous.fragments,
      previous.diagnostics,
      createStats("exact-cache", {
        totalFragmentainers: previous.fragments.length,
        reusedPrefixFragmentainers: previous.fragments.length,
      }),
    );
  }

  // An exact accepted layout already proved all source identities. Other paths
  // compile and validate once, then share the same units for cursor recovery.
  const objects = createLinearObjects(
    input.flowLayout,
    breakPolicies,
    forcedBreakSourceKeys,
  );
  if (objects.length === 0) {
    return createEmptyArtifact(
      input,
      breakPolicies,
      forcedBreakSourceKeys,
      previous,
    );
  }

  if (
    previous !== null &&
    !previous.completed &&
    previous.nextCursor !== null &&
    previousLayout === input.flowLayout &&
    fragmentBreakPolicyMapsEqual(previous.breakPolicies, breakPolicies) &&
    stringSetsEqual(previous.forcedBreakSourceKeys, forcedBreakSourceKeys) &&
    fragmentainerSequenceMatches(previous.fragments, input.fragmentainerAt) &&
    input.fragmentainerAt(previous.fragments.length) !== null
  ) {
    const resumed = continueProgressiveFragmentation(
      input,
      objects,
      breakPolicies,
      forcedBreakSourceKeys,
      previous,
    );
    if (resumed !== null) {
      return resumed;
    }
  }

  const semanticChangedObjectKeys = new Set(intrinsicChangedObjectKeys);
  let semanticChangesResolvable = true;
  if (previous !== null) {
    changedFragmentBreakPolicyKeys(
      previous.breakPolicies,
      breakPolicies,
    ).forEach((key) => semanticChangedObjectKeys.add(key));
    const changedForcedBreakObjects = changedForcedBreakObjectKeys(
      previousLayout!,
      input.flowLayout,
      previous.forcedBreakSourceKeys,
      forcedBreakSourceKeys,
    );
    if (changedForcedBreakObjects === null) {
      semanticChangesResolvable = false;
    } else {
      changedForcedBreakObjects.forEach((key) =>
        semanticChangedObjectKeys.add(key),
      );
    }
  }

  if (
    previous !== null &&
    previousGeometryReusable &&
    fragmentBreakPolicyMapsEqual(previous.breakPolicies, breakPolicies) &&
    stringSetsEqual(previous.forcedBreakSourceKeys, forcedBreakSourceKeys) &&
    canReuseFragmentationGeometry(
      previousLayout!,
      input.flowLayout,
      semanticChangedObjectKeys,
      forcedBreakSourceKeys,
    )
  ) {
    const materialized = materializeFragments(
      previous.fragments,
      objects,
      input.fragmentainerAt,
      0,
      input.flow,
    );
    if (materialized !== null) {
      const terminalState = materializedTerminalState(
        previous,
        materialized,
        objects,
      );
      if (terminalState !== null) {
        return createArtifact(
          input.flow,
          input.flowLayout,
          breakPolicies,
          forcedBreakSourceKeys,
          materialized,
          terminalState,
          previous.diagnostics,
          createStats("geometry-reuse", {
            totalFragmentainers: materialized.length,
            reusedPrefixFragmentainers: materialized.length,
          }),
        );
      }
    }
  }

  const incremental =
    previous !== null && previousGeometryReusable && semanticChangesResolvable
      ? resolveIncrementalChange(
          previous,
          input.flowLayout,
          semanticChangedObjectKeys,
        )
      : null;
  if (previous !== null && incremental !== null) {
    const incrementalArtifact = fragmentIncrementally(
      input,
      objects,
      breakPolicies,
      forcedBreakSourceKeys,
      previous,
      incremental,
    );
    if (incrementalArtifact !== null) {
      return incrementalArtifact;
    }
  }

  return fragmentFully(
    input,
    objects,
    breakPolicies,
    forcedBreakSourceKeys,
    previous === null ? "full" : "full-fallback",
  );
}

function fragmentFully(
  input: ResolvedLinearFlowFragmentationInput,
  objects: LinearObjectSource,
  breakPolicies: ReadonlyMap<NodeKey, CanvasFragmentBreakPolicy>,
  forcedBreakSourceKeys: ReadonlySet<NodeKey>,
  mode: "full" | "full-fallback",
): CanvasLinearFlowFragmentationArtifact {
  const diagnostics: CanvasFragmentationDiagnostic[] = [];
  const reportedDiagnostics = new Set<string>();
  const scannedObjects = new Set<string>();
  const scannedUnits = new Set<string>();
  const initialCursor = cursorFor(objects, input.flowId, 0, 0);
  if (initialCursor === null) {
    throw new Error(`Canvas linear flow ${input.flowId} has no initial unit`);
  }
  const source = createFragmentationSource({
    flow: input.flow,
    flowId: input.flowId,
    objects,
    initialCursor,
    diagnostics,
    reportedDiagnostics,
    scannedObjects,
    scannedUnits,
  });
  const fragmented = fragmentCanvasFlow({
    source,
    fragmentainerAt: input.fragmentainerAt,
  });
  diagnostics.push(...fragmented.diagnostics);
  const fragments = fragmented.fragmentainers.map((result) =>
    toLinearFragment(result, input.flow),
  );
  return createArtifact(
    input.flow,
    input.flowLayout,
    breakPolicies,
    forcedBreakSourceKeys,
    fragments,
    Object.freeze({
      completed: fragmented.completed,
      nextCursor: fragmented.nextCursor,
    }),
    diagnostics,
    createStats(mode, {
      totalFragmentainers: fragments.length,
      recomputedFragmentainers: fragments.length,
      scannedObjects: scannedObjects.size,
      scannedUnits: scannedUnits.size,
    }),
  );
}

function continueProgressiveFragmentation(
  input: ResolvedLinearFlowFragmentationInput,
  objects: LinearObjectSource,
  breakPolicies: ReadonlyMap<NodeKey, CanvasFragmentBreakPolicy>,
  forcedBreakSourceKeys: ReadonlySet<NodeKey>,
  previous: CanvasLinearFlowFragmentationArtifact,
): CanvasLinearFlowFragmentationArtifact | null {
  const resume = materializeCursor(previous.nextCursor, input.flowId, objects);
  if (resume === null) {
    return null;
  }
  const prefix = materializeFragments(
    previous.fragments,
    objects,
    input.fragmentainerAt,
    0,
    input.flow,
  );
  if (prefix === null) {
    return null;
  }
  const diagnostics: CanvasFragmentationDiagnostic[] =
    previous.diagnostics.filter(
      (diagnostic) => diagnostic.code !== "FRAGMENTAINER_EXHAUSTED",
    );
  const reportedDiagnostics = new Set<string>();
  const scannedObjects = new Set<string>();
  const scannedUnits = new Set<string>();
  const source = createFragmentationSource({
    flow: input.flow,
    flowId: input.flowId,
    objects,
    initialCursor: resume,
    diagnostics,
    reportedDiagnostics,
    scannedObjects,
    scannedUnits,
  });
  const prefixCount = prefix.length;
  const fragmented = fragmentCanvasFlow({
    source,
    fragmentainerAt(localIndex) {
      return input.fragmentainerAt(prefixCount + localIndex);
    },
  });
  diagnostics.push(...fragmented.diagnostics);
  const appended = fragmented.fragmentainers.map((result) =>
    toLinearFragment(result, input.flow),
  );
  const fragments = Object.freeze([...prefix, ...appended]);
  return createArtifact(
    input.flow,
    input.flowLayout,
    breakPolicies,
    forcedBreakSourceKeys,
    fragments,
    Object.freeze({
      completed: fragmented.completed,
      nextCursor: fragmented.nextCursor,
    }),
    diagnostics,
    createStats("incremental", {
      totalFragmentainers: fragments.length,
      reusedPrefixFragmentainers: prefix.length,
      recomputedFragmentainers: appended.length,
      reusedSuffixFragmentainers: 0,
      scannedObjects: scannedObjects.size,
      scannedUnits: scannedUnits.size,
      stablePointReached: fragmented.completed,
    }),
  );
}

function fragmentIncrementally(
  input: ResolvedLinearFlowFragmentationInput,
  objects: LinearObjectSource,
  breakPolicies: ReadonlyMap<NodeKey, CanvasFragmentBreakPolicy>,
  forcedBreakSourceKeys: ReadonlySet<NodeKey>,
  previous: CanvasLinearFlowFragmentationArtifact,
  change: IncrementalChange,
): CanvasLinearFlowFragmentationArtifact | null {
  if (
    change.startFragmentainerIndex < 0 ||
    change.startFragmentainerIndex >= previous.fragments.length
  ) {
    return null;
  }
  const prefix = materializeFragments(
    previous.fragments.slice(0, change.startFragmentainerIndex),
    objects,
    input.fragmentainerAt,
    0,
    input.flow,
  );
  if (prefix === null) {
    return null;
  }
  const resume =
    change.startFragmentainerIndex === 0
      ? cursorFor(objects, input.flowId, 0, 0)
      : materializeCursor(
          previous.fragments[change.startFragmentainerIndex]?.startCursor ??
            null,
          input.flowId,
          objects,
        );
  if (resume === null) {
    return null;
  }

  const diagnostics: CanvasFragmentationDiagnostic[] = [];
  const reportedDiagnostics = new Set<string>();
  const scannedObjects = new Set<string>();
  const scannedUnits = new Set<string>();
  const previousBoundaries = new Map<string, number[]>();
  previous.fragments.forEach((fragment, index) => {
    const key = boundaryBucketKey(fragment);
    const bucket = previousBoundaries.get(key) ?? [];
    bucket.push(index);
    previousBoundaries.set(key, bucket);
  });
  let suffix:
    | {
        readonly previousStart: number;
        readonly fragments: readonly CanvasLinearFlowFragment[];
      }
    | undefined;
  const source = createFragmentationSource({
    flow: input.flow,
    flowId: input.flowId,
    objects,
    initialCursor: resume,
    diagnostics,
    reportedDiagnostics,
    scannedObjects,
    scannedUnits,
  });
  const fragmented = fragmentCanvasFlow({
    source,
    fragmentainerAt(localIndex) {
      return input.fragmentainerAt(change.startFragmentainerIndex + localIndex);
    },
    shouldContinueAfterFragmentainer(result, localIndex) {
      if (
        result.nextCursor === null ||
        result.nextCursor.continuation === undefined ||
        result.nextCursor.continuation.payload.objectIndex <=
          change.lastDirtyObjectIndex
      ) {
        return true;
      }
      const current = toLinearFragment(result, input.flow);
      const previousIndex = lastMatchingBoundaryIndex(
        previousBoundaries.get(boundaryBucketKey(current)),
        previous.fragments,
        current,
        change.minReusableSuffixFragmentainerIndex,
      );
      if (
        previousIndex === undefined ||
        previousIndex < change.minReusableSuffixFragmentainerIndex
      ) {
        return true;
      }
      const previousStart = previousIndex + 1;
      const outputStart = change.startFragmentainerIndex + localIndex + 1;
      const materialized = materializeFragments(
        previous.fragments.slice(previousStart),
        objects,
        input.fragmentainerAt,
        outputStart,
        input.flow,
      );
      if (materialized === null) {
        return true;
      }
      suffix = Object.freeze({
        previousStart,
        fragments: materialized,
      });
      return false;
    },
  });
  diagnostics.push(...fragmented.diagnostics);
  const recomputed = fragmented.fragmentainers.map((result) =>
    toLinearFragment(result, input.flow),
  );
  const suffixFragments = suffix?.fragments ?? [];
  const fragments = Object.freeze([
    ...prefix,
    ...recomputed,
    ...suffixFragments,
  ]);
  const terminalState =
    suffix === undefined
      ? Object.freeze({
          completed: fragmented.completed,
          nextCursor: fragmented.nextCursor,
        })
      : materializedTerminalState(previous, fragments, objects);
  if (terminalState === null) {
    return null;
  }
  const retainedFragmentainers = new Map<string, string>();
  prefix.forEach((fragment, index) => {
    retainedFragmentainers.set(
      previous.fragments[index]!.fragmentainer.id,
      fragment.fragmentainer.id,
    );
  });
  suffix?.fragments.forEach((fragment, index) => {
    retainedFragmentainers.set(
      previous.fragments[suffix!.previousStart + index]!.fragmentainer.id,
      fragment.fragmentainer.id,
    );
  });
  preserveReusedDiagnostics(
    previous.diagnostics,
    previous.dependencyIndex,
    change.startFragmentainerIndex,
    suffix?.previousStart ?? previous.fragments.length,
    diagnostics,
    retainedFragmentainers,
  );
  return createArtifact(
    input.flow,
    input.flowLayout,
    breakPolicies,
    forcedBreakSourceKeys,
    fragments,
    terminalState,
    diagnostics,
    createStats("incremental", {
      totalFragmentainers: fragments.length,
      reusedPrefixFragmentainers: prefix.length,
      recomputedFragmentainers: recomputed.length,
      reusedSuffixFragmentainers: suffixFragments.length,
      scannedObjects: scannedObjects.size,
      scannedUnits: scannedUnits.size,
      stablePointReached: suffix !== undefined || fragmented.completed,
    }),
  );
}

function createFragmentationSource(input: {
  readonly flow: CanvasFlowArtifact;
  readonly flowId: string;
  readonly objects: LinearObjectSource;
  readonly initialCursor: CanvasFlowCursor<CanvasLinearFlowContinuation>;
  readonly diagnostics: CanvasFragmentationDiagnostic[];
  readonly reportedDiagnostics: Set<string>;
  readonly scannedObjects: Set<string>;
  readonly scannedUnits: Set<string>;
}): CanvasFragmentationSource<
  CanvasLinearFlowFragmentPayload,
  CanvasLinearFlowContinuation
> {
  return Object.freeze({
    flowId: input.flowId,
    initialCursor: () => input.initialCursor,
    fragment(request: CanvasNodeFragmentRequest<CanvasLinearFlowContinuation>) {
      return fragmentLinearObject(request, input);
    },
  });
}

function fragmentLinearObject(
  request: CanvasNodeFragmentRequest<CanvasLinearFlowContinuation>,
  input: {
    readonly flow: CanvasFlowArtifact;
    readonly flowId: string;
    readonly objects: LinearObjectSource;
    readonly diagnostics: CanvasFragmentationDiagnostic[];
    readonly reportedDiagnostics: Set<string>;
    readonly scannedObjects: Set<string>;
    readonly scannedUnits: Set<string>;
  },
) {
  const resolved = resolveCursor(input.objects, request.cursor);
  if (resolved === null) {
    throw new Error(
      `Canvas linear flow ${input.flowId} received an invalid cursor ${request.cursor.fingerprint}`,
    );
  }
  const { object, objectIndex, unitIndex } = resolved;
  const { units, policy } = object;
  const atObjectStart =
    unitIndex === 0 && request.cursor.continuation?.payload.grid === undefined;
  input.scannedObjects.add(object.block.key);

  if (
    atObjectStart &&
    !request.isFragmentainerEmpty &&
    policy.breakBefore === "forced"
  ) {
    return Object.freeze({
      kind: "defer" as const,
      minimumBlockSize: 0,
      breakBefore: "forced" as const,
    });
  }

  if (atObjectStart) {
    const protectedEnd = protectedObjectGroupEnd(
      input.objects,
      objectIndex,
      request.fragmentainer,
      input.diagnostics,
      input.reportedDiagnostics,
      input.flowId,
    );
    if (protectedEnd !== null && !request.isFragmentainerEmpty) {
      const required = sourceSpanSize(
        input.objects,
        objectIndex,
        0,
        protectedEnd,
        input.objects.get(protectedEnd).units.length - 1,
        false,
      );
      const remaining =
        request.remainingBlockSize === "unbounded"
          ? Number.POSITIVE_INFINITY
          : request.remainingBlockSize;
      if (required > remaining + GEOMETRY_EPSILON) {
        return Object.freeze({
          kind: "defer" as const,
          minimumBlockSize: required,
          breakBefore: "constraint" as const,
        });
      }
    }
  }

  if (object.block.grid !== undefined) {
    const previousEnd =
      request.isFragmentainerEmpty || !atObjectStart
        ? null
        : previousUnitEnd(input.objects, objectIndex, 0);
    return fragmentLinearGrid({
      request,
      resolved,
      flow: input.flow,
      nextObjectCursor: cursorFor(
        input.objects,
        input.flowId,
        objectIndex + 1,
        0,
      ),
      nextStartsForcedObject:
        objectIndex + 1 < input.objects.length &&
        input.objects.get(objectIndex + 1).policy.breakBefore === "forced",
      leadingGap:
        previousEnd === null
          ? 0
          : Math.max(0, object.block.box.marginBox.y - previousEnd),
      diagnostics: input.diagnostics,
      scannedUnits: input.scannedUnits,
    });
  }

  const remaining =
    request.remainingBlockSize === "unbounded"
      ? Number.POSITIVE_INFINITY
      : request.remainingBlockSize;
  let naturalFit = 0;
  let consumed = 0;
  for (let index = unitIndex; index < units.length; index += 1) {
    const unit = units[index]!;
    input.scannedUnits.add(
      encodeStableIdentity(["scanned-unit", object.block.key, unit.id]),
    );
    const contribution =
      index === unitIndex
        ? firstUnitContribution(
            input.objects,
            objectIndex,
            unitIndex,
            request.isFragmentainerEmpty,
          )
        : unit.sourceEnd - units[index - 1]!.sourceEnd;
    if (consumed + contribution > remaining + GEOMETRY_EPSILON) {
      break;
    }
    consumed += contribution;
    naturalFit += 1;
    if (unit.breakAfter === "forced") {
      break;
    }
  }

  if (naturalFit === 0) {
    if (!request.forcePlacement) {
      return Object.freeze({
        kind: "defer" as const,
        minimumBlockSize: Math.max(
          0,
          firstUnitContribution(
            input.objects,
            objectIndex,
            unitIndex,
            request.isFragmentainerEmpty,
          ),
        ),
      });
    }
    naturalFit = 1;
  }

  const remainingUnits = units.length - unitIndex;
  const fit = largestProvenNaturalFit(
    object,
    unitIndex,
    naturalFit,
    remainingUnits,
  );
  if (fit === 0) {
    const overflowFit = smallestProvenOverflowFit(
      object,
      unitIndex,
      naturalFit,
      remainingUnits,
    );
    if (!request.forcePlacement) {
      const requiredFit = overflowFit ?? 1;
      return Object.freeze({
        kind: "defer" as const,
        minimumBlockSize: sourceSpanSize(
          input.objects,
          objectIndex,
          unitIndex,
          objectIndex,
          Math.min(units.length - 1, unitIndex + requiredFit - 1),
          request.isFragmentainerEmpty,
        ),
        ...(!request.isFragmentainerEmpty
          ? { breakBefore: "constraint" as const }
          : {}),
      });
    }
    if (overflowFit === null) {
      throw new Error(
        `Canvas linear flow object ${object.block.key} has no forward-progress boundary satisfying minimum-unit constraints`,
      );
    }
    reportDiagnosticOnce(
      input.reportedDiagnostics,
      input.diagnostics,
      encodeStableIdentity([
        "fragment-diagnostic",
        "minimum-units",
        object.block.key,
        unitIndex,
      ]),
      Object.freeze({
        code: "FRAGMENT_CONSTRAINT" as const,
        constraint: "minimum-units" as const,
        flowId: input.flowId,
        ownerKey: object.block.key,
        message: `Object ${object.block.key} required overflow to preserve its minimum start/end unit constraints`,
      }),
    );
    return placeLinearObjectUnits(
      request,
      input,
      resolved,
      overflowFit,
      remaining,
    );
  }

  return placeLinearObjectUnits(request, input, resolved, fit, remaining);
}

function placeLinearObjectUnits(
  request: CanvasNodeFragmentRequest<CanvasLinearFlowContinuation>,
  input: {
    readonly flowId: string;
    readonly objects: LinearObjectSource;
  },
  resolved: ResolvedCursor,
  fit: number,
  remaining: number,
) {
  const { object, objectIndex, unitIndex } = resolved;
  const { units } = object;

  const lastUnitIndex = unitIndex + fit - 1;
  const lastUnit = units[lastUnitIndex]!;
  const blockSize = sourceSpanSize(
    input.objects,
    objectIndex,
    unitIndex,
    objectIndex,
    lastUnitIndex,
    request.isFragmentainerEmpty,
  );
  const endCursor = cursorFor(
    input.objects,
    input.flowId,
    objectIndex,
    lastUnitIndex,
  )!;
  const nextCursor = cursorFor(
    input.objects,
    input.flowId,
    objectIndex,
    lastUnitIndex + 1,
  );
  // Publish the next object's forced boundary before the engine can close a
  // completely filled fragmentainer for capacity (e.g. a column within a page).
  const nextStartsForcedObject =
    nextCursor !== null &&
    nextCursor.objectKey !== object.block.key &&
    input.objects.get(nextCursor.continuation!.payload.objectIndex).policy
      .breakBefore === "forced";
  const breakAfter =
    lastUnit.breakAfter === "forced" || nextStartsForcedObject
      ? ("forced" as const)
      : nextCursor !== null && nextCursor.objectKey === object.block.key
        ? ("automatic" as const)
        : undefined;
  return Object.freeze({
    kind: "placed" as const,
    fragment: Object.freeze({
      id: encodeStableIdentity([
        "linear-flow-source-fragment",
        input.flowId,
        object.block.key,
        unitIndex,
        lastUnitIndex,
      ]),
      flowId: input.flowId,
      ownerKey: object.block.key,
      blockSize,
      payload: Object.freeze({
        sourceStart: units[unitIndex]!.sourceStart,
        sourceEnd: lastUnit.sourceEnd,
        startCursor: request.cursor,
        endCursor,
      }),
    }),
    nextCursor,
    ...(breakAfter === undefined ? {} : { breakAfter }),
    ...(blockSize > remaining + GEOMETRY_EPSILON
      ? { overflow: true as const }
      : {}),
  });
}

function cursorFor(
  objects: LinearObjectSource,
  flowId: string,
  requestedObjectIndex: number,
  requestedUnitIndex: number,
): CanvasFlowCursor<CanvasLinearFlowContinuation> | null {
  let objectIndex = requestedObjectIndex;
  let unitIndex = requestedUnitIndex;
  while (objectIndex < objects.length) {
    const object = objects.get(objectIndex);
    if (unitIndex < object.units.length) {
      const unit = object.units[unitIndex]!;
      const cursorFingerprint = encodeStableIdentity([
        "linear-flow-cursor",
        flowId,
        object.block.key,
        unit.id,
      ]);
      return Object.freeze({
        flowId,
        objectKey: object.block.key,
        opportunityId: unit.id,
        fingerprint: cursorFingerprint,
        continuation: Object.freeze({
          ownerKey: object.block.key,
          protocol: LINEAR_FLOW_PROTOCOL,
          version: 1,
          fingerprint: cursorFingerprint,
          payload: Object.freeze({ objectIndex, unitIndex }),
        }),
      });
    }
    objectIndex += 1;
    unitIndex = 0;
  }
  return null;
}

function resolveCursor(
  objects: LinearObjectSource,
  cursor: CanvasFlowCursor<CanvasLinearFlowContinuation>,
): ResolvedCursor | null {
  const continuation = cursor.continuation;
  if (
    continuation === undefined ||
    continuation.protocol !== LINEAR_FLOW_PROTOCOL
  ) {
    return null;
  }
  const { objectIndex, unitIndex } = continuation.payload;
  if (objectIndex < 0 || objectIndex >= objects.length) {
    return null;
  }
  const object = objects.get(objectIndex);
  const grid = continuation.payload.grid;
  if (grid !== undefined) {
    const unit = object.units[0];
    if (
      unit === undefined ||
      !isGridCursorCurrent(object, grid) ||
      gridLinearCursor(cursor.flowId, objectIndex, object, grid).fingerprint !==
        cursor.fingerprint
    )
      return null;
    return Object.freeze({ objectIndex, unitIndex: 0, object, unit });
  }
  const unit = object.units[unitIndex];
  if (
    unit === undefined ||
    object.block.key !== cursor.objectKey ||
    unit.id !== cursor.opportunityId
  ) {
    return null;
  }
  return Object.freeze({ objectIndex, unitIndex, object, unit });
}

function materializeCursor(
  cursor: CanvasFlowCursor<CanvasLinearFlowContinuation> | null,
  flowId: string,
  objects: LinearObjectSource,
): CanvasFlowCursor<CanvasLinearFlowContinuation> | null {
  if (cursor === null) {
    return null;
  }
  const objectIndex = objects.indexByKey.get(cursor.objectKey);
  if (objectIndex === undefined) {
    return null;
  }
  const object = objects.get(objectIndex);
  const grid = cursor.continuation?.payload.grid;
  if (grid !== undefined)
    return isGridCursorCurrent(object, grid)
      ? gridLinearCursor(flowId, objectIndex, object, grid)
      : null;
  const previousUnitIndex = cursor.continuation?.payload.unitIndex;
  const unitIndex =
    previousUnitIndex !== undefined &&
    object.units[previousUnitIndex]?.id === cursor.opportunityId
      ? previousUnitIndex
      : object.units.findIndex((unit) => unit.id === cursor.opportunityId);
  return unitIndex === -1
    ? null
    : cursorFor(objects, flowId, objectIndex, unitIndex);
}

function previousUnitEnd(
  objects: LinearObjectSource,
  objectIndex: number,
  unitIndex: number,
): number | null {
  if (unitIndex > 0) {
    return objects.get(objectIndex).units[unitIndex - 1]!.sourceEnd;
  }
  let maxEnd: number | null = null;
  for (let index = objectIndex - 1; index >= 0; index -= 1) {
    const object = objects.get(index);
    const previous = object.units.at(-1);
    if (previous !== undefined) {
      maxEnd =
        maxEnd === null
          ? previous.sourceEnd
          : Math.max(maxEnd, previous.sourceEnd);
      if (
        object.block.float === undefined &&
        object.block.floatWrapped !== true
      ) {
        break;
      }
    }
  }
  return maxEnd;
}

function firstUnitContribution(
  objects: LinearObjectSource,
  objectIndex: number,
  unitIndex: number,
  fragmentainerEmpty: boolean,
): number {
  const unit = objects.get(objectIndex).units[unitIndex]!;
  const previousEnd = fragmentainerEmpty
    ? null
    : previousUnitEnd(objects, objectIndex, unitIndex);
  return Math.max(
    0,
    unit.sourceEnd - (previousEnd === null ? unit.sourceStart : previousEnd),
  );
}

function sourceSpanSize(
  objects: LinearObjectSource,
  startObjectIndex: number,
  startUnitIndex: number,
  endObjectIndex: number,
  endUnitIndex: number,
  fragmentainerEmpty: boolean,
): number {
  const start = objects.get(startObjectIndex).units[startUnitIndex]!;
  const end = objects.get(endObjectIndex).units[endUnitIndex]!;
  const previousEnd = fragmentainerEmpty
    ? null
    : previousUnitEnd(objects, startObjectIndex, startUnitIndex);
  return Math.max(
    0,
    end.sourceEnd - (previousEnd === null ? start.sourceStart : previousEnd),
  );
}

function protectedObjectGroupEnd(
  objects: LinearObjectSource,
  startIndex: number,
  fragmentainer: CanvasFragmentainerSpec,
  diagnostics: CanvasFragmentationDiagnostic[],
  reportedDiagnostics: Set<string>,
  flowId: string,
): number | null {
  const start = objects.get(startIndex);
  if (start.forcedBreakUnitIndexes.length > 0) {
    return null;
  }
  const available =
    fragmentainer.blockSize === "unbounded"
      ? Number.POSITIVE_INFINITY
      : fragmentainer.blockSize;
  let keepWithNextEnd: number | null = null;
  if (
    start.policy.keepWithNext &&
    startIndex + 1 < objects.length &&
    objects.get(startIndex + 1).policy.breakBefore !== "forced" &&
    objects.get(startIndex + 1).forcedBreakUnitIndexes.length === 0
  ) {
    let end = startIndex;
    while (
      end + 1 < objects.length &&
      objects.get(end).policy.keepWithNext &&
      objects.get(end + 1).policy.breakBefore !== "forced" &&
      objects.get(end + 1).forcedBreakUnitIndexes.length === 0
    ) {
      end += 1;
    }
    keepWithNextEnd = end;
  }
  if (keepWithNextEnd !== null) {
    const groupSize = sourceSpanSize(
      objects,
      startIndex,
      0,
      keepWithNextEnd,
      objects.get(keepWithNextEnd).units.length - 1,
      true,
    );
    if (groupSize <= available + GEOMETRY_EPSILON) {
      return keepWithNextEnd;
    }
    reportDiagnosticOnce(
      reportedDiagnostics,
      diagnostics,
      encodeStableIdentity([
        "fragment-diagnostic",
        "keep-with-next",
        start.block.key,
        keepWithNextEnd,
      ]),
      Object.freeze({
        code: "FRAGMENT_CONSTRAINT" as const,
        constraint: "keep-with-next" as const,
        flowId,
        fragmentainerId: fragmentainer.id,
        ownerKey: start.block.key,
        message: `Keep-with-next chain beginning at ${start.block.key} exceeds one fragmentainer`,
      }),
    );
  }

  if (start.policy.breakInside !== "avoid") {
    return null;
  }
  const objectSize = sourceSpanSize(
    objects,
    startIndex,
    0,
    startIndex,
    start.units.length - 1,
    true,
  );
  if (objectSize <= available + GEOMETRY_EPSILON) {
    return startIndex;
  }
  reportDiagnosticOnce(
    reportedDiagnostics,
    diagnostics,
    encodeStableIdentity([
      "fragment-diagnostic",
      "keep-together",
      start.block.key,
    ]),
    Object.freeze({
      code: "FRAGMENT_CONSTRAINT" as const,
      constraint: "keep-together" as const,
      flowId,
      fragmentainerId: fragmentainer.id,
      ownerKey: start.block.key,
      message: `Unbreakable object ${start.block.key} exceeds one fragmentainer`,
    }),
  );
  return null;
}

function largestProvenNaturalFit(
  object: LinearObject,
  unitIndex: number,
  naturalFit: number,
  remainingUnitCount: number,
): number {
  for (let fit = naturalFit; fit >= 1; fit -= 1) {
    if (splitUnitCountIsProven(object, unitIndex, fit, remainingUnitCount)) {
      return fit;
    }
  }
  return 0;
}

function smallestProvenOverflowFit(
  object: LinearObject,
  unitIndex: number,
  naturalFit: number,
  remainingUnitCount: number,
): number | null {
  const maximumFit = Math.min(
    remainingUnitCount,
    firstForcedBoundaryFit(object, unitIndex),
  );
  for (let fit = naturalFit + 1; fit <= maximumFit; fit += 1) {
    if (splitUnitCountIsProven(object, unitIndex, fit, remainingUnitCount)) {
      return fit;
    }
  }
  return null;
}

/** A split must honor the object's minimum start/end unit counts. */
function splitUnitCountIsProven(
  object: LinearObject,
  unitIndex: number,
  fit: number,
  remainingUnitCount: number,
): boolean {
  if (fit < 1 || fit > remainingUnitCount) {
    return false;
  }
  if (!objectUnitConstraintsSatisfied(object, unitIndex, fit)) {
    return false;
  }

  // Do not accept an automatic seam that would strand the cursor before an
  // already-declared forced boundary. The eventual forced slice must itself
  // have enough measured units, even if later capacity introduces additional
  // legal automatic seams before it.
  const nextUnitIndex = unitIndex + fit;
  const nextForcedFit = firstForcedBoundaryFit(object, nextUnitIndex);
  if (nextForcedFit === Number.POSITIVE_INFINITY) {
    return true;
  }
  return objectUnitConstraintsSatisfied(object, nextUnitIndex, nextForcedFit);
}

function objectUnitConstraintsSatisfied(
  object: LinearObject,
  unitIndex: number,
  fit: number,
): boolean {
  const hasUnitsBefore = unitIndex > 0;
  const unitsAfter = object.units.length - unitIndex - fit;
  const hasUnitsAfter = unitsAfter > 0;
  return !(
    (hasUnitsAfter &&
      (fit < object.policy.minimumStartUnits ||
        unitsAfter < object.policy.minimumEndUnits)) ||
    (hasUnitsBefore && fit < object.policy.minimumEndUnits)
  );
}

function firstForcedBoundaryFit(
  object: LinearObject,
  unitIndex: number,
): number {
  const indexes = object.forcedBreakUnitIndexes;
  let low = 0;
  let high = indexes.length;
  while (low < high) {
    const middle = low + Math.floor((high - low) / 2);
    if (indexes[middle]! < unitIndex) low = middle + 1;
    else high = middle;
  }
  return low === indexes.length
    ? Number.POSITIVE_INFINITY
    : indexes[low]! - unitIndex + 1;
}

function toLinearFragment(
  result: CanvasFragmentainerResult<
    CanvasLinearFlowFragmentPayload,
    CanvasLinearFlowContinuation
  >,
  flow: CanvasFlowArtifact,
): CanvasLinearFlowFragment {
  const first = result.fragments[0]?.payload;
  const last = result.fragments.at(-1)?.payload;
  if (first === undefined || last === undefined) {
    throw new Error(
      `Canvas linear fragmentainer ${result.spec.id} contains no source fragments`,
    );
  }
  const layoutFragment = createLinearPageFragmentLayout(flow, result);
  return Object.freeze({
    ...(layoutFragment === undefined ? {} : { layoutFragment }),
    id: encodeStableIdentity([
      "linear-flow-fragment",
      result.spec.id,
      result.startCursor.flowId,
    ]),
    fragmentainer: result.spec,
    sourceStart: result.fragments.reduce(
      (min, fragment) => Math.min(min, fragment.payload.sourceStart),
      first.sourceStart,
    ),
    sourceEnd: result.fragments.reduce(
      (max, fragment) => Math.max(max, fragment.payload.sourceEnd),
      last.sourceEnd,
    ),
    startCursor: result.startCursor,
    endCursor: last.endCursor,
    nextCursor: result.nextCursor,
    breakCause: result.breakCause,
  });
}

function materializeFragments(
  fragments: readonly CanvasLinearFlowFragment[],
  objects: LinearObjectSource,
  fragmentainerAt: (index: number) => CanvasFragmentainerSpec | null,
  outputStartIndex: number,
  flow: CanvasFlowArtifact,
): readonly CanvasLinearFlowFragment[] | null {
  const materialized: CanvasLinearFlowFragment[] = [];
  for (let index = 0; index < fragments.length; index += 1) {
    const fragment = fragments[index]!;
    const spec = fragmentainerAt(outputStartIndex + index);
    if (
      spec === null ||
      !sameFragmentainerGeometry(fragment.fragmentainer, spec)
    ) {
      return null;
    }
    const start = materializeCursor(
      fragment.startCursor,
      fragment.startCursor?.flowId ?? "",
      objects,
    );
    const end = materializeCursor(
      fragment.endCursor,
      fragment.endCursor?.flowId ?? "",
      objects,
    );
    const next =
      fragment.nextCursor === null
        ? null
        : materializeCursor(
            fragment.nextCursor,
            fragment.nextCursor.flowId,
            objects,
          );
    if (
      (fragment.startCursor !== null && start === null) ||
      (fragment.endCursor !== null && end === null) ||
      (fragment.nextCursor !== null && next === null)
    ) {
      return null;
    }
    if (start === null || end === null) {
      return null;
    }
    const startResolved = resolveCursor(objects, start);
    const endResolved = resolveCursor(objects, end);
    if (startResolved === null || endResolved === null) {
      return null;
    }
    const layoutFragment =
      fragment.layoutFragment === undefined
        ? undefined
        : rebindLinearFragmentLayout(fragment.layoutFragment, flow);
    if (layoutFragment === null) return null;
    materialized.push(
      Object.freeze({
        ...fragment,
        ...(layoutFragment === undefined ? {} : { layoutFragment }),
        id: encodeStableIdentity([
          "linear-flow-fragment",
          spec.id,
          start.flowId,
        ]),
        fragmentainer: snapshotFragmentainer(spec),
        sourceStart: startResolved.unit.sourceStart,
        sourceEnd: endResolved.unit.sourceEnd,
        startCursor: start,
        endCursor: end,
        nextCursor: next,
      }),
    );
  }
  return Object.freeze(materialized);
}

function createArtifact(
  flow: CanvasFlowArtifact,
  layout: FlowLayoutArtifact,
  breakPolicies: ReadonlyMap<NodeKey, CanvasFragmentBreakPolicy>,
  forcedBreakSourceKeys: ReadonlySet<NodeKey>,
  fragments: readonly CanvasLinearFlowFragment[],
  terminalState: Readonly<{
    readonly completed: boolean;
    readonly nextCursor: CanvasFlowCursor<CanvasLinearFlowContinuation> | null;
  }>,
  diagnostics: readonly CanvasFragmentationDiagnostic[],
  stats: CanvasLinearFlowFragmentationStats,
): CanvasLinearFlowFragmentationArtifact {
  const ownedFragments = Object.freeze([...fragments]);
  return Object.freeze({
    flowId: flow.id,
    flow,
    breakPolicies: snapshotReadonlyMap(breakPolicies),
    forcedBreakSourceKeys: snapshotReadonlySet(forcedBreakSourceKeys),
    fragments: ownedFragments,
    checkpoints: Object.freeze(ownedFragments.map(toCheckpoint)),
    diagnostics: Object.freeze([...diagnostics]),
    completed: terminalState.completed,
    nextCursor: terminalState.nextCursor,
    dependencyIndex: createDependencyIndex(layout, ownedFragments),
    stats,
  });
}

function snapshotArtifact(
  previous: CanvasLinearFlowFragmentationArtifact,
  flow: CanvasFlowArtifact,
  breakPolicies: ReadonlyMap<NodeKey, CanvasFragmentBreakPolicy>,
  forcedBreakSourceKeys: ReadonlySet<NodeKey>,
  fragments: readonly CanvasLinearFlowFragment[],
  diagnostics: readonly CanvasFragmentationDiagnostic[],
  stats: CanvasLinearFlowFragmentationStats,
): CanvasLinearFlowFragmentationArtifact {
  const rebound = fragments.map((fragment) => {
    if (fragment.layoutFragment === undefined) return fragment;
    const layoutFragment = rebindLinearFragmentLayout(
      fragment.layoutFragment,
      flow,
    );
    if (layoutFragment === null)
      throw new Error(
        "Exact fragmentation reuse lost its source geometry authority",
      );
    return layoutFragment === fragment.layoutFragment
      ? fragment
      : Object.freeze({ ...fragment, layoutFragment });
  });
  const ownedFragments = rebound.every(
    (fragment, index) => fragment === fragments[index],
  )
    ? fragments
    : Object.freeze(rebound);
  return Object.freeze({
    ...previous,
    flow,
    breakPolicies: snapshotReadonlyMap(breakPolicies),
    forcedBreakSourceKeys: snapshotReadonlySet(forcedBreakSourceKeys),
    fragments: ownedFragments,
    checkpoints:
      ownedFragments === previous.fragments
        ? previous.checkpoints
        : Object.freeze(ownedFragments.map(toCheckpoint)),
    diagnostics,
    stats,
  });
}

function materializedTerminalState(
  previous: CanvasLinearFlowFragmentationArtifact,
  fragments: readonly CanvasLinearFlowFragment[],
  objects: LinearObjectSource,
): Readonly<{
  readonly completed: boolean;
  readonly nextCursor: CanvasFlowCursor<CanvasLinearFlowContinuation> | null;
}> | null {
  if (previous.completed) {
    return previous.nextCursor === null
      ? Object.freeze({ completed: true, nextCursor: null })
      : null;
  }
  if (previous.nextCursor === null) {
    return null;
  }
  const lastCursor = fragments.at(-1)?.nextCursor;
  if (lastCursor !== undefined) {
    return lastCursor === null
      ? null
      : Object.freeze({ completed: false, nextCursor: lastCursor });
  }
  const nextCursor = materializeCursor(
    previous.nextCursor,
    previous.flowId,
    objects,
  );
  return nextCursor === null
    ? null
    : Object.freeze({ completed: false, nextCursor });
}

function toCheckpoint(
  fragment: CanvasLinearFlowFragment,
): CanvasLinearFlowCheckpoint {
  return Object.freeze({
    ...(fragment.layoutFragment === undefined
      ? {}
      : { layoutFragment: fragment.layoutFragment }),
    fragmentainerId: fragment.fragmentainer.id,
    startCursor: fragment.startCursor,
    endCursor: fragment.endCursor,
    nextCursor: fragment.nextCursor,
    breakCause: fragment.breakCause,
  });
}

function createDependencyIndex(
  layout: FlowLayoutArtifact,
  fragments: readonly CanvasLinearFlowFragment[],
): CanvasLinearFlowDependencyIndex {
  const ranges = new Map<string, { first: number; last: number }>();
  const record = (key: string, fragmentIndex: number): void => {
    const current = ranges.get(key);
    if (current === undefined)
      ranges.set(key, { first: fragmentIndex, last: fragmentIndex });
    else current.last = fragmentIndex;
  };
  const recordDescendants = (
    block: BlockLayout,
    fragmentIndex: number,
  ): void => {
    record(block.key, fragmentIndex);
    for (const range of block.sourceRanges ?? [])
      record(range.key, fragmentIndex);
    for (const cell of block.grid?.cells ?? []) {
      record(cell.source.key, fragmentIndex);
      cell.blocks.forEach((child) => recordDescendants(child, fragmentIndex));
    }
  };
  for (
    let fragmentIndex = 0;
    fragmentIndex < fragments.length;
    fragmentIndex += 1
  ) {
    const fragment = fragments[fragmentIndex]!;
    const start =
      fragment.startCursor === null
        ? undefined
        : layout.blockIndex.indexByKey.get(fragment.startCursor.objectKey);
    const end =
      fragment.endCursor === null
        ? undefined
        : layout.blockIndex.indexByKey.get(fragment.endCursor.objectKey);
    if (start === undefined || end === undefined) {
      continue;
    }
    for (let objectIndex = start; objectIndex <= end; objectIndex += 1) {
      const objectKey = layout.blocks[objectIndex]?.key;
      if (objectKey === undefined) {
        continue;
      }
      record(objectKey, fragmentIndex);
      if (fragment.layoutFragment === undefined)
        recordDescendants(layout.blocks[objectIndex]!, fragmentIndex);
    }
    if (fragment.layoutFragment !== undefined) {
      getCanvasFlowFragmentData(fragment.layoutFragment).layout.blocks.forEach(
        (block) => recordDescendants(block, fragmentIndex),
      );
    }
  }
  return Object.freeze({
    get(objectKey: NodeKey) {
      const range = ranges.get(objectKey);
      return range === undefined ? undefined : Object.freeze({ ...range });
    },
  });
}

function reportDiagnosticOnce(
  reported: Set<string>,
  diagnostics: CanvasFragmentationDiagnostic[],
  key: string,
  diagnostic: CanvasFragmentationDiagnostic,
): void {
  if (reported.has(key)) {
    return;
  }
  reported.add(key);
  diagnostics.push(diagnostic);
}

function createStats(
  mode: CanvasLinearFlowFragmentationMode,
  values: Partial<Omit<CanvasLinearFlowFragmentationStats, "mode">> = {},
): CanvasLinearFlowFragmentationStats {
  return Object.freeze({
    mode,
    totalFragmentainers: values.totalFragmentainers ?? 0,
    reusedPrefixFragmentainers: values.reusedPrefixFragmentainers ?? 0,
    recomputedFragmentainers: values.recomputedFragmentainers ?? 0,
    reusedSuffixFragmentainers: values.reusedSuffixFragmentainers ?? 0,
    scannedObjects: values.scannedObjects ?? 0,
    scannedUnits: values.scannedUnits ?? 0,
    stablePointReached: values.stablePointReached ?? false,
  });
}

function createEmptyArtifact(
  input: ResolvedLinearFlowFragmentationInput,
  breakPolicies: ReadonlyMap<NodeKey, CanvasFragmentBreakPolicy>,
  forcedBreakSourceKeys: ReadonlySet<NodeKey>,
  previous: CanvasLinearFlowFragmentationArtifact | null,
): CanvasLinearFlowFragmentationArtifact {
  const spec = input.fragmentainerAt(0);
  if (spec === null) {
    throw new Error(
      `Canvas linear flow ${input.flowId} requires one fragmentainer for empty content`,
    );
  }
  const fragment = Object.freeze({
    id: encodeStableIdentity([
      "linear-flow-empty-fragment",
      spec.id,
      input.flowId,
    ]),
    fragmentainer: snapshotFragmentainer(spec),
    sourceStart: 0,
    sourceEnd: Math.min(
      input.flowLayout.height,
      spec.blockSize === "unbounded"
        ? input.flowLayout.lineHeight
        : spec.blockSize,
    ),
    startCursor: null,
    endCursor: null,
    nextCursor: null,
    breakCause: "content-complete" as const,
  });
  const exact =
    previous !== null &&
    getCanvasFlowLayout(previous.flow) === input.flowLayout &&
    fragmentBreakPolicyMapsEqual(previous.breakPolicies, breakPolicies) &&
    stringSetsEqual(previous.forcedBreakSourceKeys, forcedBreakSourceKeys) &&
    previous.fragments.length === 1 &&
    sameFragmentainer(previous.fragments[0]!.fragmentainer, spec);
  return createArtifact(
    input.flow,
    input.flowLayout,
    breakPolicies,
    forcedBreakSourceKeys,
    Object.freeze([fragment]),
    Object.freeze({ completed: true, nextCursor: null }),
    Object.freeze([]),
    createStats(
      exact ? "exact-cache" : previous === null ? "full" : "full-fallback",
      {
        totalFragmentainers: 1,
        ...(exact
          ? { reusedPrefixFragmentainers: 1 }
          : { recomputedFragmentainers: 1 }),
      },
    ),
  );
}
