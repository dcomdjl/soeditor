import { describe, expect, it } from "vitest";

import {
  BUILT_IN_HEADING_SOURCE_ID,
  DEFAULT_HEADING_CAPABILITIES,
  clampOutlineHeadingLevel,
  createOutlineSlugBase,
  filterOutlineEntries,
  findAdjacentSiblingSectionTarget,
  findOutlineTextMatchRanges,
  normalizeOutlineConfig,
  resolveVisibleActiveKey,
} from "../index.js";
import { buildOutlineModel, type RawOutlineEntry } from "../model/tree.js";

function makeRaw(
  key: string,
  level: 1 | 2 | 3 | 4 | 5 | 6,
  text: string,
  isTopLevel = true,
): RawOutlineEntry {
  return Object.freeze({
    key,
    sourceId: BUILT_IN_HEADING_SOURCE_ID,
    kind: "heading",
    text,
    level,
    topLevelKey: key,
    isTopLevel,
    capabilities: DEFAULT_HEADING_CAPABILITIES,
  });
}

describe("@soeditor/outline model algorithms", () => {
  it("builds hierarchy, hierarchical numbering, deduplicated slugs, and diagnostics", () => {
    const model = buildOutlineModel(
      [
        makeRaw("k1", 1, "项目概述"),
        makeRaw("k2", 3, "跳级细节"),
        makeRaw("k3", 2, "项目概述"),
        makeRaw("k4", 2, ""),
        makeRaw("k5", 1, "Conclusion & Next!"),
      ],
      false,
    );

    expect(
      model.entries.map((e) => [e.key, e.depth, e.numberLabel, e.slug]),
    ).toEqual([
      ["k1", 0, "1", "项目概述"],
      ["k2", 1, "1.1", "跳级细节"],
      ["k3", 1, "1.2", "项目概述-2"],
      ["k4", 1, "1.3", "section"],
      ["k5", 0, "2", "conclusion-next"],
    ]);

    expect(model.entries[0]?.descendantCount).toBe(3);
    expect(model.entries[0]?.childKeys).toEqual(["k2", "k3", "k4"]);
    expect(model.levelCounts).toEqual({
      1: 2,
      2: 2,
      3: 1,
      4: 0,
      5: 0,
      6: 0,
    });
    expect(model.diagnostics).toEqual([
      expect.objectContaining({
        code: "SKIPPED_LEVEL",
        key: "k2",
        level: 3,
        expectedMaxLevel: 2,
      }),
      expect.objectContaining({
        code: "EMPTY_HEADING",
        key: "k4",
        level: 2,
      }),
    ]);
  });

  it("filters entries by query and maxLevel while preserving ancestor context", () => {
    const model = buildOutlineModel(
      [
        makeRaw("k1", 1, "总览"),
        makeRaw("k2", 2, "架构设计"),
        makeRaw("k3", 3, "Canvas 渲染管线"),
        makeRaw("k4", 1, "附录"),
      ],
      false,
    );

    const filtered = filterOutlineEntries(model.entries, {
      query: "canvas",
      maxLevel: 6,
    });
    expect([...filtered.directMatchKeys]).toEqual(["k3"]);
    expect([...filtered.visibleKeys]).toEqual(["k3", "k1", "k2"]);
    expect(filtered.matchRangesByKey.get("k3")).toEqual([{ start: 0, end: 6 }]);

    const levelCapped = filterOutlineEntries(model.entries, {
      query: "",
      maxLevel: 2,
    });
    expect([...levelCapped.visibleKeys]).toEqual(["k1", "k2", "k4"]);
  });

  it("maps activeKey inside collapsed subtree to the outermost collapsed ancestor", () => {
    const model = buildOutlineModel(
      [
        makeRaw("k1", 1, "A"),
        makeRaw("k2", 2, "A.1"),
        makeRaw("k3", 3, "A.1.1"),
      ],
      false,
    );

    expect(resolveVisibleActiveKey(model.entries, "k3", new Set())).toBe("k3");
    expect(resolveVisibleActiveKey(model.entries, "k3", new Set(["k2"]))).toBe(
      "k2",
    );
    expect(
      resolveVisibleActiveKey(model.entries, "k3", new Set(["k1", "k2"])),
    ).toBe("k1");
  });

  it("computes adjacent sibling section targets and validates config bounds", () => {
    const model = buildOutlineModel(
      [
        makeRaw("k1", 1, "One"),
        makeRaw("k2", 2, "One.A"),
        makeRaw("k3", 2, "One.B"),
        makeRaw("k4", 1, "Two"),
      ],
      false,
    );

    expect(
      findAdjacentSiblingSectionTarget(model.entries, "k1", "up"),
    ).toBeNull();
    expect(
      findAdjacentSiblingSectionTarget(model.entries, "k1", "down"),
    ).toEqual({
      targetKey: "k4",
      position: "after",
    });
    expect(findAdjacentSiblingSectionTarget(model.entries, "k3", "up")).toEqual(
      {
        targetKey: "k2",
        position: "before",
      },
    );

    expect(clampOutlineHeadingLevel(0)).toBe(1);
    expect(clampOutlineHeadingLevel(9)).toBe(6);
    expect(createOutlineSlugBase("  Hello, 世界!  ")).toBe("hello-世界");
    expect(findOutlineTextMatchRanges("abABab", "ab")).toEqual([
      { start: 0, end: 2 },
      { start: 2, end: 4 },
      { start: 4, end: 6 },
    ]);

    expect(() => normalizeOutlineConfig({ maxEntries: 0 })).toThrow(RangeError);
    expect(() => normalizeOutlineConfig({ minLevel: 4, maxLevel: 2 })).toThrow(
      RangeError,
    );
  });
});
