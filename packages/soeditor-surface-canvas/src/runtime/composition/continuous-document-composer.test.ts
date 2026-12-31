import { describe, expect, it } from "vitest";

import {
  fragmentCanvasLinearFlow,
  stackBlocks,
  createCanvasFlowArtifact,
} from "@soeditor/render-kernel";
import type {
  CanvasLinearFlowFragmentationInput,
  CanvasLinearFlowFragmenter,
  BlockAtomRun,
  CanvasFlowArtifact,
  CanvasDocumentComposeContext,
} from "@soeditor/render-kernel";
import {
  createDeterministicLayoutOptions,
  createDeterministicUnpositionedBlock,
} from "../layout/layout.test-support.js";
import { CONTINUOUS_DOCUMENT_COMPOSER } from "./continuous-document-composer.js";

const layoutOptions = createDeterministicLayoutOptions({
  contentWidth: 40,
  padding: 0,
  lineHeight: 20,
  measureText: (text: string): number => text.length * 10,
});

function createFlow(
  key: string,
  text: string,
  atomRuns: readonly BlockAtomRun[] = Object.freeze([]),
): CanvasFlowArtifact {
  return createFlowFromBlocks([
    Object.freeze({
      key,
      text,
      atomRuns,
    }),
  ]);
}

function createFlowFromBlocks(
  blocks: readonly {
    readonly key: string;
    readonly text: string;
    readonly atomRuns?: readonly BlockAtomRun[];
  }[],
): CanvasFlowArtifact {
  const rootKey = "root";
  const unitKey = "root:unit";
  const objectKeys = blocks.map((block) => block.key);
  const layout = stackBlocks(
    blocks.map((block) =>
      createDeterministicUnpositionedBlock({
        key: block.key,
        text: block.text,
        ...(block.atomRuns === undefined ? {} : { atomRuns: block.atomRuns }),
        options: layoutOptions,
      }),
    ),
    layoutOptions,
  );
  return createCanvasFlowArtifact({
    id: "core:continuous",
    storyId: "core:body",
    source: Object.freeze({
      rootKey,
      units: Object.freeze([
        Object.freeze({
          key: unitKey,
          nodeType: "fixture",
          sourceNodeKeys: Object.freeze([rootKey]),
          objectKeys: Object.freeze(objectKeys),
        }),
      ]),
    }),
    dependencies: Object.freeze({
      sourceNodeKeys: new Set([rootKey]),
      objectKeys: new Set(objectKeys),
      unitKeyByObjectKey: new Map(
        objectKeys.map((objectKey) => [objectKey, unitKey]),
      ),
    }),
    layout,
    visualExtents: Object.freeze({
      bounds: Object.freeze({
        x: 0,
        y: 0,
        width: layout.width,
        height: layout.height,
      }),
    }),
  });
}

function createComposeContext(
  fragmentLinearFlow: CanvasLinearFlowFragmenter,
  intrinsicChangedObjectKeys: ReadonlySet<string> = new Set(),
): CanvasDocumentComposeContext {
  return Object.freeze({
    viewportWidth: 100,
    viewportHeight: 80,
    preferredTargetBlockSize: 45,
    changedObjectKeys: intrinsicChangedObjectKeys,
    intrinsicChangedObjectKeys,
    fragmentFlow() {
      throw new Error("Continuous composer must use canonical linear flow");
    },
    fragmentLinearFlow,
  });
}

describe("Core continuous document composer", () => {
  it("routes through fragmentLinearFlow and reuses the previous accepted artifact", () => {
    const flow = createFlow("paragraph", "abcdefghijklmnopqrstuvwxyz");
    const inputs: CanvasLinearFlowFragmentationInput[] = [];
    const context = createComposeContext((input) => {
      inputs.push(input);
      return fragmentCanvasLinearFlow(input);
    });

    const first = CONTINUOUS_DOCUMENT_COMPOSER.compose(
      Object.freeze({ spec: null, flows: Object.freeze([flow]) }),
      null,
      context,
    );
    const second = CONTINUOUS_DOCUMENT_COMPOSER.compose(
      Object.freeze({ spec: null, flows: Object.freeze([flow]) }),
      first.artifact,
      context,
    );

    expect(inputs).toHaveLength(2);
    expect(inputs[0]!.previousAcceptedArtifact).toBeNull();
    expect(inputs[1]!.previousAcceptedArtifact).toBe(
      first.artifact.fragmentation,
    );
    expect(second.artifact.fragmentation?.stats.mode).toBe("exact-cache");
    expect(second.placement.targets.map((target) => target.id)).toEqual(
      first.placement.targets.map((target) => target.id),
    );
  });

  it("recomposes an unbounded flow without turning raster capacity into semantic pages", () => {
    const blocks = Array.from({ length: 12 }, (_, index) =>
      Object.freeze({ key: `paragraph:${index}`, text: `row-${index}` }),
    );
    const flow = createFlowFromBlocks(blocks);
    const first = CONTINUOUS_DOCUMENT_COMPOSER.compose(
      Object.freeze({ spec: null, flows: Object.freeze([flow]) }),
      null,
      createComposeContext(fragmentCanvasLinearFlow),
    );
    const changedKey = blocks.at(-1)!.key;
    const changedFlow = createFlowFromBlocks([
      ...blocks.slice(0, -1),
      Object.freeze({
        key: changedKey,
        text: "a substantially longer final paragraph",
      }),
    ]);
    const second = CONTINUOUS_DOCUMENT_COMPOSER.compose(
      Object.freeze({ spec: null, flows: Object.freeze([changedFlow]) }),
      first.artifact,
      createComposeContext(fragmentCanvasLinearFlow, new Set([changedKey])),
    );

    expect(first.placement.targets).toHaveLength(1);
    expect(second.placement.targets).toHaveLength(1);
    expect(second.placement.height).toBeGreaterThan(first.placement.height);
    expect(first.artifact.fragmentation?.flow).toBe(flow);
    expect(second.artifact.fragmentation?.completed).toBe(true);
    expect(second.artifact.fragmentation?.nextCursor).toBeNull();
    const resized = CONTINUOUS_DOCUMENT_COMPOSER.compose(
      Object.freeze({ spec: null, flows: Object.freeze([changedFlow]) }),
      second.artifact,
      {
        ...createComposeContext(fragmentCanvasLinearFlow),
        preferredTargetBlockSize: 200,
      },
    );
    expect(resized.artifact.fragmentation?.fragments).toBe(
      second.artifact.fragmentation?.fragments,
    );
  });

  it("keeps large atoms in the unbounded scrolling target without false page overflow", () => {
    const atom = Object.freeze({
      key: "atom",
      start: 0,
      end: 1,
      width: 40,
      height: 100,
      visualLayout: Object.freeze({
        width: 40,
        height: 100,
        parts: Object.freeze([]),
      }),
    }) satisfies BlockAtomRun;
    const flow = createFlow("atom-only", "\ufffc", Object.freeze([atom]));
    const candidate = CONTINUOUS_DOCUMENT_COMPOSER.compose(
      Object.freeze({ spec: null, flows: Object.freeze([flow]) }),
      null,
      createComposeContext(fragmentCanvasLinearFlow),
    );

    expect(candidate.diagnostics).not.toBe(
      candidate.artifact.fragmentation?.diagnostics,
    );
    expect(candidate.diagnostics).toEqual([]);
    expect(candidate.placement.targets).toHaveLength(1);
    expect(candidate.placement.targets[0]!.rect.height).toBeGreaterThan(45);
    expect(
      candidate.placement.targets[0]!.placements[0]!.overflow,
    ).toBeUndefined();
  });
});
