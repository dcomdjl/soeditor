import { describe, expect, it } from "vitest";

import type {
  LayoutRect,
  CanvasPlacementPlan,
  CanvasVisualTarget,
} from "@soeditor/render-kernel";
import {
  assertCanvasBackingDimensionsBudget,
  assertCanvasBackingStoreBudget,
  CANVAS_RASTER_ESTIMATED_BYTES_PER_PIXEL,
  CANVAS_RASTER_PLAN_MAX_TILES,
  CANVAS_RASTER_TILE_DEVICE_DIMENSION,
  createCanvasRasterPlan,
  scratchRasterBytes,
  createViewportRasterPlan,
  estimateCanvasRasterBytes,
  normalizeCanvasActiveRasterBudget,
  type CanvasRasterTile,
} from "./raster-plan.js";
function target(id: string, rect: LayoutRect): CanvasVisualTarget {
  return Object.freeze({
    id,
    rect: Object.freeze(rect),
    placements: Object.freeze([]),
  });
}

function plan(targets: readonly CanvasVisualTarget[]): CanvasPlacementPlan {
  return Object.freeze({
    width: Math.max(
      0,
      ...targets.map((value) => value.rect.x + value.rect.width),
    ),
    height: Math.max(
      0,
      ...targets.map((value) => value.rect.y + value.rect.height),
    ),
    targets: Object.freeze([...targets]),
  });
}

function expectExactCoverage(
  tiles: readonly CanvasRasterTile[],
  width: number,
  height: number,
): void {
  const area = tiles.reduce(
    (total, tile) =>
      total + tile.targetLocalRect.width * tile.targetLocalRect.height,
    0,
  );
  expect(area).toBeCloseTo(width * height, 6);
  expect(Math.min(...tiles.map((tile) => tile.targetLocalRect.x))).toBe(0);
  expect(Math.min(...tiles.map((tile) => tile.targetLocalRect.y))).toBe(0);
  expect(
    Math.max(
      ...tiles.map(
        (tile) => tile.targetLocalRect.x + tile.targetLocalRect.width,
      ),
    ),
  ).toBe(width);
  expect(
    Math.max(
      ...tiles.map(
        (tile) => tile.targetLocalRect.y + tile.targetLocalRect.height,
      ),
    ),
  ).toBe(height);
}

