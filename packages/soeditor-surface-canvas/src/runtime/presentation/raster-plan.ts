import type {
  LayoutRect,
  CanvasPlacementPlan,
  CanvasVisualTarget,
} from "@soeditor/render-kernel";

/** Hard private grid bound. Live plans use smaller budgeted tiles. */
export const CANVAS_RASTER_TILE_DEVICE_DIMENSION = 4_095;
export const CANVAS_TARGET_MAX_BACKING_DIMENSION = 16_384;
export const CANVAS_TARGET_MAX_BACKING_PIXELS = 64 * 1024 * 1024;
/** Visible backings accumulate. One shared scratch reserves its canvas,
 * software buffer and composite transfer at the batch high-water mark. */
export const CANVAS_RASTER_ESTIMATED_BYTES_PER_PIXEL = 4;
const SCRATCH_BYTES_PER_PIXEL = 3 * CANVAS_RASTER_ESTIMATED_BYTES_PER_PIXEL;
export const CANVAS_RASTER_MAX_ACTIVE_ESTIMATED_BYTES = 256 * 1024 * 1024;
export const CANVAS_RASTER_PLAN_MAX_TILES = 16_384;

const TILE_ID_PREFIX = "__soeditor_internal_canvas_raster_tile__/";

export interface CanvasRasterTile {
  /** Private raster identity; never use it as semantic target identity. */
  readonly id: string;
  readonly targetId: string;
  /** Logical coordinates relative to the semantic target's top-left corner. */
  readonly targetLocalRect: LayoutRect;
  /** Exact backing dimensions chosen before logical-boundary roundoff. */
  readonly backingWidth: number;
  readonly backingHeight: number;
}

export interface CanvasRasterPlan {
  /**
   * Device pixels per CSS pixel used for every tile backing. Materialization
   * sizes and positions each Canvas element in whole device pixels from it.
   */
  readonly dpr: number;
  readonly tiles: readonly CanvasRasterTile[];
}

interface TargetRasterGrid {
  readonly target: CanvasVisualTarget;
  readonly backingWidth: number;
  readonly backingHeight: number;
  readonly columns: number;
  readonly rows: number;
  readonly tiled: boolean;
}

export function scratchRasterBytes(width: number, height: number): number {
  return width * height * SCRATCH_BYTES_PER_PIXEL;
}

/**
 * Bound every scroll position, not just the initial window. Each row can
 * intersect at most the viewport plus one partial tile at either edge.
 * Sweep intersecting rows in document space, including overlapping targets.
 */
function peakWindowBytes(
  plan: CanvasPlacementPlan,
  raster: CanvasRasterPlan,
  zoom: number,
  width: number,
  height: number,
  side: number,
): number {
  const scale = zoom * raster.dpr;
  const positions = new Map(plan.targets.map((t) => [t.id, t.rect]));
  const events: { y: number; bytes: number }[] = [];
  let scratchWidth = 0,
    scratchHeight = 0;
  for (const tile of raster.tiles) {
    scratchWidth = Math.max(scratchWidth, tile.backingWidth);
    scratchHeight = Math.max(scratchHeight, tile.backingHeight);
    if (tile.targetLocalRect.x !== 0) continue;
    const target = positions.get(tile.targetId)!;
    const top = target.y + tile.targetLocalRect.y;
    const widthBound = Math.min(
      Math.ceil(target.width * scale),
      Math.ceil(width * raster.dpr) + 2 * side + 1,
    );
    const bytes = estimateCanvasRasterBytes(widthBound, tile.backingHeight);
    events.push(
      { y: top - height / zoom, bytes },
      { y: top + tile.targetLocalRect.height, bytes: -bytes },
    );
  }
  events.sort((a, b) => a.y - b.y || b.bytes - a.bytes);
  let sum = 0,
    peak = 0;
  for (const event of events) {
    sum += event.bytes;
    peak = Math.max(sum, peak);
  }
  return peak + scratchRasterBytes(scratchWidth, scratchHeight);
}

