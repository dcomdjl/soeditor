import {
  type LayoutRect,
  translateRect,
  unionRects,
} from "../shared/geometry.js";
import type {
  GraphicsAffineTransform,
  ParagraphArtifact,
} from "../graphics/types.js";
import type {
  BlockLayout,
  DocumentLayout,
  FlowLayoutArtifact,
} from "../layout/types.js";
import type { ParagraphIntrinsicLayout } from "../layout/paragraph-intrinsic-layout.js";
import type {
  AtomVisualGridCellIntrinsicLayout,
  AtomVisualImageIntrinsicLayout,
  AtomVisualTextIntrinsicLayout,
} from "../layout/atom-visual-intrinsic-layout.js";
import { canvasBlocksIntersectingPaintRect } from "./block-paint-bounds.js";
import { paragraphRasterPaintBoundsForBlock } from "./paragraph-paint-bounds.js";

export {
  paragraphRasterDamageForBlockChange,
  paragraphRasterPaintBoundsForBlock,
} from "./paragraph-paint-bounds.js";

export interface ParagraphRasterCompileOptions {
  readonly layout: DocumentLayout | FlowLayoutArtifact;
  readonly dpr: number;
  readonly zoom: number;
  /** Flow/layout-local source slice represented by this placement. */
  readonly sourceRect?: LayoutRect;
  /** Flow/layout-local source → raster-local logical target transform. */
  readonly sourceToTargetMatrix?: GraphicsAffineTransform;
  /** Raster-local logical clip, fixed before the scene transform is applied. */
  readonly targetClip?: LayoutRect;
  /**
   * Flow/layout-local damage produced by the same accepted-frame invalidation
   * as the Canvas2D passes. The paragraph layer is cleared completely, then
   * repainted only inside normalized horizontal damage bands so compositing the
   * complete transparent layer cannot re-apply glyph alpha outside the pixels
   * that Canvas2D cleared.
   */
  readonly damage?: readonly LayoutRect[];
  /**
   * Placement-scoped SkParagraph overlays. The matching source atom text is
   * suppressed for this paint only; accepted flow geometry remains immutable.
   */
  readonly atomTextOverlays?: readonly ParagraphRasterAtomTextOverlay[];
}

export type ParagraphRasterDisplayListOptions = ParagraphRasterCompileOptions;

export interface ParagraphRasterAtomTextOverlay {
  readonly atomKey: string;
  readonly paragraph: ParagraphIntrinsicLayout;
  readonly resource: ParagraphArtifact;
  /** Flow/layout-local paragraph origin. */
  readonly x: number;
  readonly y: number;
  /** Fixed source atom bounds used for placement culling. */
  readonly bounds: LayoutRect;
}

export interface ParagraphRasterDisplayCommand {
  readonly kind: "paragraph";
  /** Exact accepted/draft SkParagraph resource; never a glyph reconstruction. */
  readonly resource: ParagraphArtifact;
  readonly x: number;
  readonly y: number;
  readonly bounds: LayoutRect;
  /** Final block-content clip derived during layout, if overflow is clipped. */
  readonly contentClip?: LayoutRect;
  /** Executor-injected browser resource state; never resolved at compile time. */
  readonly imageFallbackKey?: string;
}

export interface ParagraphRasterDisplayList {
  readonly kind: "paragraph-raster-display-list";
  readonly scale: number;
  readonly sourceRect?: LayoutRect;
  readonly sourceToTargetMatrix?: GraphicsAffineTransform;
  readonly targetClip?: LayoutRect;
  readonly damage?: readonly LayoutRect[];
  readonly commands: readonly ParagraphRasterDisplayCommand[];
}

/**
 * Compile final placement geometry into an immutable, backend-neutral text
 * display list. Commands retain the exact ParagraphArtifact resource owned by
 * the accepted formal/draft lease and never materialize glyph arrays.
 */
