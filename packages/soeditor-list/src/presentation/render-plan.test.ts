import { describe, expect, it } from "vitest";

import {
  DEFAULT_LIST_PRESENTATION_METRICS,
  createListRenderPlan,
  listRenderPlanToDomCssVariables,
  normalizeListPresentationMetrics,
} from "./render-plan.js";
import { DEFAULT_LIST_VISUAL_THEME } from "./visual-theme.js";

describe("@soeditor/list render plan", () => {
  it("shares marker glyphs, checkmark geometry, and configurable metrics across Surface compilers", () => {
    const metrics = normalizeListPresentationMetrics({
      markerInlineSize: 36,
      markerGap: 10,
    });
    const plan = createListRenderPlan(DEFAULT_LIST_VISUAL_THEME, metrics);
    const variables = listRenderPlanToDomCssVariables(plan);

    expect(plan.marker.bulletGlyphs).toEqual(["•", "◦", "▪"]);
    expect(plan.marker.metrics).toEqual({
      ...DEFAULT_LIST_PRESENTATION_METRICS,
      markerInlineSize: 36,
      markerGap: 10,
    });
    expect(plan.checklist.checkmark).toEqual([
      { x: 0.22, y: 0.48 },
      { x: 0.42, y: 0.66 },
      { x: 0.75, y: 0.27 },
      { x: 0.84, y: 0.35 },
      { x: 0.43, y: 0.82 },
      { x: 0.14, y: 0.57 },
    ]);
    expect(variables).toMatchObject({
      "--soeditor-list-marker-inline-size": "36px",
      "--soeditor-list-marker-gap": "10px",
      "--soeditor-list-checklist-size": "20px",
    });
    expect(variables).not.toHaveProperty("--soeditor-list-bullet-level-1");
    expect(variables).not.toHaveProperty("--soeditor-list-checkmark-path");
    expect(Object.isFrozen(plan)).toBe(true);
    expect(Object.isFrozen(plan.marker)).toBe(true);
    expect(Object.isFrozen(plan.checklist)).toBe(true);
    expect(Object.isFrozen(plan.checklist.checkmark)).toBe(true);
  });

  it("rejects invalid metrics at the normalization boundary", () => {
    expect(() =>
      normalizeListPresentationMetrics({ checklistSize: 0 }),
    ).toThrow(RangeError);
    expect(() =>
      normalizeListPresentationMetrics({
        checklistSize: 12,
        checklistBorderRadius: 8,
      }),
    ).toThrow(RangeError);
    expect(() =>
      normalizeListPresentationMetrics({ unknown: 10 } as never),
    ).toThrow(TypeError);
  });
});
