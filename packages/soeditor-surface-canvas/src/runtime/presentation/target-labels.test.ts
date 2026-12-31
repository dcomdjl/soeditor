import { describe, expect, it } from "vitest";
import type { CanvasVisualTarget } from "@soeditor/render-kernel";
import { createCanvasTargetLabels } from "./target-labels.js";

describe("accepted target labels", () => {
  it("follows page geometry and zoom without owning input, and releases with its raster", () => {
    const root = document.createElement("div");
    const labels = createCanvasTargetLabels(root);
    const target: CanvasVisualTarget = {
      id: "page",
      rect: { x: 40, y: 100, width: 200, height: 300 },
      placements: [],
      appearance: {
        labels: [
          {
            text: "页眉",
            x: 8,
            y: 50,
            placement: "below",
            color: "#64748b",
            background: "#ffffff",
          },
        ],
      },
    };
    labels.update(target, 1.5);
    const layer = root.firstElementChild as HTMLElement;
    expect(layer.style.left).toBe("60px");
    expect(layer.style.top).toBe("150px");
    expect(layer.style.pointerEvents).toBe("none");
    expect(layer.textContent).toBe("页眉");
    expect((layer.firstElementChild as HTMLElement).style.top).toBe("75px");
    labels.update({ ...target, appearance: {} }, 1);
    expect(root.children).toHaveLength(0);
    labels.update(target, 1);
    labels.remove(target.id);
    expect(root.children).toHaveLength(0);
    labels.dispose();
  });
});
