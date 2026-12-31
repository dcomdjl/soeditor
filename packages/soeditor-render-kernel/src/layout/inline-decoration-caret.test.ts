import { describe, expect, it } from "vitest";

import {
  hasInlineDecorationCaretRunAtOffset,
  resolveInlineDecorationCaretStop,
} from "./inline-decoration-caret.js";
import type { BlockLayout } from "./types.js";

function caretBlock(overrides: Partial<BlockLayout> = {}): BlockLayout {
  return {
    key: "block",
    type: "paragraph",
    text: "ab",
    x: 0,
    y: 0,
    width: 20,
    height: 20,
    lines: [],
    sourceRanges: [],
    inlineDecorationCaretRuns: [],
    ...overrides,
  } as BlockLayout;
}

describe("Canvas inline decoration caret topology", () => {
  it("uses affinity only to choose seam ownership, then resolves part-local semantics", () => {
    const block = caretBlock({
      inlineDecorationCaretRuns: [
        {
          ownerKey: "owner-a",
          boundaryKey: "ancestor",
          partId: "prefix",
          start: 0,
          end: 1,
          caret: {
            start: "owner-before",
            interior: "presentation-before",
            end: "presentation-before",
          },
        },
        {
          ownerKey: "owner-b",
          boundaryKey: "ancestor",
          partId: "prefix",
          start: 1,
          end: 2,
          caret: {
            start: "owner-before",
            interior: "presentation-before",
            end: "owner-after",
          },
        },
      ],
    });

    expect(
      resolveInlineDecorationCaretStop(block, 1, "upstream")?.stop,
    ).toEqual({
      ownerKey: "owner-a",
      boundaryKey: "ancestor",
      partId: "prefix",
      textLength: 1,
      localOffset: 1,
      affinity: "upstream",
      action: "presentation-before",
    });
    expect(
      resolveInlineDecorationCaretStop(block, 1, "downstream")?.stop,
    ).toEqual({
      ownerKey: "owner-b",
      boundaryKey: "ancestor",
      partId: "prefix",
      textLength: 1,
      localOffset: 0,
      affinity: "downstream",
      action: "owner-before",
    });
  });

  it("fails content actions closed when the projected owner has no real content run", () => {
    const block = caretBlock({
      text: "[",
      inlineDecorationCaretRuns: [
        {
          ownerKey: "owner",
          boundaryKey: "owner",
          partId: "tag-open",
          start: 0,
          end: 1,
          caret: {
            start: "presentation-before",
            interior: "presentation-before",
            end: "content-first",
          },
        },
      ],
    });

    expect(
      resolveInlineDecorationCaretStop(block, 1, "upstream")?.stop.action,
    ).toBe("preserve");
  });

  it("never exposes a part seam that splits the paragraph grapheme topology", () => {
    const block = caretBlock({
      text: "e\u0301[",
      inlineDecorationCaretRuns: [
        {
          ownerKey: "owner",
          boundaryKey: "owner",
          partId: "prefix",
          start: 0,
          end: 1,
          caret: {
            start: "owner-before",
            interior: "presentation-before",
            end: "presentation-before",
          },
        },
        {
          ownerKey: "owner",
          boundaryKey: "owner",
          partId: "tag-open",
          start: 1,
          end: 3,
          caret: {
            start: "presentation-before",
            interior: "presentation-before",
            end: "content-first",
          },
        },
      ],
      inlineContentCaretRuns: [
        { key: "owner", start: 3, end: 3, preference: "inside" },
      ],
    });

    // The visual seam between `e` and the combining acute accent is not an
    // extended-grapheme boundary in the shaped paragraph. Neither affinity
    // may manufacture a presentation caret there just because it is a part
    // boundary.
    expect(resolveInlineDecorationCaretStop(block, 1, "upstream")).toBeNull();
    expect(resolveInlineDecorationCaretStop(block, 1, "downstream")).toBeNull();

    // The tag-open part itself starts inside that cluster, so its complete
    // caret policy is fail-closed even at a later legal paragraph boundary.
    // The raw run still exists, allowing hit-test/navigation to distinguish
    // this from ordinary source text and preserve the current selection.
    expect(hasInlineDecorationCaretRunAtOffset(block, 2, "upstream")).toBe(
      true,
    );
    expect(resolveInlineDecorationCaretStop(block, 2, "upstream")).toBeNull();
  });

  it("rejects UTF-16 offsets inside emoji grapheme clusters", () => {
    const value = "A😀B";
    const block = caretBlock({
      text: value,
      inlineDecorationCaretRuns: [
        {
          ownerKey: "owner",
          boundaryKey: "owner",
          partId: "prefix",
          start: 0,
          end: value.length,
          caret: {
            start: "owner-before",
            interior: "presentation-before",
            end: "presentation-before",
          },
        },
      ],
    });

    expect(resolveInlineDecorationCaretStop(block, 2, "upstream")).toBeNull();
    expect(
      resolveInlineDecorationCaretStop(block, 3, "upstream")?.stop.localOffset,
    ).toBe(3);
  });
});
