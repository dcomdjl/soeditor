import { describe, expect, it } from "vitest";

import {
  inlineOwnerArrowNavigationRequest,
  inlineOwnerOutwardSides,
  logicalEdgeForSide,
  resolveInlineOwnerArrow,
  type InlineOwnerArrowContext,
  type InlineOwnerArrowOwner,
  type InlineOwnerContentCaret,
} from "./inline-owner-navigation.js";

const LTR = inlineOwnerOutwardSides(true);
const RTL = inlineOwnerOutwardSides(false);
const PROVEN = { kind: "proven" } as const;
const UNPROVEN = { kind: "unproven" } as const;

/** `contentNavigation: "text"` field (the DOM caret-parity `field` fixture). */
const field: InlineOwnerArrowOwner = {
  key: "field",
  content: "editable",
  contentNavigation: "text",
  outward: LTR,
};
/** Text field that also opts into object-first navigation. */
const wholeField: InlineOwnerArrowOwner = {
  ...field,
  key: "whole-field",
  ownerSelection: "whole",
};
/** Atomic control owner (Tag/Button chip). */
const chip: InlineOwnerArrowOwner = {
  key: "chip",
  content: "control",
  ownerSelection: "whole",
  outward: LTR,
};
/** Whole owner with editable content but no text content navigation. */
const wholeInline: InlineOwnerArrowOwner = {
  key: "whole-inline",
  content: "editable",
  ownerSelection: "whole",
  outward: LTR,
};

function inContent(
  owner: InlineOwnerArrowOwner,
  at: "first" | "last" | "interior" | "empty",
  extra: Partial<InlineOwnerContentCaret> = {},
): InlineOwnerContentCaret {
  return {
    owner,
    atFirst: at === "first" || at === "empty",
    atLast: at === "last" || at === "empty",
    textEdge: at !== "empty",
    ...extra,
  };
}

function arrow(
  context: InlineOwnerArrowContext,
  side: "left" | "right",
  proposed: { kind: "proven" } | { kind: "unproven" } = PROVEN,
  focusedControlInContent?: boolean,
) {
  return resolveInlineOwnerArrow({
    context,
    side,
    proposed,
    ...(focusedControlInContent === undefined
      ? {}
      : { focusedControlInContent }),
  });
}

