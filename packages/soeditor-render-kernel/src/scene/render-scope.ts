import type { CanvasVisualFragmentPlacement } from "../composition/types.js";
import type { BlockLayout, DocumentLayout } from "../layout/types.js";
import { createBlockFlowIndex } from "../layout/flow-index.js";

export function snapshotSceneRenderScope(
  scope: NonNullable<CanvasVisualFragmentPlacement["renderScope"]>,
): NonNullable<CanvasVisualFragmentPlacement["renderScope"]> {
  if (scope === null || typeof scope !== "object" || Array.isArray(scope))
    throw new TypeError("Scene render scope must be a record");
  if (scope.kind === "subtree") {
    if (
      Object.keys(scope).some((key) => key !== "kind" && key !== "key") ||
      typeof scope.key !== "string" ||
      !scope.key.trim()
    )
      throw new TypeError("Invalid Scene subtree render scope");
    return Object.freeze({ kind: "subtree", key: scope.key });
  }
  if (
    scope.kind !== "exclude-subtrees" ||
    Object.keys(scope).some((key) => key !== "kind" && key !== "keys") ||
    !Array.isArray(scope.keys) ||
    scope.keys.length === 0 ||
    new Set(scope.keys).size !== scope.keys.length ||
    scope.keys.some((key) => typeof key !== "string" || !key.trim())
  )
    throw new TypeError("Invalid Scene excluded render scopes");
  return Object.freeze({
    kind: "exclude-subtrees",
    keys: Object.freeze([...scope.keys]),
  });
}

export function applySceneRenderScope(
  layout: DocumentLayout,
  scope: CanvasVisualFragmentPlacement["renderScope"],
): DocumentLayout {
  if (scope === undefined) return layout;
  const nodes = new Map<string, BlockLayout>();
  const visit = (block: BlockLayout) => {
    nodes.set(block.key, block);
    block.grid?.cells.forEach((cell) => cell.blocks.forEach(visit));
  };
  layout.blocks.forEach(visit);
  if (scope === null || typeof scope !== "object" || Array.isArray(scope))
    throw new TypeError("Scene render scope must be a record");
  let blocks: readonly BlockLayout[];
  if (scope.kind === "subtree") {
    if (
      Object.keys(scope).some((key) => key !== "kind" && key !== "key") ||
      typeof scope.key !== "string" ||
      !nodes.has(scope.key)
    )
      throw new TypeError(
        "Scene render scope must reference a current layout subtree",
      );
    blocks = Object.freeze([nodes.get(scope.key)!]);
  } else if (scope.kind === "exclude-subtrees") {
    if (
      Object.keys(scope).some((key) => key !== "kind" && key !== "keys") ||
      !Array.isArray(scope.keys) ||
      scope.keys.length === 0 ||
      new Set(scope.keys).size !== scope.keys.length ||
      scope.keys.some((key) => typeof key !== "string" || !nodes.has(key))
    )
      throw new TypeError(
        "Scene excluded render scopes must reference unique current layout subtrees",
      );
    const excluded = new Set(scope.keys);
    const filter = (block: BlockLayout): readonly BlockLayout[] => {
      if (excluded.has(block.key)) return [];
      if (block.grid === undefined) return [block];
      return [
        Object.freeze({
          ...block,
          grid: Object.freeze({
            ...block.grid,
            cells: Object.freeze(
              block.grid.cells.map((cell) =>
                Object.freeze({
                  ...cell,
                  blocks: Object.freeze(cell.blocks.flatMap(filter)),
                }),
              ),
            ),
          }),
        }),
      ];
    };
    blocks = Object.freeze(layout.blocks.flatMap(filter));
  } else throw new TypeError("Unknown Scene render scope");
  return Object.freeze({
    ...layout,
    blocks,
    blockIndex: createBlockFlowIndex(blocks),
  });
}

/** A geometry-only forward query must not acquire excluded subtree content. */
export function sceneScopeOwnsPoint(
  placement: {
    readonly placement: CanvasVisualFragmentPlacement;
    readonly layout: DocumentLayout;
  },
  point: { readonly x: number; readonly y: number },
  original: DocumentLayout,
): boolean {
  const scope = placement.placement.renderScope;
  if (scope?.kind !== "exclude-subtrees") return true;
  const excluded = new Set(scope.keys);
  const containsExcluded = (blocks: readonly BlockLayout[]): boolean =>
    blocks.some((block) => {
      if (excluded.has(block.key)) {
        const box = block.box.marginBox;
        const right = Math.max(
          box.x + box.width,
          block.box.contentBox.x + (block.grid?.width ?? 0),
        );
        return (
          point.x >= box.x &&
          point.x <= right &&
          point.y >= box.y &&
          point.y < box.y + box.height
        );
      }
      return (
        block.grid?.cells.some((cell) => containsExcluded(cell.blocks)) ?? false
      );
    });
  return !containsExcluded(original.blocks);
}
