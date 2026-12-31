import { describe, expect, it } from "vitest";

import { fragmentCanvasFlow } from "./fragmentation-engine.js";
import type {
  CanvasFlowCursor,
  CanvasFragmentainerSpec,
  CanvasFragmentationSource,
  CanvasNodeFragmentRequest,
  CanvasNodeFragmentResult,
} from "./types.js";

function cursor(index: number): CanvasFlowCursor<number> {
  return Object.freeze({
    flowId: "body",
    objectKey: `block-${index}`,
    opportunityId: `before-${index}`,
    fingerprint: `body:${index}`,
    continuation: Object.freeze({
      ownerKey: `block-${index}`,
      protocol: "test/units",
      version: 1,
      fingerprint: `unit:${index}`,
      payload: index,
    }),
  });
}

function fragmentainer(
  index: number,
  blockSize = 100,
): CanvasFragmentainerSpec {
  return Object.freeze({
    id: `frame-${index}`,
    rect: Object.freeze({
      x: 0,
      y: index * blockSize,
      width: 200,
      height: blockSize,
    }),
    blockSize,
    writingMode: "horizontal-tb",
  });
}

function unitSource(
  sizes: readonly number[],
): CanvasFragmentationSource<number, number> {
  return Object.freeze({
    flowId: "body",
    initialCursor: () => (sizes.length === 0 ? null : cursor(0)),
    fragment(request: CanvasNodeFragmentRequest<number>) {
      const index = request.cursor.continuation!.payload;
      const blockSize = sizes[index]!;
      if (
        request.remainingBlockSize !== "unbounded" &&
        blockSize > request.remainingBlockSize &&
        !request.forcePlacement
      ) {
        return Object.freeze({
          kind: "defer" as const,
          minimumBlockSize: blockSize,
        });
      }
      return Object.freeze({
        kind: "placed" as const,
        fragment: Object.freeze({
          id: `fragment-${index}`,
          flowId: "body",
          ownerKey: `block-${index}`,
          blockSize,
          payload: index,
        }),
        nextCursor: index + 1 < sizes.length ? cursor(index + 1) : null,
        ...(blockSize >
        (request.remainingBlockSize === "unbounded"
          ? Number.POSITIVE_INFINITY
          : request.remainingBlockSize)
          ? { overflow: true }
          : {}),
      });
    },
  });
}

