import { describe, expect, it } from "vitest";
import {
  createInlineOwnerOutlinePath,
  type InlineOwnerOutlineRect,
} from "./owner-outline.js";

const rect = (
  left: number,
  top: number,
  right: number,
  bottom: number,
): InlineOwnerOutlineRect => ({ left, top, right, bottom });

describe("inline owner outline geometry", () => {
  it("closes disjoint line ends without crossing intervening text", () => {
    expect(
      createInlineOwnerOutlinePath(
        [rect(500, 20, 580, 44), rect(36, 44, 126, 68)],
        3,
      ),
    ).toBe(
      "M 497 17 H 583 V 41 V 47 H 497 V 41 V 17 Z M 33 41 H 129 V 47 V 71 H 33 V 47 V 41 Z",
    );
  });

  it.each([
    {
      name: "overlapping lines",
      boxes: [rect(40, 20, 130, 44), rect(0, 44, 60, 68)],
      count: 1,
    },
    {
      name: "bidi fragments on one line",
      boxes: [rect(0, 0, 20, 24), rect(60, 0, 80, 24)],
      count: 2,
    },
    {
      name: "duplicate and contained fragments",
      boxes: [rect(0, 0, 80, 24), rect(0, 0, 80, 24), rect(20, 4, 40, 20)],
      count: 1,
    },
    {
      name: "three staggered lines",
      boxes: [rect(80, 0, 120, 24), rect(0, 24, 120, 48), rect(0, 48, 30, 72)],
      count: 1,
    },
    {
      name: "separate rows",
      boxes: [rect(0, 0, 80, 24), rect(0, 50, 80, 74)],
      count: 2,
    },
  ])("draws only the exposed perimeter of $name", ({ boxes, count }) => {
    const path = createInlineOwnerOutlinePath(boxes, 3);
    expect(path.match(/\bZ\b/g)).toHaveLength(count);
    expect(path).toBe(createInlineOwnerOutlinePath([...boxes].reverse(), 3));
    assertUnionBoundary(
      path,
      boxes.map((box) =>
        rect(box.left - 3, box.top - 3, box.right + 3, box.bottom + 3),
      ),
    );
  });

  it("keeps corner-touching components independently closed", () => {
    const boxes = [rect(0, 0, 20, 20), rect(20, 20, 40, 40)];
    const path = createInlineOwnerOutlinePath(boxes, 0);
    expect(path.match(/\bZ\b/g)).toHaveLength(2);
    assertUnionBoundary(path, boxes);
  });

  it("preserves subpixel coordinates", () => {
    expect(
      createInlineOwnerOutlinePath([rect(0.25, 1.5, 9.75, 12.25)], 0.5),
    ).toBe("M -0.25 1 H 10.25 V 12.75 H -0.25 V 1 Z");
  });

  it("ignores empty geometry", () => {
    expect(
      createInlineOwnerOutlinePath([rect(0, 0, 0, 24), rect(0, 0, 5, 0)], 3),
    ).toBe("");
  });
});

// Check the observable contour: every stroke separates covered and uncovered
// area, and the signed enclosed area equals the union of the input rectangles.
function assertUnionBoundary(
  path: string,
  boxes: readonly InlineOwnerOutlineRect[],
) {
  const inside = (x: number, y: number) =>
    boxes.some(
      (box) => x > box.left && x < box.right && y > box.top && y < box.bottom,
    );
  const tokens = path.split(" ");
  let x = 0,
    y = 0,
    startX = 0,
    startY = 0,
    area = 0;
  for (let i = 0; i < tokens.length;) {
    const command = tokens[i++];
    if (command === "M") {
      x = startX = Number(tokens[i++]);
      y = startY = Number(tokens[i++]);
    } else if (command === "Z") {
      expect([x, y]).toEqual([startX, startY]);
    } else {
      expect(["H", "V"]).toContain(command);
      const nextX = command === "H" ? Number(tokens[i++]) : x;
      const nextY = command === "V" ? Number(tokens[i++]) : y;
      const midX = (x + nextX) / 2,
        midY = (y + nextY) / 2;
      const dx = command === "V" ? 0.01 : 0;
      const dy = command === "H" ? 0.01 : 0;
      expect(inside(midX - dx, midY - dy)).not.toBe(
        inside(midX + dx, midY + dy),
      );
      area += (x * nextY - nextX * y) / 2;
      x = nextX;
      y = nextY;
    }
  }
  let expectedArea = 0;
  for (
    let row = Math.min(...boxes.map((b) => b.top));
    row < Math.max(...boxes.map((b) => b.bottom));
    row++
  )
    for (
      let col = Math.min(...boxes.map((b) => b.left));
      col < Math.max(...boxes.map((b) => b.right));
      col++
    )
      if (inside(col + 0.5, row + 0.5)) expectedArea++;
  expect(area).toBe(expectedArea);
}
