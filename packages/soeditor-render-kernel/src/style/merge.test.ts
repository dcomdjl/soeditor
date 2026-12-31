import { describe, expect, it } from "vitest";

import {
  mergeCanvasChromeStyleLayers,
  mergeCanvasTextStyleLayers,
} from "./merge.js";

describe("Canvas style layer merge", () => {
  it("merges only SkParagraph-owned text-run properties", () => {
    expect(
      mergeCanvasTextStyleLayers(
        {
          color: "#0f172a",
          backgroundColor: "#ffffff",
        },
        {
          backgroundColor: "#eff6ff",
          heightMultiplier: 1.25,
        },
      ),
    ).toEqual({
      color: "#0f172a",
      backgroundColor: "#eff6ff",
      heightMultiplier: 1.25,
    });
  });

  it("keeps the latest transient chrome layer immutable", () => {
    const merged = mergeCanvasChromeStyleLayers(
      { background: { kind: "solid", color: "#ffffff" } },
      { background: { kind: "solid", color: "#eff6ff" }, opacity: 0.8 },
    );

    expect(merged).toEqual({
      background: { kind: "solid", color: "#eff6ff" },
      opacity: 0.8,
    });
    expect(Object.isFrozen(merged)).toBe(true);
  });
});