export function createViewportRasterPlan(
  plan: CanvasPlacementPlan,
  geometry: {
    zoom: number;
    dpr: number;
    viewportWidth: number;
    viewportHeight: number;
  },
  budget: number,
  preferredTileBlockSize?: number,
): CanvasRasterPlan {
  const { zoom, viewportWidth, viewportHeight } = geometry;
  let dpr = geometry.dpr;
  // Limit each tile to 1/16 of the window. A full-size scratch takes three
  // more such slots. The row sweep checks the actual viewport separately.
  const maxTilePixels = budget / (16 * CANVAS_RASTER_ESTIMATED_BYTES_PER_PIXEL);
  let side = Math.max(1, Math.min(2048, Math.floor(Math.sqrt(maxTilePixels))));
  for (let step = 0; step < 12; step++) {
    const raster = createCanvasRasterPlan(
      plan,
      zoom,
      dpr,
      true,
      preferredTileBlockSize,
      side,
    );
    const required = peakWindowBytes(
      plan,
      raster,
      zoom,
      viewportWidth,
      viewportHeight,
      side,
    );
    if (required <= budget) return raster;
    // Prefer smaller tiles to sacrificing device resolution. A plan-wide
    // scale keeps the same raster lattice while scrolling between pages.
    // Halving each axis can multiply the grid by four. Keep the previous
    // grid when a long document cannot afford that many tile descriptors.
    if (side > 512 && raster.tiles.length <= CANVAS_RASTER_PLAN_MAX_TILES / 4) {
      side = Math.ceil(side / 2);
      continue;
    }
    dpr *= Math.min(0.9, Math.sqrt(budget / required));
  }
  throw new RangeError("Canvas viewport exceeds the raster window budget");
}

/** Live views use a bounded grid. Full-page output requests identity rasters. */
export function createCanvasRasterPlan(
  plan: CanvasPlacementPlan,
  zoom: number,
  dpr: number,
  tiled: boolean,
  preferredTileBlockSize?: number,
  tileSize = CANVAS_RASTER_TILE_DEVICE_DIMENSION,
): CanvasRasterPlan {
  const scale = canvasRasterScale(zoom, dpr);
  if (
    preferredTileBlockSize !== undefined &&
    (!Number.isFinite(preferredTileBlockSize) || preferredTileBlockSize <= 0)
  ) {
    throw new RangeError(
      "Preferred raster tile block size must be positive and finite",
    );
  }
  const blockTileSize =
    preferredTileBlockSize === undefined
      ? tileSize
      : Math.max(
          1,
          Math.min(tileSize, Math.floor(preferredTileBlockSize * scale)),
        );
  validatePlanExtent(plan);

  const grids: TargetRasterGrid[] = [];
  const targetIds = new Set<string>();
  let tileCount = 0;
  for (const target of plan.targets) {
    validateTarget(target, targetIds);
    const backing = backingSize(target.rect, scale);
    const columns = tiled
      ? rasterAxisTileCount(backing.width, target.id, tileSize)
      : 1;
    const rows = tiled
      ? rasterAxisTileCount(backing.height, target.id, blockTileSize)
      : 1;
    if (!tiled) {
      assertCanvasBackingStoreBudget(target.id, target.rect, zoom, dpr);
    }
    tileCount = checkedTileCount(tileCount, columns, rows, target.id);
    grids.push(
      Object.freeze({
        target,
        backingWidth: backing.width,
        backingHeight: backing.height,
        columns,
        rows,
        tiled,
      }),
    );
  }

  const tiles: CanvasRasterTile[] = [];
  for (const grid of grids) {
    if (!grid.tiled) {
      tiles.push(
        Object.freeze({
          id: grid.target.id,
          targetId: grid.target.id,
          targetLocalRect: Object.freeze({
            x: 0,
            y: 0,
            width: grid.target.rect.width,
            height: grid.target.rect.height,
          }),
          backingWidth: grid.backingWidth,
          backingHeight: grid.backingHeight,
        }),
      );
      continue;
    }
    for (let row = 0; row < grid.rows; row += 1) {
      const top = logicalBoundary(
        grid.target.rect.height,
        grid.backingHeight,
        row * blockTileSize,
        scale,
      );
      const bottom = logicalBoundary(
        grid.target.rect.height,
        grid.backingHeight,
        Math.min(grid.backingHeight, (row + 1) * blockTileSize),
        scale,
      );
      for (let column = 0; column < grid.columns; column += 1) {
        const left = logicalBoundary(
          grid.target.rect.width,
          grid.backingWidth,
          column * tileSize,
          scale,
        );
        const right = logicalBoundary(
          grid.target.rect.width,
          grid.backingWidth,
          Math.min(grid.backingWidth, (column + 1) * tileSize),
          scale,
        );
        tiles.push(
          Object.freeze({
            id: rasterTileId(grid.target.id, row, column),
            targetId: grid.target.id,
            targetLocalRect: Object.freeze({
              x: left,
              y: top,
              width: right - left,
              height: bottom - top,
            }),
            backingWidth: Math.min(
              tileSize,
              grid.backingWidth - column * tileSize,
            ),
            backingHeight: Math.min(
              blockTileSize,
              grid.backingHeight - row * blockTileSize,
            ),
          }),
        );
      }
    }
  }
  return Object.freeze({ dpr, tiles: Object.freeze(tiles) });
}

