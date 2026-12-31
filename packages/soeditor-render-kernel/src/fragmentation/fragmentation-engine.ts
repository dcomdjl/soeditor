import { GEOMETRY_EPSILON } from "../shared/geometry.js";
import type {
  CanvasFlowCursor,
  CanvasFragmentainerResult,
  CanvasFragmentainerSpec,
  CanvasFragmentationArtifact,
  CanvasFragmentationDiagnostic,
  CanvasFragmentFlowInput,
  CanvasLayoutFragment,
  CanvasNodeFragmentRequest,
  CanvasNodeFragmentResult,
} from "./types.js";
const DEFAULT_MAXIMUM_FRAGMENTAINERS = 100_000;
const DEFAULT_MAXIMUM_FRAGMENTS = 1_000_000;

/**
 * Sequentially fragments one logical flow while enforcing forward progress.
 *
 * Break selection inside a complex object remains node-owned. This engine
 * owns only fragmentainer capacity, defer/overflow recovery, cursor identity,
 * result validation, and termination.
 */
export function fragmentCanvasFlow<
  TFragmentPayload = unknown,
  TContinuation = unknown,
>(
  input: CanvasFragmentFlowInput<TFragmentPayload, TContinuation>,
): CanvasFragmentationArtifact<TFragmentPayload, TContinuation> {
  const flowId = input.source.flowId;
  const maximumFragmentainers = positiveInteger(
    input.maximumFragmentainers ?? DEFAULT_MAXIMUM_FRAGMENTAINERS,
    "maximumFragmentainers",
  );
  const maximumFragments = positiveInteger(
    input.maximumFragments ?? DEFAULT_MAXIMUM_FRAGMENTS,
    "maximumFragments",
  );
  const sourceInitialCursor = input.source.initialCursor();
  if (sourceInitialCursor === null) {
    return Object.freeze({
      flowId,
      fragmentainers: Object.freeze([]),
      diagnostics: Object.freeze([]),
      completed: true,
      nextCursor: null,
    });
  }
  validateCursor(sourceInitialCursor, flowId, "initial");
  const initialCursor = snapshotCursor(sourceInitialCursor);

  let cursor: CanvasFlowCursor<TContinuation> | null = initialCursor;
  let fragmentainerIndex = 0;
  let fragmentCount = 0;
  const visitedCursorFingerprints = new Set([initialCursor.fingerprint]);
  const fragmentIds = new Set<string>();
  const fragmentainers: CanvasFragmentainerResult<
    TFragmentPayload,
    TContinuation
  >[] = [];
  const diagnostics: CanvasFragmentationDiagnostic[] = [];

  while (cursor !== null) {
    if (fragmentainerIndex >= maximumFragmentainers) {
      throw new Error(
        `Canvas fragmentation exceeded ${maximumFragmentainers} fragmentainers for flow ${flowId}`,
      );
    }
    const sourceSpec = input.fragmentainerAt(fragmentainerIndex);
    if (sourceSpec === null) {
      diagnostics.push(
        Object.freeze({
          code: "FRAGMENTAINER_EXHAUSTED" as const,
          flowId,
          ownerKey: cursor.objectKey,
          message: `Flow ${flowId} still has content after the fragmentainer sequence ended`,
        }),
      );
      break;
    }
    validateFragmentainer(sourceSpec);
    const spec = snapshotFragmentainer(sourceSpec);

    const startCursor = cursor;
    const fragments: CanvasLayoutFragment<TFragmentPayload>[] = [];
    let usedBlockSize = 0;
    let breakCause: CanvasFragmentainerResult["breakCause"] = "capacity";
    let closeFragmentainer = false;

    while (cursor !== null && !closeFragmentainer) {
      if (fragmentCount >= maximumFragments) {
        throw new Error(
          `Canvas fragmentation exceeded ${maximumFragments} fragments for flow ${flowId}`,
        );
      }
      const remainingBlockSize = remainingSize(spec, usedBlockSize);
      const request = createRequest(
        cursor,
        spec,
        remainingBlockSize,
        fragments.length === 0,
        false,
      );
      let result = input.source.fragment(request);
      if (result.kind === "defer") {
        validateDefer(result);
        if (fragments.length > 0) {
          breakCause = result.breakBefore ?? "deferred";
          closeFragmentainer = true;
          continue;
        }
        result = input.source.fragment(
          createRequest(cursor, spec, remainingBlockSize, true, true),
        );
        if (result.kind === "defer") {
          validateDefer(result);
          throw new Error(
            `Canvas fragmenter for ${cursor.objectKey} deferred on an empty fragmentainer even when forcePlacement was requested`,
          );
        }
      }

      const accepted: Extract<
        CanvasNodeFragmentResult<TFragmentPayload, TContinuation>,
        { readonly kind: "placed" }
      > = validatePlacedResult(
        result,
        cursor,
        spec,
        remainingBlockSize,
        fragments.length === 0,
        fragmentIds,
      );
      const fragment = snapshotFragment(accepted.fragment);
      fragments.push(fragment);
      fragmentIds.add(fragment.id);
      fragmentCount += 1;
      usedBlockSize += fragment.blockSize;
      if (accepted.overflow === true) {
        diagnostics.push(
          Object.freeze({
            code: "FRAGMENT_OVERFLOW" as const,
            flowId,
            fragmentainerId: spec.id,
            ownerKey: fragment.ownerKey,
            message: `Fragment ${fragment.id} exceeds empty fragmentainer ${spec.id}`,
          }),
        );
      }

      const sourceNextCursor = accepted.nextCursor;
      if (sourceNextCursor !== null) {
        validateCursor(sourceNextCursor, flowId, "next");
        if (visitedCursorFingerprints.has(sourceNextCursor.fingerprint)) {
          throw new Error(
            `Canvas fragmenter for flow ${flowId} returned a repeated cursor fingerprint ${sourceNextCursor.fingerprint}`,
          );
        }
        visitedCursorFingerprints.add(sourceNextCursor.fingerprint);
      }
      cursor =
        sourceNextCursor === null ? null : snapshotCursor(sourceNextCursor);

      if (accepted.breakAfter === "forced") {
        breakCause = "forced";
        closeFragmentainer = true;
      } else if (accepted.breakAfter === "automatic") {
        breakCause = "capacity";
        closeFragmentainer = true;
      } else if (cursor === null) {
        breakCause = "content-complete";
        closeFragmentainer = true;
      } else if (
        spec.blockSize !== "unbounded" &&
        usedBlockSize >= spec.blockSize - GEOMETRY_EPSILON
      ) {
        breakCause = "capacity";
        closeFragmentainer = true;
      }
    }

    const fragmentainerResult = Object.freeze({
      spec: snapshotFragmentainer(spec),
      fragments: Object.freeze(fragments),
      usedBlockSize,
      breakCause,
      startCursor,
      nextCursor: cursor,
    });
    fragmentainers.push(fragmentainerResult);
    fragmentainerIndex += 1;
    if (
      cursor !== null &&
      input.shouldContinueAfterFragmentainer?.(
        fragmentainerResult,
        fragmentainerIndex - 1,
      ) === false
    ) {
      break;
    }
  }

  return Object.freeze({
    flowId,
    fragmentainers: Object.freeze(fragmentainers),
    diagnostics: Object.freeze(diagnostics),
    completed: cursor === null,
    nextCursor: cursor,
  });
}

