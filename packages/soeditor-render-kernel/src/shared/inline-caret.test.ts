import { describe, expect, it } from "vitest";

import {
  inlineCaretMutationDomain,
  isInlineCaretAction,
  canComposeInlineOwnerRange,
  inlineOwnerNavigationRequestAction,
  isWholeOwnerSelectionTarget,
  resolveInlineCaretActionAtOffset,
  resolveInlineOwnerPointerIntent,
  resolveInlineShellDeletion,
  type InlineCaretPartPolicy,
} from "./inline-caret.js";

describe("inline caret semantic resolver", () => {
  it("preserves explicit surrounding-flow boundaries for editable, readonly and control owners", () => {
    for (const content of ["editable", "readonly", "control"] as const) {
      for (const action of ["owner-before", "owner-after"] as const) {
        expect(
          resolveInlineOwnerPointerIntent({
            content,
            ownerSelection: "whole",
            hit: { kind: "shell", action },
          }),
        ).toEqual({ kind: "caret", action });
      }
      expect(
        resolveInlineOwnerPointerIntent({
          content,
          ownerSelection: "whole",
          hit: { kind: "shell", action: "preserve" },
        }),
      ).toEqual({ kind: "select-owner" });
    }
  });

  it("admits owner-scoped composition only for one real content domain", () => {
    expect(
      canComposeInlineOwnerRange({
        anchorOwner: null,
        focusOwner: null,
        touchedOwners: [],
      }),
    ).toBe(true);
    expect(
      canComposeInlineOwnerRange({
        anchorOwner: "value",
        focusOwner: "value",
        touchedOwners: ["value"],
      }),
    ).toBe(true);
    expect(
      canComposeInlineOwnerRange({
        anchorOwner: "value",
        focusOwner: null,
        touchedOwners: ["value"],
      }),
    ).toBe(false);
    expect(
      canComposeInlineOwnerRange({
        anchorOwner: null,
        focusOwner: null,
        touchedOwners: ["value"],
      }),
    ).toBe(false);
    expect(
      canComposeInlineOwnerRange({
        anchorOwner: "a",
        focusOwner: "b",
        touchedOwners: ["a", "b"],
      }),
    ).toBe(false);
  });
  it("accepts real owner and content actions inside source-free parts without adding presentation stops", () => {
    for (const action of [
      "owner-before",
      "owner-after",
      "content-first",
      "content-last",
    ] as const) {
      expect(isInlineCaretAction(action)).toBe(true);
      const resolved = resolveInlineCaretActionAtOffset(
        { start: action, interior: action, end: action },
        6,
        3,
      );
      expect(resolved).toBe(action);
      expect(
        resolveInlineOwnerPointerIntent({
          content: "editable",
          hit: { kind: "shell", action },
        }),
      ).toEqual({ kind: "caret", action });
    }
    expect(isInlineCaretAction("unknown")).toBe(false);
  });
  it("resolves start, interior and end from one part-local offset", () => {
    const policy: InlineCaretPartPolicy = {
      start: "owner-before",
      interior: "presentation-before",
      end: "content-first",
    };

    expect(resolveInlineCaretActionAtOffset(policy, 4, 0)).toBe("owner-before");
    expect(resolveInlineCaretActionAtOffset(policy, 4, 1)).toBe(
      "presentation-before",
    );
    expect(resolveInlineCaretActionAtOffset(policy, 4, 3)).toBe(
      "presentation-before",
    );
    expect(resolveInlineCaretActionAtOffset(policy, 4, 4)).toBe(
      "content-first",
    );
  });

  it("defaults an undeclared interior to preserve", () => {
    expect(
      resolveInlineCaretActionAtOffset(
        { start: "owner-before", end: "owner-after" },
        3,
        1,
      ),
    ).toBe("preserve");
  });

  it("fails closed for invalid lengths and offsets", () => {
    const policy: InlineCaretPartPolicy = {
      start: "owner-before",
      interior: "presentation-before",
      end: "owner-after",
    };
    for (const [length, offset] of [
      [0, 0],
      [-1, 0],
      [1.5, 1],
      [4, -1],
      [4, 5],
      [4, 1.5],
    ] as const) {
      expect(
        resolveInlineCaretActionAtOffset(policy, length, offset),
      ).toBeNull();
    }
  });

  it("classifies mutation ownership independently from Surface geometry", () => {
    expect(inlineCaretMutationDomain("preserve")).toBe("none");
    expect(inlineCaretMutationDomain("presentation-before")).toBe("none");
    expect(inlineCaretMutationDomain("presentation-after")).toBe("none");
    expect(inlineCaretMutationDomain("content-first")).toBe("owner-content");
    expect(inlineCaretMutationDomain("content-last")).toBe("owner-content");
    expect(inlineCaretMutationDomain("owner-before")).toBe("surrounding-flow");
    expect(inlineCaretMutationDomain("owner-after")).toBe("surrounding-flow");
  });

  it("reduces owner-first and content-nearest pointer semantics once", () => {
    expect(
      resolveInlineOwnerPointerIntent({
        content: "editable",
        ownerSelection: "whole",
        pointerSelection: "content-nearest",
        hit: { kind: "shell", action: "owner-before" },
      }),
    ).toEqual({ kind: "caret", action: "content-first" });
    expect(
      resolveInlineOwnerPointerIntent({
        content: "editable",
        ownerSelection: "whole",
        pointerSelection: "content-nearest",
        hit: { kind: "shell", action: "presentation-after" },
      }),
    ).toEqual({ kind: "caret", action: "content-last" });
    expect(
      resolveInlineOwnerPointerIntent({
        content: "readonly",
        ownerSelection: "whole",
        pointerSelection: "content-nearest",
        hit: { kind: "content" },
      }),
    ).toEqual({ kind: "content" });
    expect(
      resolveInlineOwnerPointerIntent({
        content: "control",
        ownerSelection: "whole",
        hit: { kind: "shell", action: "presentation-after" },
      }),
    ).toEqual({ kind: "select-owner" });
  });
});