/**
 * Reject a requested Canvas backing before assigning canvas.width/height.
 */
export function assertCanvasBackingStoreBudget(
  targetId: string,
  rect: LayoutRect,
  zoom: number,
  dpr: number,
): void {
  validateTargetRect(rect, targetId);
  const backing = backingSize(rect, canvasRasterScale(zoom, dpr));
  assertCanvasBackingDimensionsBudget(targetId, backing.width, backing.height);
}

export function assertCanvasBackingDimensionsBudget(
  targetId: string,
  backingWidth: number,
  backingHeight: number,
): void {
  if (
    !Number.isSafeInteger(backingWidth) ||
    backingWidth <= 0 ||
    !Number.isSafeInteger(backingHeight) ||
    backingHeight <= 0
  ) {
    throw new RangeError(
      `Canvas paint target ${targetId} requires invalid backing dimensions`,
    );
  }
  assertBackingSizeWithinBudget(targetId, backingWidth, backingHeight);
}

export function estimateCanvasRasterBytes(
  backingWidth: number,
  backingHeight: number,
): number {
  if (
    !Number.isSafeInteger(backingWidth) ||
    backingWidth <= 0 ||
    !Number.isSafeInteger(backingHeight) ||
    backingHeight <= 0
  ) {
    throw new RangeError(
      "Canvas raster byte estimate requires positive safe-integer dimensions",
    );
  }
  const bytes =
    backingWidth * backingHeight * CANVAS_RASTER_ESTIMATED_BYTES_PER_PIXEL;
  if (!Number.isSafeInteger(bytes)) {
    throw new RangeError("Canvas raster byte estimate exceeds safe precision");
  }
  return bytes;
}

export function normalizeCanvasActiveRasterBudget(
  value: number | undefined,
): number {
  const budget = value ?? CANVAS_RASTER_MAX_ACTIVE_ESTIMATED_BYTES;
  if (!Number.isSafeInteger(budget) || budget <= 0) {
    throw new RangeError(
      "Canvas maxActiveRasterBytes must be a positive safe integer",
    );
  }
  return budget;
}

function canvasRasterScale(zoom: number, dpr: number): number {
  if (!Number.isFinite(zoom) || zoom <= 0) {
    throw new RangeError("Canvas raster zoom must be positive and finite");
  }
  if (!Number.isFinite(dpr) || dpr <= 0) {
    throw new RangeError("Canvas raster DPR must be positive and finite");
  }
  const scale = zoom * dpr;
  if (!Number.isFinite(scale) || scale <= 0) {
    throw new RangeError("Canvas raster scale must be positive and finite");
  }
  return scale;
}