describe("Canvas raster plan", () => {
  it("bounds scrolling rasters by the viewport budget without changing semantic targets", () => {
    const semantic = plan([
      target("continuous", { x: 0, y: 0, width: 320, height: 6000 }),
    ]);
    const raster = createCanvasRasterPlan(semantic, 1, 2, true, 512);
    expect(new Set(raster.tiles.map((tile) => tile.targetId))).toEqual(
      new Set(["continuous"]),
    );
    expect(raster.tiles.every((tile) => tile.backingHeight <= 1024)).toBe(true);
    expectExactCoverage(raster.tiles, 320, 6000);
    expect(semantic.targets).toHaveLength(1);
    expect(() => createCanvasRasterPlan(semantic, 1, 1, true, 0)).toThrow(
      /positive and finite/,
    );
  });
  it("uses a conservative overridable active raster budget", () => {
    expect(normalizeCanvasActiveRasterBudget(undefined)).toBe(
      256 * 1024 * 1024,
    );
    expect(normalizeCanvasActiveRasterBudget(64 * 1024 * 1024)).toBe(
      64 * 1024 * 1024,
    );
    expect(() => normalizeCanvasActiveRasterBudget(0)).toThrow(
      /positive safe integer/,
    );
    expect(() => normalizeCanvasActiveRasterBudget(1.5)).toThrow(
      /positive safe integer/,
    );
  });

  it("accounts for visible, paragraph, WASM and transfer RGBA allocations", () => {
    expect(CANVAS_RASTER_ESTIMATED_BYTES_PER_PIXEL).toBe(4);
    expect(scratchRasterBytes(1280, 720)).toBe(1280 * 720 * 12);
    expect(estimateCanvasRasterBytes(1_280, 720)).toBe(
      1_280 * 720 * CANVAS_RASTER_ESTIMATED_BYTES_PER_PIXEL,
    );
    expect(() => estimateCanvasRasterBytes(1.5, 720)).toThrow(
      /safe-integer dimensions/i,
    );
  });

  it("limits the effective DPR across the whole plan without touching semantic geometry", () => {
    const semantic = plan([
      target("large", { x: 0, y: 0, width: 3000, height: 4100 }),
    ]);
    const geometry = {
      zoom: 2,
      dpr: 3,
      viewportWidth: 3000,
      viewportHeight: 2400,
    };
    const budget = 64 * 1024 * 1024;
    const raster = createViewportRasterPlan(semantic, geometry, budget);
    expect(raster.dpr).toBeLessThan(3);
    expect(raster.dpr).toBeGreaterThan(0);
    expect(geometry).toMatchObject({ zoom: 2, dpr: 3 });
    expectExactCoverage(raster.tiles, 3000, 4100);
    expect(raster.tiles.every((t) => t.targetId === "large")).toBe(true);
  });

  it("clamps DPR before a smaller tile grid could overflow on 100 landscape pages", () => {
    const semantic = plan(
      Array.from({ length: 100 }, (_, i) =>
        target("page-" + i, { x: 0, y: i * 1143, width: 1588, height: 1123 }),
      ),
    );
    const raster = createViewportRasterPlan(
      semantic,
      { zoom: 3, dpr: 3, viewportWidth: 3000, viewportHeight: 2200 },
      256 * 1024 * 1024,
    );
    expect(raster.dpr).toBeLessThan(3);
    expect(raster.tiles.length).toBeLessThanOrEqual(
      CANVAS_RASTER_PLAN_MAX_TILES,
    );
    expect(new Set(raster.tiles.map((tile) => tile.targetId)).size).toBe(100);
  });
  it("tiles continuous targets in semantic-plan and target-local row-major order", () => {
    const first = target("continuous:first", {
      x: 100,
      y: 200,
      width: 9_000,
      height: 8_500,
    });
    const second = target("continuous:second", {
      x: 0,
      y: 9_000,
      width: 5_000,
      height: 100,
    });
    const raster = createCanvasRasterPlan(plan([first, second]), 1, 1, true);

    expect(raster.tiles).toHaveLength(11);
    expect(
      raster.tiles.slice(0, 9).every((tile) => tile.targetId === first.id),
    ).toBe(true);
    expect(
      raster.tiles.slice(9).every((tile) => tile.targetId === second.id),
    ).toBe(true);
    expect(
      raster.tiles.slice(0, 4).map((tile) => tile.targetLocalRect),
    ).toEqual([
      { x: 0, y: 0, width: 4_095, height: 4_095 },
      { x: 4_095, y: 0, width: 4_095, height: 4_095 },
      { x: 8_190, y: 0, width: 810, height: 4_095 },
      { x: 0, y: 4_095, width: 4_095, height: 4_095 },
    ]);
    expectExactCoverage(raster.tiles.slice(0, 9), 9_000, 8_500);
    expectExactCoverage(raster.tiles.slice(9), 5_000, 100);
    expect(new Set(raster.tiles.map((tile) => tile.id)).size).toBe(
      raster.tiles.length,
    );
    expect(
      raster.tiles.every(
        (tile) => tile.id !== tile.targetId && tile.id.includes("raster_tile"),
      ),
    ).toBe(true);
    expect(Object.isFrozen(raster)).toBe(true);
    expect(Object.isFrozen(raster.tiles)).toBe(true);
    expect(Object.isFrozen(raster.tiles[0]?.targetLocalRect)).toBe(true);
  });

  it("keeps tile ids stable across target movement and grid growth", () => {
    const initial = createCanvasRasterPlan(
      plan([
        target("continuous / encoded", {
          x: 10,
          y: 20,
          width: 3_000,
          height: 2_500,
        }),
      ]),
      1,
      1,
      true,
    );
    const scaledAndMoved = createCanvasRasterPlan(
      plan([
        target("continuous / encoded", {
          x: 400,
          y: 600,
          width: 3_000,
          height: 2_500,
        }),
      ]),
      2,
      2,
      true,
    );

    expect(initial.tiles).toHaveLength(1);
    expect(scaledAndMoved.tiles).toHaveLength(9);
    expect(scaledAndMoved.tiles[0]?.id).toBe(initial.tiles[0]?.id);
    expect(scaledAndMoved.tiles[0]?.id).toContain(
      encodeURIComponent("continuous / encoded"),
    );
    for (const tile of scaledAndMoved.tiles) {
      expect(tile.backingWidth).toBeLessThanOrEqual(
        CANVAS_RASTER_TILE_DEVICE_DIMENSION,
      );
      expect(tile.backingHeight).toBeLessThanOrEqual(
        CANVAS_RASTER_TILE_DEVICE_DIMENSION,
      );
    }
    expectExactCoverage(scaledAndMoved.tiles, 3_000, 2_500);
  });

  it.each([
    { zoom: 0.25, dpr: 1 },
    { zoom: 1.25, dpr: 1.5 },
    { zoom: 4, dpr: 2 },
  ])(
    "keeps fractional raster boundaries seamless at zoom $zoom and DPR $dpr",
    ({ zoom, dpr }) => {
      const width = 10_000.25;
      const height = 9_000.75;
      const raster = createCanvasRasterPlan(
        plan([
          target("continuous:fractional", {
            x: 13.5,
            y: 27.25,
            width,
            height,
          }),
        ]),
        zoom,
        dpr,
        true,
      );
      const scale = zoom * dpr;

      expectExactCoverage(raster.tiles, width, height);
      expect(
        raster.tiles.every(
          (tile) =>
            tile.backingWidth <= CANVAS_RASTER_TILE_DEVICE_DIMENSION &&
            tile.backingHeight <= CANVAS_RASTER_TILE_DEVICE_DIMENSION,
        ),
      ).toBe(true);
      const rows = new Map<number, CanvasRasterTile[]>();
      for (const tile of raster.tiles) {
        const row = rows.get(tile.targetLocalRect.y);
        if (row === undefined) {
          rows.set(tile.targetLocalRect.y, [tile]);
        } else {
          row.push(tile);
        }
      }
      for (const row of rows.values()) {
        expect(row[0]?.targetLocalRect.x).toBe(0);
        expect(row.reduce((sum, tile) => sum + tile.backingWidth, 0)).toBe(
          Math.ceil(width * scale),
        );
        let deviceX = 0;
        row.forEach((tile, index) => {
          expect(tile.targetLocalRect.x * scale).toBeCloseTo(deviceX, 8);
          deviceX += tile.backingWidth;
          if (index < row.length - 1) {
            expect(
              (tile.targetLocalRect.x + tile.targetLocalRect.width) * scale,
            ).toBeCloseTo(deviceX, 8);
          }
        });
        row.slice(1).forEach((tile, index) => {
          const previous = row[index]!;
          expect(tile.targetLocalRect.x).toBe(
            previous.targetLocalRect.x + previous.targetLocalRect.width,
          );
        });
        const last = row.at(-1)!;
        expect(last.targetLocalRect.x + last.targetLocalRect.width).toBe(width);
      }
      const rowValues = [...rows.values()];
      let deviceY = 0;
      rowValues.forEach((row, index) => {
        expect(row[0]!.targetLocalRect.y * scale).toBeCloseTo(deviceY, 8);
        deviceY += row[0]!.backingHeight;
        if (index < rowValues.length - 1) {
          expect(
            (row[0]!.targetLocalRect.y + row[0]!.targetLocalRect.height) *
              scale,
          ).toBeCloseTo(deviceY, 8);
        }
      });
      rowValues.slice(1).forEach((row, index) => {
        const previous = rowValues[index]!;
        expect(row[0]?.targetLocalRect.y).toBe(
          previous[0]!.targetLocalRect.y + previous[0]!.targetLocalRect.height,
        );
      });
      const lastRow = rowValues.at(-1)!;
      expect(
        lastRow[0]!.targetLocalRect.y + lastRow[0]!.targetLocalRect.height,
      ).toBe(height);
      expect(
        rowValues.reduce((sum, row) => sum + row[0]!.backingHeight, 0),
      ).toBe(Math.ceil(height * scale));
    },
  );

  it("keeps provider targets as full target-local identity tiles", () => {
    const first = target("provider:page:1", {
      x: 80,
      y: 120,
      width: 320,
      height: 180,
    });
    const second = target("provider / page:2", {
      x: 100,
      y: 340,
      width: 200,
      height: 240,
    });
    const raster = createCanvasRasterPlan(plan([first, second]), 2, 2, false);

    expect(raster.tiles).toEqual([
      {
        id: first.id,
        targetId: first.id,
        targetLocalRect: { x: 0, y: 0, width: 320, height: 180 },
        backingWidth: 1_280,
        backingHeight: 720,
      },
      {
        id: second.id,
        targetId: second.id,
        targetLocalRect: { x: 0, y: 0, width: 200, height: 240 },
        backingWidth: 800,
        backingHeight: 960,
      },
    ]);
  });

  it("enforces the hard backing dimension and area budgets", () => {
    expect(() =>
      assertCanvasBackingDimensionsBudget(
        "exact-tile",
        CANVAS_RASTER_TILE_DEVICE_DIMENSION,
        CANVAS_RASTER_TILE_DEVICE_DIMENSION,
      ),
    ).not.toThrow();
    expect(() =>
      assertCanvasBackingDimensionsBudget("invalid-tile", 4_095.5, 100),
    ).toThrow(/invalid backing dimensions/);
    expect(() =>
      assertCanvasBackingStoreBudget(
        "at-dimension-limit",
        { x: 0, y: 0, width: 16_384, height: 1 },
        1,
        1,
      ),
    ).not.toThrow();
    expect(() =>
      assertCanvasBackingStoreBudget(
        "at-area-limit",
        { x: 0, y: 0, width: 8_192, height: 8_192 },
        1,
        1,
      ),
    ).not.toThrow();
    expect(() =>
      assertCanvasBackingStoreBudget(
        "dimension-overflow",
        { x: 0, y: 0, width: 4_096.01, height: 1 },
        2,
        2,
      ),
    ).toThrow(
      /16385x4 backing store .*estimated bytes.*, exceeding the raster budget/,
    );
    expect(() =>
      assertCanvasBackingStoreBudget(
        "area-overflow",
        { x: 0, y: 0, width: 8_192, height: 8_192.01 },
        1,
        1,
      ),
    ).toThrow(/raster budget/);
    expect(() =>
      assertCanvasBackingStoreBudget(
        "invalid-scale",
        { x: 0, y: 0, width: 10, height: 10 },
        0,
        1,
      ),
    ).toThrow(/zoom must be positive and finite/);
  });

  it("rejects an oversized provider identity tile before raster allocation", () => {
    const semanticPlan = plan([
      target("provider:oversized", {
        x: 0,
        y: 0,
        width: 100_000,
        height: 100,
      }),
    ]);

    expect(() => createCanvasRasterPlan(semanticPlan, 1, 1, false)).toThrow(
      /paint target provider:oversized.*raster budget/,
    );
  });

  it("rejects pathological continuous grids before materializing tile objects", () => {
    const semanticPlan = plan([
      target("continuous:pathological", {
        x: 0,
        y: 0,
        width:
          CANVAS_RASTER_TILE_DEVICE_DIMENSION *
          (CANVAS_RASTER_PLAN_MAX_TILES + 1),
        height: 1,
      }),
    ]);

    expect(() => createCanvasRasterPlan(semanticPlan, 1, 1, true)).toThrow(
      new RegExp(`raster plan exceed ${CANVAS_RASTER_PLAN_MAX_TILES} tiles`),
    );
  });
});