describe("inline owner navigation request action", () => {
  it("enters content from outside through the crossed owner edge", () => {
    expect(inlineOwnerNavigationRequestAction("outside", "before")).toBe(
      "content-first",
    );
    expect(inlineOwnerNavigationRequestAction("outside", "after")).toBe(
      "content-last",
    );
  });

  it("leaves content or an owner selection through the crossed edge", () => {
    for (const origin of ["content", "selection"] as const) {
      expect(inlineOwnerNavigationRequestAction(origin, "before")).toBe(
        "owner-before",
      );
      expect(inlineOwnerNavigationRequestAction(origin, "after")).toBe(
        "owner-after",
      );
    }
  });
});

describe("inline owner traits shared by DOM and Canvas", () => {
  it("treats nodeSelection owners as whole only for an explicit NodeSelection", () => {
    // DOM `wholeOwnerRefForNode(..., explicitSelection)`.
    expect(
      isWholeOwnerSelectionTarget({ ownerSelection: "whole" }, false),
    ).toBe(true);
    expect(isWholeOwnerSelectionTarget({ nodeSelection: "whole" }, true)).toBe(
      true,
    );
    expect(isWholeOwnerSelectionTarget({ nodeSelection: "whole" }, false)).toBe(
      false,
    );
    expect(isWholeOwnerSelectionTarget({}, true)).toBe(false);
  });

  it("never deletes shell text: enters owner content or keeps the caret", () => {
    const before: InlineCaretPartPolicy = {
      start: "owner-before",
      interior: "presentation-before",
      end: "content-first",
    };
    const after: InlineCaretPartPolicy = {
      start: "content-last",
      interior: "presentation-after",
      end: "owner-after",
    };
    // DOM field: Delete at owner-before / Backspace at owner-after move into
    // the content edge; Backspace at content-first / Delete at content-last
    // stay inside the owner.
    expect(resolveInlineShellDeletion(before, "forward")).toBe("content-first");
    expect(resolveInlineShellDeletion(after, "backward")).toBe("content-last");
    expect(resolveInlineShellDeletion(before, "backward")).toBe("keep");
    expect(resolveInlineShellDeletion(after, "forward")).toBe("keep");
    // Parts that do not separate flow from content keep their own semantics.
    expect(
      resolveInlineShellDeletion(
        { start: "owner-before", end: "owner-after" },
        "backward",
      ),
    ).toBeNull();
    expect(
      resolveInlineShellDeletion(
        { start: "presentation-before", end: "content-first" },
        "forward",
      ),
    ).toBeNull();
  });
});
