import { describe, expect, it } from "vitest";

import type { PageBodyFragment } from "./column-pages.js";
import { groupBodyFragmentsIntoPhysicalPages } from "./column-pages.js";

describe("Pages physical column grouping", () => {
  it("fills capacity fragments across columns before advancing a page", () => {
    const fragments = [
      fragment("a", "capacity"),
      fragment("b", "capacity"),
      fragment("c", "capacity"),
      fragment("d", "content-complete"),
    ];
    expect(
      groupBodyFragmentsIntoPhysicalPages(fragments, 2).map((page) =>
        page.map((item) => item.id),
      ),
    ).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
  });

  it("treats a forced fragmentainer boundary as a real page break", () => {
    const fragments = [
      fragment("a", "forced"),
      fragment("b", "capacity"),
      fragment("c", "content-complete"),
    ];
    expect(
      groupBodyFragmentsIntoPhysicalPages(fragments, 3).map((page) =>
        page.map((item) => item.id),
      ),
    ).toEqual([["a"], ["b", "c"]]);
  });
});

function fragment(
  id: string,
  breakCause: PageBodyFragment["breakCause"],
): PageBodyFragment {
  return {
    id,
    fragmentainer: {
      id: `fragmentainer:${id}`,
      rect: { x: 0, y: 0, width: 100, height: 100 },
      blockSize: 100,
      writingMode: "horizontal-tb",
    },
    sourceStart: 0,
    sourceEnd: 10,
    startCursor: null,
    endCursor: null,
    nextCursor: null,
    breakCause,
  };
}
