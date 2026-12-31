import {
  $createListItemNode,
  $createListNode,
  $isListItemNode,
  $isListNode,
  INSERT_ORDERED_LIST_COMMAND,
  ListItemNode,
  ListNode,
} from "@lexical/list";
import {
  buildEditorFromExtensions,
  configExtension,
  defineExtension,
} from "@lexical/extension";
import {
  $createParagraphNode,
  $createTextNode,
  $getNodeByKey,
  $getRoot,
} from "lexical";
import { describe, expect, it } from "vitest";

import {
  createTestEditor,
  getCanvasNodeAdapterForTest,
  layoutEditorStateForTest,
  projectEditorStateForTest,
} from "@soeditor/testing";
import type { CanvasProjectionContext } from "@soeditor/surface-canvas/extension";

import {
  SET_LIST_TYPE_COMMAND,
  TOGGLE_CHECK_LIST_ITEM_COMMAND,
  UNWRAP_LIST_COMMAND,
} from "../editing/commands.js";
import { createListItemCanvasNodeAdapter } from "../canvas/list-canvas-node-adapters.js";
import {
  createListDomTheme,
  SOEDITOR_LIST_DOM_CLASS_NAMES,
} from "../document/dom-theme.js";
import { ListExtension } from "../extension.js";
import * as publicApi from "../index.js";
import { createListRenderPlan } from "../presentation/render-plan.js";
import {
  DEFAULT_LIST_VISUAL_THEME,
  listVisualThemeToDomCssVariables,
  normalizeListVisualTheme,
  type ListVisualTheme,
} from "../presentation/visual-theme.js";

