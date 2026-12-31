import { describe, expect, it } from "vitest";
import { ownerOutlinePaths } from "./owner-outline.js";

describe("owner outline contour", () => {
  it("connects wrapped line bands into one contour without spanning another placement", () => {
    const paths = ownerOutlinePaths(
      [
        {
          x: 40,
          y: 20,
          width: 90,
          height: 24,
          targetId: "page-1",
          placementId: "first",
        },
        {
          x: 0,
          y: 44,
          width: 60,
          height: 24,
          targetId: "page-1",
          placementId: "first",
        },
        {
          x: 0,
          y: 140,
          width: 60,
          height: 24,
          targetId: "page-2",
          placementId: "second",
        },
      ],
      1,
      4,
    );
    expect(paths).toHaveLength(2);
    expect(paths[0]).toContain("M 36 16 H 134");
    expect(paths[0]).toContain("H -4");
    expect(paths[0]?.match(/\bZ\b/g)).toHaveLength(1);
    expect(paths[1]?.match(/\bZ\b/g)).toHaveLength(1);
    expect(paths[0]).toBe(
      "M 36 16 H 134 V 40 V 48 H 64 V 72 H -4 V 48 V 40 H 36 V 16 Z",
    );
    expect(paths[1]).toContain("M -4 136");
  });
  it("scales geometry once and keeps coincident placements separate", () => {
    const fragment = { x: 10, y: 20, width: 30, height: 24, targetId: "page" };
    expect(
      ownerOutlinePaths(
        [
          { ...fragment, placementId: "first" },
          { ...fragment, placementId: "second" },
        ],
        1.5,
        3,
      ),
    ).toEqual([
      "M 12 27 H 63 V 69 H 12 V 27 Z",
      "M 12 27 H 63 V 69 H 12 V 27 Z",
    ]);
  });
});
