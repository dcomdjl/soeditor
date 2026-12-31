// @vitest-environment happy-dom

import { $generateHtmlFromNodes } from "@lexical/html";
import {
  $createRangeSelection,
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $isParagraphNode,
  $setSelection,
  type LexicalCommand,
  type LexicalEditor,
} from "lexical";
import { describe, expect, it } from "vitest";

import { attachDomSurface } from "@soeditor/surface-dom";
import { createTestEditor, layoutEditorStateForTest } from "@soeditor/testing";
import {
  $createPageSectionNode,
  $getPageFooter,
  $getPageHeader,
  $isPageSectionNode,
  PagesExtension,
} from "@soeditor/pages";

import {
  SET_RULER_BLOCK_FORMAT_COMMAND,
  SET_RULER_PAGE_FORMAT_COMMAND,
} from "../editing/commands.js";
import {
  getRulerSnapshot,
  registerRulerSnapshotListener,
} from "../headless/snapshot.js";
import { RulerExtension } from "../extension.js";
import {
  $getRulerBlockFormat,
  $setRulerBlockFormat,
} from "../model/block-format.js";

describe("@soeditor/ruler", () => {
  it("persists selection-owned logical block indents and applies one Canvas box", () => {
    const editor = createTestEditor(RulerExtension);
    try {
      editor.update(
        () => {
          const paragraph = $createParagraphNode().append(
            $createTextNode("Ruler geometry"),
          );
          $getRoot().clear().append(paragraph);
          paragraph.selectStart();
        },
        { discrete: true },
      );

      const before = getRulerSnapshot(editor);
      expect(before.block?.targets).toHaveLength(1);
      expect(
        dispatchDiscrete(editor, SET_RULER_BLOCK_FORMAT_COMMAND, {
          targets: before.block!.targets,
          patch: { startIndent: 24, firstLineIndent: 0, endIndent: 12 },
          contentWidth: 300,
        }),
      ).toBe(true);

      const layout = layoutEditorStateForTest(editor, {
        width: 300,
        padding: 0,
      });
      expect(layout.blocks[0]?.box.style.margin).toEqual({
        top: 0,
        right: 12,
        bottom: 0,
        left: 24,
      });
      expect(layout.blocks[0]?.box.contentBox).toMatchObject({
        x: 24,
        width: 264,
      });

      const json = editor.getEditorState().toJSON();
      const serializedParagraph = json.root.children[0];
      expect(serializedParagraph?.$).toMatchObject({
        rulerBlockFormat: {
          startIndent: 24,
          firstLineIndent: 0,
          endIndent: 12,
        },
      });
    } finally {
      editor.dispose();
    }
  });

  it("decorates the same paragraph state in the DOM Surface", async () => {
    const editor = createTestEditor(RulerExtension);
    const root = document.createElement("div");
    document.body.append(root);
    try {
      editor.update(
        () => {
          const paragraph = $createParagraphNode().append(
            $createTextNode("DOM ruler"),
          );
          $getRoot().clear().append(paragraph);
          paragraph.selectStart();
        },
        { discrete: true },
      );
      const before = getRulerSnapshot(editor);
      dispatchDiscrete(editor, SET_RULER_BLOCK_FORMAT_COMMAND, {
        targets: before.block!.targets,
        patch: { startIndent: 18, firstLineIndent: 24, endIndent: 9 },
        contentWidth: 300,
      });

      const surface = attachDomSurface(editor, { mode: "dom", root });
      await surface.ready;
      expect(root.querySelector("p")?.style.marginInlineStart).toBe("18px");
      expect(root.querySelector("p")?.style.textIndent).toBe("24px");
      expect(root.querySelector("p")?.style.marginInlineEnd).toBe("9px");
      surface.dispose();
    } finally {
      editor.dispose();
      root.remove();
    }
  });

  it("composes Lexical ElementNode indent padding alongside Ruler margins in Canvas", () => {
    const editor = createTestEditor(RulerExtension);
    try {
      editor.update(
        () => {
          const paragraph = $createParagraphNode().append(
            $createTextNode("Combined indent"),
          );
          paragraph.setIndent(1);
          $setRulerBlockFormat(paragraph, {
            startIndent: 24,
            firstLineIndent: 0,
            endIndent: 12,
          });
          $getRoot().clear().append(paragraph);
        },
        { discrete: true },
      );

      const layout = layoutEditorStateForTest(editor, {
        width: 300,
        padding: 0,
      });
      expect(layout.blocks[0]?.box.style.margin).toEqual({
        top: 0,
        right: 12,
        bottom: 0,
        left: 24,
      });
      expect(layout.blocks[0]?.box.style.padding).toEqual({
        top: 0,
        right: 0,
        bottom: 0,
        left: 40,
      });
      expect(layout.blocks[0]?.box.contentBox).toMatchObject({
        x: 64,
        width: 224,
      });
    } finally {
      editor.dispose();
    }
  });

  it("exports logical CSS without leaking a Ruler-private DOM marker", () => {
    const editor = createTestEditor(RulerExtension);
    try {
      editor.update(
        () => {
          const paragraph = $createParagraphNode().append(
            $createTextNode("Exported ruler"),
          );
          $getRoot().clear().append(paragraph);
          $setRulerBlockFormat(paragraph, {
            startIndent: 18,
            firstLineIndent: -6,
            endIndent: 9,
          });
        },
        { discrete: true },
      );
      const html = editor
        .getEditorState()
        .read(() => $generateHtmlFromNodes(editor));
      const document = new DOMParser().parseFromString(html, "text/html");
      const paragraph = document.querySelector("p");
      expect(paragraph?.style.marginInlineStart).toBe("18px");
      expect(paragraph?.style.textIndent).toBe("-6px");
      expect(paragraph?.style.marginInlineEnd).toBe("9px");
      expect(html).not.toContain("data-soeditor-ruler");
    } finally {
      editor.dispose();
    }
  });

  it("maps logical indents for RTL and reports mixed multi-block values", () => {
    const editor = createTestEditor(RulerExtension);
    try {
      editor.update(
        () => {
          const firstText = $createTextNode("First");
          const secondText = $createTextNode("Second");
          const first = $createParagraphNode().append(firstText);
          const second = $createParagraphNode().append(secondText);
          first.setDirection("rtl");
          second.setDirection("rtl");
          $getRoot().clear().append(first, second);
          const selection = $createRangeSelection();
          selection.setTextNodeRange(
            firstText,
            0,
            secondText,
            secondText.getTextContentSize(),
          );
          $setSelection(selection);
        },
        { discrete: true },
      );

      const before = getRulerSnapshot(editor);
      expect(before.block).toMatchObject({
        direction: "rtl",
        startIndent: 0,
        endIndent: 0,
      });
      expect(before.block?.targets).toHaveLength(2);
      expect(
        dispatchDiscrete(editor, SET_RULER_BLOCK_FORMAT_COMMAND, {
          targets: before.block!.targets,
          patch: { startIndent: 20, firstLineIndent: 0, endIndent: 8 },
          contentWidth: 300,
        }),
      ).toBe(true);

      const layout = layoutEditorStateForTest(editor, {
        width: 300,
        padding: 0,
      });
      expect(layout.blocks).toHaveLength(2);
      for (const block of layout.blocks) {
        expect(block.box.style.margin).toEqual({
          top: 0,
          right: 20,
          bottom: 0,
          left: 8,
        });
      }

      editor.update(
        () => {
          const second = $getRoot().getLastChild();
          if (!$isParagraphNode(second)) {
            throw new Error("expected second paragraph");
          }
          $setRulerBlockFormat(second, {
            startIndent: 32,
            firstLineIndent: 4,
            endIndent: 8,
          });
        },
        { discrete: true },
      );
      expect(getRulerSnapshot(editor).block).toMatchObject({
        direction: "rtl",
        startIndent: null,
        firstLineIndent: null,
        endIndent: 8,
      });
    } finally {
      editor.dispose();
    }
  });

  it("keeps multi-block targets in document order for a backward selection", () => {
    const editor = createTestEditor(RulerExtension);
    try {
      let firstKey = "";
      let secondKey = "";
      editor.update(
        () => {
          const firstText = $createTextNode("First");
          const secondText = $createTextNode("Second");
          const first = $createParagraphNode().append(firstText);
          const second = $createParagraphNode().append(secondText);
          firstKey = first.getKey();
          secondKey = second.getKey();
          $getRoot().clear().append(first, second);
          const selection = $createRangeSelection();
          selection.setTextNodeRange(
            secondText,
            secondText.getTextContentSize(),
            firstText,
            0,
          );
          $setSelection(selection);
        },
        { discrete: true },
      );

      const snapshot = getRulerSnapshot(editor);
      expect(snapshot.block?.targets.map(({ key }) => key)).toEqual([
        firstKey,
        secondKey,
      ]);
      expect(
        dispatchDiscrete(editor, SET_RULER_BLOCK_FORMAT_COMMAND, {
          targets: snapshot.block!.targets,
          patch: { startIndent: 24 },
          contentWidth: 300,
        }),
      ).toBe(true);
    } finally {
      editor.dispose();
    }
  });

  it("keeps the snapshot subscription current when the initial listener re-enters", () => {
    const editor = createTestEditor(RulerExtension);
    try {
      let secondKey = "";
      editor.update(
        () => {
          const first = $createParagraphNode().append($createTextNode("First"));
          const second = $createParagraphNode().append(
            $createTextNode("Second"),
          );
          secondKey = second.getKey();
          $getRoot().clear().append(first, second);
          first.selectStart();
        },
        { discrete: true },
      );
      const targetKeys: string[] = [];
      const unregister = registerRulerSnapshotListener(editor, (snapshot) => {
        targetKeys.push(snapshot.block?.targets[0]?.key ?? "");
        if (targetKeys.length === 1) {
          editor.update(() => $getRoot().getLastChild()?.selectStart(), {
            discrete: true,
          });
        }
      });

      expect(targetKeys).toHaveLength(2);
      expect(targetKeys[1]).toBe(secondKey);
      unregister();
    } finally {
      editor.dispose();
    }
  });

  it("updates selected PageSection margins with stale-state protection", () => {
    const editor = createTestEditor(RulerExtension, PagesExtension);
    try {
      editor.update(
        () => {
          const section = $createPageSectionNode();
          const paragraph = section.getFirstChild();
          if (!$isParagraphNode(paragraph)) {
            throw new Error("expected canonical page paragraph");
          }
          paragraph.append($createTextNode("Page body"));
          $getRoot().clear().append(section);
          paragraph.selectStart();
        },
        { discrete: true },
      );
      const before = getRulerSnapshot(editor);
      expect(before.page).not.toBeNull();
      const expectedFormat = before.page!.format;
      expect(
        dispatchDiscrete(editor, SET_RULER_PAGE_FORMAT_COMMAND, {
          sectionKey: before.page!.sectionKey,
          expectedFormat,
          patch: {
            margins: { left: 72, right: 64, top: 80, bottom: 70 },
          },
          regionHeights: { header: 0, footer: 0 },
        }),
      ).toBe(true);
      expect(
        dispatchDiscrete(editor, SET_RULER_PAGE_FORMAT_COMMAND, {
          sectionKey: before.page!.sectionKey,
          expectedFormat,
          patch: { margins: { left: 48 } },
        }),
      ).toBe(false);

      editor.getEditorState().read(() => {
        const section = $getRoot().getFirstChild();
        expect($isPageSectionNode(section)).toBe(true);
        if (!$isPageSectionNode(section)) {
          throw new Error("expected page section");
        }
        expect(section.getPageFormat().margins).toEqual({
          top: 80,
          right: 64,
          bottom: 70,
          left: 72,
        });
        const paragraph = section.getFirstChild();
        expect($isParagraphNode(paragraph)).toBe(true);
        if ($isParagraphNode(paragraph)) {
          expect($getRulerBlockFormat(paragraph)).toEqual({
            startIndent: 0,
            firstLineIndent: 0,
            endIndent: 0,
          });
        }
      });
    } finally {
      editor.dispose();
    }
  });

  it("constrains a block command by the live Pages content width", () => {
    const editor = createTestEditor(RulerExtension, PagesExtension);
    try {
      editor.update(
        () => {
          const section = $createPageSectionNode({
            format: {
              size: { width: 200, height: 300 },
              margins: { top: 40, right: 40, bottom: 40, left: 40 },
              headerDistance: 20,
              footerDistance: 20,
            },
          });
          const paragraph = section.getFirstChild();
          if (!$isParagraphNode(paragraph)) {
            throw new Error("expected canonical page paragraph");
          }
          paragraph.append($createTextNode("Live content width"));
          $getRoot().clear().append(section);
          paragraph.selectStart();
        },
        { discrete: true },
      );
      const before = getRulerSnapshot(editor);
      expect(
        dispatchDiscrete(editor, SET_RULER_BLOCK_FORMAT_COMMAND, {
          targets: before.block!.targets,
          patch: { startIndent: 500 },
          contentWidth: 1_000,
        }),
      ).toBe(true);
      expect(getRulerSnapshot(editor).block?.startIndent).toBe(72);
    } finally {
      editor.dispose();
    }
  });

  it("constrains every block by its own section in a cross-section selection", () => {
    const editor = createTestEditor(RulerExtension, PagesExtension);
    try {
      editor.update(
        () => {
          const sections = [200, 300].map((width) =>
            $createPageSectionNode({
              format: {
                size: { width, height: 400 },
                margins: { top: 40, right: 40, bottom: 40, left: 40 },
                headerDistance: 20,
                footerDistance: 20,
              },
            }),
          );
          $getRoot()
            .clear()
            .append(...sections);
          const texts = sections.map((section) => {
            const paragraph = section.getFirstChild();
            if (!$isParagraphNode(paragraph)) {
              throw new Error("expected canonical body paragraph");
            }
            const text = $createTextNode("Selected paragraph");
            paragraph.append(text);
            return text;
          });
          const selection = $createRangeSelection();
          selection.anchor.set(texts[0]!.getKey(), 0, "text");
          selection.focus.set(texts[1]!.getKey(), 10, "text");
          $setSelection(selection);
        },
        { discrete: true },
      );
      const before = getRulerSnapshot(editor);
      expect(before.page).toBeNull();
      expect(
        dispatchDiscrete(editor, SET_RULER_BLOCK_FORMAT_COMMAND, {
          targets: before.block!.targets,
          patch: { startIndent: 500 },
          contentWidth: 1_000,
        }),
      ).toBe(true);
      expect(
        getRulerSnapshot(editor).block?.targets.map(
          ({ format }) => format.startIndent,
        ),
      ).toEqual([72, 172]);
    } finally {
      editor.dispose();
    }
  });

  it.each([
    ["body", 102, 150],
    ["header", 250, 320],
    ["footer", 250, 320],
  ] as const)(
    "constrains %s indents to the story width in a two-column section",
    (region, expectedIndent, expectedWidth) => {
      const editor = createTestEditor(RulerExtension, PagesExtension);
      try {
        editor.update(
          () => {
            const section = $createTwoColumnSection();
            const paragraph =
              region === "body"
                ? section.getFirstChild()!
                : (region === "header"
                    ? $getPageHeader(section)
                    : $getPageFooter(section)
                  ).getFirstChild()!;
            $getRoot().clear().append(section);
            paragraph.selectStart();
          },
          { discrete: true },
        );
        const before = getRulerSnapshot(editor);
        expect(
          dispatchDiscrete(editor, SET_RULER_BLOCK_FORMAT_COMMAND, {
            targets: before.block!.targets,
            patch: { startIndent: 250 },
            contentWidth: 320,
          }),
        ).toBe(true);
        expect(getRulerSnapshot(editor).block?.startIndent).toBe(
          expectedIndent,
        );
        expect(before.block?.contentWidth).toBe(expectedWidth);
      } finally {
        editor.dispose();
      }
    },
  );

  it("preserves a minimum line width in every body column when changing page margins", () => {
    const editor = createTestEditor(RulerExtension, PagesExtension);
    try {
      editor.update(
        () => {
          const section = $createTwoColumnSection();
          $getRoot().clear().append(section);
          section.getFirstChild()!.selectStart();
        },
        { discrete: true },
      );
      const before = getRulerSnapshot(editor).page!;
      expect(
        dispatchDiscrete(editor, SET_RULER_PAGE_FORMAT_COMMAND, {
          sectionKey: before.sectionKey,
          expectedFormat: before.format,
          patch: { margins: { left: 312 } },
        }),
      ).toBe(true);
      expect(getRulerSnapshot(editor).page!.format.margins.left).toBe(244);
    } finally {
      editor.dispose();
    }
  });

  it("publishes column policy and effective story width changes without a format change", () => {
    const editor = createTestEditor(RulerExtension, PagesExtension);
    try {
      editor.update(
        () => {
          const section = $createTwoColumnSection();
          $getRoot().clear().append(section);
          section.getFirstChild()!.selectStart();
        },
        { discrete: true },
      );
      const snapshots: ReturnType<typeof getRulerSnapshot>[] = [];
      const unregister = registerRulerSnapshotListener(editor, (snapshot) =>
        snapshots.push(snapshot),
      );
      try {
        editor.update(
          () => {
            const section = $getRoot().getFirstChild();
            if (!$isPageSectionNode(section))
              throw new Error("expected section");
            section.setPageColumns({ count: 3, gap: 20 });
          },
          { discrete: true },
        );
        expect(snapshots).toHaveLength(2);
        expect(snapshots[0]!.page!.columns).toEqual({ count: 2, gap: 20 });
        expect(snapshots[1]!.page!.columns).toEqual({ count: 3, gap: 20 });
        expect(snapshots[1]!.block!.contentWidth).toBeCloseTo(280 / 3);
        expect(snapshots[1]!.page!.format).toEqual(snapshots[0]!.page!.format);
      } finally {
        unregister();
      }
    } finally {
      editor.dispose();
    }
  });

  it("updates header distance for the selected page region", () => {
    const editor = createTestEditor(RulerExtension, PagesExtension);
    try {
      editor.update(
        () => {
          const section = $createPageSectionNode({
            format: {
              margins: { top: 72, right: 72, bottom: 72, left: 72 },
              headerDistance: 36,
            },
          });
          const header = $getPageHeader(section).getFirstChild();
          if (!$isParagraphNode(header)) {
            throw new Error("expected canonical header paragraph");
          }
          header.append($createTextNode("Header"));
          $getRoot().clear().append(section);
          header.selectStart();
        },
        { discrete: true },
      );
      const before = getRulerSnapshot(editor);
      expect(before.page?.activeRegion).toBe("header");
      expect(
        dispatchDiscrete(editor, SET_RULER_PAGE_FORMAT_COMMAND, {
          sectionKey: before.page!.sectionKey,
          expectedFormat: before.page!.format,
          patch: { headerDistance: 48 },
          regionHeights: { header: 0 },
        }),
      ).toBe(true);
      expect(getRulerSnapshot(editor).page?.format.headerDistance).toBe(48);
    } finally {
      editor.dispose();
    }
  });

  it("preserves accepted header content when reducing the top margin", () => {
    const editor = createTestEditor(RulerExtension, PagesExtension);
    try {
      editor.update(
        () => {
          const section = $createPageSectionNode({
            format: {
              margins: { top: 72, right: 72, bottom: 72, left: 72 },
              headerDistance: 36,
            },
          });
          const paragraph = section.getFirstChild();
          if (!$isParagraphNode(paragraph)) {
            throw new Error("expected canonical page paragraph");
          }
          paragraph.append($createTextNode("Guarded top margin"));
          $getRoot().clear().append(section);
          paragraph.selectStart();
        },
        { discrete: true },
      );
      const before = getRulerSnapshot(editor);
      expect(
        dispatchDiscrete(editor, SET_RULER_PAGE_FORMAT_COMMAND, {
          sectionKey: before.page!.sectionKey,
          expectedFormat: before.page!.format,
          patch: { margins: { top: 0 } },
          regionHeights: { header: 18 },
        }),
      ).toBe(true);
      expect(getRulerSnapshot(editor).page?.format).toMatchObject({
        margins: { top: 54 },
        headerDistance: 36,
      });
    } finally {
      editor.dispose();
    }
  });

  it("preserves the current reserved page regions when layout metrics are absent", () => {
    const editor = createTestEditor(RulerExtension, PagesExtension);
    try {
      editor.update(
        () => {
          const section = $createPageSectionNode({
            format: {
              margins: { top: 72, right: 72, bottom: 72, left: 72 },
              headerDistance: 36,
              footerDistance: 30,
            },
          });
          const paragraph = section.getFirstChild();
          if (!$isParagraphNode(paragraph)) {
            throw new Error("expected canonical page paragraph");
          }
          paragraph.append($createTextNode("Reserved page regions"));
          $getRoot().clear().append(section);
          paragraph.selectStart();
        },
        { discrete: true },
      );
      const before = getRulerSnapshot(editor);
      expect(
        dispatchDiscrete(editor, SET_RULER_PAGE_FORMAT_COMMAND, {
          sectionKey: before.page!.sectionKey,
          expectedFormat: before.page!.format,
          patch: { margins: { top: 0, bottom: 0 } },
        }),
      ).toBe(false);
      expect(getRulerSnapshot(editor).page?.format.margins).toMatchObject({
        top: 72,
        bottom: 72,
      });
    } finally {
      editor.dispose();
    }
  });

  it("fails closed for Canvas first-line geometry instead of approximating it", () => {
    const editor = createTestEditor(RulerExtension);
    try {
      editor.update(
        () => {
          const paragraph = $createParagraphNode().append(
            $createTextNode("Canvas first line"),
          );
          $getRoot().clear().append(paragraph);
          $setRulerBlockFormat(paragraph, { firstLineIndent: 24 });
          paragraph.selectStart();
        },
        { discrete: true },
      );
      expect(() =>
        layoutEditorStateForTest(editor, { width: 300, padding: 0 }),
      ).toThrow(/SkParagraph.*first-line|first-line.*SkParagraph/);
    } finally {
      editor.dispose();
    }
  });

  it("updates one page-margin axis without rewriting the other axis", () => {
    const editor = createTestEditor(RulerExtension, PagesExtension);
    try {
      editor.update(
        () => {
          const section = $createPageSectionNode();
          const paragraph = section.getFirstChild();
          if (!$isParagraphNode(paragraph)) {
            throw new Error("expected canonical page paragraph");
          }
          paragraph.append($createTextNode("Partial margin"));
          $getRoot().clear().append(section);
          paragraph.selectStart();
        },
        { discrete: true },
      );
      const before = getRulerSnapshot(editor);
      expect(
        dispatchDiscrete(editor, SET_RULER_PAGE_FORMAT_COMMAND, {
          sectionKey: before.page!.sectionKey,
          expectedFormat: before.page!.format,
          patch: { margins: { left: 72 } },
        }),
      ).toBe(true);
      const after = getRulerSnapshot(editor);
      expect(after.page?.format.margins).toEqual({
        ...before.page!.format.margins,
        left: 72,
      });
    } finally {
      editor.dispose();
    }
  });

  it("rejects a drag commit after the selection target becomes stale", () => {
    const editor = createTestEditor(RulerExtension);
    try {
      editor.update(
        () => {
          const first = $createParagraphNode().append($createTextNode("One"));
          const second = $createParagraphNode().append($createTextNode("Two"));
          $getRoot().clear().append(first, second);
          first.selectStart();
        },
        { discrete: true },
      );
      const before = getRulerSnapshot(editor);
      editor.update(() => $getRoot().getLastChild()?.selectStart(), {
        discrete: true,
      });
      expect(
        dispatchDiscrete(editor, SET_RULER_BLOCK_FORMAT_COMMAND, {
          targets: before.block!.targets,
          patch: { startIndent: 40 },
          contentWidth: 300,
        }),
      ).toBe(false);
    } finally {
      editor.dispose();
    }
  });

  it("rejects document mutations while the editor is readonly", () => {
    const editor = createTestEditor(RulerExtension);
    try {
      editor.update(
        () => {
          const paragraph = $createParagraphNode().append(
            $createTextNode("Readonly"),
          );
          $getRoot().clear().append(paragraph);
          paragraph.selectStart();
        },
        { discrete: true },
      );
      const before = getRulerSnapshot(editor);
      editor.setEditable(false);
      expect(
        dispatchDiscrete(editor, SET_RULER_BLOCK_FORMAT_COMMAND, {
          targets: before.block!.targets,
          patch: { startIndent: 24 },
          contentWidth: 300,
        }),
      ).toBe(false);
      expect(getRulerSnapshot(editor).block?.startIndent).toBe(0);
    } finally {
      editor.dispose();
    }
  });

  it("fails closed for malformed command payloads without partial mutation", () => {
    const editor = createTestEditor(RulerExtension, PagesExtension);
    try {
      editor.update(
        () => {
          const section = $createPageSectionNode();
          const paragraph = section.getFirstChild();
          if (!$isParagraphNode(paragraph)) {
            throw new Error("expected canonical page paragraph");
          }
          paragraph.append($createTextNode("Malformed payload"));
          $getRoot().clear().append(section);
          paragraph.selectStart();
        },
        { discrete: true },
      );
      const before = getRulerSnapshot(editor);
      expect(() =>
        dispatchDiscrete(editor, SET_RULER_BLOCK_FORMAT_COMMAND, null as never),
      ).not.toThrow();
      expect(() =>
        dispatchDiscrete(editor, SET_RULER_PAGE_FORMAT_COMMAND, null as never),
      ).not.toThrow();
      expect(getRulerSnapshot(editor)).toEqual(before);
    } finally {
      editor.dispose();
    }
  });
});

function $createTwoColumnSection() {
  return $createPageSectionNode({
    format: {
      size: { width: 400, height: 600 },
      margins: { top: 60, right: 40, bottom: 60, left: 40 },
      headerDistance: 20,
      footerDistance: 20,
    },
    columns: { count: 2, gap: 20 },
  });
}

function dispatchDiscrete<T>(
  editor: LexicalEditor,
  command: LexicalCommand<T>,
  payload: T,
): boolean {
  let handled = false;
  editor.update(
    () => {
      handled = editor.dispatchCommand(command, payload);
    },
    { discrete: true },
  );
  return handled;
}