describe("inline owner Arrow navigation (DOM semantics)", () => {
  it("maps physical sides to logical edges for LTR and RTL owners", () => {
    expect(logicalEdgeForSide(true, "left")).toBe("before");
    expect(logicalEdgeForSide(true, "right")).toBe("after");
    expect(logicalEdgeForSide(false, "left")).toBe("after");
    expect(logicalEdgeForSide(false, "right")).toBe("before");
    expect(LTR).toEqual({ before: "left", after: "right" });
    expect(RTL).toEqual({ before: "right", after: "left" });
  });

  describe("contentNavigation text", () => {
    it("enters an adjacent owner on its content edge, never on a shell stop", () => {
      expect(arrow({ kind: "collapsed", next: field }, "right")).toEqual({
        kind: "action",
        ownerKey: "field",
        action: "content-first",
        origin: "outside",
      });
      expect(arrow({ kind: "collapsed", previous: field }, "left")).toEqual({
        kind: "action",
        ownerKey: "field",
        action: "content-last",
        origin: "outside",
      });
    });

    it("leaves moving away from an adjacent owner to plain navigation", () => {
      expect(arrow({ kind: "collapsed", next: field }, "left")).toBeNull();
      expect(arrow({ kind: "collapsed", previous: field }, "right")).toBeNull();
    });

    it("blocks entry when the engine cannot prove the owner edge direction", () => {
      expect(
        arrow(
          {
            kind: "collapsed",
            next: { ...field, outward: { before: null, after: "right" } },
          },
          "right",
        ),
      ).toEqual({ kind: "blocked" });
    });

    it("exits a content edge to the matching owner boundary", () => {
      expect(
        arrow(
          { kind: "collapsed", textOwner: inContent(field, "first") },
          "left",
        ),
      ).toEqual({
        kind: "action",
        ownerKey: "field",
        action: "owner-before",
        origin: "content",
      });
      expect(
        arrow(
          { kind: "collapsed", textOwner: inContent(field, "last") },
          "right",
        ),
      ).toEqual({
        kind: "action",
        ownerKey: "field",
        action: "owner-after",
        origin: "content",
      });
    });

    it("steps inward from a content edge only with a proven neighbor", () => {
      for (const [at, side] of [
        ["first", "right"],
        ["last", "left"],
      ] as const) {
        const context: InlineOwnerArrowContext = {
          kind: "collapsed",
          textOwner: inContent(field, at),
        };
        expect(arrow(context, side)).toEqual({
          kind: "native",
          ownerKey: "field",
          step: "content-inward",
        });
        expect(arrow(context, side, UNPROVEN)).toEqual({ kind: "blocked" });
      }
    });

    it("keeps interior content movement native", () => {
      for (const side of ["left", "right"] as const) {
        expect(
          arrow(
            { kind: "collapsed", textOwner: inContent(field, "interior") },
            side,
            UNPROVEN,
          ),
        ).toEqual({
          kind: "native",
          ownerKey: "field",
          step: "content-interior",
        });
      }
    });

    it("leaves empty content through the edge on the travel side", () => {
      const context: InlineOwnerArrowContext = {
        kind: "collapsed",
        textOwner: inContent(field, "empty"),
      };
      expect(arrow(context, "left")).toMatchObject({ action: "owner-before" });
      expect(arrow(context, "right")).toMatchObject({ action: "owner-after" });
    });

    it("uses engine-proven geometry for RTL owners and blocks unproven edges", () => {
      const rtl = { ...field, outward: RTL };
      expect(
        arrow(
          { kind: "collapsed", textOwner: inContent(rtl, "first") },
          "right",
        ),
      ).toMatchObject({ action: "owner-before" });
      expect(arrow({ kind: "collapsed", next: rtl }, "left")).toMatchObject({
        action: "content-first",
      });
      expect(
        arrow(
          {
            kind: "collapsed",
            textOwner: inContent(
              { ...field, outward: { before: null, after: null } },
              "first",
            ),
          },
          "left",
        ),
      ).toEqual({ kind: "blocked" });
    });

    it("honors an engine-proven shell action on the exit side", () => {
      expect(
        arrow(
          {
            kind: "collapsed",
            textOwner: inContent(field, "first", {
              shellExit: { before: "owner-after" },
            }),
          },
          "left",
        ),
      ).toMatchObject({ action: "owner-after" });
    });

    it("exits a NodeSelection by physical side and blocks an unproven side", () => {
      expect(arrow({ kind: "owner-selected", owner: field }, "right")).toEqual({
        kind: "action",
        ownerKey: "field",
        action: "owner-after",
        origin: "selection",
      });
      expect(arrow({ kind: "owner-selected", owner: field }, "left")).toEqual({
        kind: "action",
        ownerKey: "field",
        action: "owner-before",
        origin: "selection",
      });
      expect(
        arrow(
          {
            kind: "owner-selected",
            owner: { ...field, outward: { before: null, after: null } },
          },
          "left",
        ),
      ).toEqual({ kind: "blocked" });
    });

    it("wins over whole-owner selection for the same owner", () => {
      expect(arrow({ kind: "collapsed", next: wholeField }, "right")).toEqual({
        kind: "action",
        ownerKey: "whole-field",
        action: "content-first",
        origin: "outside",
      });
      expect(
        arrow(
          {
            kind: "collapsed",
            textOwner: inContent(wholeField, "last"),
            wholeOwner: inContent(wholeField, "last"),
          },
          "right",
        ),
      ).toMatchObject({ kind: "action", action: "owner-after" });
      expect(
        arrow({ kind: "owner-selected", owner: wholeField }, "left"),
      ).toMatchObject({ kind: "action", action: "owner-before" });
    });
  });

  describe("whole-owner selection", () => {
    it("selects an adjacent owner only when the caret already touches it", () => {
      expect(arrow({ kind: "collapsed", next: chip }, "right")).toEqual({
        kind: "select-owner",
        ownerKey: "chip",
        origin: "outside",
        edge: "before",
      });
      expect(arrow({ kind: "collapsed", previous: chip }, "left")).toEqual({
        kind: "select-owner",
        ownerKey: "chip",
        origin: "outside",
        edge: "after",
      });
      // One grapheme past the owner: plain navigation reaches its edge first.
      expect(arrow({ kind: "collapsed" }, "left")).toBeNull();
      expect(arrow({ kind: "collapsed", previous: chip }, "right")).toBeNull();
    });

    it("exits a selected owner on the physical side", () => {
      expect(arrow({ kind: "owner-selected", owner: chip }, "right")).toEqual({
        kind: "exit-owner",
        ownerKey: "chip",
        edge: "after",
      });
      expect(
        arrow(
          { kind: "owner-selected", owner: { ...chip, outward: RTL } },
          "right",
        ),
      ).toEqual({ kind: "exit-owner", ownerKey: "chip", edge: "before" });
    });

    it("selects from an editable content edge moving outward", () => {
      expect(
        arrow(
          { kind: "collapsed", wholeOwner: inContent(wholeInline, "last") },
          "right",
        ),
      ).toEqual({
        kind: "select-owner",
        ownerKey: "whole-inline",
        origin: "content",
        edge: "after",
      });
      expect(
        arrow(
          { kind: "collapsed", wholeOwner: inContent(wholeInline, "first") },
          "right",
        ),
      ).toBeNull();
      expect(
        arrow(
          {
            kind: "collapsed",
            wholeOwner: inContent(
              { ...wholeInline, content: "readonly" },
              "last",
            ),
          },
          "right",
        ),
      ).toBeNull();
    });

    it("yields to a focused control inside owner content", () => {
      expect(
        arrow({ kind: "collapsed", next: chip }, "right", PROVEN, true),
      ).toBeNull();
      expect(
        arrow({ kind: "collapsed", next: field }, "right", PROVEN, true),
      ).toMatchObject({ action: "content-first" });
    });

    it("ignores non-owner selections", () => {
      expect(arrow({ kind: "other" }, "left")).toBeNull();
      const plain: InlineOwnerArrowOwner = {
        key: "plain",
        content: "editable",
        outward: LTR,
      };
      expect(
        arrow({ kind: "owner-selected", owner: plain }, "left"),
      ).toBeNull();
      expect(
        arrow({ kind: "collapsed", next: plain, previous: plain }, "left"),
      ).toBeNull();
    });
  });

  it("maps outcomes to product navigation requests", () => {
    expect(
      inlineOwnerArrowNavigationRequest({
        kind: "select-owner",
        ownerKey: "chip",
        origin: "outside",
        edge: "before",
      }),
    ).toEqual({ action: "content-first", origin: "outside" });
    expect(
      inlineOwnerArrowNavigationRequest({
        kind: "select-owner",
        ownerKey: "chip",
        origin: "content",
        edge: "after",
      }),
    ).toEqual({ action: "owner-after", origin: "content" });
    expect(
      inlineOwnerArrowNavigationRequest({
        kind: "exit-owner",
        ownerKey: "chip",
        edge: "before",
      }),
    ).toEqual({ action: "owner-before", origin: "selection" });
    expect(
      inlineOwnerArrowNavigationRequest({
        kind: "action",
        ownerKey: "field",
        action: "content-last",
        origin: "outside",
      }),
    ).toEqual({ action: "content-last", origin: "outside" });
  });
});
