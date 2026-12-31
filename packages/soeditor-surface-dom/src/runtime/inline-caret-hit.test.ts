// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  SOEDITOR_INLINE_CARET_END_ATTRIBUTE,
  SOEDITOR_INLINE_CARET_INTERIOR_ATTRIBUTE,
  SOEDITOR_INLINE_CARET_PART_ATTRIBUTE,
  SOEDITOR_INLINE_CARET_START_ATTRIBUTE,
  setDomInlineCaretOwnerTarget,
} from "./inline-caret-protocol.js";
import {
  adjacentDomInlineCaretHit,
  domInlineCaretHitAtLocalOffset,
  domInlineCaretOccurrencesAtLocalOffset,
} from "./inline-caret-hit.js";
import { stepDomInlineCaretPastAdjacentText } from "./inline-caret-selection.js";

afterEach(() => {
  document.body.replaceChildren();
});

describe("DOM inline caret grapheme topology", () => {
  it("steps one complete adjacent grapheme on either side of an inline owner", () => {
    const owner = document.createElement("span");
    owner.style.display = "inline-block";
    const before = document.createTextNode("A👩‍💻");
    const after = document.createTextNode("e\u0301B");
    document.body.append(before, owner, after);
    const selection = document.getSelection()!;
    try {
      expect(
        stepDomInlineCaretPastAdjacentText(owner, "owner-before", "ArrowLeft"),
      ).toBe(true);
      expect(selection.anchorNode).toBe(before);
      expect(selection.anchorOffset).toBe(1);
      expect(
        stepDomInlineCaretPastAdjacentText(owner, "owner-after", "ArrowRight"),
      ).toBe(true);
      expect(selection.anchorNode).toBe(after);
      expect(selection.anchorOffset).toBe(2);
    } finally {
      selection.removeAllRanges();
    }
  });

  it("accepts only complete emoji and combining-sequence boundaries", () => {
    for (const [value, valid, invalid] of [
      ["A😀B", [0, 1, 3, 4], [2]],
      ["Ae\u0301B", [0, 1, 3, 4], [2]],
    ] as const) {
      const { part } = fixturePart(value);
      for (const offset of valid) {
        expect(
          domInlineCaretHitAtLocalOffset(part, offset),
          `${JSON.stringify(value)}:${offset}`,
        ).not.toBeNull();
      }
      for (const offset of invalid) {
        expect(
          domInlineCaretHitAtLocalOffset(part, offset),
          `${JSON.stringify(value)}:${offset}`,
        ).toBeNull();
      }
    }
  });

  it("never splits a ZWJ family emoji", () => {
    const family = "👨‍👩‍👧‍👦";
    const { part } = fixturePart(`A${family}B`);
    expect(domInlineCaretHitAtLocalOffset(part, 1)).not.toBeNull();
    expect(domInlineCaretHitAtLocalOffset(part, 2)).toBeNull();
    expect(
      domInlineCaretHitAtLocalOffset(part, 1 + family.length),
    ).not.toBeNull();
  });

  it("rejects a part seam that splits one owner-wide grapheme cluster", () => {
    const owner = registeredOwner();
    const left = decorationPart("prefix", "e");
    const right = decorationPart("tag-open", "\u0301[");
    owner.append(left, right);
    document.body.append(owner);

    expect(domInlineCaretHitAtLocalOffset(left, 1)).toBeNull();
    expect(domInlineCaretHitAtLocalOffset(right, 0)).toBeNull();
    expect(domInlineCaretHitAtLocalOffset(right, 1)).toBeNull();
  });

  it("uses the owning block context so a grapheme cannot cross the inline owner boundary", () => {
    const block = document.createElement("p");
    block.append(document.createTextNode("e"));
    const owner = registeredOwner();
    const prefix = decorationPart("prefix", "\u0301x");
    owner.append(prefix);
    block.append(owner);
    document.body.append(block);

    expect(domInlineCaretHitAtLocalOffset(prefix, 0)).not.toBeNull();
    expect(domInlineCaretHitAtLocalOffset(prefix, 0, block)).toBeNull();
    expect(domInlineCaretHitAtLocalOffset(prefix, 1, block)).toBeNull();
  });

  it("treats a DOM BR as the same hard grapheme boundary as a Lexical line break", () => {
    const block = document.createElement("p");
    block.append(document.createTextNode("e"), document.createElement("br"));
    const owner = registeredOwner();
    const prefix = decorationPart("prefix", "\u0301x");
    owner.append(prefix);
    block.append(owner);
    document.body.append(block);

    expect(domInlineCaretHitAtLocalOffset(prefix, 0, block)).toMatchObject({
      localOffset: 0,
      action: "presentation-before",
    });
  });

  it("uses shaped Range geometry instead of logical offsets for mixed-bidi horizontal arrows", () => {
    const owner = registeredOwner();
    const part = decorationPart("mixed", "AאבB");
    owner.append(part);
    document.body.append(owner);
    const collapsedX = [0, 10, 30, 20, 40] as const;
    const graphemeRects = [
      { left: 0, width: 10 },
      { left: 20, width: 10 },
      { left: 10, width: 10 },
      { left: 30, width: 10 },
    ] as const;
    const rangeRects = vi
      .spyOn(Range.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: Range) {
        if (this.collapsed) {
          return testRect(collapsedX[this.startOffset] ?? 0, 0);
        }
        const grapheme = graphemeRects[this.startOffset];
        return testRect(grapheme?.left ?? 0, grapheme?.width ?? 10);
      });
    try {
      expect(
        adjacentDomInlineCaretHit(owner, part, 1, "upstream", "right", owner),
      ).toMatchObject({
        part,
        localOffset: 3,
        action: "presentation-before",
      });
      expect(
        adjacentDomInlineCaretHit(owner, part, 3, "downstream", "left", owner),
      ).toMatchObject({
        part,
        localOffset: 1,
        action: "presentation-before",
      });
    } finally {
      rangeRects.mockRestore();
    }
  });

  it("skips zero-distance seam twins and selects the part approached from each physical side", () => {
    const owner = registeredOwner();
    const left = decorationPart("left", "a");
    const right = decorationPart("right", "b");
    left.setAttribute(
      SOEDITOR_INLINE_CARET_END_ATTRIBUTE,
      "presentation-before",
    );
    right.setAttribute(
      SOEDITOR_INLINE_CARET_START_ATTRIBUTE,
      "presentation-after",
    );
    right.setAttribute(SOEDITOR_INLINE_CARET_END_ATTRIBUTE, "owner-after");
    owner.append(left, right);
    document.body.append(owner);
    const rangeRects = vi
      .spyOn(Range.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: Range) {
        const element =
          this.startContainer.nodeType === 3
            ? this.startContainer.parentElement
            : null;
        const base =
          element?.getAttribute(SOEDITOR_INLINE_CARET_PART_ATTRIBUTE) ===
          "right"
            ? 10
            : 0;
        return testRect(base + this.startOffset * 10, this.collapsed ? 0 : 10);
      });
    try {
      expect(
        adjacentDomInlineCaretHit(owner, left, 0, "downstream", "right", owner),
      ).toMatchObject({
        part: left,
        localOffset: 1,
        action: "presentation-before",
      });
      expect(
        adjacentDomInlineCaretHit(owner, left, 1, "upstream", "right", owner),
      ).toMatchObject({
        part: right,
        localOffset: 1,
        action: "owner-after",
      });
      expect(
        adjacentDomInlineCaretHit(owner, right, 1, "upstream", "left", owner),
      ).toMatchObject({
        part: right,
        localOffset: 0,
        action: "presentation-after",
      });
    } finally {
      rangeRects.mockRestore();
    }
  });

  it("keeps upstream and downstream occurrences distinct across a soft-wrap line seam", () => {
    const owner = registeredOwner();
    const part = decorationPart("wrapped", "ab");
    owner.append(part);
    document.body.append(owner);
    const rangeRects = vi
      .spyOn(Range.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: Range) {
        if (this.collapsed) {
          return this.startOffset === 0
            ? testRectAt(0, 0, 0)
            : this.startOffset === 2
              ? testRectAt(10, 20, 0)
              : testRectAt(0, 20, 0);
        }
        return this.startOffset === 0
          ? testRectAt(0, 0, 10)
          : testRectAt(0, 20, 10);
      });
    try {
      expect(domInlineCaretOccurrencesAtLocalOffset(part, 1)).toEqual([
        {
          affinity: "upstream",
          x: 10,
          top: 0,
          bottom: 20,
          ownsSide: "left",
        },
        {
          affinity: "downstream",
          x: 0,
          top: 20,
          bottom: 40,
          ownsSide: "right",
        },
      ]);
      expect(
        adjacentDomInlineCaretHit(owner, part, 1, "upstream", "right", owner),
      ).toMatchObject({
        part,
        localOffset: 1,
        affinity: "downstream",
        action: "presentation-before",
      });
    } finally {
      rangeRects.mockRestore();
    }
  });
});

