import { afterEach, describe, expect, it, vi } from "vitest";
import { $createParagraphNode, $createTextNode, $getRoot } from "lexical";

import { createEditor } from "@soeditor/core";
import {
  resolveDomInlineCaretBlankBoundaryCandidate,
  resolveDomInlineBoundaryFromPoint,
} from "./inline-caret-blank-boundary.js";
import {
  setDomInlineCaretOwnerTarget,
  registeredDomInlineCaretOwnerAncestor,
  SOEDITOR_INLINE_CARET_PART_ATTRIBUTE,
} from "./inline-caret-protocol.js";

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe("DOM inline caret blank-boundary primitive", () => {
  const bounds = Object.freeze({ left: 100, right: 160 });

  it("maps registered-owner gap halves to logical boundaries in LTR and RTL", () => {
    const inside = (x: number, direction: "ltr" | "rtl") =>
      resolveDomInlineBoundaryFromPoint(x, direction, bounds, "inside");
    expect(inside(110, "ltr")).toBe("before");
    expect(inside(150, "ltr")).toBe("after");
    expect(inside(110, "rtl")).toBe("after");
    expect(inside(150, "rtl")).toBe("before");
  });

  it("fails closed outside an internal gap or for invalid bounds", () => {
    const inside = (
      x: number,
      direction: "ltr" | "rtl",
      box: { left: number; right: number } = bounds,
    ) => resolveDomInlineBoundaryFromPoint(x, direction, box, "inside");
    expect(inside(90, "ltr")).toBeNull();
    expect(inside(170, "rtl")).toBeNull();
    expect(inside(Number.NaN, "ltr")).toBeNull();
    expect(inside(110, "ltr", { left: 100, right: 100 })).toBeNull();
  });

  it("maps presses beyond a sole inline atom's physical sides in LTR and RTL", () => {
    const atom = Object.freeze({ left: 100, right: 180 });
    const outside = (x: number, direction: "ltr" | "rtl") =>
      resolveDomInlineBoundaryFromPoint(x, direction, atom, "outside");
    expect(outside(90, "ltr")).toBe("before");
    expect(outside(190, "ltr")).toBe("after");
    expect(outside(90, "rtl")).toBe("after");
    expect(outside(190, "rtl")).toBe("before");
  });

  it("fails closed over a sole inline atom and for invalid geometry", () => {
    const atom = Object.freeze({ left: 100, right: 180 });
    const outside = (
      x: number,
      direction: "ltr" | "rtl",
      box: { left: number; right: number } = atom,
    ) => resolveDomInlineBoundaryFromPoint(x, direction, box, "outside");
    expect(outside(100, "ltr")).toBeNull();
    expect(outside(140, "ltr")).toBeNull();
    expect(outside(180, "rtl")).toBeNull();
    expect(outside(Number.NaN, "ltr")).toBeNull();
    expect(outside(90, "ltr", { left: 100, right: 100 })).toBeNull();
  });

  it("shares nearest registered-owner lookup across nested DOM", () => {
    const outer = document.createElement("span");
    const owner = document.createElement("span");
    const child = document.createElement("span");
    outer.append(owner);
    owner.append(child);
    setDomInlineCaretOwnerTarget(owner, {
      policyId: "fixture/owner",
      nodeKey: "owner-key",
      instanceId: "owner-instance",
    });

    expect(registeredDomInlineCaretOwnerAncestor(child)).toBe(owner);
    expect(registeredDomInlineCaretOwnerAncestor(owner)).toBe(owner);
    expect(registeredDomInlineCaretOwnerAncestor(outer)).toBeNull();
    expect(registeredDomInlineCaretOwnerAncestor(null)).toBeNull();
  });

  it("separates internal gaps from sole-owner block whitespace", () => {
    const editor = createEditor();
    const root = document.createElement("div");
    document.body.append(root);
    editor.setRootElement(root);
    let paragraphKey = "";
    let ownerKey = "";
    editor.update(
      () => {
        const owner = $createTextNode("owner");
        ownerKey = owner.getKey();
        const paragraph = $createParagraphNode().append(owner);
        paragraphKey = paragraph.getKey();
        $getRoot().clear().append(paragraph);
      },
      { discrete: true },
    );
    const owner = editor.getElementByKey(ownerKey);
    const paragraph = editor.getElementByKey(paragraphKey);
    if (owner === null || paragraph === null) {
      editor.dispose();
      throw new Error("expected reconciled blank-boundary fixture");
    }
    const target = {
      policyId: "fixture/owner",
      nodeKey: ownerKey,
      instanceId: "owner-instance",
    } as const;
    setDomInlineCaretOwnerTarget(owner, target);
    const gap = document.createElement("span");
    owner.append(gap);
    vi.spyOn(owner, "getBoundingClientRect").mockReturnValue({
      ...bounds,
      width: 60,
      top: 0,
      bottom: 20,
      height: 20,
      x: 100,
      y: 0,
      toJSON: () => {},
    } as DOMRect);
    vi.spyOn(Range.prototype, "getClientRects").mockReturnValue([
      new DOMRect(100, 0, 60, 20),
    ] as unknown as DOMRectList);
    vi.spyOn(Range.prototype, "getBoundingClientRect").mockImplementation(
      function (this: Range) {
        return new DOMRect(
          100 + this.startOffset * 12,
          0,
          (this.endOffset - this.startOffset) * 12,
          20,
        );
      },
    );
    try {
      expect(
        resolveDomInlineCaretBlankBoundaryCandidate(editor, gap, 110, 10, root),
      ).toMatchObject({ owner, target, action: "owner-before" });
      expect(
        resolveDomInlineCaretBlankBoundaryCandidate(
          editor,
          paragraph,
          200,
          10,
          root,
        ),
      ).toMatchObject({ owner, target, action: "owner-after" });

      gap.setAttribute(SOEDITOR_INLINE_CARET_PART_ATTRIBUTE, "decoration");
      expect(
        resolveDomInlineCaretBlankBoundaryCandidate(editor, gap, 110, 10, root),
      ).toBeNull();
    } finally {
      editor.dispose();
    }
  });
});