describe("@soeditor/list", () => {
  const ListItemCanvasNodeAdapter = createListItemCanvasNodeAdapter(
    createListRenderPlan(DEFAULT_LIST_VISUAL_THEME),
  );
  it("exposes the same immutable render plan for export consumers", () => {
    const editor = createTestEditor(
      configExtension(ListExtension, {
        visualTheme: {
          ...DEFAULT_LIST_VISUAL_THEME,
          checkedTextColor: "#334455",
          checklist: {
            ...DEFAULT_LIST_VISUAL_THEME.checklist,
            accent: "#bb2233",
          },
        },
      }),
    );
    const plan = publicApi.getListRenderPlan(editor);
    expect(publicApi.getListRenderPlan(editor)).toBe(plan);
    expect(Object.isFrozen(plan)).toBe(true);
    expect(plan.checkedTextColor).toBe("#334455");
    expect(plan.checklist.accent).toBe("#bb2233");
    expect(plan.marker.metrics.checklistSize).toBe(20);
  });
  it("composes the official list extensions and contributes both adapters", () => {
    const editor = createTestEditor(ListExtension);
    expect(editor.hasNodes([ListNode, ListItemNode])).toBe(true);
    expect(getCanvasNodeAdapterForTest(editor, ListNode)?.id).toBe(
      "@soeditor/list/ListNode",
    );
    expect(getCanvasNodeAdapterForTest(editor, ListNode)?.editing).toBe(
      "children",
    );
    expect(getCanvasNodeAdapterForTest(editor, ListItemNode)).toMatchObject({
      id: "@soeditor/list/ListItemNode",
      editing: "text",
    });

    let handled = false;
    editor.update(
      () => {
        const root = $getRoot();
        root.clear();
        const paragraph = $createParagraphNode();
        const text = $createTextNode("first");
        paragraph.append(text);
        root.append(paragraph);
        text.select(0, text.getTextContentSize());
        handled = editor.dispatchCommand(
          INSERT_ORDERED_LIST_COMMAND,
          undefined,
        );
      },
      { discrete: true },
    );
    expect(handled).toBe(true);
    editor.getEditorState().read(() => {
      const list = $getRoot().getFirstChild();
      expect($isListNode(list)).toBe(true);
      if ($isListNode(list)) {
        expect(list.getListType()).toBe("number");
      }
    });

    const theme = createListDomTheme();
    expect(theme.list?.checklist).toBe(SOEDITOR_LIST_DOM_CLASS_NAMES.checklist);
    expect(publicApi.DEFAULT_LIST_VISUAL_THEME).toBe(DEFAULT_LIST_VISUAL_THEME);
    expect(publicApi).not.toHaveProperty("normalizeListVisualTheme");
    expect(publicApi.listVisualThemeToDomCssVariables).toBe(
      listVisualThemeToDomCssVariables,
    );
    for (const internalName of [
      "ListCanvasNodeAdapter",
      "ListItemCanvasNodeAdapter",
      "registerListMarkerCommands",
      "createListDomTheme",
      "SOEDITOR_LIST_DOM_CLASS_NAMES",
      "$handleListInsertParagraph",
      "registerCheckList",
      "registerList",
      "registerListStrictIndentTransform",
      "SoeditorListExtension",
    ]) {
      expect(publicApi).not.toHaveProperty(internalName);
    }

    editor.dispose();
    expect(() => getCanvasNodeAdapterForTest(editor, ListNode)).toThrow(
      /not configured with CanvasSurfaceExtension/i,
    );
    expect(() => getCanvasNodeAdapterForTest(editor, ListItemNode)).toThrow(
      /not configured with CanvasSurfaceExtension/i,
    );
  });

  it("remains a standard Lexical extension without the optional Canvas peer", () => {
    const RootExtension = defineExtension({
      name: "@soeditor/list/TestRoot",
      dependencies: [ListExtension],
    });
    const editor = buildEditorFromExtensions(RootExtension);
    try {
      expect(editor.hasNodes([ListNode, ListItemNode])).toBe(true);
    } finally {
      editor.dispose();
    }
  });

  it("normalizes and serializes one shared immutable visual theme", () => {
    const theme = customListVisualTheme();
    const normalized = normalizeListVisualTheme(theme);
    expect(normalized).toEqual(theme);
    expect(normalized).not.toBe(theme);
    expect(Object.isFrozen(normalized)).toBe(true);
    expect(Object.isFrozen(normalized.checklist)).toBe(true);
    expect(listVisualThemeToDomCssVariables(normalized)).toEqual({
      "--soeditor-list-marker-inline-size": "24px",
      "--soeditor-list-marker-gap": "8px",
      "--soeditor-list-checklist-size": "20px",
      "--soeditor-list-checklist-border-width": "1px",
      "--soeditor-list-checklist-border-radius": "4px",
      "--soeditor-list-marker-color": "#334155",
      "--soeditor-list-ordered-marker-weight": "725",
      "--soeditor-list-muted-color": "#475569",
      "--soeditor-list-accent-color": "#7c3aed",
      "--soeditor-list-accent-foreground-color": "#f5f3ff",
      "--soeditor-list-border-color": "#a78bfa",
      "--soeditor-list-surface-color": "#faf5ff",
      "--soeditor-list-hover-surface-color": "#f3e8ff",
      "--soeditor-list-focus-surface-color": "#ede9fe",
      "--soeditor-list-focus-ring-color": "rgba(124, 58, 237, 0.24)",
      "--soeditor-list-hover-shadow-color": "rgba(124, 58, 237, 0.3)",
    });
    expect(() =>
      normalizeListVisualTheme({
        ...theme,
        markerColor: "\n",
      }),
    ).toThrow(/markerColor.*supported Canvas color token/u);
    expect(() =>
      normalizeListVisualTheme({
        ...theme,
        orderedMarkerFontWeight: 0,
      }),
    ).toThrow(/orderedMarkerFontWeight/u);
    expect(() =>
      normalizeListVisualTheme({ ...theme, unknown: true } as never),
    ).toThrow(/unsupported properties/u);
    const accessorTheme = { ...theme } as Record<string, unknown>;
    Object.defineProperty(accessorTheme, "markerColor", {
      enumerable: true,
      get: () => "#334155",
    });
    expect(() => normalizeListVisualTheme(accessorTheme as never)).toThrow(
      /unsupported properties/u,
    );
  });

  it("rejects unsupported common Canvas colors at both normalizer and editor boundaries", () => {
    const theme = customListVisualTheme();
    for (const unsupported of [
      "hsl(270 80% 55%)",
      "oklch(60% 0.2 270)",
      "var(--list-accent)",
      "rgb(124 58 237 / 80%)",
    ]) {
      expect(() =>
        normalizeListVisualTheme({
          ...theme,
          markerColor: unsupported,
        }),
      ).toThrow(/markerColor.*supported Canvas color token/u);
    }

    const unsupportedCanvasFields: readonly [string, ListVisualTheme][] = [
      ["markerColor", { ...theme, markerColor: "var(--color)" }],
      ["checkedTextColor", { ...theme, checkedTextColor: "var(--color)" }],
      [
        "checklist.accent",
        {
          ...theme,
          checklist: { ...theme.checklist, accent: "var(--color)" },
        },
      ],
      [
        "checklist.foreground",
        {
          ...theme,
          checklist: { ...theme.checklist, foreground: "var(--color)" },
        },
      ],
      [
        "checklist.border",
        {
          ...theme,
          checklist: { ...theme.checklist, border: "var(--color)" },
        },
      ],
      [
        "checklist.surface",
        {
          ...theme,
          checklist: { ...theme.checklist, surface: "var(--color)" },
        },
      ],
      [
        "checklist.hoverSurface",
        {
          ...theme,
          checklist: {
            ...theme.checklist,
            hoverSurface: "var(--color)",
          },
        },
      ],
      [
        "checklist.hoverShadow",
        {
          ...theme,
          checklist: {
            ...theme.checklist,
            hoverShadow: "var(--color)",
          },
        },
      ],
    ];
    for (const [field, unsupportedTheme] of unsupportedCanvasFields) {
      expect(() => normalizeListVisualTheme(unsupportedTheme)).toThrow(
        new RegExp(
          `${field.replace(".", "\\.")}.*supported Canvas color token`,
          "u",
        ),
      );
    }

    const domOnlyTheme = normalizeListVisualTheme({
      ...theme,
      checklist: {
        ...theme.checklist,
        focusSurface: "oklch(95% 0.02 270)",
        focusRing: "hsl(270 80% 55% / 24%)",
      },
    });
    expect(domOnlyTheme.checklist).toMatchObject({
      hoverSurface: "#f3e8ff",
      focusSurface: "oklch(95% 0.02 270)",
      focusRing: "hsl(270 80% 55% / 24%)",
    });

    expect(() =>
      createTestEditor(
        configExtension(ListExtension, {
          visualTheme: {
            ...theme,
            checklist: {
              ...theme.checklist,
              accent: "hsl(270 80% 55%)",
            },
          },
        }),
      ),
    ).toThrow(/checklist\.accent.*supported Canvas color token/u);
  });

  it("projects checklist vectors and checked text from the configured theme without changing source mapping", () => {
    const editor = createTestEditor(
      configExtension(ListExtension, {
        visualTheme: customListVisualTheme(),
      }),
    );
    let checkedTextKey = "";
    try {
      editor.update(
        () => {
          const unchecked = $createListItemNode(false).append(
            $createTextNode("open"),
          );
          const checkedText = $createTextNode("complete");
          checkedTextKey = checkedText.getKey();
          const checked = $createListItemNode(true).append(checkedText);
          $getRoot()
            .clear()
            .append($createListNode("check").append(unchecked, checked));
        },
        { discrete: true },
      );

      const projection = projectEditorStateForTest(editor);
      const checklist = projection.children[0];
      if (checklist?.kind !== "block-container") {
        throw new Error("expected configured checklist");
      }
      expect(checklist.children[0]).toMatchObject({
        kind: "block",
        leading: {
          visual: {
            kind: "vector",
            primitives: [],
            paintStyle: {
              background: { kind: "solid", color: "#faf5ff" },
              border: {
                paint: { kind: "solid", color: "#a78bfa" },
                width: 1,
                rasterAlignment: "device-pixel",
              },
              borderRadius: 4,
            },
            transientStyle: {
              hover: {
                background: { kind: "solid", color: "#f3e8ff" },
                boxShadows: [
                  {
                    color: "rgba(124, 58, 237, 0.3)",
                    spreadRadius: 3,
                  },
                ],
              },
            },
          },
        },
      });
      expect(checklist.children[1]).toMatchObject({
        kind: "block",
        textStyle: {
          color: "#475569",
          textDecorations: ["line-through"],
          textDecorationColor: "#475569",
        },
        leading: {
          visual: {
            kind: "vector",
            paintStyle: {
              background: { kind: "solid", color: "#7c3aed" },
              border: {
                paint: { kind: "solid", color: "#7c3aed" },
                width: 1,
                rasterAlignment: "device-pixel",
              },
              borderRadius: 4,
            },
            primitives: [
              {
                kind: "path",
                fill: { kind: "solid", color: "#f5f3ff" },
              },
            ],
          },
        },
      });

      const checkedLayout = layoutEditorStateForTest(editor).blocks[1]!;
      expect(checkedLayout.sourceRanges).toContainEqual(
        expect.objectContaining({
          key: checkedTextKey,
          type: "text",
          start: 0,
          end: "complete".length,
          sourceStart: 0,
          sourceEnd: "complete".length,
          mapping: "identity",
        }),
      );
    } finally {
      editor.dispose();
    }
  });

  it("shares a bounded recipe set across a long checklist while keeping each activation receipt current", () => {
    const editor = createTestEditor(ListExtension);
    const blocks: ReturnType<CanvasProjectionContext["block"]>[] = [];
    // Observe product output at the authoring boundary before Surface snapshots
    // it; snapshot allocation belongs to the Surface, not this adapter.
    const context = {
      block(node, options) {
        const block: ReturnType<CanvasProjectionContext["block"]> = {
          kind: "block",
          key: node.getKey(),
          blockType: "list-item:check",
          children: [],
          ...options,
        };
        blocks.push(block);
        return block;
      },
    } satisfies Pick<CanvasProjectionContext, "block">;
    try {
      editor.update(
        () => {
          const list = $createListNode("check");
          for (let index = 0; index < 1_000; index++) {
            list.append(
              $createListItemNode(index % 2 === 0).append(
                $createTextNode(`task ${index}`),
              ),
            );
          }
          $getRoot().clear().append(list);
        },
        { discrete: true },
      );

      const projectItems = () =>
        editor.getEditorState().read(() => {
          const list = $getRoot().getFirstChildOrThrow();
          if (!$isListNode(list)) throw new Error("expected checklist");
          for (const item of list.getChildren()) {
            if (!$isListItemNode(item)) throw new Error("expected list item");
            ListItemCanvasNodeAdapter.project(
              item,
              context as CanvasProjectionContext,
            );
          }
        });
      projectItems();
      expect(new Set(blocks.map((block) => block.leading?.visual)).size).toBe(
        2,
      );
      expect(
        new Set(
          blocks
            .filter((block) => block.textStyle !== undefined)
            .map((block) => block.textStyle),
        ).size,
      ).toBe(1);
      expect(
        new Set(blocks.map((block) => block.leading?.interaction?.targetKey))
          .size,
      ).toBe(1_000);
      for (const [index, block] of blocks.entries()) {
        expect(block.leading?.interaction).toMatchObject({
          targetKey: block.key,
          payload: { nodeKey: block.key, expectedChecked: index % 2 === 0 },
        });
      }
      const firstKey = blocks[0]!.key;
      const firstVisual = blocks[0]!.leading?.visual;
      const uncheckedVisual = blocks[1]!.leading?.visual;
      editor.update(
        () => {
          expect(
            editor.dispatchCommand(TOGGLE_CHECK_LIST_ITEM_COMMAND, {
              nodeKey: firstKey,
              expectedChecked: true,
            }),
          ).toBe(true);
        },
        { discrete: true },
      );
      blocks.length = 0;
      projectItems();
      expect(blocks[0]!.leading?.visual).toBe(uncheckedVisual);
      expect(blocks[2]!.leading?.visual).toBe(firstVisual);
      expect(blocks[0]!.leading?.interaction).toMatchObject({
        targetKey: firstKey,
        payload: { nodeKey: firstKey, expectedChecked: false },
      });
      expect(blocks[0]!.textStyle).toBeUndefined();
    } finally {
      editor.dispose();
    }
  });

  it("projects ordered markers with hanging indent and real text source ranges", () => {
    const editor = createTestEditor(ListExtension);
    let firstTextKey = "";
    try {
      editor.update(
        () => {
          const root = $getRoot();
          root.clear();
          const list = $createListNode("number", 3);
          const first = $createListItemNode();
          const firstText = $createTextNode("alpha beta gamma delta epsilon");
          firstTextKey = firstText.getKey();
          first.append(firstText);
          const second = $createListItemNode();
          second.append($createTextNode("second"));
          list.append(first, second);
          root.append(list);
        },
        { discrete: true },
      );

      const projection = projectEditorStateForTest(editor);
      const list = projection.children[0];
      expect(list).toMatchObject({
        kind: "block-container",
        blockType: "list:number",
      });
      if (list?.kind !== "block-container") {
        throw new Error("expected list block container");
      }
      expect(list.children[0]).toMatchObject({
        kind: "block",
        blockType: "list-item:number",
        leading: { text: "3." },
      });
      expect(list.children[1]).toMatchObject({
        kind: "block",
        leading: { text: "4." },
      });

      const layout = layoutEditorStateForTest(editor, {
        width: 120,
        lineHeight: 20,
      });
      const first = layout.blocks[0]!;
      expect(first.marker?.text).toBe("3.");
      expect(first.lines.length).toBeGreaterThan(1);
      expect(new Set(first.lines.map((line) => line.x)).size).toBe(1);
      expect(first.marker!.rect.x).toBeLessThan(first.lines[0]!.x);
      expect(first.sourceRanges).toContainEqual(
        expect.objectContaining({
          key: firstTextKey,
          type: "text",
          start: 0,
          end: "alpha beta gamma delta epsilon".length,
          sourceStart: 0,
          sourceEnd: "alpha beta gamma delta epsilon".length,
          mapping: "identity",
        }),
      );
    } finally {
      editor.dispose();
    }
  });

  it("shapes configured bullet and ordered marker styles through the marker paragraph", () => {
    const editor = createTestEditor(
      configExtension(ListExtension, {
        visualTheme: customListVisualTheme(),
      }),
    );
    try {
      editor.update(
        () => {
          $getRoot()
            .clear()
            .append(
              $createListNode("bullet").append(
                $createListItemNode().append($createTextNode("bullet")),
              ),
              $createListNode("number", 7).append(
                $createListItemNode().append($createTextNode("number")),
              ),
            );
        },
        { discrete: true },
      );

      const projection = projectEditorStateForTest(editor);
      const bulletList = projection.children[0];
      const numberList = projection.children[1];
      if (
        bulletList?.kind !== "block-container" ||
        numberList?.kind !== "block-container"
      ) {
        throw new Error("expected themed ordinary lists");
      }
      expect(bulletList.children[0]).toMatchObject({
        kind: "block",
        leading: {
          text: "•",
          textStyle: { color: "#334155" },
        },
      });
      expect(numberList.children[0]).toMatchObject({
        kind: "block",
        leading: {
          text: "7.",
          textStyle: {
            color: "#334155",
            fontWeight: 725,
          },
        },
      });

      const markerStyles = new Map<
        string,
        {
          readonly color:
            | {
                readonly red: number;
                readonly green: number;
                readonly blue: number;
                readonly alpha: number;
              }
            | undefined;
          readonly fontWeight: number | undefined;
        }
      >();
      const orderedMarkerStyles: Array<{
        readonly color:
          | {
              readonly red: number;
              readonly green: number;
              readonly blue: number;
              readonly alpha: number;
            }
          | undefined;
        readonly fontWeight: number | undefined;
      }> = [];
      layoutEditorStateForTest(editor, {
        measureText(text, style) {
          if (text === "•") {
            markerStyles.set(text, {
              color: style.color,
              fontWeight: style.fontWeight,
            });
          }
          if (style.fontWeight === 725) {
            orderedMarkerStyles.push({
              color: style.color,
              fontWeight: style.fontWeight,
            });
          }
          return text.length * 8;
        },
      });
      expect(markerStyles.get("•")).toEqual({
        color: {
          red: 0x33 / 255,
          green: 0x41 / 255,
          blue: 0x55 / 255,
          alpha: 1,
        },
        fontWeight: undefined,
      });
      expect(orderedMarkerStyles.length).toBeGreaterThan(0);
      expect(orderedMarkerStyles).toEqual(
        orderedMarkerStyles.map(() => ({
          color: {
            red: 0x33 / 255,
            green: 0x41 / 255,
            blue: 0x55 / 255,
            alpha: 1,
          },
          fontWeight: 725,
        })),
      );
    } finally {
      editor.dispose();
    }
  });

  it("preserves nested lists without painting a marker or row for wrapper items", () => {
    const editor = createTestEditor(ListExtension);
    let wrapperKey = "";
    try {
      editor.update(
        () => {
          const root = $getRoot();
          root.clear();
          const outer = $createListNode("bullet");
          const outerItem = $createListItemNode();
          outerItem.append($createTextNode("outer"));

          const wrapper = $createListItemNode();
          wrapperKey = wrapper.getKey();
          const nested = $createListNode("number", 5);
          const nestedItem = $createListItemNode();
          nestedItem.append($createTextNode("nested"));
          nested.append(nestedItem);
          wrapper.append(nested);
          outer.append(outerItem, wrapper);
          root.append(outer);
        },
        { discrete: true },
      );

      const projection = projectEditorStateForTest(editor);
      expect(projection.capabilities).toMatchObject({
        editing: "editable",
        ime: "text",
      });
      const outer = projection.children[0];
      if (outer?.kind !== "block-container") {
        throw new Error("expected outer list");
      }
      expect(outer.children[0]).toMatchObject({
        kind: "block",
        leading: { text: "•" },
      });
      const wrapper = outer.children[1];
      expect(wrapper).toMatchObject({
        kind: "block-container",
        key: wrapperKey,
        blockType: "list-wrapper",
      });
      if (wrapper?.kind !== "block-container") {
        throw new Error("expected wrapper container");
      }
      expect(wrapper.children).toHaveLength(1);
      expect(wrapper.children[0]).toMatchObject({
        kind: "block",
        blockType: "list-item:number",
        leading: { text: "5." },
      });
      editor.getEditorState().read(() => {
        const wrapperNode = $getNodeByKey(wrapperKey);
        if (!(wrapperNode instanceof ListItemNode)) {
          throw new Error("expected canonical ListItemNode wrapper");
        }
        expect(ListItemCanvasNodeAdapter.getEditingMode?.(wrapperNode)).toBe(
          "children",
        );
      });

      const layout = layoutEditorStateForTest(editor);
      expect(layout.blocks).toHaveLength(2);
      expect(layout.blocks.map((block) => block.text)).toEqual([
        "outer",
        "nested",
      ]);
      expect(layout.blocks.map((block) => block.marker?.text)).toEqual([
        "•",
        "5.",
      ]);
      expect(layout.blocks[1]!.indent).toBeGreaterThan(
        layout.blocks[0]!.indent ?? 0,
      );
    } finally {
      editor.dispose();
    }
  });

  it("fails closed when a canonical wrapper cannot project its ListNode child", () => {
    const editor = createTestEditor(ListExtension);
    let wrapperKey = "";
    try {
      editor.update(
        () => {
          const item = $createListItemNode();
          item.append($createTextNode("outer"));
          const wrapper = $createListItemNode();
          wrapperKey = wrapper.getKey();
          wrapper.append(
            $createListNode("bullet").append(
              $createListItemNode().append($createTextNode("nested")),
            ),
          );
          $getRoot()
            .clear()
            .append($createListNode("bullet").append(item, wrapper));
        },
        { discrete: true },
      );

      editor.getEditorState().read(() => {
        const wrapper = $getNodeByKey(wrapperKey);
        if (!(wrapper instanceof ListItemNode)) {
          throw new Error("expected list wrapper");
        }
        const invalidContext = {
          projectChildren: () => [],
        } as unknown as Parameters<typeof ListItemCanvasNodeAdapter.project>[1];
        expect(() =>
          ListItemCanvasNodeAdapter.project(wrapper, invalidContext),
        ).toThrow(/must project exactly one block-container child/i);
      });
    } finally {
      editor.dispose();
    }
  });

  it("routes checklist marker actions through a guarded Lexical command", () => {
    const editor = createTestEditor(ListExtension);
    let checkItemKey = "";
    let bulletItemKey = "";
    let wrapperKey = "";
    let paragraphKey = "";
    try {
      editor.update(
        () => {
          const root = $getRoot();
          root.clear();

          const checklist = $createListNode("check");
          const checkItem = $createListItemNode(false);
          checkItemKey = checkItem.getKey();
          checkItem.append($createTextNode("done"));
          const wrapper = $createListItemNode();
          wrapperKey = wrapper.getKey();
          wrapper.append(
            $createListNode("bullet").append(
              $createListItemNode().append($createTextNode("nested")),
            ),
          );
          checklist.append(checkItem, wrapper);

          const bullets = $createListNode("bullet");
          const bulletItem = $createListItemNode();
          bulletItemKey = bulletItem.getKey();
          bulletItem.append($createTextNode("not a check item"));
          bullets.append(bulletItem);

          const paragraph = $createParagraphNode();
          paragraphKey = paragraph.getKey();
          paragraph.append($createTextNode("paragraph"));
          root.append(checklist, bullets, paragraph);
        },
        { discrete: true },
      );

      const projection = projectEditorStateForTest(editor);
      const checklist = projection.children[0];
      if (checklist?.kind !== "block-container") {
        throw new Error("expected checklist");
      }
      expect(checklist.children[0]).toMatchObject({
        kind: "block",
        leading: {
          text: "☐",
          width: 20,
          gap: 8,
          visual: {
            kind: "vector",
            fallbackText: "☐",
            width: 20,
            height: 20,
            primitives: [],
            paintStyle: {
              background: { kind: "solid", color: "#ffffff" },
              border: {
                paint: { kind: "solid", color: "#cbd5e1" },
                width: 1,
                rasterAlignment: "device-pixel",
              },
              borderRadius: 4,
            },
          },
          interaction: {
            type: "dispatch-command",
            payload: { nodeKey: checkItemKey, expectedChecked: false },
            targetKey: checkItemKey,
            targetType: "listitem",
          },
        },
      });

      editor.setEditable(false);
      expect(
        editor.dispatchCommand(TOGGLE_CHECK_LIST_ITEM_COMMAND, {
          nodeKey: checkItemKey,
        }),
      ).toBe(false);
      editor.getEditorState().read(() => {
        const item = $getNodeByKey(checkItemKey);
        if (!(item instanceof ListItemNode)) {
          throw new Error("expected checklist item");
        }
        expect(item.getChecked()).toBe(false);
      });

      editor.setEditable(true);
      let toggled = false;
      editor.update(
        () => {
          toggled = editor.dispatchCommand(TOGGLE_CHECK_LIST_ITEM_COMMAND, {
            nodeKey: checkItemKey,
          });
        },
        { discrete: true },
      );
      expect(toggled).toBe(true);
      editor.getEditorState().read(() => {
        const item = $getNodeByKey(checkItemKey);
        if (!(item instanceof ListItemNode)) {
          throw new Error("expected checklist item");
        }
        expect(item.getChecked()).toBe(true);
      });

      expect(
        editor.dispatchCommand(TOGGLE_CHECK_LIST_ITEM_COMMAND, {
          nodeKey: checkItemKey,
          expectedChecked: false,
        }),
      ).toBe(false);
      expect(
        editor.dispatchCommand(TOGGLE_CHECK_LIST_ITEM_COMMAND, {
          nodeKey: checkItemKey,
          expectedChecked: "true",
        } as never),
      ).toBe(false);

      expect(
        editor.dispatchCommand(TOGGLE_CHECK_LIST_ITEM_COMMAND, {
          nodeKey: "missing",
        }),
      ).toBe(false);
      expect(
        editor.dispatchCommand(TOGGLE_CHECK_LIST_ITEM_COMMAND, {
          nodeKey: paragraphKey,
        }),
      ).toBe(false);
      expect(
        editor.dispatchCommand(TOGGLE_CHECK_LIST_ITEM_COMMAND, {
          nodeKey: bulletItemKey,
        }),
      ).toBe(false);
      expect(
        editor.dispatchCommand(TOGGLE_CHECK_LIST_ITEM_COMMAND, {
          nodeKey: wrapperKey,
        }),
      ).toBe(false);
      expect(
        editor.dispatchCommand(TOGGLE_CHECK_LIST_ITEM_COMMAND, {
          nodeKey: 42,
        } as never),
      ).toBe(false);
    } finally {
      editor.dispose();
    }
  });

  it("supports partial visualTheme/metrics overrides, paragraphStyle projection, and SET_LIST_TYPE / UNWRAP_LIST commands", () => {
    const editor = createTestEditor(
      configExtension(ListExtension, {
        visualTheme: {
          markerColor: "#0f766e",
          checklist: { accent: "#0f766e" },
        },
        metrics: { markerInlineSize: 36 },
      }),
    );
    try {
      const plan = publicApi.getListRenderPlan(editor);
      expect(plan.marker.color).toBe("#0f766e");
      expect(plan.checklist.accent).toBe("#0f766e");
      expect(plan.marker.metrics.markerInlineSize).toBe(36);
      expect(plan.marker.metrics.checklistSize).toBe(20);

      let listKey = "";
      let itemKey = "";
      editor.update(
        () => {
          const item = $createListItemNode().append($createTextNode("aligned"));
          item.setFormat("center");
          item.setDirection("rtl");
          itemKey = item.getKey();
          const list = $createListNode("bullet").append(item);
          listKey = list.getKey();
          $getRoot().clear().append(list);
        },
        { discrete: true },
      );

      const projection = projectEditorStateForTest(editor);
      const container = projection.children[0];
      expect(container?.kind).toBe("block-container");
      if (container?.kind === "block-container") {
        expect(container.children[0]).toMatchObject({
          kind: "block",
          key: itemKey,
          paragraphStyle: { textAlign: "center", textDirection: "rtl" },
          leading: { width: 36 },
        });
      }

      editor.update(
        () => {
          expect(
            editor.dispatchCommand(SET_LIST_TYPE_COMMAND, {
              nodeKey: listKey,
              listType: "check",
              expected: { listType: "number" },
            }),
          ).toBe(false);
          expect(
            editor.dispatchCommand(SET_LIST_TYPE_COMMAND, {
              nodeKey: listKey,
              listType: "check",
              expected: { listType: "bullet" },
            }),
          ).toBe(true);
          expect(
            editor.dispatchCommand(TOGGLE_CHECK_LIST_ITEM_COMMAND, {
              nodeKey: itemKey,
              checked: true,
              expectedChecked: false,
            }),
          ).toBe(true);
        },
        { discrete: true },
      );

      editor.read(() => {
        const item = $getNodeByKey(itemKey);
        expect($isListItemNode(item) && item.getChecked()).toBe(true);
      });

      editor.update(
        () => {
          expect(
            editor.dispatchCommand(UNWRAP_LIST_COMMAND, {
              nodeKey: listKey,
              expected: { listType: "check" },
            }),
          ).toBe(true);
        },
        { discrete: true },
      );

      editor.read(() => {
        expect($isListNode($getRoot().getFirstChild())).toBe(false);
        expect($getRoot().getTextContent()).toBe("aligned");
      });
    } finally {
      editor.dispose();
    }
  });
});

function customListVisualTheme(): ListVisualTheme {
  return {
    markerColor: "#334155",
    orderedMarkerFontWeight: 725,
    checkedTextColor: "#475569",
    checklist: {
      accent: "#7c3aed",
      foreground: "#f5f3ff",
      border: "#a78bfa",
      surface: "#faf5ff",
      hoverSurface: "#f3e8ff",
      focusSurface: "#ede9fe",
      focusRing: "rgba(124, 58, 237, 0.24)",
      hoverShadow: "rgba(124, 58, 237, 0.3)",
    },
  };
}
