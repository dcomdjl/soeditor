import type { TargetPaintDamage } from "./target-paint-invalidation.js";
import {
  compileCanvasPrimitiveDisplayList,
  compileCanvasTargetBackground,
  compileCanvasTargetDisplayList,
  compileParagraphRasterDisplayList,
  blockForKey,
  editableBlocksInBlocks,
  canvasScenePlacementAddressKey,
} from "@soeditor/render-kernel";
import type {
  LayoutRect,
  CanvasVisualFragmentPlacement,
  CanvasPaintInteractionState,
  CanvasTransientRangeOverlaySnapshot,
  CanvasSelectionSegment,
  CanvasTargetDisplayOrigin,
  CanvasBlockGridResizePayload,
  CanvasSceneModel,
  CanvasScenePlacementAddress,
  CanvasScenePlacement,
  CanvasSceneSourceOccurrence,
} from "@soeditor/render-kernel";
import type { ParagraphRasterHost } from "../graphics/paragraph-raster-host.js";
import type { CanvasImageResolver } from "../image-cache.js";
import {
  executeCanvasTargetDisplayList,
  type ExecuteCanvasTargetDisplayListOptions,
} from "../paint/display-list.js";
import { assertCanvasBackingDimensionsBudget } from "./raster-plan.js";
import type { CanvasPresentationFrame } from "./presentation-frame.js";
import {
  presentationRectsEqual,
  presentationRectsOverlap,
} from "./presentation-geometry.js";
import type { MountedCanvasRaster } from "./target-host.js";

interface PaintTargetsOptions {
  readonly omitTargetDecorations?: boolean;
  readonly requireImages?: boolean;
  readonly suppressSelection?: boolean;
  readonly paragraphRasterHost: ParagraphRasterHost;
  readonly zoom: number;
  readonly dpr: number;
  readonly color: string;
  readonly background: string;
  readonly imageResolver: CanvasImageResolver;
  readonly interactionState: CanvasPaintInteractionState;
  readonly gridResizePreview: CanvasBlockGridResizePayload | null;
  /**
   * Visual-instance authority for the current caret, carried into paint so
   * paint-side consumers can address the same placement the caret occupies.
   * Not consumed by the current display-list passes.
   */
  readonly selectionAddress: CanvasPresentationFrame["selectionAddress"];
  readonly transientRangeOverlays: readonly CanvasTransientRangeOverlaySnapshot[];
  readonly fullPaintRasterIds: ReadonlySet<string>;
  readonly damageByTargetId?: ReadonlyMap<string, TargetPaintDamage>;
  readonly isPresentationAuthorityCurrent: () => boolean;
}