describe("fragmentCanvasFlow", () => {
  it("fills finite fragmentainers without duplicating or dropping source", () => {
    const artifact = fragmentCanvasFlow({
      source: unitSource([40, 60, 70, 30]),
      fragmentainerAt: (index) => fragmentainer(index),
    });

    expect(artifact.completed).toBe(true);
    expect(
      artifact.fragmentainers.map((result) =>
        result.fragments.map((fragment) => fragment.payload),
      ),
    ).toEqual([
      [0, 1],
      [2, 3],
    ]);
    expect(
      artifact.fragmentainers.map((result) => result.usedBlockSize),
    ).toEqual([100, 100]);
    expect(artifact.diagnostics).toEqual([]);
  });

  it("retries an empty deferred fragmentainer with forced overflow placement", () => {
    const calls: boolean[] = [];
    const source = unitSource([140]);
    const artifact = fragmentCanvasFlow({
      source: Object.freeze({
        ...source,
        fragment(request: CanvasNodeFragmentRequest<number>) {
          calls.push(request.forcePlacement);
          return source.fragment(request);
        },
      }),
      fragmentainerAt: (index) => fragmentainer(index),
    });

    expect(calls).toEqual([false, true]);
    expect(artifact.completed).toBe(true);
    expect(artifact.fragmentainers[0]!.usedBlockSize).toBe(140);
    expect(artifact.diagnostics).toMatchObject([
      {
        code: "FRAGMENT_OVERFLOW",
        flowId: "body",
        fragmentainerId: "frame-0",
        ownerKey: "block-0",
      },
    ]);
  });

  it("moves a deferred unit to the next non-empty fragmentainer", () => {
    const artifact = fragmentCanvasFlow({
      source: unitSource([60, 60]),
      fragmentainerAt: (index) => fragmentainer(index),
    });

    expect(
      artifact.fragmentainers.map((result) => ({
        payloads: result.fragments.map((fragment) => fragment.payload),
        cause: result.breakCause,
      })),
    ).toEqual([
      { payloads: [0], cause: "deferred" },
      { payloads: [1], cause: "content-complete" },
    ]);
  });

  it("allows a zero-size forced break marker only when the cursor advances", () => {
    const source: CanvasFragmentationSource<string, number> = Object.freeze({
      flowId: "body",
      initialCursor: () => cursor(0),
      fragment(request: CanvasNodeFragmentRequest<number>) {
        const index = request.cursor.continuation!.payload;
        return Object.freeze({
          kind: "placed" as const,
          fragment: Object.freeze({
            id: `marker-${index}`,
            flowId: "body",
            ownerKey: `block-${index}`,
            blockSize: 0,
            payload: "break",
          }),
          nextCursor: index === 0 ? cursor(1) : null,
          breakAfter: "forced" as const,
        });
      },
    });

    const artifact = fragmentCanvasFlow({
      source,
      fragmentainerAt: (index) => fragmentainer(index),
    });

    expect(artifact.fragmentainers).toHaveLength(2);
    expect(artifact.fragmentainers.map((result) => result.breakCause)).toEqual([
      "forced",
      "forced",
    ]);
    expect(artifact.completed).toBe(true);
  });

  it("rejects a fragmenter that does not advance its cursor", () => {
    const stuck = cursor(0);
    const source: CanvasFragmentationSource = Object.freeze({
      flowId: "body",
      initialCursor: () => stuck,
      fragment: () =>
        Object.freeze({
          kind: "placed" as const,
          fragment: Object.freeze({
            id: "stuck",
            flowId: "body",
            ownerKey: "block-0",
            blockSize: 10,
            payload: null,
          }),
          nextCursor: stuck,
        }),
    });

    expect(() =>
      fragmentCanvasFlow({
        source,
        fragmentainerAt: (index) => fragmentainer(index),
      }),
    ).toThrow(/did not advance/i);
  });

  it("rejects repeated defer after forced placement is requested", () => {
    const defer = (): CanvasNodeFragmentResult => ({
      kind: "defer",
      minimumBlockSize: 120,
    });
    const source: CanvasFragmentationSource = Object.freeze({
      flowId: "body",
      initialCursor: () => cursor(0),
      fragment: defer,
    });

    expect(() =>
      fragmentCanvasFlow({
        source,
        fragmentainerAt: (index) => fragmentainer(index),
      }),
    ).toThrow(/deferred on an empty fragmentainer/i);
  });

  it("reports an exhausted fragmentainer sequence without accepting completion", () => {
    const artifact = fragmentCanvasFlow({
      source: unitSource([40, 40]),
      fragmentainerAt: (index) =>
        index === 0 ? fragmentainer(index, 40) : null,
    });

    expect(artifact.completed).toBe(false);
    expect(artifact.nextCursor?.fingerprint).toBe("body:1");
    expect(artifact.diagnostics).toMatchObject([
      { code: "FRAGMENTAINER_EXHAUSTED", ownerKey: "block-1" },
    ]);
  });

  it("snapshots Core-owned fragment, cursor, and fragmentainer shells", () => {
    const mutableInitialCursor = {
      flowId: "body",
      objectKey: "block-0",
      opportunityId: "before-0",
      fingerprint: "body:0",
      continuation: {
        ownerKey: "block-0",
        protocol: "test/units",
        version: 1,
        fingerprint: "unit:0",
        payload: { productOwned: true },
      },
    };
    const mutableNextCursor = {
      flowId: "body",
      objectKey: "block-1",
      opportunityId: "before-1",
      fingerprint: "body:1",
      continuation: {
        ownerKey: "block-1",
        protocol: "test/units",
        version: 1,
        fingerprint: "unit:1",
        payload: { productOwned: true },
      },
    };
    const mutableFragment = {
      id: "fragment-0",
      flowId: "body",
      ownerKey: "block-0",
      blockSize: 40,
      payload: { productOwned: true },
    };
    const mutableFragmentainer = {
      id: "frame-0",
      rect: { x: 0, y: 0, width: 200, height: 40 },
      blockSize: 40,
      writingMode: "horizontal-tb" as const,
    };
    const artifact = fragmentCanvasFlow({
      source: {
        flowId: "body",
        initialCursor: () => mutableInitialCursor,
        fragment: () => ({
          kind: "placed",
          fragment: mutableFragment,
          nextCursor: mutableNextCursor,
          breakAfter: "automatic",
        }),
      },
      fragmentainerAt: (index) => (index === 0 ? mutableFragmentainer : null),
      shouldContinueAfterFragmentainer: () => false,
    });

    mutableInitialCursor.fingerprint = "mutated-initial";
    mutableInitialCursor.continuation.fingerprint = "mutated-initial-token";
    mutableNextCursor.fingerprint = "mutated-next";
    mutableNextCursor.continuation.fingerprint = "mutated-next-token";
    mutableFragment.id = "mutated-fragment";
    mutableFragmentainer.id = "mutated-frame";
    mutableFragmentainer.rect.width = 999;

    const result = artifact.fragmentainers[0]!;
    expect(result.startCursor.fingerprint).toBe("body:0");
    expect(result.startCursor.continuation?.fingerprint).toBe("unit:0");
    expect(result.nextCursor?.fingerprint).toBe("body:1");
    expect(result.nextCursor?.continuation?.fingerprint).toBe("unit:1");
    expect(result.fragments[0]?.id).toBe("fragment-0");
    expect(result.spec).toMatchObject({
      id: "frame-0",
      rect: { width: 200 },
    });
    expect(artifact.nextCursor?.fingerprint).toBe("body:1");
    expect(Object.isFrozen(result.startCursor)).toBe(true);
    expect(Object.isFrozen(result.startCursor.continuation)).toBe(true);
    expect(Object.isFrozen(result.nextCursor)).toBe(true);
    expect(Object.isFrozen(result.fragments[0])).toBe(true);
    expect(Object.isFrozen(result.spec.rect)).toBe(true);
    expect(result.startCursor.continuation?.payload).toBe(
      mutableInitialCursor.continuation.payload,
    );
    expect(result.fragments[0]?.payload).toBe(mutableFragment.payload);
    expect(Object.isFrozen(mutableInitialCursor.continuation.payload)).toBe(
      false,
    );
    expect(Object.isFrozen(mutableFragment.payload)).toBe(false);
  });
});
