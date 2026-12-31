import { describe, expect, it } from "vitest";

import { CANVAS_PROJECTION_NODE_KEYS } from "./projection-schema.js";

describe("Canvas projection schema", () => {
  it("defines one exact key set for every projection kind", () => {
    expect(Object.keys(CANVAS_PROJECTION_NODE_KEYS).sort()).toEqual([
      "atom",
      "block",
      "block-container",
      "block-grid",
      "inline",
      "line-break",
      "text",
      "unsupported",
    ]);
    expect(CANVAS_PROJECTION_NODE_KEYS.atom).toContain("domOverlay");
    expect(CANVAS_PROJECTION_NODE_KEYS.atom).toContain("ownerSelection");
    expect(CANVAS_PROJECTION_NODE_KEYS["block-grid"]).toContain("columnSizing");
    expect(CANVAS_PROJECTION_NODE_KEYS.inline).toContain("decorations");
    expect(CANVAS_PROJECTION_NODE_KEYS.inline).toContain("ownerSelection");
    expect(CANVAS_PROJECTION_NODE_KEYS.inline).toContain("pointerSelection");
  });
});
