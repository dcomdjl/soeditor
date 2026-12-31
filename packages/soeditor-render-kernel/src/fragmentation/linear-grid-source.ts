import { GEOMETRY_EPSILON } from "../shared/geometry.js";
import type { CanvasFlowArtifact } from "../flow/types.js";
import { encodeStableIdentity } from "../shared/stable-identity.js";
import {
  fragmentGridBlock,
  gridContinuationIdentity,
  gridSourceRevision,
} from "./grid-fragmentation.js";
import type { GridContinuation } from "./grid-fragment-types.js";
import { createLinearObjectFragmentLayout } from "./linear-fragment-layout.js";
import {
  LINEAR_FLOW_PROTOCOL,
  type LinearObject,
  type ResolvedCursor,
} from "./linear-flow-model.js";
import type {
  CanvasFlowCursor,
  CanvasFragmentationDiagnostic,
  CanvasLinearFlowContinuation,
  CanvasLinearFlowFragmentPayload,
  CanvasNodeFragmentRequest,
  CanvasNodeFragmentResult,
} from "./types.js";

export function gridLinearCursor(
  flowId: string,
  objectIndex: number,
  object: LinearObject,
  grid: GridContinuation,
): CanvasFlowCursor<CanvasLinearFlowContinuation> {
  const identity = encodeStableIdentity([
    "grid-flow-cursor",
    flowId,
    object.block.key,
    gridContinuationIdentity(grid),
  ]);
  return Object.freeze({
    flowId,
    objectKey: object.block.key,
    opportunityId: identity,
    fingerprint: identity,
    continuation: Object.freeze({
      ownerKey: object.block.key,
      protocol: LINEAR_FLOW_PROTOCOL,
      version: 2,
      fingerprint: identity,
      payload: Object.freeze({ objectIndex, unitIndex: 0, grid }),
    }),
  });
}

export function isGridCursorCurrent(
  object: LinearObject,
  grid: GridContinuation,
): boolean {
  return (
    object.block.grid !== undefined &&
    grid.sourceKey === object.block.key &&
    grid.sourceRevision === gridSourceRevision(object.block)
  );
}

/** Adapt parallel child continuations to the existing generic fragmentainer engine. */
export function fragmentLinearGrid(input: {
  readonly request: CanvasNodeFragmentRequest<CanvasLinearFlowContinuation>;
  readonly resolved: ResolvedCursor;
  readonly flow: CanvasFlowArtifact;
  readonly nextObjectCursor: CanvasFlowCursor<CanvasLinearFlowContinuation> | null;
  readonly nextStartsForcedObject: boolean;
  readonly leadingGap: number;
  readonly diagnostics: CanvasFragmentationDiagnostic[];
  readonly scannedUnits: Set<string>;
}): CanvasNodeFragmentResult<
  CanvasLinearFlowFragmentPayload,
  CanvasLinearFlowContinuation
> {
  const { request, resolved, flow, leadingGap } = input;
  const { object, objectIndex } = resolved;
  const previous = request.cursor.continuation?.payload.grid;
  const available =
    request.remainingBlockSize === "unbounded"
      ? Number.POSITIVE_INFINITY
      : Math.max(0, request.remainingBlockSize - leadingGap);
  const full =
    request.fragmentainer.blockSize === "unbounded"
      ? Number.POSITIVE_INFINITY
      : request.fragmentainer.blockSize;
  const result = fragmentGridBlock({
    block: object.block,
    availableBlockSize: available,
    fullBlockSize: full,
    ...(previous === undefined ? {} : { continuation: previous }),
    forceProgress: request.forcePlacement,
    ...(object.nestedForcedBreakSourceKeys === undefined
      ? {}
      : { forcedBreakSourceKeys: object.nestedForcedBreakSourceKeys }),
  });
  if (!result.madeProgress || result.block === undefined) {
    if (request.forcePlacement) {
      const reason = result.diagnostics.find(
        (entry) => entry.code === "GRID_NO_PROGRESS",
      );
      throw new Error(
        `GRID_NO_PROGRESS: grid ${object.block.key} made no source progress in a forced fragmentainer${
          reason === undefined ? "" : `: ${reason.message}`
        }`,
      );
    }
    return Object.freeze({
      kind: "defer",
      minimumBlockSize: leadingGap + result.deferredBlockSize!,
    });
  }
  for (const occurrence of result.occurrences) {
    input.scannedUnits.add(
      encodeStableIdentity([
        "grid-source-unit",
        occurrence.sourceBlock.key,
        occurrence.sourceLineIndex ?? -1,
      ]),
    );
  }
  input.diagnostics.push(
    ...result.diagnostics.map((diagnostic) =>
      Object.freeze({
        ...diagnostic,
        flowId: flow.id,
        fragmentainerId: request.fragmentainer.id,
      }),
    ),
  );
  const next =
    result.next === undefined
      ? input.nextObjectCursor
      : gridLinearCursor(flow.id, objectIndex, object, result.next);
  const end =
    result.next ??
    Object.freeze({
      sourceKey: object.block.key,
      sourceRevision: gridSourceRevision(object.block),
      rowIndex: object.block.grid!.rowOffsets.length - 1,
      rowMinimumRemaining: 0,
      cells: Object.freeze([]),
    });
  const endCursor = gridLinearCursor(flow.id, objectIndex, object, end);
  const id = encodeStableIdentity([
    "grid-flow-fragment",
    flow.id,
    request.cursor.fingerprint,
    endCursor.fingerprint,
  ]);
  const blockSize = leadingGap + result.usedBlockSize;
  const layoutFragment = createLinearObjectFragmentLayout(
    flow,
    id,
    result.block,
    result.occurrences,
    blockSize,
    leadingGap,
  );
  const followingForced =
    result.next === undefined &&
    input.nextObjectCursor !== null &&
    input.nextStartsForcedObject;
  return Object.freeze({
    kind: "placed",
    fragment: Object.freeze({
      id,
      flowId: flow.id,
      ownerKey: object.block.key,
      blockSize,
      payload: Object.freeze({
        sourceStart: object.block.box.marginBox.y,
        sourceEnd:
          object.block.box.marginBox.y + object.block.box.marginBox.height,
        startCursor: request.cursor,
        endCursor,
        layoutFragment,
      }),
    }),
    nextCursor: next,
    ...(followingForced || result.outerForcedBreak === true
      ? { breakAfter: "forced" as const }
      : result.next === undefined
        ? {}
        : { breakAfter: "automatic" as const }),
    ...(blockSize >
    (request.remainingBlockSize === "unbounded"
      ? Infinity
      : request.remainingBlockSize) +
      GEOMETRY_EPSILON
      ? { overflow: true }
      : {}),
  });
}