export function compileParagraphRasterDisplayList(
  options: ParagraphRasterDisplayListOptions,
): ParagraphRasterDisplayList {
  const scale = options.dpr * options.zoom;
  const { sourceRect, targetClip, sourceToTargetMatrix } = options;
  const damage =
    options.damage === undefined
      ? undefined
      : normalizeDamageBands(options.damage, sourceRect, options.layout.width);
  const overlays = options.atomTextOverlays ?? Object.freeze([]);
  const replacedAtomKeys = new Set(overlays.map((overlay) => overlay.atomKey));
  const contentClipsByAtomKey = new Map<string, LayoutRect | undefined>();
  const commands = collectPaintCommands(
    blocksForParagraphPaint(options.layout, sourceRect, damage),
    sourceRect,
    replacedAtomKeys,
    contentClipsByAtomKey,
  );
  for (const overlay of overlays) {
    const command = createPaintCommand(
      overlay.paragraph,
      overlay.x,
      overlay.y,
      `Canvas atom replacement ${overlay.atomKey}`,
      overlay.resource,
      overlay.bounds,
      undefined,
      contentClipsByAtomKey.has(overlay.atomKey)
        ? contentClipsByAtomKey.get(overlay.atomKey)
        : findAtomContentClip(options.layout.blocks, overlay.atomKey),
    );
    if (
      sourceRect === undefined ||
      paragraphRasterRectsIntersect(
        sourceRect,
        paragraphRasterDisplayCommandBounds(command),
      )
    ) {
      commands.push(command);
    }
  }
  return Object.freeze({
    kind: "paragraph-raster-display-list" as const,
    scale,
    ...(sourceRect === undefined ? {} : { sourceRect }),
    ...(sourceToTargetMatrix === undefined ? {} : { sourceToTargetMatrix }),
    ...(targetClip === undefined ? {} : { targetClip }),
    ...(damage === undefined ? {} : { damage }),
    commands: Object.freeze(commands),
  });
}

function normalizeDamageBands(
  damage: readonly LayoutRect[],
  sourceRect: LayoutRect | undefined,
  layoutWidth: number,
): readonly LayoutRect[] {
  const width = sourceRect?.width ?? layoutWidth;
  const minimumY = sourceRect?.y ?? Number.NEGATIVE_INFINITY;
  const maximumY =
    sourceRect === undefined
      ? Number.POSITIVE_INFINITY
      : sourceRect.y + sourceRect.height;
  const x = sourceRect?.x ?? 0;
  const candidates = damage
    .filter((rect) => rect.width > 0 && rect.height > 0)
    .map((rect) => {
      const top = Math.max(minimumY, rect.y - 1);
      const bottom = Math.min(maximumY, rect.y + rect.height + 1);
      return Object.freeze({
        x,
        y: top,
        width,
        height: Math.max(0, bottom - top),
      });
    })
    .filter((rect) => rect.width > 0 && rect.height > 0)
    .sort((left, right) => left.y - right.y);
  const merged: LayoutRect[] = [];
  for (const candidate of candidates) {
    const previous = merged[merged.length - 1];
    if (previous !== undefined && candidate.y <= previous.y + previous.height) {
      const bottom = Math.max(
        previous.y + previous.height,
        candidate.y + candidate.height,
      );
      merged[merged.length - 1] = Object.freeze({
        ...previous,
        height: bottom - previous.y,
      });
    } else {
      merged.push(candidate);
    }
  }
  return Object.freeze(merged);
}

function collectPaintCommands(
  blocks: readonly BlockLayout[],
  sourceRect: LayoutRect | undefined,
  replacedAtomKeys: ReadonlySet<string>,
  contentClipsByAtomKey: Map<string, LayoutRect | undefined>,
): ParagraphRasterDisplayCommand[] {
  const commands: ParagraphRasterDisplayCommand[] = [];
  for (const block of blocks) {
    collectBlockPaintCommands(
      block,
      sourceRect,
      replacedAtomKeys,
      commands,
      undefined,
      contentClipsByAtomKey,
    );
  }
  return commands;
}

/**
 * Select top-level owners through the same bounded paint interval index as the
 * Canvas primitive passes. Damage is already normalized and clipped to the
 * placement source slice, so it is the narrowest authoritative query when
 * present. Source/target clips remain executor-owned and unchanged.
 */
