import { defineExtension } from "@lexical/extension";
import {
  $create,
  $createParagraphNode,
  $createTextNode,
  $createLineBreakNode,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  ElementNode,
  DecoratorNode,
  type EditorConfig,
  type NodeKey,
} from "lexical";
import { describe, expect, it } from "vitest";

import { createEditor } from "./create-editor.js";
import {
  $applyInlineCaretAction,
  $getAdjacentInlineCaretNode,
  $resolveInlineCaretActionPoint,
} from "./inline-caret-selection.js";

class InlineCaretSelectionFixtureNode extends ElementNode {
  $config() {
    return this.config("inline-caret-selection-fixture", {
      extends: ElementNode,
    });
  }

  static getType(): string {
    return "inline-caret-selection-fixture";
  }

  static clone(
    node: InlineCaretSelectionFixtureNode,
  ): InlineCaretSelectionFixtureNode {
    return new InlineCaretSelectionFixtureNode(node.getKey());
  }

  constructor(key: NodeKey | undefined = undefined) {
    super(key);
  }

  createDOM(_config: EditorConfig): HTMLElement {
    return document.createElement("span");
  }

  updateDOM(): boolean {
    return false;
  }

  isInline(): boolean {
    return true;
  }

  canBeEmpty(): false {
    return false;
  }
}

function $createInlineCaretSelectionFixtureNode(): InlineCaretSelectionFixtureNode {
  return $create(InlineCaretSelectionFixtureNode);
}

class AtomicCaretFixtureNode extends DecoratorNode<null> {
  $config() {
    return this.config("atomic-caret-fixture", { extends: DecoratorNode });
  }
  createDOM(): HTMLElement {
    return document.createElement("span");
  }
  updateDOM(): boolean {
    return false;
  }
  decorate(): null {
    return null;
  }
}

class ShadowCaretFixtureNode extends ElementNode {
  $config() {
    return this.config("shadow-caret-fixture", { extends: ElementNode });
  }
  createDOM(): HTMLElement {
    return document.createElement("div");
  }
  updateDOM(): boolean {
    return false;
  }
  isShadowRoot(): boolean {
    return true;
  }
}

const FixtureExtension = defineExtension({
  name: "fixture/inline-caret-selection",
  nodes: [
    InlineCaretSelectionFixtureNode,
    AtomicCaretFixtureNode,
    ShadowCaretFixtureNode,
  ],
});