function testRect(left: number, width: number): DOMRect {
  return testRectAt(left, 0, width);
}

function testRectAt(left: number, top: number, width: number): DOMRect {
  return {
    left,
    right: left + width,
    top,
    bottom: top + 20,
    width,
    height: 20,
    x: left,
    y: top,
    toJSON: () => ({}),
  } as DOMRect;
}

function fixturePart(value: string): Readonly<{
  readonly owner: HTMLElement;
  readonly part: HTMLElement;
}> {
  const owner = registeredOwner();
  const part = decorationPart("prefix", value);
  owner.append(part);
  document.body.append(owner);
  return Object.freeze({ owner, part });
}

function registeredOwner(): HTMLElement {
  const owner = document.createElement("span");
  setDomInlineCaretOwnerTarget(owner, {
    policyId: "fixture/grapheme",
    nodeKey: "fixture-owner",
    instanceId: "fixture-instance",
  });
  return owner;
}

function decorationPart(id: string, text: string): HTMLElement {
  const part = document.createElement("span");
  part.setAttribute(SOEDITOR_INLINE_CARET_PART_ATTRIBUTE, id);
  part.setAttribute(
    SOEDITOR_INLINE_CARET_START_ATTRIBUTE,
    "presentation-before",
  );
  part.setAttribute(
    SOEDITOR_INLINE_CARET_INTERIOR_ATTRIBUTE,
    "presentation-before",
  );
  part.setAttribute(SOEDITOR_INLINE_CARET_END_ATTRIBUTE, "presentation-before");
  part.textContent = text;
  return part;
}