function blocksForParagraphPaint(
  layout: DocumentLayout | FlowLayoutArtifact,
  sourceRect: LayoutRect | undefined,
  damage: readonly LayoutRect[] | undefined,
): readonly BlockLayout[] {
  const queryRects =
    damage ??
    (sourceRect === undefined ? undefined : Object.freeze([sourceRect]));
  if (queryRects === undefined) {
    return layout.blocks;
  }
  if (queryRects.length === 0) {
    return Object.freeze([]);
  }
  const selected = new Map<number, BlockLayout>();
  for (const queryRect of queryRects) {
    for (const block of canvasBlocksIntersectingPaintRect(layout, queryRect)) {
      const blockIndex = layout.blockIndex.indexByKey.get(block.key);
      if (blockIndex === undefined) {
        throw new Error(
          `Canvas paragraph paint index returned unknown block ${block.key}`,
        );
      }
      selected.set(blockIndex, block);
    }
  }
  return Object.freeze(
    [...selected.entries()]
      .sort(([left], [right]) => left - right)
      .map(([, block]) => block),
  );
}

function collectBlockPaintCommands(
  block: BlockLayout,
  sourceRect: LayoutRect | undefined,
  replacedAtomKeys: ReadonlySet<string>,
  commands: ParagraphRasterDisplayCommand[],
  ancestorClip: LayoutRect | undefined,
  contentClipsByAtomKey: Map<string, LayoutRect | undefined>,
): void {
  const contentClip = intersectOptionalClips(
    ancestorClip,
    intersectOptionalClips(
      block.box.contentClip,
      block.box.fragmentPaint?.clipRect,
    ),
  );
  if (
    block.paragraph !== undefined ||
    block.paragraphOrigin !== undefined ||
    block.paragraphResource !== undefined
  ) {
    if (
      block.paragraph === undefined ||
      block.paragraphOrigin === undefined ||
      block.paragraphResource === undefined
    ) {
      throw new Error(
        `Canvas block ${block.key} must provide paragraph, paragraphOrigin and paragraphResource together`,
      );
    }
    if (block.paragraph.bands !== undefined) {
      for (const band of block.paragraph.bands) {
        const bandX = block.paragraphOrigin.x + band.x;
        const bandY =
          block.paragraphOrigin.y + band.y + band.paragraph.nativeOriginY;
        const command = createPaintCommand(
          band.paragraph,
          bandX,
          bandY,
          `Canvas block ${block.key} band`,
          band.paragraphResource.artifact,
          undefined,
          undefined,
          contentClip,
        );
        if (
          sourceRect === undefined ||
          paragraphRasterRectsIntersect(
            sourceRect,
            paragraphRasterDisplayCommandBounds(command),
          )
        ) {
          commands.push(command);
        }
        collectInlineFormattingPaintCommands(
          band.paragraph,
          bandX,
          bandY,
          sourceRect,
          commands,
          contentClip,
        );
      }
    } else {
      const command = createPaintCommand(
        block.paragraph,
        block.paragraphOrigin.x,
        block.paragraphOrigin.y,
        `Canvas block ${block.key}`,
        block.paragraphResource.artifact,
        undefined,
        undefined,
        contentClip,
      );
      if (
        sourceRect === undefined ||
        paragraphRasterRectsIntersect(
          sourceRect,
          paragraphRasterDisplayCommandBounds(command),
        )
      ) {
        commands.push(command);
      }
    }
  }

  if (
    block.paragraph !== undefined &&
    block.paragraphOrigin !== undefined &&
    block.paragraph.bands === undefined
  ) {
    collectInlineFormattingPaintCommands(
      block.paragraph,
      block.paragraphOrigin.x,
      block.paragraphOrigin.y,
      sourceRect,
      commands,
      contentClip,
    );
  }

  if (block.marker !== undefined && block.marker.visual === undefined) {
    const command = createPaintCommand(
      block.marker.paragraph,
      block.marker.paragraphOrigin.x,
      block.marker.paragraphOrigin.y,
      `Canvas block marker ${block.key}`,
      block.marker.paragraphResource.artifact,
      undefined,
      undefined,
      contentClip,
    );
    if (
      sourceRect === undefined ||
      paragraphRasterRectsIntersect(
        sourceRect,
        paragraphRasterDisplayCommandBounds(command),
      )
    ) {
      commands.push(command);
    }
  }

  for (const atom of block.atomRuns ?? []) {
    if (atom.domOverlay !== undefined) {
      continue;
    }
    contentClipsByAtomKey.set(atom.key, contentClip);
    for (const part of atom.visualLayout.parts) {
      if (part.kind === "text") {
        if (!replacedAtomKeys.has(atom.key)) {
          pushAtomParagraph(
            atom.visualOrigin,
            part,
            `Canvas atom text ${atom.key}`,
            sourceRect,
            commands,
            contentClip,
          );
        }
      } else if (part.kind === "image") {
        pushAtomImageFallback(
          atom.visualOrigin,
          part,
          `Canvas atom image fallback ${atom.key}`,
          sourceRect,
          commands,
          contentClip,
        );
      } else if (part.kind === "grid") {
        for (const cell of part.cells) {
          pushAtomParagraph(
            atom.visualOrigin,
            cell,
            `Canvas atom grid cell ${atom.key}`,
            sourceRect,
            commands,
            contentClip,
          );
        }
      }
    }
  }

  for (const cell of block.grid?.cells ?? []) {
    if (
      sourceRect !== undefined &&
      !cell.blocks.some((nested) =>
        paragraphRasterRectsIntersect(
          sourceRect,
          paragraphRasterPaintBoundsForBlock(nested),
        ),
      )
    ) {
      continue;
    }
    for (const nested of cell.blocks) {
      collectBlockPaintCommands(
        nested,
        sourceRect,
        replacedAtomKeys,
        commands,
        contentClip,
        contentClipsByAtomKey,
      );
    }
  }
}

