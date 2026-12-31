import type { CanvasPlacementPlan } from "@soeditor/surface-canvas/extension";
import {
  createCanvasSceneModelForTest,
  fragmentCanvasLinearFlow,
  type DocumentLayout,
} from "@soeditor/testing";

type Fragmentation = ReturnType<typeof fragmentCanvasLinearFlow>;
type Block = DocumentLayout["blocks"][number];

export function fragmentationPlan(
  artifact: Fragmentation,
): CanvasPlacementPlan {
  let y = 0;
  const width = artifact.flow.metrics.inlineSize;
  const targets = artifact.fragments.map((item, index) => {
    const fragment = item.layoutFragment;
    const height = fragment?.height ?? item.sourceEnd - item.sourceStart;
    const sourceY = fragment === undefined ? item.sourceStart : 0;
    const sourceWidth = fragment?.width ?? width;
    const result = {
      id: `test-page-${index}`,
      kind: "page" as const,
      rect: { x: 0, y, width: sourceWidth, height },
      placements: [
        {
          id: `body-${index}`,
          fragmentId: item.id,
          flowId: artifact.flowId,
          ...(fragment === undefined ? {} : { fragment }),
          sourceRect: { x: 0, y: sourceY, width: sourceWidth, height },
          rect: { x: 0, y: 0, width: sourceWidth, height },
        },
      ],
    };
    y += height;
    return result;
  });
  return {
    width,
    height: y,
    targets,
  };
}

/** Validate all canonical units together before inspecting any fragment geometry. */
export function fragmentationScene(artifact: Fragmentation) {
  return createCanvasSceneModelForTest(
    [artifact.flow],
    fragmentationPlan(artifact),
  );
}

export function fragmentGrid(
  artifact: Fragmentation,
  index: number,
  key?: string,
) {
  const scene = fragmentationScene(artifact);
  const layout = scene.targets[index]?.placements[0]?.layout;
  const grid = layout?.blocks.find(
    (block) =>
      block.grid !== undefined && (key === undefined || block.key === key),
  )?.grid;
  if (grid === undefined) throw new Error(`Expected grid on fragment ${index}`);
  return grid;
}

export function fragmentCell(
  artifact: Fragmentation,
  index: number,
  key: string,
) {
  const cell = fragmentGrid(artifact, index).cells.find(
    (candidate) => candidate.source.key === key,
  );
  if (cell === undefined)
    throw new Error(`Expected cell ${key} on fragment ${index}`);
  return cell;
}

export function cellSourceKeys(
  cell: ReturnType<typeof fragmentCell>,
): readonly string[] {
  const keys = new Set<string>();
  const visit = (block: Block) => {
    const start = block.lines[0]?.startOffset ?? 0;
    const end = block.lines.at(-1)?.endOffset ?? block.text.length;
    for (const source of block.sourceRanges ?? []) {
      if (source.start < end && source.end > start) keys.add(source.key);
    }
    for (const child of block.grid?.cells.flatMap((nested) => nested.blocks) ??
      [])
      visit(child);
  };
  cell.blocks.forEach(visit);
  return [...keys];
}

export function fragmentHeights(artifact: Fragmentation): readonly number[] {
  fragmentationScene(artifact);
  return artifact.fragments.map(
    (fragment) =>
      fragment.layoutFragment?.height ??
      fragment.sourceEnd - fragment.sourceStart,
  );
}
