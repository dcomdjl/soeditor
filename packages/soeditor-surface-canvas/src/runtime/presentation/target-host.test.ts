import { afterEach, describe, expect, it, vi } from "vitest";

import type { CanvasVisualTarget } from "@soeditor/render-kernel";
import { stubCanvas2d } from "../dom.test-support.js";
import { createCanvasHost } from "../host.js";
import {
  createCanvasRasterPlan,
  createViewportRasterPlan,
  scratchRasterBytes,
  estimateCanvasRasterBytes,
} from "./raster-plan.js";
import { createCanvasVisualTargetHost } from "./target-host.js";

function target(id: string, y: number, height: number): CanvasVisualTarget {
  return Object.freeze({
    id,
    rect: Object.freeze({ x: 0, y, width: 100, height }),
    placements: Object.freeze([]),
  });
}

describe("Canvas paint target host", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()!();
    }
    document.body.replaceChildren();
  });

  it.each([
    { label: "DPR 1", zoom: 1, dpr: 1, tiled: false },
    { label: "DPR 2", zoom: 1, dpr: 2, tiled: false },
    { label: "DPR 1.5 at 125% zoom", zoom: 1.25, dpr: 1.5, tiled: false },
    { label: "continuous tiles at DPR 2", zoom: 1, dpr: 2, tiled: true },
    { label: "continuous tiles at 125% zoom", zoom: 1.25, dpr: 1, tiled: true },
  ])(
    "sizes and places every raster in whole device pixels ($label)",
    ({ zoom, dpr, tiled }) => {
      const originalGetContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function getContext(
        _id: string,
      ) {
        return {} as CanvasRenderingContext2D;
      } as typeof HTMLCanvasElement.prototype.getContext;
      cleanups.push(() => {
        HTMLCanvasElement.prototype.getContext = originalGetContext;
      });
      const container = document.createElement("div");
      document.body.appendChild(container);
      const shell = createCanvasHost(container, document);
      cleanups.push(() => shell.dispose());
      Object.defineProperty(shell.host, "clientWidth", { value: 2_000 });
      Object.defineProperty(shell.host, "clientHeight", { value: 2_000 });
      const targetHost = createCanvasVisualTargetHost({
        shell,
        fallbackViewportWidth: () => 2_000,
        fallbackViewportHeight: () => 2_000,
        onTargetsMounted() {},
        onError(error) {
          throw error;
        },
      });
      cleanups.push(() => targetHost.dispose());
      // Fractional layout extents (e.g. 16px × 1.65 line boxes and a 9.24px
      // block gap) must not produce a fractional CSS box around an integer
      // backing, which the compositor would resample.
      const fractional = Object.freeze({
        id: "fractional",
        rect: Object.freeze({
          x: 24.3,
          y: 9.24,
          width: 640.7,
          height: 280.4375,
        }),
        placements: Object.freeze([]),
      });
      const plan = Object.freeze({
        width: 700,
        height: 300,
        targets: Object.freeze([fractional]),
      });
      const rasterPlan = createCanvasRasterPlan(
        plan,
        zoom,
        dpr,
        tiled,
        tiled ? 100 : undefined,
      );
      expect(rasterPlan.dpr).toBe(dpr);
      targetHost.setPlan(plan, rasterPlan, zoom);

      const records = targetHost.getMountedRasters();
      expect(records.length).toBe(rasterPlan.tiles.length);
      // CSS serializes non-terminating px values (e.g. 1202 / 1.5) to six
      // decimals; compare in device pixels at that serialization precision.
      const devicePixels = (css: string): number =>
        Number.parseFloat(css) * dpr;
      const DEVICE_DIGITS = 4;
      for (const record of records) {
        const { canvas, tile } = record;
        expect(devicePixels(canvas.style.width)).toBeCloseTo(
          tile.backingWidth,
          DEVICE_DIGITS,
        );
        expect(devicePixels(canvas.style.height)).toBeCloseTo(
          tile.backingHeight,
          DEVICE_DIGITS,
        );
        for (const edge of [canvas.style.left, canvas.style.top]) {
          const device = devicePixels(edge);
          expect(device).toBeCloseTo(Math.round(device), DEVICE_DIGITS);
        }
        // The device-pixel origin moves content by less than half a pixel.
        const logicalLeft = (fractional.rect.x + tile.targetLocalRect.x) * zoom;
        const logicalTop = (fractional.rect.y + tile.targetLocalRect.y) * zoom;
        expect(
          Math.abs(Number.parseFloat(canvas.style.left) - logicalLeft) * dpr,
        ).toBeLessThanOrEqual(0.5);
        expect(
          Math.abs(Number.parseFloat(canvas.style.top) - logicalTop) * dpr,
        ).toBeLessThanOrEqual(0.5);
      }
      if (tiled) {
        // Adjacent continuous tiles stay seamless in device pixels.
        const byRow = [...records].sort(
          (left, right) =>
            left.tile.targetLocalRect.y - right.tile.targetLocalRect.y,
        );
        for (let index = 1; index < byRow.length; index += 1) {
          const previous = byRow[index - 1]!.canvas.style;
          const current = byRow[index]!.canvas.style;
          if (previous.left !== current.left) continue;
          expect(devicePixels(current.top)).toBeCloseTo(
            devicePixels(previous.top) + devicePixels(previous.height),
            DEVICE_DIGITS,
          );
        }
      }

      // Pointer mapping follows the device-pixel box: one client CSS pixel is
      // 1 / zoom target units, and the logical tile origin is the box origin.
      const first = records[0]!;
      const left = Number.parseFloat(first.canvas.style.left);
      const top = Number.parseFloat(first.canvas.style.top);
      const width = Number.parseFloat(first.canvas.style.width);
      const height = Number.parseFloat(first.canvas.style.height);
      first.canvas.getBoundingClientRect = () =>
        ({
          left,
          top,
          right: left + width,
          bottom: top + height,
          width,
          height,
        }) as DOMRect;
      const point = targetHost.pointerPoint({
        target: first.canvas,
        clientX: left + 10 * zoom,
        clientY: top + 5 * zoom,
      } as unknown as PointerEvent);
      expect(point?.target.id).toBe("fractional");
      expect(point?.x).toBeCloseTo(first.tile.targetLocalRect.x + 10, 6);
      expect(point?.y).toBeCloseTo(first.tile.targetLocalRect.y + 5, 6);
      expect(point?.targetUnitsPerClientX).toBeCloseTo(1 / zoom, 6);
      expect(point?.targetUnitsPerClientY).toBeCloseTo(1 / zoom, 6);
    },
  );

  it("does not turn a vertical scrollbar gutter into horizontal overflow", () => {
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function getContext(_id: string) {
      return {} as CanvasRenderingContext2D;
    } as typeof HTMLCanvasElement.prototype.getContext;
    cleanups.push(() => {
      HTMLCanvasElement.prototype.getContext = originalGetContext;
    });

    const container = document.createElement("div");
    document.body.appendChild(container);
    const shell = createCanvasHost(container, document);
    cleanups.push(() => shell.dispose());
    // Model a 320px stable layout box whose live scrollport has already lost
    // 15px to the reserved vertical scrollbar gutter.
    Object.defineProperty(shell.host, "clientWidth", { value: 305 });
    Object.defineProperty(shell.host, "clientHeight", { value: 240 });
    const targetHost = createCanvasVisualTargetHost({
      shell,
      fallbackViewportWidth: () => 320,
      fallbackViewportHeight: () => 240,
      onTargetsMounted() {},
      onError(error) {
        throw error;
      },
    });
    cleanups.push(() => targetHost.dispose());
    const exactFitPlan = Object.freeze({
      width: 320,
      height: 480,
      targets: Object.freeze([]),
    });

    targetHost.setPlan(
      exactFitPlan,
      createCanvasRasterPlan(exactFitPlan, 1, 1, false),
      1,
    );

    expect(shell.host.style.overflowX).toBe("hidden");
    expect(shell.host.style.overflowY).toBe("auto");

    const genuinelyWidePlan = Object.freeze({
      ...exactFitPlan,
      width: 321,
    });
    targetHost.setPlan(
      genuinelyWidePlan,
      createCanvasRasterPlan(genuinelyWidePlan, 1, 1, false),
      1,
    );
    expect(shell.host.style.overflowX).toBe("auto");
  });

  it("keeps overlapping target z-order stable across lazy mount history", () => {
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function getContext(_id: string) {
      return {} as CanvasRenderingContext2D;
    } as typeof HTMLCanvasElement.prototype.getContext;
    cleanups.push(() => {
      HTMLCanvasElement.prototype.getContext = originalGetContext;
    });

    const container = document.createElement("div");
    document.body.appendChild(container);
    const shell = createCanvasHost(container, document);
    cleanups.push(() => shell.dispose());
    Object.defineProperty(shell.host, "clientWidth", { value: 100 });
    Object.defineProperty(shell.host, "clientHeight", { value: 50 });
    const releasedRasters: HTMLCanvasElement[] = [];
    const targetHost = createCanvasVisualTargetHost({
      shell,
      fallbackViewportWidth: () => 100,
      fallbackViewportHeight: () => 50,
      onRasterReleased(canvas) {
        releasedRasters.push(canvas);
      },
      onTargetsMounted() {},
      onError(error) {
        throw error;
      },
    });
    cleanups.push(() => targetHost.dispose());
    const earlier = target("earlier", 0, 200);
    const later = target("later", 150, 200);
    const plan = Object.freeze({
      width: 100,
      height: 350,
      targets: Object.freeze([earlier, later]),
    });

    shell.host.scrollTop = 300;
    targetHost.setPlan(plan, createCanvasRasterPlan(plan, 1, 1, false), 1);
    expect(
      [...shell.host.querySelectorAll("canvas")].map(
        (canvas) => canvas.dataset.soeditorCanvasTarget,
      ),
    ).toEqual(["later"]);

    shell.host.scrollTop = 150;
    shell.host.dispatchEvent(new Event("scroll"));
    expect(
      [...shell.host.querySelectorAll("canvas")].map(
        (canvas) => canvas.dataset.soeditorCanvasTarget,
      ),
    ).toEqual(["earlier", "later"]);
    const capturedDown = new PointerEvent("pointerdown", {
      clientX: 50,
      clientY: 25,
      pointerId: 1,
    });
    Object.defineProperty(capturedDown, "target", { value: shell.host });
    expect(targetHost.pointerPoint(capturedDown)?.target.id).toBe("later");
    const capturedMove = new PointerEvent("pointermove", {
      clientX: 50,
      clientY: 25,
      pointerId: 1,
    });
    Object.defineProperty(capturedMove, "target", { value: shell.host });
    expect(targetHost.pointerPoint(capturedMove, true)?.target.id).toBe(
      "later",
    );
    expect(targetHost.hasOwnership()).toBe(true);

    const insertBefore = vi.spyOn(shell.host, "insertBefore");
    shell.host.dispatchEvent(new Event("scroll"));
    expect(insertBefore).not.toHaveBeenCalled();

    const mountedCanvases = [...shell.host.querySelectorAll("canvas")];
    shell.host.insertBefore(mountedCanvases[1]!, mountedCanvases[0]!);
    expect(targetHost.hasOwnership()).toBe(false);

    // Releasing an off-window raster notifies native-layer owners before the
    // visible Canvas is retained in the DOM pool.
    shell.host.insertBefore(mountedCanvases[0]!, mountedCanvases[1]!);
    shell.host.scrollTop = 0;
    shell.host.dispatchEvent(new Event("scroll"));
    expect(releasedRasters).toEqual([mountedCanvases[1]]);
    expect(releasedRasters[0]).toMatchObject({ width: 1, height: 1 });
  });

  it("repaints only requested visible targets while retaining lazy mounts", () => {
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function getContext(_id: string) {
      return {} as CanvasRenderingContext2D;
    } as typeof HTMLCanvasElement.prototype.getContext;
    cleanups.push(() => {
      HTMLCanvasElement.prototype.getContext = originalGetContext;
    });

    const container = document.createElement("div");
    document.body.appendChild(container);
    const shell = createCanvasHost(container, document);
    cleanups.push(() => shell.dispose());
    Object.defineProperty(shell.host, "clientWidth", { value: 100 });
    Object.defineProperty(shell.host, "clientHeight", { value: 50 });
    const paintedTargetIds: string[][] = [];
    const targetHost = createCanvasVisualTargetHost({
      shell,
      fallbackViewportWidth: () => 100,
      fallbackViewportHeight: () => 50,
      onTargetsMounted(records) {
        paintedTargetIds.push(records.map((record) => record.target.id));
      },
      onError(error) {
        throw error;
      },
    });
    cleanups.push(() => targetHost.dispose());
    const first = target("first", 0, 25);
    const second = target("second", 25, 25);
    const plan = Object.freeze({
      width: 100,
      height: 50,
      targets: Object.freeze([first, second]),
    });

    targetHost.setPlan(plan, createCanvasRasterPlan(plan, 1, 1, false), 1);
    paintedTargetIds.length = 0;
    targetHost.repaint(new Set(["second"]));

    expect(paintedTargetIds).toEqual([["second"]]);
    expect(shell.host.querySelectorAll("canvas")).toHaveLength(2);
  });

  it("keeps typed target shadows outside content pointer geometry", () => {
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function getContext(_id: string) {
      return {} as CanvasRenderingContext2D;
    } as typeof HTMLCanvasElement.prototype.getContext;
    cleanups.push(() => {
      HTMLCanvasElement.prototype.getContext = originalGetContext;
    });

    const container = document.createElement("div");
    document.body.appendChild(container);
    const shell = createCanvasHost(container, document);
    cleanups.push(() => shell.dispose());
    Object.defineProperty(shell.host, "clientWidth", { value: 100 });
    Object.defineProperty(shell.host, "clientHeight", { value: 50 });
    const targetHost = createCanvasVisualTargetHost({
      shell,
      fallbackViewportWidth: () => 100,
      fallbackViewportHeight: () => 50,
      onTargetsMounted() {},
      onError(error) {
        throw error;
      },
    });
    cleanups.push(() => targetHost.dispose());
    const shadowed = Object.freeze({
      ...target("shadowed", 0, 50),
      appearance: Object.freeze({
        boxShadows: Object.freeze([
          Object.freeze({
            color: "rgba(15, 23, 42, 0.16)",
            offsetX: 0,
            offsetY: 2,
            blurRadius: 8,
          }),
        ]),
      }),
    });
    const plan = Object.freeze({
      width: 100,
      height: 50,
      targets: Object.freeze([shadowed]),
    });
    targetHost.setPlan(plan, createCanvasRasterPlan(plan, 1, 1, false), 1);

    const canvas = shell.host.querySelector("canvas")!;
    expect(canvas.style.boxSizing).toBe("content-box");
    expect(canvas.style.padding).toBe("0px");
    expect(canvas.style.background).toBe("transparent");
    expect(canvas.style.border).toBe("0px");
    expect(canvas.style.boxShadow).toBe(
      "0px 2px 8px 0px rgba(15, 23, 42, 0.16)",
    );
    canvas.getBoundingClientRect = () =>
      ({
        left: 10,
        top: 20,
        width: 100,
        height: 50,
        right: 110,
        bottom: 70,
        x: 10,
        y: 20,
        toJSON() {},
      }) as DOMRect;

    const outsideMove = new PointerEvent("pointermove", {
      clientX: 5,
      clientY: 45,
      pointerId: 1,
    });
    Object.defineProperty(outsideMove, "target", { value: canvas });
    expect(targetHost.pointerPoint(outsideMove)).toBeNull();

    const contentMove = new PointerEvent("pointermove", {
      clientX: 60,
      clientY: 45,
      pointerId: 1,
    });
    Object.defineProperty(contentMove, "target", { value: canvas });
    expect(targetHost.pointerPoint(contentMove)).toMatchObject({
      target: shadowed,
      x: 50,
      y: 25,
    });

    const capturedDown = new PointerEvent("pointerdown", {
      clientX: 60,
      clientY: 45,
      pointerId: 2,
    });
    Object.defineProperty(capturedDown, "target", { value: canvas });
    expect(targetHost.pointerPoint(capturedDown)).not.toBeNull();
    const capturedUpOutside = new PointerEvent("pointerup", {
      clientX: 60,
      clientY: -500,
      pointerId: 2,
    });
    Object.defineProperty(capturedUpOutside, "target", { value: canvas });
    expect(targetHost.pointerPoint(capturedUpOutside, true)).toMatchObject({
      target: shadowed,
      x: 50,
      y: 0,
    });
    expect(targetHost.pointerPoint(capturedUpOutside)).toBeNull();
  });

  it("materializes private rasters lazily while preserving semantic pointer coordinates", () => {
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function getContext(_id: string) {
      return {} as CanvasRenderingContext2D;
    } as typeof HTMLCanvasElement.prototype.getContext;
    cleanups.push(() => {
      HTMLCanvasElement.prototype.getContext = originalGetContext;
    });

    const container = document.createElement("div");
    document.body.appendChild(container);
    const shell = createCanvasHost(container, document);
    cleanups.push(() => shell.dispose());
    Object.defineProperty(shell.host, "clientWidth", { value: 100 });
    Object.defineProperty(shell.host, "clientHeight", { value: 50 });
    const mountedBatches: Parameters<
      Parameters<typeof createCanvasVisualTargetHost>[0]["onTargetsMounted"]
    >[0][] = [];
    const fullPaintBatches: ReadonlySet<string>[] = [];
    const targetHost = createCanvasVisualTargetHost({
      shell,
      fallbackViewportWidth: () => 100,
      fallbackViewportHeight: () => 50,
      onTargetsMounted(records, fullPaintRasterIds) {
        mountedBatches.push(records);
        fullPaintBatches.push(fullPaintRasterIds);
      },
      onError(error) {
        throw error;
      },
    });
    cleanups.push(() => targetHost.dispose());
    const semanticTarget = Object.freeze({
      ...target("semantic", 0, 8_500),
      rect: Object.freeze({ x: 0, y: 0, width: 9_000, height: 8_500 }),
    });
    const plan = Object.freeze({
      width: 9_000,
      height: 8_500,
      targets: Object.freeze([semanticTarget]),
    });
    const rasterPlan = createCanvasRasterPlan(plan, 1, 1, true);

    targetHost.setPlan(plan, rasterPlan, 1);
    expect(shell.host.querySelectorAll("canvas")).toHaveLength(1);
    expect(mountedBatches).toHaveLength(1);
    const initialRecord = mountedBatches[0]![0]!;
    expect(fullPaintBatches[0]?.has(initialRecord.tile.id)).toBe(true);
    expect(initialRecord.target.id).toBe("semantic");
    expect(initialRecord.tile.targetLocalRect).toMatchObject({ x: 0, y: 0 });
    expect(initialRecord.canvas.dataset.soeditorCanvasTarget).toBe("semantic");

    mountedBatches.length = 0;
    shell.host.scrollLeft = 5_000;
    shell.host.scrollTop = 4_300;
    shell.host.dispatchEvent(new Event("scroll"));
    expect(shell.host.querySelectorAll("canvas")).toHaveLength(1);
    expect(mountedBatches).toHaveLength(1);
    const scrolledRecord = mountedBatches[0]![0]!;
    expect(fullPaintBatches.at(-1)?.has(scrolledRecord.tile.id)).toBe(true);
    expect(scrolledRecord.target.id).toBe("semantic");
    expect(scrolledRecord.tile.targetLocalRect.x).toBeGreaterThan(0);
    expect(scrolledRecord.tile.targetLocalRect.y).toBeGreaterThan(0);
    expect(scrolledRecord.canvas.dataset.soeditorCanvasTarget).toBe("semantic");
    expect(Number.parseFloat(scrolledRecord.canvas.style.left)).toBe(
      scrolledRecord.tile.targetLocalRect.x,
    );
    expect(Number.parseFloat(scrolledRecord.canvas.style.top)).toBe(
      scrolledRecord.tile.targetLocalRect.y,
    );

    scrolledRecord.canvas.getBoundingClientRect = () =>
      ({
        left: 10,
        top: 20,
        width: scrolledRecord.tile.targetLocalRect.width,
        height: scrolledRecord.tile.targetLocalRect.height,
        right: 10 + scrolledRecord.tile.targetLocalRect.width,
        bottom: 20 + scrolledRecord.tile.targetLocalRect.height,
        x: 10,
        y: 20,
        toJSON() {},
      }) as DOMRect;
    const directMove = new PointerEvent("pointermove", {
      clientX: 110,
      clientY: 220,
      pointerId: 1,
    });
    Object.defineProperty(directMove, "target", {
      value: scrolledRecord.canvas,
    });
    expect(targetHost.pointerPoint(directMove)).toMatchObject({
      target: semanticTarget,
      x: scrolledRecord.tile.targetLocalRect.x + 100,
      y: scrolledRecord.tile.targetLocalRect.y + 200,
    });

    mountedBatches.length = 0;
    const insertBefore = vi.spyOn(shell.host, "insertBefore");
    shell.host.dispatchEvent(new Event("scroll"));
    expect(mountedBatches).toEqual([]);
    expect(insertBefore).not.toHaveBeenCalled();
    expect(targetHost.hasOwnership()).toBe(true);
  });

  it("fully remounts a stable raster id when DPR changes its local bounds", () => {
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function getContext(_id: string) {
      return {} as CanvasRenderingContext2D;
    } as typeof HTMLCanvasElement.prototype.getContext;
    cleanups.push(() => {
      HTMLCanvasElement.prototype.getContext = originalGetContext;
    });

    const container = document.createElement("div");
    document.body.appendChild(container);
    const shell = createCanvasHost(container, document);
    cleanups.push(() => shell.dispose());
    Object.defineProperty(shell.host, "clientWidth", { value: 100 });
    Object.defineProperty(shell.host, "clientHeight", { value: 50 });
    const mountedBatches: Parameters<
      Parameters<typeof createCanvasVisualTargetHost>[0]["onTargetsMounted"]
    >[0][] = [];
    const fullPaintBatches: ReadonlySet<string>[] = [];
    const targetHost = createCanvasVisualTargetHost({
      shell,
      fallbackViewportWidth: () => 100,
      fallbackViewportHeight: () => 50,
      onTargetsMounted(records, fullPaintRasterIds) {
        mountedBatches.push(records);
        fullPaintBatches.push(fullPaintRasterIds);
      },
      onError(error) {
        throw error;
      },
    });
    cleanups.push(() => targetHost.dispose());
    const semanticTarget = Object.freeze({
      ...target("semantic", 0, 100),
      rect: Object.freeze({ x: 0, y: 0, width: 5_000, height: 100 }),
    });
    const plan = Object.freeze({
      width: 5_000,
      height: 100,
      targets: Object.freeze([semanticTarget]),
    });

    targetHost.setPlan(plan, createCanvasRasterPlan(plan, 1, 1, true), 1);
    const initial = mountedBatches.at(-1)?.[0];
    expect(initial).toBeDefined();

    mountedBatches.length = 0;
    targetHost.setPlan(
      plan,
      createCanvasRasterPlan(plan, 1, 2, true),
      1,
      new Set(),
    );
    const remounted = mountedBatches.at(-1)?.[0];
    expect(remounted).toBeDefined();
    expect(fullPaintBatches.at(-1)?.has(remounted!.tile.id)).toBe(true);
    expect(remounted?.tile.id).toBe(initial?.tile.id);
    expect(remounted?.tile.targetLocalRect.width).toBeLessThan(
      initial!.tile.targetLocalRect.width,
    );
    expect(remounted?.canvas.width).toBe(1);
    expect(remounted?.canvas.height).toBe(1);
  });

  it("reserves scratch once and keeps pointer units stable while scrolling clamped pages", () => {
    cleanups.push(stubCanvas2d());
    const container = document.createElement("div");
    document.body.append(container);
    const shell = createCanvasHost(container, document);
    cleanups.push(() => shell.dispose());
    const budget = 8 * 1024 * 1024;
    let scratch = 0;
    const host = createCanvasVisualTargetHost({
      shell,
      fallbackViewportWidth: () => 900,
      fallbackViewportHeight: () => 600,
      maxActiveEstimatedBytes: budget,
      onTargetsMounted() {},
      onError(e) {
        throw e;
      },
      onRasterBatch(w, h) {
        scratch = scratchRasterBytes(w, h);
      },
    });
    cleanups.push(() => host.dispose());
    const plan = {
      width: 1123,
      height: 2400,
      targets: [0, 1, 2].map((i) => ({
        ...target("page-" + i, 800 * i, 794),
        rect: { x: 0, y: 800 * i, width: 1123, height: 794 },
      })),
    };
    const raster = createViewportRasterPlan(
      plan,
      { zoom: 2, dpr: 3, viewportWidth: 900, viewportHeight: 600 },
      budget,
    );
    expect(raster.dpr).toBeLessThan(3);
    host.setPlan(plan, raster, 2);
    for (const [x, y] of [
      [0, 0],
      [600, 1370],
      [1100, 2910],
      [180, 20],
    ] as const) {
      shell.host.scrollLeft = x;
      shell.host.scrollTop = y;
      shell.host.dispatchEvent(new Event("scroll"));
      const active = host.getMountedRasters();
      const visible = active.reduce(
        (sum, { tile }) =>
          sum +
          estimateCanvasRasterBytes(tile.backingWidth, tile.backingHeight),
        0,
      );
      expect(visible + scratch).toBeLessThanOrEqual(budget);
      const { canvas, tile } = active[0]!;
      const point = host.pointerPoint({
        target: canvas,
        clientX: 2,
        clientY: 4,
      } as unknown as PointerEvent);
      expect(point?.x).toBeCloseTo(tile.targetLocalRect.x + 1);
      expect(point?.y).toBeCloseTo(tile.targetLocalRect.y + 2);
      expect(host.hasOwnership()).toBe(true);
    }
  });

  it("shrinks overscan before exceeding the active backing budget", () => {
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function getContext(_id: string) {
      return {} as CanvasRenderingContext2D;
    } as typeof HTMLCanvasElement.prototype.getContext;
    cleanups.push(() => {
      HTMLCanvasElement.prototype.getContext = originalGetContext;
    });

    const container = document.createElement("div");
    document.body.appendChild(container);
    const shell = createCanvasHost(container, document);
    cleanups.push(() => shell.dispose());
    Object.defineProperty(shell.host, "clientWidth", { value: 4_095 });
    Object.defineProperty(shell.host, "clientHeight", { value: 4_095 });
    shell.host.scrollLeft = 2_000;
    shell.host.scrollTop = 2_000;
    const mounted: Parameters<
      Parameters<typeof createCanvasVisualTargetHost>[0]["onTargetsMounted"]
    >[0][] = [];
    const configuredActiveBudget =
      (4 + 3) * estimateCanvasRasterBytes(4_095, 4_095);
    const targetHost = createCanvasVisualTargetHost({
      shell,
      maxActiveEstimatedBytes: configuredActiveBudget,
      fallbackViewportWidth: () => 4_095,
      fallbackViewportHeight: () => 4_095,
      onTargetsMounted(records) {
        mounted.push(records);
      },
      onError(error) {
        throw error;
      },
    });
    cleanups.push(() => targetHost.dispose());
    const semanticTarget = Object.freeze({
      ...target("semantic", 0, 12_000),
      rect: Object.freeze({ x: 0, y: 0, width: 12_000, height: 12_000 }),
    });
    const plan = Object.freeze({
      width: 12_000,
      height: 12_000,
      targets: Object.freeze([semanticTarget]),
    });
    const rasterPlan = createCanvasRasterPlan(plan, 1, 1, true);
    expect(rasterPlan.tiles).toHaveLength(9);

    targetHost.setPlan(plan, rasterPlan, 1);
    const active = mounted.at(-1)!;
    expect(active).toHaveLength(4);
    expect(
      active.reduce(
        (bytes, record) =>
          bytes +
          estimateCanvasRasterBytes(
            record.tile.backingWidth,
            record.tile.backingHeight,
          ),
        0,
      ),
    ).toBeLessThanOrEqual(configuredActiveBudget);
    expect(shell.host.querySelectorAll("canvas")).toHaveLength(4);
  });

  it("fails before mounting when the viewport alone exceeds the active backing budget", () => {
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    const getContext = vi.fn(() => {
      return {} as CanvasRenderingContext2D;
    });
    HTMLCanvasElement.prototype.getContext =
      getContext as unknown as typeof HTMLCanvasElement.prototype.getContext;
    cleanups.push(() => {
      HTMLCanvasElement.prototype.getContext = originalGetContext;
    });

    const container = document.createElement("div");
    document.body.appendChild(container);
    const shell = createCanvasHost(container, document);
    cleanups.push(() => shell.dispose());
    Object.defineProperty(shell.host, "clientWidth", { value: 9_000 });
    Object.defineProperty(shell.host, "clientHeight", { value: 8_500 });
    const onTargetsMounted = vi.fn();
    const targetHost = createCanvasVisualTargetHost({
      shell,
      fallbackViewportWidth: () => 9_000,
      fallbackViewportHeight: () => 8_500,
      onTargetsMounted,
      onError(error) {
        throw error;
      },
    });
    cleanups.push(() => targetHost.dispose());
    const semanticTarget = Object.freeze({
      ...target("semantic", 0, 8_500),
      rect: Object.freeze({ x: 0, y: 0, width: 9_000, height: 8_500 }),
    });
    const plan = Object.freeze({
      width: 9_000,
      height: 8_500,
      targets: Object.freeze([semanticTarget]),
    });

    expect(() =>
      targetHost.setPlan(plan, createCanvasRasterPlan(plan, 1, 1, true), 1),
    ).toThrow(/viewport.*estimated active raster bytes.*raster window budget/i);
    expect(onTargetsMounted).not.toHaveBeenCalled();
    expect(shell.host.querySelectorAll("canvas")).toHaveLength(0);
    // The first request belongs to createCanvasHost's seed context. No raster
    // Canvas context was requested before the aggregate budget failed.
    expect(getContext).toHaveBeenCalledTimes(1);
  });
});