/**
 * Replacement overlays normally inherit their clip while their indexed owner
 * is collected. If replacement paint alone reaches a neighboring slice, find
 * only the owning atom's clip without compiling paragraphs from other blocks.
 */
function findAtomContentClip(
  blocks: readonly BlockLayout[],
  atomKey: string,
  ancestorClip?: LayoutRect,
): LayoutRect | undefined {
  for (const block of blocks) {
    const contentClip = intersectOptionalClips(
      ancestorClip,
      intersectOptionalClips(
        block.box.contentClip,
        block.box.fragmentPaint?.clipRect,
      ),
    );
    if ((block.atomRuns ?? []).some((atom) => atom.key === atomKey)) {
      return contentClip;
    }
    for (const cell of block.grid?.cells ?? []) {
      const nested = findAtomContentClip(cell.blocks, atomKey, contentClip);
      if (nested !== undefined) {
        return nested;
      }
    }
  }
  return undefined;
}

function pushAtomParagraph(
  visualOrigin: Readonly<{ readonly x: number; readonly y: number }>,
  layout: AtomVisualTextIntrinsicLayout | AtomVisualGridCellIntrinsicLayout,
  label: string,
  sourceRect: LayoutRect | undefined,
  commands: ParagraphRasterDisplayCommand[],
  contentClip: LayoutRect | undefined,
): void {
  const command = createPaintCommand(
    layout.paragraph,
    visualOrigin.x + layout.paragraphOrigin.x,
    visualOrigin.y + layout.paragraphOrigin.y,
    label,
    layout.paragraphResource.artifact,
    translateRect(layout.rect, visualOrigin.x, visualOrigin.y),
    undefined,
    contentClip,
  );
  if (
    sourceRect === undefined ||
    paragraphRasterRectsIntersect(
      sourceRect,
      paragraphRasterDisplayCommandBounds(command),
    )
  ) {
    commands.push(command);
  }
}

