import type {
  BlockFlowIndex,
  BlockFlowIndexEntry,
  BlockLayout,
  DocumentLayout,
} from "./types.js";
import { findBlockInLayout } from "./block-tree.js";
import { snapshotReadonlyMap } from "../shared/runtime-readonly-collections.js";

export function createBlockFlowIndex(
  blocks: readonly BlockLayout[],
): BlockFlowIndex {
  const indexByKey = new Map<string, number>();
  const entries: BlockFlowIndexEntry[] = [];
  const floatIndices: number[] = [];
  blocks.forEach((block, index) => {
    if (indexByKey.has(block.key)) {
      throw new Error(`Canvas flow contains duplicate block key ${block.key}`);
    }
    indexByKey.set(block.key, index);
    if (block.float !== undefined) {
      floatIndices.push(index);
    }
    entries.push(
      Object.freeze({
        key: block.key,
        index,
        top: block.box.marginBox.y,
        bottom: block.box.marginBox.y + block.box.marginBox.height,
      }),
    );
  });
  return Object.freeze({
    entries: Object.freeze(entries),
    indexByKey: snapshotReadonlyMap(indexByKey),
    ...(floatIndices.length === 0
      ? {}
      : { floatIndices: Object.freeze(floatIndices) }),
  });
}

export function blockIndexForKey(layout: DocumentLayout, key: string): number {
  return layout.blockIndex.indexByKey.get(key) ?? -1;
}

export function blockForKey(
  layout: DocumentLayout,
  key: string,
): BlockLayout | undefined {
  const index = blockIndexForKey(layout, key);
  return index < 0 ? findBlockInLayout(layout, key) : layout.blocks[index];
}

/** Index of the last block whose local top is <= y, or -1 before the first. */
export function blockIndexAtOrBeforeY(
  layout: DocumentLayout,
  y: number,
): number {
  const entries = layout.blockIndex.entries;
  let low = 0;
  let high = entries.length;
  while (low < high) {
    const middle = low + Math.floor((high - low) / 2);
    if (entries[middle]!.top <= y) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low - 1;
}

/** Return blocks intersecting a layout-local vertical interval. */
export function blocksInVerticalRange(
  layout: DocumentLayout,
  top: number,
  bottom: number,
): readonly BlockLayout[] {
  if (layout.blocks.length === 0 || bottom <= top) {
    return Object.freeze([]);
  }
  const start = Math.max(0, blockIndexAtOrBeforeY(layout, top));
  const indices: number[] = [];
  const seen = new Set<number>();
  for (const floatIndex of layout.blockIndex.floatIndices ?? []) {
    const entry = layout.blockIndex.entries[floatIndex]!;
    if (entry.top < bottom && entry.bottom > top) {
      indices.push(floatIndex);
      seen.add(floatIndex);
    }
  }
  for (let index = start; index < layout.blocks.length; index += 1) {
    const entry = layout.blockIndex.entries[index]!;
    if (entry.top >= bottom) {
      break;
    }
    if (entry.bottom > top && !seen.has(index)) {
      indices.push(index);
      seen.add(index);
    }
  }
  if (layout.blockIndex.floatIndices !== undefined && indices.length > 1) {
    indices.sort((left, right) => left - right);
  }
  return Object.freeze(indices.map((index) => layout.blocks[index]!));
}
