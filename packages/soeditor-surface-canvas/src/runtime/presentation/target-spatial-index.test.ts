import { describe, expect, it } from "vitest";

import type { CanvasVisualTarget } from "@soeditor/render-kernel";
import {
  createCanvasRectSpatialIndex,
  createCanvasTargetSpatialIndex,
} from "./target-spatial-index.js";

function target(
  id: string,
  x: number,
  y: number,
  width = 10,
  height = 10,
): CanvasVisualTarget {
  return Object.freeze({
    id,
    rect: Object.freeze({ x, y, width, height }),
    placements: Object.freeze([]),
  });
}

describe("Canvas target spatial index", () => {
  it("preserves plan order for exact viewport intersections", () => {
    const targets = [
      target("right", 40, 0),
      target("below", 0, 40),
      target("left", 0, 0),
      target("outside", 100, 100),
    ];
    const index = createCanvasTargetSpatialIndex(targets);

    expect(
      index
        .targetsIntersecting({ x: -1, y: -1, width: 52, height: 52 })
        .map((value) => value.id),
    ).toEqual(["right", "below", "left"]);
    expect(index.hasTarget("below")).toBe(true);
    expect(index.hasTarget("missing")).toBe(false);
  });

  it("returns the same nearest target as an exhaustive two-dimensional scan", () => {
    const targets = Array.from({ length: 400 }, (_, index) =>
      target(
        `target:${index}`,
        (index % 20) * 30,
        Math.floor(index / 20) * 25,
        18 + (index % 3),
        14 + (index % 5),
      ),
    );
    const index = createCanvasTargetSpatialIndex(targets);

    for (let y = -20; y <= 520; y += 17) {
      for (let x = -20; x <= 620; x += 19) {
        const expected = targets.reduce<{
          readonly value: CanvasVisualTarget;
          readonly distance: number;
          readonly order: number;
        } | null>((nearest, value, order) => {
          const dx =
            x < value.rect.x
              ? value.rect.x - x
              : x > value.rect.x + value.rect.width
                ? x - value.rect.x - value.rect.width
                : 0;
          const dy =
            y < value.rect.y
              ? value.rect.y - y
              : y > value.rect.y + value.rect.height
                ? y - value.rect.y - value.rect.height
                : 0;
          const distance = dx * dx + dy * dy;
          return nearest === null ||
            distance < nearest.distance ||
            (distance === nearest.distance && order < nearest.order)
            ? { value, distance, order }
            : nearest;
        }, null);
        expect(index.nearestTarget(x, y)).toBe(expected?.value ?? null);
      }
    }
  });

  it("handles empty and overlapping plans without approximating results", () => {
    expect(createCanvasTargetSpatialIndex([]).nearestTarget(0, 0)).toBeNull();

    const first = target("first", 0, 0, 100, 100);
    const second = target("second", 25, 25, 10, 10);
    const index = createCanvasTargetSpatialIndex([first, second]);
    expect(index.nearestTarget(30, 30)).toBe(first);
    expect(
      index
        .targetsIntersecting({ x: 26, y: 26, width: 1, height: 1 })
        .map((value) => value.id),
    ).toEqual(["first", "second"]);
  });

  it("preserves the legacy plan-order tie break for viewport-center fallback", () => {
    const laterCenterFirstInPlan = target("first-in-plan", 500, 80, 10, 40);
    const earlierCenterLaterInPlan = target("second-in-plan", 0, 0, 10, 40);
    const sameCenterLast = target("same-center-last", 0, 90, 10, 20);
    const index = createCanvasTargetSpatialIndex([
      laterCenterFirstInPlan,
      earlierCenterLaterInPlan,
      sameCenterLast,
    ]);

    expect(index.nearestTargetToVerticalCenter(60)?.id).toBe("first-in-plan");
    expect(index.nearestTargetToVerticalCenter(100)?.id).toBe("first-in-plan");
    expect(index.nearestTargetToVerticalCenter(-100)?.id).toBe(
      "second-in-plan",
    );
  });

  it("finds the first intersecting item by input order across spatial branches", () => {
    const targets = Array.from({ length: 20 }, (_, index) =>
      target(`target-${index}`, (19 - index) * 20, index * 5),
    );
    const index = createCanvasRectSpatialIndex(targets, (value) => value.rect);

    expect(
      index.firstItemIntersecting({
        x: 0,
        y: 0,
        width: 400,
        height: 200,
      }),
    ).toBe(targets[0]);
    expect(
      index.firstItemIntersecting({
        x: targets[19]!.rect.x,
        y: targets[19]!.rect.y,
        width: 0,
        height: 0,
      }),
    ).toBe(targets[19]);
  });
});
