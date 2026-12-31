import { describe, expect, it } from "vitest";

import {
  adjacentInlineCaretStop,
  extendedGraphemeBoundaries,
  groupInlineCaretStops,
  isInlineCaretGraphemeBoundary,
  isInlineCaretSpanGraphemeAligned,
  isInlineCaretStopAddressCurrent,
  nearestInlineCaretOccurrence,
  sideOwnedByGrapheme,
  type InlineCaretVisualStop,
} from "./inline-caret-stops.js";

interface TestStop extends InlineCaretVisualStop {
  readonly id: string;
}

function stop(
  id: string,
  x: number,
  fields: Partial<Omit<TestStop, "id" | "x">> = {},
): TestStop {
  return {
    id,
    x,
    top: 0,
    bottom: 10,
    ownsSide: null,
    partOrder: 0,
    localOffset: 0,
    ...fields,
  };
}

describe("inline caret stops", () => {
  it("assigns a seam to the grapheme whose center lies beyond the epsilon", () => {
    expect(sideOwnedByGrapheme(10, 5)).toBe("left");
    expect(sideOwnedByGrapheme(10, 15)).toBe("right");
    expect(sideOwnedByGrapheme(10, 10.25)).toBeNull();
    expect(sideOwnedByGrapheme(10, 9.75)).toBeNull();
  });

  it("orders stops physically and merges coincident occurrences", () => {
    const groups = groupInlineCaretStops([
      stop("c", 20),
      stop("b2", 10.5, { partOrder: 1 }),
      stop("next-line", 0, { top: 20, bottom: 30 }),
      stop("b1", 10),
      stop("a", 0),
    ]);
    expect(groups.map((group) => group.stops.map((entry) => entry.id))).toEqual(
      [["a"], ["b1", "b2"], ["c"], ["next-line"]],
    );
    expect(groups[1]).toMatchObject({ x: 10, top: 0, bottom: 10 });
    expect(Object.isFrozen(groups)).toBe(true);
    expect(Object.isFrozen(groups[1]!.stops)).toBe(true);
  });

  it("keeps stops apart beyond the x/y tolerances", () => {
    const groups = groupInlineCaretStops([
      stop("a", 0),
      stop("x", 0.76),
      stop("y", 0.76, { top: 1.5, bottom: 11.5 }),
    ]);
    expect(groups).toHaveLength(3);
  });

  it("orders coincident stops by part order then local offset", () => {
    const groups = groupInlineCaretStops([
      stop("p1o0", 5, { partOrder: 1, localOffset: 0 }),
      stop("p0o2", 5, { partOrder: 0, localOffset: 2 }),
      stop("p0o1", 5, { partOrder: 0, localOffset: 1 }),
    ]);
    expect(groups[0]!.stops.map((entry) => entry.id)).toEqual([
      "p0o1",
      "p0o2",
      "p1o0",
    ]);
  });

  it("steps one group and prefers the stop owned by the approached side", () => {
    const groups = groupInlineCaretStops([
      stop("a", 0),
      stop("seam-left", 10, { ownsSide: "left" }),
      stop("seam-right", 10, { ownsSide: "right", partOrder: 1 }),
      stop("c", 20),
    ]);
    const at = (id: string) => (entry: TestStop) => entry.id === id;
    expect(adjacentInlineCaretStop(groups, at("a"), "right")?.id).toBe(
      "seam-left",
    );
    expect(adjacentInlineCaretStop(groups, at("c"), "left")?.id).toBe(
      "seam-right",
    );
    expect(adjacentInlineCaretStop(groups, at("seam-left"), "right")?.id).toBe(
      "c",
    );
    expect(adjacentInlineCaretStop(groups, at("a"), "left")).toBeNull();
    expect(adjacentInlineCaretStop(groups, at("c"), "right")).toBeNull();
    expect(adjacentInlineCaretStop(groups, at("missing"), "right")).toBeNull();
  });

  it("falls back to the first stop when no stop owns the approached side", () => {
    const groups = groupInlineCaretStops([
      stop("a", 0),
      stop("b1", 10, { ownsSide: "right" }),
      stop("b2", 10, { ownsSide: "right", partOrder: 1 }),
    ]);
    expect(
      adjacentInlineCaretStop(groups, (entry) => entry.id === "a", "right")?.id,
    ).toBe("b1");
  });

  it("picks the nearest occurrence by block, inline distance, then owned side", () => {
    const upstream = {
      affinity: "upstream",
      x: 10,
      top: 0,
      bottom: 10,
      ownsSide: "left",
    } as const;
    const downstream = {
      affinity: "downstream",
      x: 10,
      top: 0,
      bottom: 10,
      ownsSide: "right",
    } as const;
    const wrapped = {
      affinity: "downstream",
      x: 10,
      top: 20,
      bottom: 30,
      ownsSide: "right",
    } as const;
    expect(nearestInlineCaretOccurrence([], 0, 0)).toBeNull();
    expect(
      nearestInlineCaretOccurrence([downstream, upstream], 5, 5)?.affinity,
    ).toBe("upstream");
    expect(
      nearestInlineCaretOccurrence([upstream, downstream], 15, 5)?.affinity,
    ).toBe("downstream");
    expect(nearestInlineCaretOccurrence([upstream, wrapped], 10, 25)).toBe(
      wrapped,
    );
    expect(
      nearestInlineCaretOccurrence(
        [upstream, { ...downstream, x: 12 }],
        11.5,
        5,
      )?.affinity,
    ).toBe("downstream");
  });

  it("validates a stored stop address against the current part", () => {
    const policy = {
      start: "presentation-before",
      interior: "presentation-after",
      end: "owner-after",
    } as const;
    const address = {
      partId: "prefix",
      textLength: 3,
      localOffset: 1,
      action: "presentation-after",
    } as const;
    const part = {
      partId: "prefix",
      textLength: 3,
      policy,
      affinityProven: true,
    };
    expect(isInlineCaretStopAddressCurrent(address, part)).toBe(true);
    expect(isInlineCaretStopAddressCurrent(address, null)).toBe(false);
    expect(
      isInlineCaretStopAddressCurrent(address, {
        ...part,
        affinityProven: false,
      }),
    ).toBe(false);
    expect(
      isInlineCaretStopAddressCurrent(address, { ...part, partId: "suffix" }),
    ).toBe(false);
    expect(
      isInlineCaretStopAddressCurrent(address, { ...part, textLength: 4 }),
    ).toBe(false);
    expect(
      isInlineCaretStopAddressCurrent({ ...address, localOffset: 3 }, part),
    ).toBe(false);
    expect(
      isInlineCaretStopAddressCurrent(
        { ...address, localOffset: 3, action: "owner-after" },
        part,
      ),
    ).toBe(true);
    expect(
      isInlineCaretStopAddressCurrent({ ...address, localOffset: 4 }, part),
    ).toBe(false);
  });

  it("validates extended grapheme boundaries and span alignment identically for combining and ZWJ clusters", () => {
    const combining = "e\u0301x";
    const family = "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}";
    expect(extendedGraphemeBoundaries("")).toEqual([0]);
    expect(extendedGraphemeBoundaries(combining)).toEqual([0, 2, 3]);
    expect(extendedGraphemeBoundaries(family)).toEqual([0, family.length]);

    expect(isInlineCaretGraphemeBoundary(combining, 0)).toBe(true);
    expect(isInlineCaretGraphemeBoundary(combining, 1)).toBe(false);
    expect(isInlineCaretGraphemeBoundary(combining, 2)).toBe(true);
    expect(isInlineCaretGraphemeBoundary(combining, -1)).toBe(false);
    expect(isInlineCaretGraphemeBoundary(combining, 4)).toBe(false);

    expect(isInlineCaretSpanGraphemeAligned(combining, 0, 2)).toBe(true);
    expect(isInlineCaretSpanGraphemeAligned(combining, 0, 1)).toBe(false);
    expect(isInlineCaretSpanGraphemeAligned(family, 0, family.length)).toBe(
      true,
    );
    expect(isInlineCaretSpanGraphemeAligned(family, 0, 2)).toBe(false);
  });
});
