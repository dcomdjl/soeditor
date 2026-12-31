import {
  createCanvasFlowFragmentArtifact,
  getCanvasFlowFragmentData,
  type CanvasFlowFragmentArtifact,
  type CanvasFragmentSourceOccurrence,
} from "../flow/fragment-artifact.js";
import { getCanvasFlowLayout } from "../flow/artifact.js";
import type { CanvasFlowArtifact } from "../flow/types.js";
import { createBlockFlowIndex } from "../layout/flow-index.js";
import type { BlockLayout, DocumentLayout } from "../layout/types.js";
import {
  translateGridFragmentBlock,
  translateGridFragmentRect,
} from "./grid-fragment-geometry.js";
import { fragmentLeafBlockRange } from "./grid-fragmentation.js";
import type {
  CanvasFragmentainerResult,
  CanvasLinearFlowContinuation,
  CanvasLinearFlowFragmentPayload,
} from "./types.js";

export function createLinearObjectFragmentLayout(
  flow: CanvasFlowArtifact,
  id: string,
  block: BlockLayout,
  occurrences: readonly CanvasFragmentSourceOccurrence[],
  blockSize: number,
  leadingGap = 0,
): CanvasFlowFragmentArtifact {
  const positioned = translateGridFragmentBlock(block, 0, leadingGap);
  return createCanvasFlowFragmentArtifact({
    id,
    flow,
    layout: fragmentLayout(flow, [positioned], blockSize),
    occurrences: translateOccurrences(occurrences, leadingGap),
  });
}

/** Compose sequential objects without imposing a shared source Y on parallel cells. */
export function createLinearPageFragmentLayout(
  flow: CanvasFlowArtifact,
  result: CanvasFragmentainerResult<
    CanvasLinearFlowFragmentPayload,
    CanvasLinearFlowContinuation
  >,
): CanvasFlowFragmentArtifact | undefined {
  if (
    !result.fragments.some(
      (fragment) => fragment.payload.layoutFragment !== undefined,
    )
  )
    return undefined;
  const source = getCanvasFlowLayout(flow);
  const blocks: BlockLayout[] = [];
  const occurrences: CanvasFragmentSourceOccurrence[] = [];
  let offset = 0;
  for (const fragment of result.fragments) {
    const payload = fragment.payload;
    if (payload.layoutFragment !== undefined) {
      const data = getCanvasFlowFragmentData(payload.layoutFragment);
      blocks.push(
        ...data.layout.blocks.map((block) =>
          translateGridFragmentBlock(block, 0, offset),
        ),
      );
      occurrences.push(...translateOccurrences(data.occurrences, offset));
    } else {
      const index = source.blockIndex.indexByKey.get(fragment.ownerKey);
      const sourceBlock =
        index === undefined ? undefined : source.blocks[index];
      if (sourceBlock === undefined)
        throw new Error(`Missing linear fragment source ${fragment.ownerKey}`);
      const leaf = fragmentLeafBlockRange(
        sourceBlock,
        payload.sourceStart,
        payload.sourceEnd,
      );
      const y = offset + fragment.blockSize - leaf.usedBlockSize;
      blocks.push(translateGridFragmentBlock(leaf.block, 0, y));
      occurrences.push(...translateOccurrences(leaf.occurrences, y));
    }
    offset += fragment.blockSize;
  }
  return createCanvasFlowFragmentArtifact({
    id: `flow-fragment:${result.spec.id}:${result.startCursor.fingerprint}`,
    flow,
    layout: fragmentLayout(flow, blocks, result.usedBlockSize),
    occurrences,
  });
}

/** Rebind only a fragment whose complete source objects retain their accepted identity. */
export function rebindLinearFragmentLayout(
  previous: CanvasFlowFragmentArtifact,
  flow: CanvasFlowArtifact,
): CanvasFlowFragmentArtifact | null {
  const data = getCanvasFlowFragmentData(previous);
  if (data.flow === flow) return previous;
  const before = getCanvasFlowLayout(data.flow);
  const after = getCanvasFlowLayout(flow);
  for (const fragmentBlock of data.layout.blocks) {
    const oldIndex = before.blockIndex.indexByKey.get(fragmentBlock.key);
    const newIndex = after.blockIndex.indexByKey.get(fragmentBlock.key);
    if (
      oldIndex === undefined ||
      newIndex === undefined ||
      before.blocks[oldIndex] !== after.blocks[newIndex]
    )
      return null;
  }
  return createCanvasFlowFragmentArtifact({
    id: previous.id,
    flow,
    layout: data.layout,
    occurrences: data.occurrences,
  });
}

function fragmentLayout(
  flow: CanvasFlowArtifact,
  blocks: readonly BlockLayout[],
  height: number,
): DocumentLayout {
  const { coordinateSpace: _coordinateSpace, ...source } =
    getCanvasFlowLayout(flow);
  return Object.freeze({
    ...source,
    height,
    blocks: Object.freeze([...blocks]),
    blockIndex: createBlockFlowIndex(blocks),
  });
}

function translateOccurrences(
  occurrences: readonly CanvasFragmentSourceOccurrence[],
  dy: number,
): readonly CanvasFragmentSourceOccurrence[] {
  return Object.freeze(
    occurrences.map((occurrence) =>
      Object.freeze({
        ...occurrence,
        fragmentRect: translateGridFragmentRect(occurrence.fragmentRect, 0, dy),
      }),
    ),
  );
}