export function paintTargets(
  targets: readonly MountedCanvasRaster[],
  presentation: CanvasPresentationFrame,
  options: PaintTargetsOptions,
): boolean {
  const selectionPaintKeys =
    options.suppressSelection ||
    (presentation.selectionSegments.length === 0 &&
      presentation.gridSelection === null)
      ? null
      : selectionPaintPlacementAddressKeys(
          scenePlacementsForSelectionPaint(presentation.presented),
          options.selectionAddress,
        );
  for (const mounted of targets) {
    if (
      !paintTarget(mounted, presentation, {
        ...options,
        forceFullPaint: options.fullPaintRasterIds.has(mounted.tile.id),
        selectionPaintKeys,
      })
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Every placement of the scene in stable plan order, across all targets and
 * flows. Source coordinates are only comparable inside one flow, so the
 * selection-paint clustering below groups them by `address.flowId` first.
 */
export function scenePlacementsForSelectionPaint(
  scene: CanvasSceneModel,
): readonly {
  readonly address: CanvasScenePlacementAddress;
  readonly placement: CanvasVisualFragmentPlacement;
}[] {
  const result: {
    readonly address: CanvasScenePlacementAddress;
    readonly placement: CanvasVisualFragmentPlacement;
  }[] = [];
  for (const placements of scene.placementsByFlowId.values()) {
    result.push(...placements);
  }
  return Object.freeze(result);
}

/**
 * Decide which scene placements may paint selection and grid selection.
 *
 * Source coordinates are only comparable inside one flow, so placements are
 * grouped by `address.flowId` first. Inside each group, placements with
 * positive-area `sourceRect` overlap form one transitive cluster; merely
 * touching edges do not overlap. Every cluster keeps exactly one painting
 * placement: the one matching the interactive authority address when
 * present, otherwise the first in plan order (deterministic). Placements
 * that overlap nothing always paint.
 *
 * Clustering spans targets: a repeat-leading replica placement on a later
 * page duplicates the canonical slice of the same flow and must not paint
 * the same selection twice. The result is keyed by the collision-safe
 * placement address key so per-target compilation can look itself up.
 */
export function selectionPaintPlacementAddressKeys(
  placements: readonly {
    readonly address: CanvasScenePlacementAddress;
    readonly placement: CanvasVisualFragmentPlacement;
  }[],
  address: {
    readonly targetId: string;
    readonly placementId: string;
  } | null,
): ReadonlySet<string> {
  const groups = new Map<string, PlacementAddressEntry[]>();
  for (const item of placements) {
    const group = groups.get(item.address.flowId) ?? [];
    group.push({ item });
    groups.set(item.address.flowId, group);
  }
  const allowed = new Set<string>();
  for (const group of groups.values()) {
    for (const cluster of clusterPlacementsBySourceOverlap(group)) {
      allowed.add(
        canvasScenePlacementAddressKey(
          resolveClusterPaintPlacement(cluster, address).item.address,
        ),
      );
    }
  }
  return allowed;
}

/**
 * Canonical content and replicas share logical ranges, while parallel cells do
 * not share a source window. Select each source unit's preferred occurrence
 * without suppressing unrelated body content on the same physical page.
 */
export function selectionSegmentsForScenePlacement(
  scene: CanvasSceneModel,
  placement: CanvasScenePlacement,
  segments: readonly CanvasSelectionSegment[],
  address: { readonly targetId: string; readonly placementId: string } | null,
): readonly CanvasSelectionSegment[] {
  if (placement.placement.fragment === undefined) return segments;
  return Object.freeze(
    segments.flatMap((segment) => {
      const instances = (
        scene.sourceOccurrencesByBlockKey.get(segment.blockKey) ?? []
      ).filter(
        (occurrence) =>
          occurrence.placement.address.flowId === placement.address.flowId,
      );
      return instances
        .filter((occurrence) => {
          if (occurrence.placement !== placement) return false;
          return ownsPreferredSourceOccurrence(occurrence, instances, address);
        })
        .flatMap((occurrence) => {
          const start = Math.max(segment.start, occurrence.startOffset);
          const end = Math.min(segment.end, occurrence.endOffset);
          const includesBlockBreak =
            segment.includesBlockBreak === true &&
            occurrence.endOffset === occurrence.sourceBlock.text.length;
          if (end < start || (end === start && !includesBlockBreak)) return [];
          return [
            Object.freeze({
              blockKey: segment.blockKey,
              start,
              end,
              ...(includesBlockBreak ? { includesBlockBreak: true } : {}),
            }),
          ];
        });
    }),
  );
}

function ownsPreferredSourceOccurrence(
  occurrence: CanvasSceneSourceOccurrence,
  instances: readonly CanvasSceneSourceOccurrence[],
  address: { readonly targetId: string; readonly placementId: string } | null,
): boolean {
  const sameSource = instances.filter(
    (candidate) =>
      candidate.sourceBlock === occurrence.sourceBlock &&
      candidate.sourceLineIndex === occurrence.sourceLineIndex,
  );
  const preferred =
    address === null
      ? undefined
      : sameSource.find(
          (candidate) =>
            candidate.placement.address.targetId === address.targetId &&
            candidate.placement.address.placementId === address.placementId,
        );
  return (
    (preferred ??
      sameSource.find((candidate) => candidate.role === "canonical")) ===
    occurrence
  );
}

export function gridSelectionCellKeysForScenePlacement(
  scene: CanvasSceneModel,
  placement: CanvasScenePlacement,
  gridKey: string,
  sourceCellKeys: readonly string[],
  address: { readonly targetId: string; readonly placementId: string } | null,
): ReadonlySet<string> {
  if (placement.placement.fragment === undefined)
    return new Set(sourceCellKeys);
  const grid = blockForKey(placement.layout, gridKey)?.grid;
  if (grid === undefined) return new Set();
  const selected = new Set(sourceCellKeys);
  return new Set(
    grid.cells
      .filter((cell) => {
        if (!selected.has(cell.source.key)) return false;
        const leaves = editableBlocksInBlocks(cell.blocks);
        if (leaves.length === 0) return cell.fragmentBoundary !== undefined;
        return leaves.some((block) => {
          const instances =
            scene.sourceOccurrencesByBlockKey.get(block.key) ?? [];
          return instances.some(
            (occurrence) =>
              occurrence.placement === placement &&
              ownsPreferredSourceOccurrence(occurrence, instances, address),
          );
        });
      })
      .map((cell) => cell.source.key),
  );
}

interface PlacementAddressEntry {
  readonly item: {
    readonly address: CanvasScenePlacementAddress;
    readonly placement: CanvasVisualFragmentPlacement;
  };
}

/**
 * Transitive clustering over positive-area source overlap inside one flow
 * group. Plan order is preserved inside every cluster.
 */
function clusterPlacementsBySourceOverlap(
  group: readonly PlacementAddressEntry[],
): readonly (readonly PlacementAddressEntry[])[] {
  const parent = group.map((_, index) => index);
  const find = (index: number): number => {
    let root = index;
    while (parent[root] !== root) {
      root = parent[root]!;
    }
    let current = index;
    while (parent[current] !== root) {
      const next = parent[current]!;
      parent[current] = root;
      current = next;
    }
    return root;
  };
  const union = (left: number, right: number): void => {
    const leftRoot = find(left);
    const rightRoot = find(right);
    if (leftRoot !== rightRoot) {
      parent[rightRoot] = leftRoot;
    }
  };
  for (let left = 0; left < group.length; left += 1) {
    for (let right = left + 1; right < group.length; right += 1) {
      if (
        group[left]!.item.placement.fragment === undefined &&
        group[right]!.item.placement.fragment === undefined &&
        sourceRectsOverlap(
          group[left]!.item.placement.sourceRect,
          group[right]!.item.placement.sourceRect,
        )
      ) {
        union(left, right);
      }
    }
  }
  const clusters = new Map<number, PlacementAddressEntry[]>();
  for (let index = 0; index < group.length; index += 1) {
    const root = find(index);
    const cluster = clusters.get(root) ?? [];
    cluster.push(group[index]!);
    clusters.set(root, cluster);
  }
  return [...clusters.values()];
}

/**
 * The single placement of a cluster that owns selection paint: the exact
 * authority match when present, otherwise the first in plan order.
 */
function resolveClusterPaintPlacement(
  cluster: readonly PlacementAddressEntry[],
  address: {
    readonly targetId: string;
    readonly placementId: string;
  } | null,
): PlacementAddressEntry {
  if (address !== null) {
    for (const entry of cluster) {
      if (
        entry.item.address.targetId === address.targetId &&
        entry.item.address.placementId === address.placementId
      ) {
        return entry;
      }
    }
  }
  return cluster[0]!;
}

/** Positive-area intersection; merely touching edges do not overlap. */
function sourceRectsOverlap(left: LayoutRect, right: LayoutRect): boolean {
  return (
    Math.min(left.x + left.width, right.x + right.width) -
      Math.max(left.x, right.x) >
      0 &&
    Math.min(left.y + left.height, right.y + right.height) -
      Math.max(left.y, right.y) >
      0
  );
}

function paintTarget(
  mounted: MountedCanvasRaster,
  presentation: CanvasPresentationFrame,
  options: Omit<PaintTargetsOptions, "fullPaintRasterIds"> & {
    readonly forceFullPaint: boolean;
    readonly forcedImageFallbackKeys?: ReadonlySet<string>;
    readonly selectionPaintKeys: ReadonlySet<string> | null;
  },
): boolean {
  const displayList = compileTargetDisplayList(mounted, presentation, options);
  if (!displayList) return true;
  const failedImageFallbackKeys = new Set<string>();
  const execution: ExecuteCanvasTargetDisplayListOptions = {
    context: mounted.context,
    canvas: mounted.canvas,
    paragraphRasterHost: options.paragraphRasterHost,
    backingWidth: mounted.tile.backingWidth,
    backingHeight: mounted.tile.backingHeight,
    imageResolver: options.imageResolver,
    onImagePaintFailure(fallbackKey) {
      if (options.requireImages)
        throw new Error("Canvas capture image paint failed");
      failedImageFallbackKeys.add(fallbackKey);
    },
    ...(options.forcedImageFallbackKeys === undefined
      ? {}
      : { forcedImageFallbackKeys: options.forcedImageFallbackKeys }),
    isOriginCurrent: (origin) =>
      options.isPresentationAuthorityCurrent() &&
      targetDisplayOriginMatchesMounted(origin, mounted),
  };
  const completed = executeCanvasTargetDisplayList(displayList, execution);
  if (!completed) {
    return false;
  }
  if (
    options.forcedImageFallbackKeys === undefined &&
    failedImageFallbackKeys.size > 0
  ) {
    return paintTarget(mounted, presentation, {
      ...options,
      forceFullPaint: true,
      forcedImageFallbackKeys: failedImageFallbackKeys,
    });
  }
  return true;
}

/** Shared compiler for viewport rasters, screenshots and vector pages. */
export function compileTargetDisplayList(
  mounted: Pick<MountedCanvasRaster, "target" | "tile">,
  presentation: CanvasPresentationFrame,
  options: Pick<
    PaintTargetsOptions,
    | "dpr"
    | "zoom"
    | "color"
    | "background"
    | "omitTargetDecorations"
    | "interactionState"
    | "gridResizePreview"
    | "selectionAddress"
    | "transientRangeOverlays"
    | "damageByTargetId"
  > & {
    readonly forceFullPaint: boolean;
    readonly selectionPaintKeys: ReadonlySet<string> | null;
  },
) {
  const sceneTarget = presentation.presented.targetsById.get(mounted.target.id);
  if (sceneTarget === undefined) {
    throw new Error(
      `Canvas raster ${mounted.tile.id} references a target outside the presentation scene`,
    );
  }
  const target = sceneTarget.target;
  assertCanvasBackingDimensionsBudget(
    target.id,
    mounted.tile.backingWidth,
    mounted.tile.backingHeight,
  );
  const placements = sceneTarget.placements;
  const footprint = options.forceFullPaint
    ? undefined
    : options.damageByTargetId?.get(target.id);
  if (
    footprint &&
    !footprint.targetRects.some((rect) =>
      presentationRectsOverlap(rect, mounted.tile.targetLocalRect),
    )
  )
    return null;
  const damage = footprint?.sourceRects;
  const displayOrigin = Object.freeze({
    targetId: target.id,
    rasterId: mounted.tile.id,
    targetLocalRect: mounted.tile.targetLocalRect,
    backingWidth: mounted.tile.backingWidth,
    backingHeight: mounted.tile.backingHeight,
  }) satisfies CanvasTargetDisplayOrigin;
  const decorations = options.omitTargetDecorations
    ? undefined
    : target.appearance?.decorations?.map(({ rect, ...appearance }) => ({
        ...appearance,
        rect: {
          ...rect,
          x: rect.x - mounted.tile.targetLocalRect.x,
          y: rect.y - mounted.tile.targetLocalRect.y,
        },
      }));
  const decorationOptions = decorations === undefined ? {} : { decorations };
  // Stroke the full target in tile space. The backing clips the stroke;
  // its padded background dimensions must never become border geometry.
  const borderOptions =
    target.appearance?.border === undefined
      ? {}
      : {
          border: Object.freeze({
            ...target.appearance.border,
            rect: Object.freeze({
              x: -mounted.tile.targetLocalRect.x,
              y: -mounted.tile.targetLocalRect.y,
              width: target.rect.width,
              height: target.rect.height,
            }),
          }),
        };
  if (placements.length === 0) {
    return compileCanvasTargetDisplayList({
      origin: displayOrigin,
      targetBackground: Object.freeze({
        scale: options.dpr * options.zoom,
        width: mounted.tile.targetLocalRect.width + 1,
        height: mounted.tile.targetLocalRect.height + 1,
        background: target.appearance?.background ?? options.background,
        ...decorationOptions,
        ...borderOptions,
      }),
      placements: Object.freeze([]),
    });
  }
  let targetBackground:
    ReturnType<typeof compileCanvasTargetBackground> | undefined;
  const displayPlacements = placements.map((scenePlacement, index) => {
    const { placement } = scenePlacement;
    const selectionAllowed = options.selectionPaintKeys?.has(
      canvasScenePlacementAddressKey(scenePlacement.address),
    );
    const layout = scenePlacement.layout;
    const sourceToTargetMatrix =
      scenePlacement.transform.sourceToTargetMatrix === undefined
        ? undefined
        : Object.freeze({
            ...scenePlacement.transform.sourceToTargetMatrix,
            e:
              scenePlacement.transform.sourceToTargetMatrix.e -
              mounted.tile.targetLocalRect.x,
            f:
              scenePlacement.transform.sourceToTargetMatrix.f -
              mounted.tile.targetLocalRect.y,
          });
    const targetClip =
      placement.clip === undefined
        ? undefined
        : Object.freeze({
            x: scenePlacement.visibleRect.x - mounted.tile.targetLocalRect.x,
            y: scenePlacement.visibleRect.y - mounted.tile.targetLocalRect.y,
            width: scenePlacement.visibleRect.width,
            height: scenePlacement.visibleRect.height,
          });
    const sharedPaintOptions = {
      layout,
      cssWidth: mounted.tile.targetLocalRect.width * options.zoom,
      cssHeight: mounted.tile.targetLocalRect.height * options.zoom,
      dpr: options.dpr,
      zoom: options.zoom,
      backingSize: {
        width: mounted.tile.backingWidth,
        height: mounted.tile.backingHeight,
      },
      color: options.color,
      background: target.appearance?.background ?? options.background,
      interactionState: options.interactionState,
      gridResizePreview: options.gridResizePreview,
      transientRangeOverlays: options.transientRangeOverlays,
      caret: null,
      selection: selectionAllowed
        ? {
            segments: selectionSegmentsForScenePlacement(
              presentation.presented,
              scenePlacement,
              presentation.selectionSegments,
              options.selectionAddress,
            ),
          }
        : null,
      gridSelection:
        !selectionAllowed || presentation.gridSelection === null
          ? null
          : {
              gridKey: presentation.gridSelection.gridKey,
              cellKeys: gridSelectionCellKeysForScenePlacement(
                presentation.presented,
                scenePlacement,
                presentation.gridSelection.gridKey,
                presentation.gridSelection.cellKeys,
                options.selectionAddress,
              ),
            },
      showCaret: false,
      sourceRect: placement.sourceRect,
      ...(target.kind === "continuous" ? { includePaintOverflow: true } : {}),
      ...(sourceToTargetMatrix === undefined ? {} : { sourceToTargetMatrix }),
      ...(targetClip === undefined ? {} : { targetClip }),
      ...(damage === undefined ? {} : { damage }),
      preedit:
        presentation.draft === null
          ? null
          : {
              blockKey: presentation.draft.blockKey,
              start: presentation.draft.startOffset,
              end:
                presentation.draft.startOffset +
                presentation.draft.preedit.length,
            },
    } as const;

    const paragraph = compileParagraphRasterDisplayList({
      layout: scenePlacement.layout,
      dpr: options.dpr,
      zoom: options.zoom,
      sourceRect: placement.sourceRect,
      ...(sourceToTargetMatrix === undefined ? {} : { sourceToTargetMatrix }),
      ...(targetClip === undefined ? {} : { targetClip }),
      ...(damage === undefined ? {} : { damage }),
      atomTextOverlays:
        presentation.textOverlayFrame.byPlacementAddressKey.get(
          canvasScenePlacementAddressKey(scenePlacement.address),
        ) ?? Object.freeze([]),
    });
    const backgroundOptions = Object.freeze({
      ...sharedPaintOptions,
      pass: "background" as const,
      clear: index === 0,
      ...decorationOptions,
      ...borderOptions,
    });
    if (index === 0) {
      targetBackground = compileCanvasTargetBackground(backgroundOptions);
    }
    return Object.freeze({
      origin: Object.freeze({
        targetId: scenePlacement.address.targetId,
        placementId: scenePlacement.address.placementId,
        fragmentId: scenePlacement.address.fragmentId,
        flowId: scenePlacement.address.flowId,
      }),
      background: compileCanvasPrimitiveDisplayList(backgroundOptions),
      paragraph,
      foreground: compileCanvasPrimitiveDisplayList(
        Object.freeze({
          ...sharedPaintOptions,
          pass: "foreground" as const,
          clear: false,
        }),
      ),
      overlay: compileCanvasPrimitiveDisplayList(
        Object.freeze({
          ...sharedPaintOptions,
          pass: "overlay" as const,
          clear: false,
        }),
      ),
    });
  });
  if (targetBackground === undefined) {
    throw new Error("Canvas target display-list background was not compiled");
  }
  return compileCanvasTargetDisplayList({
    origin: displayOrigin,
    targetBackground,
    placements: Object.freeze(displayPlacements),
  });
}

function targetDisplayOriginMatchesMounted(
  origin: CanvasTargetDisplayOrigin,
  mounted: MountedCanvasRaster,
): boolean {
  return (
    origin.targetId === mounted.target.id &&
    origin.rasterId === mounted.tile.id &&
    origin.backingWidth === mounted.tile.backingWidth &&
    origin.backingHeight === mounted.tile.backingHeight &&
    presentationRectsEqual(origin.targetLocalRect, mounted.tile.targetLocalRect)
  );
}