function createRequest<TContinuation>(
  cursor: CanvasFlowCursor<TContinuation>,
  fragmentainer: CanvasFragmentainerSpec,
  remainingBlockSize: number | "unbounded",
  isFragmentainerEmpty: boolean,
  forcePlacement: boolean,
): CanvasNodeFragmentRequest<TContinuation> {
  return Object.freeze({
    cursor,
    fragmentainer,
    remainingBlockSize,
    isFragmentainerEmpty,
    forcePlacement,
  });
}

function validatePlacedResult<TFragmentPayload, TContinuation>(
  result: Extract<
    CanvasNodeFragmentResult<TFragmentPayload, TContinuation>,
    { readonly kind: "placed" }
  >,
  cursor: CanvasFlowCursor<TContinuation>,
  fragmentainer: CanvasFragmentainerSpec,
  remainingBlockSize: number | "unbounded",
  isFragmentainerEmpty: boolean,
  existingFragmentIds: ReadonlySet<string>,
): typeof result {
  const { fragment } = result;
  if (fragment.flowId !== cursor.flowId) {
    throw new Error(
      `Canvas fragment ${fragment.id} belongs to flow ${fragment.flowId}, expected ${cursor.flowId}`,
    );
  }
  if (fragment.ownerKey !== cursor.objectKey) {
    throw new Error(
      `Canvas fragment ${fragment.id} belongs to owner ${fragment.ownerKey}, expected ${cursor.objectKey}`,
    );
  }
  if (fragment.id.trim().length === 0 || existingFragmentIds.has(fragment.id)) {
    throw new Error(
      `Canvas fragment ids must be non-empty and unique; received ${fragment.id}`,
    );
  }
  if (!Number.isFinite(fragment.blockSize) || fragment.blockSize < 0) {
    throw new RangeError(
      `Canvas fragment ${fragment.id} blockSize must be non-negative and finite`,
    );
  }
  if (
    result.nextCursor !== null &&
    result.nextCursor.fingerprint === cursor.fingerprint
  ) {
    throw new Error(
      `Canvas fragmenter for ${cursor.objectKey} did not advance its cursor`,
    );
  }
  const exceeds =
    remainingBlockSize !== "unbounded" &&
    fragment.blockSize > remainingBlockSize + GEOMETRY_EPSILON;
  if (exceeds && result.overflow !== true) {
    throw new RangeError(
      `Canvas fragment ${fragment.id} exceeds fragmentainer ${fragmentainer.id} without declaring overflow`,
    );
  }
  if (
    result.overflow === true &&
    (!isFragmentainerEmpty || remainingBlockSize === "unbounded")
  ) {
    throw new Error(
      `Canvas fragment ${fragment.id} may overflow only an empty finite fragmentainer`,
    );
  }
  return result;
}