function pushAtomImageFallback(
  visualOrigin: Readonly<{ readonly x: number; readonly y: number }>,
  layout: AtomVisualImageIntrinsicLayout,
  label: string,
  sourceRect: LayoutRect | undefined,
  commands: ParagraphRasterDisplayCommand[],
  contentClip: LayoutRect | undefined,
): void {
  const command = createPaintCommand(
    layout.fallback.paragraph,
    visualOrigin.x + layout.fallback.paragraphOrigin.x,
    visualOrigin.y + layout.fallback.paragraphOrigin.y,
    label,
    layout.fallback.paragraphResource.artifact,
    translateRect(layout.rect, visualOrigin.x, visualOrigin.y),
    layout.fallbackKey,
    contentClip,
  );
  if (
    sourceRect === undefined ||
    paragraphRasterRectsIntersect(
      sourceRect,
      paragraphRasterDisplayCommandBounds(command),
    )
  ) {
    commands.push(command);
  }
}

function createPaintCommand(
  paragraph: ParagraphIntrinsicLayout,
  x: number,
  y: number,
  label: string,
  resource: ParagraphArtifact,
  bounds?: LayoutRect,
  imageFallbackKey?: string,
  contentClip?: LayoutRect,
): ParagraphRasterDisplayCommand {
  if (resource.disposed) {
    throw new Error(`${label} paragraph resource is disposed`);
  }
  return Object.freeze({
    kind: "paragraph" as const,
    resource,
    x,
    y,
    ...(imageFallbackKey === undefined ? {} : { imageFallbackKey }),
    ...(contentClip === undefined ? {} : { contentClip }),
    bounds: unionRects(
      bounds ??
        Object.freeze({
          x,
          y,
          width: paragraph.width,
          height: paragraph.height,
        }),
      translateRect(
        paragraph.paintBounds ??
          Object.freeze({
            x: 0,
            y: 0,
            width: paragraph.width,
            height: paragraph.height,
          }),
        x,
        y,
      ),
    ),
  });
}

export function paragraphRasterDisplayCommandBounds(
  command: ParagraphRasterDisplayCommand,
): LayoutRect {
  return command.bounds;
}

export function paragraphRasterRectsIntersect(
  left: LayoutRect,
  right: LayoutRect,
): boolean {
  return (
    left.x < right.x + right.width &&
    left.x + left.width > right.x &&
    left.y < right.y + right.height &&
    left.y + left.height > right.y
  );
}

function intersectOptionalClips(
  ancestor: LayoutRect | undefined,
  own: LayoutRect | undefined,
): LayoutRect | undefined {
  if (ancestor === undefined) {
    return own;
  }
  if (own === undefined) {
    return ancestor;
  }
  const x = Math.max(ancestor.x, own.x);
  const y = Math.max(ancestor.y, own.y);
  const right = Math.min(ancestor.x + ancestor.width, own.x + own.width);
  const bottom = Math.min(ancestor.y + ancestor.height, own.y + own.height);
  return Object.freeze({
    x,
    y,
    width: Math.max(0, right - x),
    height: Math.max(0, bottom - y),
  });
}

function collectInlineFormattingPaintCommands(
  paragraph: ParagraphIntrinsicLayout,
  x: number,
  y: number,
  sourceRect: LayoutRect | undefined,
  commands: ParagraphRasterDisplayCommand[],
  contentClip: LayoutRect | undefined,
): void {
  for (const context of paragraph.inlineContexts ?? []) {
    const px = x + context.paragraphOrigin.x,
      py = y + context.paragraphOrigin.y;
    const command = createPaintCommand(
      context.paragraph,
      px,
      py,
      `Canvas inline context ${context.key}`,
      context.paragraphResource.artifact,
      undefined,
      undefined,
      contentClip,
    );
    if (
      sourceRect === undefined ||
      paragraphRasterRectsIntersect(
        sourceRect,
        paragraphRasterDisplayCommandBounds(command),
      )
    )
      commands.push(command);
    collectInlineFormattingPaintCommands(
      context.paragraph,
      px,
      py,
      sourceRect,
      commands,
      contentClip,
    );
  }
}
