import {
  getCanvasFlowLayout,
  blockForKey,
  caretRectForOffset,
  createCanvasSceneModel,
  canvasBlockPaintBoundsForBlock,
} from "@soeditor/render-kernel";
import type {
  LayoutRect,
  BlockLayout,
  CanvasVisualFragmentPlacement,
  CanvasSceneModel,
} from "@soeditor/render-kernel";

export interface CanvasInlineScrollViewport {
  readonly id: string;
  readonly gridKey: string;
  readonly rect: LayoutRect;
  readonly scrollbarRect: LayoutRect;
  readonly contentWidth: number;
  readonly viewportWidth: number;
  readonly offset: number;
  /** Scene units per canonical inline unit, separate from Surface zoom. */
  readonly inlineScale: number;
}

/** Reveal keyboard/editing focus while explicit scroll leaves selection intact. */
export function revealCanvasInlineScrollCaret(
  scene: CanvasSceneModel,
  offsets: Map<string, number>,
  point: { readonly blockKey: string; readonly offset: number },
): boolean {
  const flowId = scene.flowIdByBlockKey.get(point.blockKey);
  const flow = flowId === undefined ? undefined : scene.flowsById.get(flowId);
  if (flow === undefined) return false;
  const layout = getCanvasFlowLayout(flow);
  const selected = blockForKey(layout, point.blockKey);
  if (selected === undefined) return false;
  const block = scrollableGrids(layout.blocks).find((grid) =>
    containsBlock(grid, point.blockKey),
  );
  if (block === undefined) return false;
  const grid = block.grid!;
  const caret = caretRectForOffset(selected, point.offset, layout.lineHeight);
  const start = caret.x - block.box.contentBox.x;
  const end = start + Math.max(1, caret.width);
  const current = Math.max(
    0,
    Math.min(
      grid.width - grid.inlineViewportWidth!,
      offsets.get(block.key) ?? 0,
    ),
  );
  const next = Math.max(
    0,
    Math.min(
      grid.width - grid.inlineViewportWidth!,
      start < current
        ? start
        : end > current + grid.inlineViewportWidth!
          ? end - grid.inlineViewportWidth!
          : current,
    ),
  );
  if (next === current) return false;
  offsets.set(block.key, next);
  return true;
}

function containsBlock(block: BlockLayout, key: string): boolean {
  return (
    block.key === key ||
    (block.grid?.cells.some((cell) =>
      cell.blocks.some((child) => containsBlock(child, key)),
    ) ??
      false)
  );
}

/**
 * Partition a placement into stationary source slices and source-backed grid
 * viewports. Existing Scene transforms then own paint, hit, caret and controls;
 * scrolling never changes intrinsic layout or the logical story geometry.
 */
