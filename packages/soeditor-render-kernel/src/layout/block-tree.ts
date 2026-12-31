import type {
  BlockGridCellLayout,
  BlockGridLayout,
  BlockLayout,
  DocumentLayout,
} from "./types.js";

export interface BlockGridCellAddress {
  readonly gridBlock: BlockLayout;
  readonly grid: BlockGridLayout;
  readonly cell: BlockGridCellLayout;
}

/** Structural grid ancestry for one leaf/source, outermost first. */
export type BlockGridCellPath = readonly BlockGridCellAddress[];

/** Editable leaf blocks in stable Lexical/source order. */
export function editableBlocksInLayout(
  layout: Pick<DocumentLayout, "blocks">,
): readonly BlockLayout[] {
  return editableBlocksInBlocks(layout.blocks);
}

/** Editable leaf blocks in stable Lexical/source order. */
export function editableBlocksInBlocks(
  blocks: readonly BlockLayout[],
): readonly BlockLayout[] {
  const result: BlockLayout[] = [];
  for (const block of blocks) {
    appendEditableBlocks(block, result);
  }
  return Object.freeze(result);
}

export function findBlockInLayout(
  layout: Pick<DocumentLayout, "blocks">,
  key: string,
): BlockLayout | undefined {
  return findBlockInBlocks(layout.blocks, key);
}

export function findBlockInBlocks(
  blocks: readonly BlockLayout[],
  key: string,
): BlockLayout | undefined {
  for (const block of blocks) {
    if (block.key === key) {
      return block;
    }
    for (const cell of block.grid?.cells ?? []) {
      const nested = findBlockInBlocks(cell.blocks, key);
      if (nested !== undefined) {
        return nested;
      }
    }
  }
  return undefined;
}

export function gridCellForBlockKey(
  layout: Pick<DocumentLayout, "blocks">,
  blockKey: string,
): BlockGridCellAddress | null {
  return gridCellPathForBlockKey(layout, blockKey).at(-1) ?? null;
}

/** Every grid cell containing one editable block, outermost first. */
export function gridCellPathForBlockKey(
  layout: Pick<DocumentLayout, "blocks">,
  blockKey: string,
): BlockGridCellPath {
  return gridCellPathForBlockInBlocks(layout.blocks, blockKey);
}

/** Outermost grid owner used when a leaf geometry change affects flow layout. */
export function outerGridCellForBlockKey(
  layout: Pick<DocumentLayout, "blocks">,
  blockKey: string,
): BlockGridCellAddress | null {
  return gridCellPathForBlockInBlocks(layout.blocks, blockKey, true)[0] ?? null;
}

export function gridCellForSourceKey(
  layout: Pick<DocumentLayout, "blocks">,
  sourceKey: string,
): BlockGridCellAddress | null {
  return gridCellPathForSourceKey(layout, sourceKey).at(-1) ?? null;
}

/** Every grid cell containing, or equal to, one cell source key. */
export function gridCellPathForSourceKey(
  layout: Pick<DocumentLayout, "blocks">,
  sourceKey: string,
): BlockGridCellPath {
  return gridCellPathForSourceInBlocks(layout.blocks, sourceKey);
}

/** Exact structural scope equality, including every enclosing cell. */
export function equalGridCellPaths(
  left: BlockGridCellPath,
  right: BlockGridCellPath,
): boolean {
  return (
    left.length === right.length &&
    left.every(
      (address, index) =>
        address.gridBlock.key === right[index]!.gridBlock.key &&
        address.cell.source.key === right[index]!.cell.source.key,
    )
  );
}

function appendEditableBlocks(block: BlockLayout, result: BlockLayout[]): void {
  if (block.grid === undefined) {
    result.push(block);
    return;
  }
  for (const cell of block.grid.cells) {
    for (const nested of cell.blocks) {
      appendEditableBlocks(nested, result);
    }
  }
}

function gridCellPathForBlockInBlocks(
  blocks: readonly BlockLayout[],
  blockKey: string,
  includeStructural = false,
): BlockGridCellPath {
  for (const gridBlock of blocks) {
    const grid = gridBlock.grid;
    if (grid === undefined) {
      continue;
    }
    for (const cell of grid.cells) {
      if (findBlockInBlocks(cell.blocks, blockKey) !== undefined) {
        const address = Object.freeze({ gridBlock, grid, cell });
        const nested = gridCellPathForBlockInBlocks(
          cell.blocks,
          blockKey,
          includeStructural,
        );
        return gridBlock.structuralContainer && !includeStructural
          ? nested
          : Object.freeze([address, ...nested]);
      }
    }
  }
  return Object.freeze([]);
}

function gridCellPathForSourceInBlocks(
  blocks: readonly BlockLayout[],
  sourceKey: string,
): BlockGridCellPath {
  for (const gridBlock of blocks) {
    const grid = gridBlock.grid;
    if (grid === undefined) {
      continue;
    }
    for (const cell of grid.cells) {
      const address = Object.freeze({ gridBlock, grid, cell });
      if (cell.source.key === sourceKey && !gridBlock.structuralContainer) {
        return Object.freeze([address]);
      }
      const nested = gridCellPathForSourceInBlocks(cell.blocks, sourceKey);
      if (nested.length > 0) {
        return gridBlock.structuralContainer
          ? nested
          : Object.freeze([address, ...nested]);
      }
    }
  }
  return Object.freeze([]);
}