describe("inline caret Lexical selection executor", () => {
  it("finds adjacent nodes through inline wrappers without escaping a block or an element point", () => {
    const editor = createEditor({ extensions: [FixtureExtension] });
    try {
      editor.update(
        () => {
          const text = $createTextNode("ab");
          const inner = $createInlineCaretSelectionFixtureNode().append(text);
          const outer = $createInlineCaretSelectionFixtureNode().append(inner);
          const before = $createTextNode("before");
          const after = $createTextNode("after");
          const block = $createParagraphNode().append(before, outer, after);
          $getRoot()
            .clear()
            .append($createParagraphNode(), block, $createParagraphNode());
          expect(
            $getAdjacentInlineCaretNode(text.select(0, 0).anchor, "before"),
          ).toBe(before);
          expect(
            $getAdjacentInlineCaretNode(text.select(2, 2).anchor, "after"),
          ).toBe(after);
          const middle = text.select(1, 1).anchor;
          expect($getAdjacentInlineCaretNode(middle, "before")).toBeNull();
          expect($getAdjacentInlineCaretNode(middle, "after")).toBeNull();
          expect(
            $getAdjacentInlineCaretNode(before.select(0, 0).anchor, "before"),
          ).toBeNull();
          expect(
            $getAdjacentInlineCaretNode(after.selectEnd().anchor, "after"),
          ).toBeNull();
          const element = {
            type: "element",
            key: outer.getKey(),
            offset: 0,
          } as const;
          expect($getAdjacentInlineCaretNode(element, "before")).toBeNull();
          expect($getAdjacentInlineCaretNode(element, "after")).toBe(inner);
          expect(
            $getAdjacentInlineCaretNode({ ...element, offset: 1 }, "after"),
          ).toBeNull();
        },
        { discrete: true },
      );
    } finally {
      editor.dispose();
    }
  });

  it("resolves atomic structural edges without inventing editable atom content", () => {
    const editor = createEditor({ extensions: [FixtureExtension] });
    try {
      editor.update(
        () => {
          const owner = $create(AtomicCaretFixtureNode);
          $getRoot().clear().append(owner);
          const target = {
            ownerKey: owner.getKey(),
            boundaryKey: owner.getKey(),
          };
          expect(
            $resolveInlineCaretActionPoint(target, "owner-before"),
          ).toEqual({ key: "root", offset: 0, type: "element" });
          expect($resolveInlineCaretActionPoint(target, "owner-after")).toEqual(
            { key: "root", offset: 1, type: "element" },
          );
          expect(
            $resolveInlineCaretActionPoint(target, "content-first"),
          ).toBeNull();
        },
        { discrete: true },
      );
    } finally {
      editor.dispose();
    }
  });

  it("gives empty source one owner point while preserving real line-break boundaries", () => {
    const editor = createEditor({ extensions: [FixtureExtension] });
    try {
      editor.update(
        () => {
          const owner = $createInlineCaretSelectionFixtureNode().append(
            $createTextNode("").toggleUnmergeable(),
          );
          const lineOwner = $createInlineCaretSelectionFixtureNode().append(
            $createLineBreakNode(),
          );
          $getRoot()
            .clear()
            .append($createParagraphNode().append(owner, lineOwner));
          const target = {
            ownerKey: owner.getKey(),
            boundaryKey: owner.getKey(),
          };
          for (const action of ["content-first", "content-last"] as const) {
            expect($resolveInlineCaretActionPoint(target, action)).toEqual({
              key: owner.getKey(),
              offset: 0,
              type: "element",
            });
          }
          expect(
            $resolveInlineCaretActionPoint(
              { ownerKey: lineOwner.getKey(), boundaryKey: lineOwner.getKey() },
              "content-last",
            ),
          ).toEqual({ key: lineOwner.getKey(), offset: 1, type: "element" });
        },
        { discrete: true },
      );
    } finally {
      editor.dispose();
    }
  });

  it("does not resolve an ancestor boundary across a shadow-root editing domain", () => {
    const editor = createEditor({ extensions: [FixtureExtension] });
    try {
      editor.update(
        () => {
          const owner = $createInlineCaretSelectionFixtureNode().append(
            $createTextNode("x"),
          );
          const shadow = $create(ShadowCaretFixtureNode).append(
            $createParagraphNode().append(owner),
          );
          $getRoot().clear().append(shadow);
          expect(
            $resolveInlineCaretActionPoint(
              { ownerKey: owner.getKey(), boundaryKey: shadow.getKey() },
              "owner-after",
            ),
          ).toBeNull();
        },
        { discrete: true },
      );
    } finally {
      editor.dispose();
    }
  });
  it("resolves every action to one canonical live point without mutating first", () => {
    const editor = createEditor({ extensions: [FixtureExtension] });
    try {
      editor.update(
        () => {
          const before = $createTextNode("A");
          const value = $createTextNode("xy");
          const owner = $createInlineCaretSelectionFixtureNode().append(value);
          const after = $createTextNode("B");
          const paragraph = $createParagraphNode().append(before, owner, after);
          $getRoot().clear().append(paragraph);
          before.selectEnd();
          const initial = $getSelection();
          expect($isRangeSelection(initial)).toBe(true);

          const target = {
            ownerKey: owner.getKey(),
            boundaryKey: owner.getKey(),
          };
          expect(
            $resolveInlineCaretActionPoint(target, "owner-before"),
          ).toEqual({
            key: paragraph.getKey(),
            offset: 1,
            type: "element",
          });
          expect(
            $resolveInlineCaretActionPoint(target, "presentation-before"),
          ).toEqual({ key: paragraph.getKey(), offset: 1, type: "element" });
          expect($resolveInlineCaretActionPoint(target, "owner-after")).toEqual(
            {
              key: paragraph.getKey(),
              offset: 2,
              type: "element",
            },
          );
          expect(
            $resolveInlineCaretActionPoint(target, "presentation-after"),
          ).toEqual({ key: paragraph.getKey(), offset: 2, type: "element" });
          expect(
            $resolveInlineCaretActionPoint(target, "content-first"),
          ).toEqual({
            key: value.getKey(),
            offset: 0,
            type: "text",
          });
          expect(
            $resolveInlineCaretActionPoint(target, "content-last"),
          ).toEqual({
            key: value.getKey(),
            offset: 2,
            type: "text",
          });

          // Pure resolution did not replace or move the current selection.
          expect($getSelection()).toBe(initial);
          if ($isRangeSelection(initial)) {
            expect(initial.anchor).toMatchObject({
              key: before.getKey(),
              offset: 1,
              type: "text",
            });
          }

          const applied = $applyInlineCaretAction(target, "presentation-after");
          expect(applied?.isCollapsed()).toBe(true);
          expect(applied?.anchor).toMatchObject({
            key: paragraph.getKey(),
            offset: 2,
            type: "element",
          });
        },
        { discrete: true },
      );
    } finally {
      editor.dispose();
    }
  });

  it("supports an attached-ancestor boundary target while content stays owner-owned", () => {
    const editor = createEditor({ extensions: [FixtureExtension] });
    try {
      editor.update(
        () => {
          const value = $createTextNode("x");
          const owner = $createInlineCaretSelectionFixtureNode().append(value);
          const paragraph = $createParagraphNode().append(owner);
          $getRoot().clear().append(paragraph);
          const target = {
            ownerKey: owner.getKey(),
            boundaryKey: paragraph.getKey(),
          };
          expect(
            $resolveInlineCaretActionPoint(target, "owner-before"),
          ).toEqual({
            key: "root",
            offset: 0,
            type: "element",
          });
          expect($resolveInlineCaretActionPoint(target, "owner-after")).toEqual(
            {
              key: "root",
              offset: 1,
              type: "element",
            },
          );
          expect(
            $resolveInlineCaretActionPoint(target, "content-first"),
          ).toEqual({
            key: value.getKey(),
            offset: 0,
            type: "text",
          });
        },
        { discrete: true },
      );
    } finally {
      editor.dispose();
    }
  });

  it("fails closed when real content disappears", () => {
    const editor = createEditor({ extensions: [FixtureExtension] });
    try {
      editor.update(
        () => {
          const before = $createTextNode("A");
          const beforeParagraph = $createParagraphNode().append(before);
          const owner = $createParagraphNode();
          $getRoot().clear().append(beforeParagraph, owner);
          before.selectEnd();
          const initial = $getSelection();
          const target = {
            ownerKey: owner.getKey(),
            boundaryKey: owner.getKey(),
          };
          expect(
            $resolveInlineCaretActionPoint(target, "content-first"),
          ).toBeNull();
          expect($applyInlineCaretAction(target, "content-last")).toBeNull();
          expect($getSelection()).toBe(initial);
        },
        { discrete: true },
      );
    } finally {
      editor.dispose();
    }
  });

  it("rejects every action once the owner subtree is detached", () => {
    const editor = createEditor({ extensions: [FixtureExtension] });
    try {
      editor.update(
        () => {
          const before = $createTextNode("A");
          const stableParagraph = $createParagraphNode().append(before);
          const owner = $createInlineCaretSelectionFixtureNode().append(
            $createTextNode("value"),
          );
          const detachedParagraph = $createParagraphNode().append(owner);
          $getRoot().clear().append(stableParagraph, detachedParagraph);
          before.selectEnd();
          const initial = $getSelection();
          const target = {
            ownerKey: owner.getKey(),
            boundaryKey: owner.getKey(),
          };

          detachedParagraph.remove();
          for (const action of [
            "owner-before",
            "owner-after",
            "presentation-before",
            "presentation-after",
            "content-first",
            "content-last",
          ] as const) {
            expect($resolveInlineCaretActionPoint(target, action)).toBeNull();
            expect($applyInlineCaretAction(target, action)).toBeNull();
            expect($getSelection()).toBe(initial);
          }
        },
        { discrete: true },
      );
    } finally {
      editor.dispose();
    }
  });

  it("rejects a stale ancestor boundary after the owner moves", () => {
    const editor = createEditor({ extensions: [FixtureExtension] });
    try {
      editor.update(
        () => {
          const owner = $createInlineCaretSelectionFixtureNode().append(
            $createTextNode("value"),
          );
          const originalParent = $createParagraphNode().append(owner);
          const nextParent = $createParagraphNode();
          $getRoot().clear().append(originalParent, nextParent);
          const staleTarget = {
            ownerKey: owner.getKey(),
            boundaryKey: originalParent.getKey(),
          };

          nextParent.append(owner);
          expect(
            $resolveInlineCaretActionPoint(staleTarget, "owner-before"),
          ).toBeNull();
          expect(
            $resolveInlineCaretActionPoint(
              {
                ownerKey: owner.getKey(),
                boundaryKey: nextParent.getKey(),
              },
              "owner-before",
            ),
          ).toEqual({
            key: "root",
            offset: 1,
            type: "element",
          });
        },
        { discrete: true },
      );
    } finally {
      editor.dispose();
    }
  });
});