function validateDefer(
  result: Readonly<{
    readonly kind: "defer";
    readonly minimumBlockSize: number;
  }>,
): void {
  if (
    !Number.isFinite(result.minimumBlockSize) ||
    result.minimumBlockSize < 0
  ) {
    throw new RangeError(
      "Canvas fragment defer minimumBlockSize must be non-negative and finite",
    );
  }
}

function validateCursor(
  cursor: CanvasFlowCursor,
  flowId: string,
  label: string,
): void {
  if (cursor.flowId !== flowId) {
    throw new Error(
      `Canvas ${label} cursor belongs to flow ${cursor.flowId}, expected ${flowId}`,
    );
  }
  if (
    cursor.objectKey.length === 0 ||
    cursor.opportunityId.length === 0 ||
    cursor.fingerprint.length === 0
  ) {
    throw new Error(
      `Canvas ${label} cursor must have non-empty object, opportunity, and fingerprint identities`,
    );
  }
  const continuation = cursor.continuation;
  if (
    continuation !== undefined &&
    (continuation.ownerKey !== cursor.objectKey ||
      continuation.protocol.trim().length === 0 ||
      !Number.isInteger(continuation.version) ||
      continuation.version < 1 ||
      continuation.fingerprint.trim().length === 0)
  ) {
    throw new Error(`Canvas ${label} cursor has an invalid continuation token`);
  }
}

function validateFragmentainer(spec: CanvasFragmentainerSpec): void {
  if (spec.id.trim().length === 0) {
    throw new Error("Canvas fragmentainer id must not be empty");
  }
  for (const [name, value] of Object.entries(spec.rect)) {
    if (!Number.isFinite(value)) {
      throw new RangeError(
        `Canvas fragmentainer ${spec.id} rect.${name} must be finite`,
      );
    }
  }
  if (spec.rect.width < 0 || spec.rect.height < 0) {
    throw new RangeError(
      `Canvas fragmentainer ${spec.id} dimensions must be non-negative`,
    );
  }
  if (
    spec.blockSize !== "unbounded" &&
    (!Number.isFinite(spec.blockSize) || spec.blockSize <= 0)
  ) {
    throw new RangeError(
      `Canvas fragmentainer ${spec.id} blockSize must be positive and finite`,
    );
  }
  if (spec.writingMode !== "horizontal-tb") {
    throw new Error(
      `Canvas fragmentainer ${spec.id} has unsupported writing mode`,
    );
  }
}

function snapshotFragmentainer(
  spec: CanvasFragmentainerSpec,
): CanvasFragmentainerSpec {
  return Object.freeze({
    id: spec.id,
    rect: Object.freeze({ ...spec.rect }),
    blockSize: spec.blockSize,
    writingMode: spec.writingMode,
  });
}

function snapshotCursor<TContinuation>(
  cursor: CanvasFlowCursor<TContinuation>,
): CanvasFlowCursor<TContinuation> {
  const continuation = cursor.continuation;
  return Object.freeze({
    flowId: cursor.flowId,
    objectKey: cursor.objectKey,
    opportunityId: cursor.opportunityId,
    fingerprint: cursor.fingerprint,
    ...(continuation === undefined
      ? {}
      : {
          continuation: Object.freeze({
            ownerKey: continuation.ownerKey,
            protocol: continuation.protocol,
            version: continuation.version,
            fingerprint: continuation.fingerprint,
            // Generic continuation payload remains product-owned and opaque.
            payload: continuation.payload,
          }),
        }),
  });
}

function snapshotFragment<TFragmentPayload>(
  fragment: CanvasLayoutFragment<TFragmentPayload>,
): CanvasLayoutFragment<TFragmentPayload> {
  return Object.freeze({
    id: fragment.id,
    flowId: fragment.flowId,
    ownerKey: fragment.ownerKey,
    blockSize: fragment.blockSize,
    // Generic fragment payload remains product-owned and opaque.
    payload: fragment.payload,
  });
}

function remainingSize(
  spec: CanvasFragmentainerSpec,
  usedBlockSize: number,
): number | "unbounded" {
  return spec.blockSize === "unbounded"
    ? "unbounded"
    : Math.max(0, spec.blockSize - usedBlockSize);
}

function positiveInteger(value: number, label: string): number {
  if (!Number.isInteger(value) || value <= 0) {
    throw new RangeError(`${label} must be a positive integer`);
  }
  return value;
}