function validatePlanExtent(plan: CanvasPlacementPlan): void {
  if (
    !Number.isFinite(plan.width) ||
    !Number.isFinite(plan.height) ||
    plan.width < 0 ||
    plan.height < 0
  ) {
    throw new RangeError(
      "Canvas raster plan extent must be finite and non-negative",
    );
  }
}

function validateTarget(
  target: CanvasVisualTarget,
  targetIds: Set<string>,
): void {
  if (target.id.length === 0 || targetIds.has(target.id)) {
    throw new Error(
      `Canvas raster target id is missing or duplicated: ${target.id}`,
    );
  }
  targetIds.add(target.id);
  validateTargetRect(target.rect, target.id);
}

function validateTargetRect(rect: LayoutRect, targetId: string): void {
  if (
    ![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) ||
    rect.x < 0 ||
    rect.y < 0 ||
    rect.width <= 0 ||
    rect.height <= 0
  ) {
    throw new RangeError(
      `Canvas paint target ${targetId} must have finite, non-negative coordinates and positive size`,
    );
  }
}

function backingSize(
  rect: LayoutRect,
  scale: number,
): { readonly width: number; readonly height: number } {
  const width = Math.max(1, Math.ceil(rect.width * scale));
  const height = Math.max(1, Math.ceil(rect.height * scale));
  if (!Number.isFinite(width) || !Number.isFinite(height)) {
    throw new RangeError("Canvas raster backing dimensions must be finite");
  }
  return Object.freeze({ width, height });
}

function assertBackingSizeWithinBudget(
  targetId: string,
  backingWidth: number,
  backingHeight: number,
): void {
  const estimatedBytes = estimateCanvasRasterBytes(backingWidth, backingHeight);
  if (
    backingWidth > CANVAS_TARGET_MAX_BACKING_DIMENSION ||
    backingHeight > CANVAS_TARGET_MAX_BACKING_DIMENSION ||
    backingWidth * backingHeight > CANVAS_TARGET_MAX_BACKING_PIXELS
  ) {
    throw new RangeError(
      `Canvas paint target ${targetId} requires a ${backingWidth}x${backingHeight} backing store (${estimatedBytes} estimated bytes), exceeding the raster budget`,
    );
  }
}

function rasterAxisTileCount(
  backingExtent: number,
  targetId: string,
  tileSize = CANVAS_RASTER_TILE_DEVICE_DIMENSION,
): number {
  const count = Math.ceil(backingExtent / tileSize);
  if (!Number.isSafeInteger(count) || count <= 0) {
    throw new RangeError(
      `Canvas paint target ${targetId} requires a pathological raster grid`,
    );
  }
  return count;
}

function checkedTileCount(
  current: number,
  columns: number,
  rows: number,
  targetId: string,
): number {
  const remaining = CANVAS_RASTER_PLAN_MAX_TILES - current;
  if (
    columns > remaining ||
    rows > remaining ||
    columns > Math.floor(remaining / rows)
  ) {
    throw new RangeError(
      `Canvas paint target ${targetId} would make the raster plan exceed ${CANVAS_RASTER_PLAN_MAX_TILES} tiles`,
    );
  }
  return current + columns * rows;
}

function logicalBoundary(
  logicalExtent: number,
  backingExtent: number,
  deviceBoundary: number,
  scale: number,
): number {
  if (deviceBoundary <= 0) {
    return 0;
  }
  if (deviceBoundary >= backingExtent) {
    return logicalExtent;
  }
  return deviceBoundary / scale;
}

function rasterTileId(targetId: string, row: number, column: number): string {
  return `${TILE_ID_PREFIX}${encodeURIComponent(targetId)}/${row}/${column}`;
}