export function compileCanvasInlineScrollScene(
  scene: CanvasSceneModel,
  offsets: ReadonlyMap<string, number>,
  continuous: boolean,
): {
  readonly scene: CanvasSceneModel;
  readonly viewports: readonly CanvasInlineScrollViewport[];
} {
  const viewports: CanvasInlineScrollViewport[] = [];
  let changed = false;
  const targets = scene.targets.map(({ target, placements }) => {
    const next: CanvasVisualFragmentPlacement[] = [];
    let effectiveWidth = target.rect.width;
    for (const placement of placements) {
      const grids = scrollableGrids(placement.layout.blocks);
      if (grids.length === 0) {
        next.push(placement.placement);
        continue;
      }
      changed = true;
      if (continuous) {
        const sourceRight = Math.max(
          placement.layout.contentWidth + placement.layout.padding * 2,
          ...placement.layout.blocks.map(effectiveBlockRight),
        );
        effectiveWidth = placement.transform.sourcePointToTarget({
          x: sourceRight,
          y: placement.placement.sourceRect.y,
        }).x;
      }
      const visibleRect = continuous
        ? intersect(placement.visibleRect, {
            x: 0,
            y: 0,
            width: effectiveWidth,
            height: target.rect.height,
          })!
        : placement.visibleRect;
      const stationaryRect = placement.placement.rect;
      const stationaryClip =
        intersect(stationaryRect, visibleRect) ?? visibleRect;
      next.push(
        Object.freeze({
          ...placement.placement,
          id: `${placement.placement.id}:inline-static`,
          renderScope: Object.freeze({
            kind: "exclude-subtrees" as const,
            keys: Object.freeze(grids.map((block) => block.key)),
          }),
          clip: Object.freeze({
            x: stationaryClip.x - stationaryRect.x,
            y: stationaryClip.y - stationaryRect.y,
            width: stationaryClip.width,
            height: stationaryClip.height,
          }),
          overflow: "clip" as const,
        }),
      );
      for (const block of grids) {
        const grid = block.grid!;
        const content = Object.freeze({
          x: block.box.contentBox.x,
          y: block.box.contentBox.y,
          width: grid.width,
          height: block.box.marginBox.height,
        });
        const source = intersect(content, placement.placement.sourceRect);
        if (source === null) continue;
        const width = grid.inlineViewportWidth!;
        const viewport = intersect(
          placement.transform.sourceRectToTargetBounds({
            ...content,
            width,
            height: grid.height,
          }),
          visibleRect,
        );
        if (viewport === null) {
          next.push(
            Object.freeze({
              ...placement.placement,
              id: `${placement.placement.id}:inline-hidden:${block.key}`,
              renderScope: Object.freeze({
                kind: "subtree" as const,
                key: block.key,
              }),
            }),
          );
          continue;
        }
        const offset = Math.max(
          0,
          Math.min(grid.width - width, offsets.get(block.key) ?? 0),
        );
        const translated = placement.transform.sourceRectToTargetBounds(source);
        const scale = translated.width / source.width;
        const rect = Object.freeze({
          ...translated,
          x: translated.x - offset * scale,
        });
        const id = `${placement.placement.id}:inline-scroll:${block.key}`;
        next.push(
          Object.freeze({
            ...placement.placement,
            id,
            renderScope: Object.freeze({
              kind: "subtree" as const,
              key: block.key,
            }),
            sourceRect: source,
            rect,
            clip: Object.freeze({
              x: viewport.x - rect.x,
              y: viewport.y - rect.y,
              width: viewport.width,
              height: viewport.height,
            }),
            overflow: "clip" as const,
          }),
        );
        viewports.push(
          Object.freeze({
            id: `${target.id}:${id}`,
            gridKey: block.key,
            rect: Object.freeze({
              ...viewport,
              x: viewport.x + target.rect.x,
              y: viewport.y + target.rect.y,
            }),
            scrollbarRect: Object.freeze({
              x: viewport.x + target.rect.x,
              y: viewport.y + viewport.height + target.rect.y,
              width: viewport.width,
              height: placement.transform.sourceRectToTargetBounds({
                x: content.x,
                y: content.y + content.height,
                width,
                height: block.box.style.padding.bottom,
              }).height,
            }),
            contentWidth: grid.width,
            viewportWidth: width,
            offset,
            inlineScale: scale,
          }),
        );
      }
    }
    return Object.freeze({
      ...target,
      rect: continuous
        ? Object.freeze({ ...target.rect, width: effectiveWidth })
        : target.rect,
      placements: Object.freeze(next),
    });
  });
  if (!changed) return Object.freeze({ scene, viewports: Object.freeze([]) });
  const plan = Object.freeze({
    ...scene.plan,
    ...(continuous
      ? {
          width: Math.max(
            ...targets.map((target) => target.rect.x + target.rect.width),
          ),
        }
      : {}),
    targets: Object.freeze(targets),
  });
  return Object.freeze({
    scene: createCanvasSceneModel(scene.flows, plan),
    viewports: Object.freeze(viewports),
  });
}

function scrollableGrids(
  blocks: readonly BlockLayout[],
): readonly BlockLayout[] {
  return blocks.flatMap((block) => {
    const grid = block.grid;
    if (grid === undefined) return [];
    if (grid.inlineViewportWidth !== undefined)
      return grid.inlineViewportWidth > 0 &&
        grid.width > grid.inlineViewportWidth + 0.01
        ? [block]
        : [];
    return grid.cells.flatMap((cell) => scrollableGrids(cell.blocks));
  });
}

function effectiveBlockRight(block: BlockLayout): number {
  const grid = block.grid;
  if (grid?.inlineViewportWidth !== undefined)
    return block.box.contentBox.x + grid.inlineViewportWidth;
  if (grid !== undefined)
    return Math.max(
      (() => {
        const { grid: _grid, ...box } = block;
        const bounds = canvasBlockPaintBoundsForBlock(box);
        return bounds.x + bounds.width;
      })(),
      ...grid.cells.flatMap((cell) => cell.blocks.map(effectiveBlockRight)),
    );
  const bounds = canvasBlockPaintBoundsForBlock(block);
  return bounds.x + bounds.width;
}

function intersect(a: LayoutRect, b: LayoutRect): LayoutRect | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  return right > x && bottom > y
    ? Object.freeze({ x, y, width: right - x, height: bottom - y })
    : null;
}
