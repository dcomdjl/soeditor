import {
  $createHorizontalRuleNode,
  HorizontalRuleExtension,
  HorizontalRuleNode,
} from "@lexical/extension";
import {
  defineExtension,
  getExtensionDependencyFromEditor,
} from "@lexical/extension";
import {
  $applyNodeReplacement,
  $createTextNode,
  $getRoot,
  COMMAND_PRIORITY_EDITOR,
  createCommand,
  ParagraphNode,
  type LexicalEditor,
  type LexicalNode,
} from "lexical";
import { afterEach, describe, expect, it } from "vitest";

import { createCanvasTestEditor as createEditor } from "../testing.js";
import { defineCanvasNodeAdapter } from "../extension/canvas-node-adapter.js";
import {
  CanvasSurfaceExtension,
  getCanvasSurfaceRegistry,
} from "../extension/canvas-surface-extension.js";
import { attachTestSurface, layoutEditorStateForTest } from "../testing.js";
import { layoutEditorState } from "../testing/layout-editor-state.js";
import { applyCompositionDraft } from "./layout/draft-layout.js";
import {
  hitTestLayout,
  compileCanvasPrimitiveDisplayList,
} from "@soeditor/render-kernel";
import type {
  CanvasActivationCommandPayload,
  CanvasAtomResizePayload,
  LayoutRect,
} from "@soeditor/render-kernel";
import { createDeterministicLayoutOptions } from "./layout/layout.test-support.js";
import { projectEditorState } from "./projection/project-editor-state.js";
import {
  RESOLVE_CANVAS_NODE_RECT_COMMAND,
  type CanvasInlineFocus,
} from "../extension/inline-interaction.js";
import type {
  CanvasNodeAdapter,
  CanvasProjectionContext,
} from "./projection/types.js";
import { connectedContainer, stubCanvas2d } from "./dom.test-support.js";

const RESIZE_ATOM_COMMAND = createCommand<CanvasAtomResizePayload>(
  "fixture/RESIZE_ATOM_COMMAND",
);
const SELECT_SEGMENT_COMMAND = createCommand<{ readonly segment: string }>(
  "fixture/SELECT_SEGMENT_COMMAND",
);

const ResizableAtomAdapter = defineCanvasNodeAdapter({
  id: "fixture/ResizableHorizontalRule",
  node: HorizontalRuleNode,
  editing: "atomic",
  project(node, context) {
    return context.atom(node, {
      visual: [
        {
          kind: "image",
          src: "/fixture/image.png",
          alt: "Fixture image",
          width: 160,
          height: 90,
          fit: "contain",
        },
      ],
      flowStyle: {
        textWrap: "break-text",
        alignment: "center",
      },
      resize: {
        command: RESIZE_ATOM_COMMAND,
        minimumWidth: 40,
        minimumHeight: 30,
        maximumWidth: 640,
        maximumHeight: 360,
        preserveAspectRatio: true,
        handleSize: 12,
      },
      interactionStyle: {
        resizeOutlineColor: "#2563eb",
        resizeHandleColor: "#ffffff",
      },
    });
  },
});

const SegmentedAtomAdapter = defineCanvasNodeAdapter({
  id: "fixture/SegmentedHorizontalRule",
  node: HorizontalRuleNode,
  editing: "atomic",
  project(node, context) {
    const interaction = (segment: string) => ({
      type: "dispatch-command" as const,
      command: SELECT_SEGMENT_COMMAND,
      payload: Object.freeze({ segment }),
      targetKey: node.getKey(),
      targetType: node.getType(),
    });
    return context.atom(node, {
      visual: [
        {
          kind: "text",
          text: "●",
          width: 16,
          interaction: interaction("left"),
          interactionId: "left",
        },
        {
          kind: "text",
          text: "Left",
          width: 40,
          interaction: interaction("left"),
          interactionId: "left",
        },
        {
          kind: "text",
          text: "Right",
          width: 48,
          interaction: interaction("right"),
          interactionId: "right",
        },
      ],
    });
  },
});

describe("Canvas atomic flow and resize primitive", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()!();
    }
  });

  it("snapshots product policy, reserves a full line, aligns the visual, and hits its southeast handle", () => {
    const editor = createEditor({ extensions: [HorizontalRuleExtension] });
    cleanups.push(() => editor.dispose());
    cleanups.push(registerAdapter(editor, ResizableAtomAdapter));
    editor.update(
      () => {
        $getRoot().clear().append($createHorizontalRuleNode());
      },
      { discrete: true },
    );

    const registry = getCanvasSurfaceRegistry(editor)!;
    const projection = projectEditorState(
      editor.getEditorState(),
      registry,
      "error",
    );
    const projectedAtom = projection.children[0];
    if (projectedAtom?.kind !== "atom") {
      throw new Error("expected resizable atom projection");
    }
    expect(projectedAtom.flowStyle).toEqual({
      textWrap: "break-text",
      alignment: "center",
    });
    expect(projectedAtom.resize).toMatchObject({
      minimumWidth: 40,
      minimumHeight: 30,
      maximumWidth: 640,
      maximumHeight: 360,
      preserveAspectRatio: true,
      handleSize: 12,
    });
    expect(Object.isFrozen(projectedAtom.flowStyle)).toBe(true);
    expect(Object.isFrozen(projectedAtom.resize)).toBe(true);
    expect(Object.isFrozen(projectedAtom.interactionStyle)).toBe(true);

    const layout = layoutEditorState(
      editor.getEditorState(),
      createDeterministicLayoutOptions({
        contentWidth: 400,
        padding: 20,
        lineHeight: 24,
        measureText: (text) => text.length * 8,
      }),
      { registry },
    );
    const block = layout.blocks[0]!;
    const atom = block.atomRuns?.[0]!;
    const placeholder = block.paragraph?.placeholders[0]!;
    expect(atom.rect).toMatchObject({ width: 160, height: 90 });
    expect(placeholder.rect.width).toBe(400);
    expect(atom.rect.x).toBe(20 + (400 - 160) / 2);

    const handleHit = hitTestLayout(
      layout,
      atom.rect.x + atom.rect.width,
      atom.rect.y + atom.rect.height,
    );
    expect(handleHit?.atomResize).toMatchObject({
      targetKey: atom.key,
      initialWidth: 160,
      initialHeight: 90,
      command: RESIZE_ATOM_COMMAND,
    });
    expect(handleHit?.transientKey).toBe(atom.key);

    const bodyHit = hitTestLayout(
      layout,
      atom.rect.x + atom.rect.width / 2,
      atom.rect.y + atom.rect.height / 2,
    );
    expect(bodyHit?.region).toBe("atom");
    expect(bodyHit?.atomResize).toBeUndefined();

    const rtlLayout = layoutEditorState(
      editor.getEditorState(),
      createDeterministicLayoutOptions({
        contentWidth: 400,
        padding: 20,
        lineHeight: 24,
        measureText: (text) => text.length * 8,
        paragraphStyle: { textDirection: "rtl" },
      }),
      { registry },
    );
    const rtlAtom = rtlLayout.blocks[0]!.atomRuns![0]!;
    expect(
      hitTestLayout(
        rtlLayout,
        rtlAtom.rect.x + 1,
        rtlAtom.rect.y + rtlAtom.rect.height / 2,
      )?.offset,
    ).toBe(rtlAtom.end);
    expect(
      hitTestLayout(
        rtlLayout,
        rtlAtom.rect.x + rtlAtom.rect.width - 1,
        rtlAtom.rect.y + rtlAtom.rect.height / 2,
      )?.offset,
    ).toBe(rtlAtom.start);
  });

  it("keeps native resize controls out of content-clipped raster commands", () => {
    const editor = createEditor({ extensions: [HorizontalRuleExtension] });
    cleanups.push(() => editor.dispose());
    cleanups.push(
      registerAdapter(
        editor,
        defineCanvasNodeAdapter({
          id: "fixture/SelectedResize",
          node: HorizontalRuleNode,
          editing: "atomic",
          project(node, context) {
            return context.atom(node, {
              visual: [
                {
                  kind: "image",
                  src: "/image.png",
                  alt: "",
                  width: 160,
                  height: 90,
                },
              ],
              resize: {
                command: RESIZE_ATOM_COMMAND,
                minimumWidth: 20,
                minimumHeight: 20,
                activation: "selection",
              },
            });
          },
        }),
      ),
    );
    editor.update(
      () => {
        $getRoot().clear().append($createHorizontalRuleNode());
      },
      { discrete: true },
    );
    const layout = layoutEditorStateForTest(editor, { width: 400 });
    const key = layout.blocks[0]!.atomRuns![0]!.key;
    const paint = () =>
      compileCanvasPrimitiveDisplayList({
        layout,
        cssWidth: layout.width,
        cssHeight: layout.height,
        dpr: 1,
        zoom: 1,
        color: "#111827",
        background: "#ffffff",
        caret: null,
        selection: null,
        showCaret: false,
        pass: "overlay",
        interactionState: {
          hoveredKey: key,
          pressedKey: null,
        },
      }).commands.filter(
        (command) =>
          command.kind === "fill-rect" && command.color === "#2563eb",
      );
    expect(paint()).toHaveLength(0);
  });

  it("routes atom visual segments independently and groups transient state by interactionId", () => {
    const editor = createEditor({ extensions: [HorizontalRuleExtension] });
    cleanups.push(() => editor.dispose());
    cleanups.push(registerAdapter(editor, SegmentedAtomAdapter));
    editor.update(
      () => {
        $getRoot().clear().append($createHorizontalRuleNode());
      },
      { discrete: true },
    );

    const registry = getCanvasSurfaceRegistry(editor)!;
    const layout = layoutEditorState(
      editor.getEditorState(),
      createDeterministicLayoutOptions({
        contentWidth: 240,
        padding: 0,
        lineHeight: 24,
        measureText: (text) => text.length * 8,
      }),
      { registry },
    );
    const atom = layout.blocks[0]!.atomRuns![0]!;
    const [indicator, leftLabel, rightLabel] = atom.visualLayout.parts;
    const hitPart = (part: NonNullable<typeof indicator>) =>
      hitTestLayout(
        layout,
        atom.visualOrigin.x + part.rect.x + part.rect.width / 2,
        atom.visualOrigin.y + part.rect.y + part.rect.height / 2,
      );

    expect(hitPart(indicator!)?.interaction).toMatchObject({
      payload: { segment: "left" },
    });
    expect(hitPart(leftLabel!)?.interaction).toMatchObject({
      payload: { segment: "left" },
    });
    expect(hitPart(rightLabel!)?.interaction).toMatchObject({
      payload: { segment: "right" },
    });
    expect(hitPart(indicator!)?.transientKey).toBe(
      hitPart(leftLabel!)?.transientKey,
    );
    expect(hitPart(rightLabel!)?.transientKey).not.toBe(
      hitPart(leftLabel!)?.transientKey,
    );
  });

  it("keeps one owner outline while moving and clearing a part focus cue", async () => {
    let focus: CanvasInlineFocus | null = null;
    const adapter = defineCanvasNodeAdapter({
      ...SegmentedAtomAdapter,
      id: "fixture/OwnerPartFocus",
      focusSource: { getSnapshot: () => focus, subscribe: () => () => {} },
      project(node, context) {
        const projection = SegmentedAtomAdapter.project(node, context);
        if (projection.kind !== "atom")
          throw new Error("Expected atom projection");
        return {
          ...projection,
          ownerSelection: "whole" as const,
          visual: projection.visual!.map((part, index) => ({
            ...part,
            focusId: `option-${index}`,
          })),
        };
      },
    });
    const editor = createEditor({ extensions: [HorizontalRuleExtension] });
    cleanups.push(
      () => editor.dispose(),
      registerAdapter(editor, adapter),
      stubCanvas2d(PATH_CONTEXT),
    );
    let nodeKey = "";
    editor.update(
      () => {
        const node = $createHorizontalRuleNode();
        nodeKey = node.getKey();
        $getRoot().clear().append(node);
      },
      { discrete: true },
    );
    const container = connectedContainer(240, 160);
    cleanups.push(() => container.remove());
    const surface = attachTestSurface(editor, {
      mode: "canvas",
      container,
      options: { width: 240, height: 160, padding: 0 },
    });
    cleanups.push(() => surface.dispose());
    await surface.ready;
    const before = editor.getEditorState();
    focus = {
      nodeKey,
      scope: "owner",
      partId: "option-0",
      kind: "text",
      color: "#2563eb",
      outline: { width: 2, offset: 2, radius: 4 },
    };
    surface.refresh();
    const primary = () =>
      container.querySelector<HTMLElement>(
        "[data-soeditor-inline-control-focus]",
      );
    const secondary = () =>
      container.querySelector<HTMLElement>("[data-soeditor-inline-part-focus]");
    expect(primary()?.dataset.scope).toBe("owner");
    const ownerWidth = primary()!.style.width;
    expect(secondary()?.dataset.partId).toBe("option-0");
    expect(secondary()?.style.width).toBe("16px");
    expect(secondary()?.style.opacity).toBe("0.16");
    expect(secondary()?.style.borderStyle).toBe("");
    expect(secondary()?.style.pointerEvents).toBe("none");
    focus = { ...focus, partId: "option-2" };
    surface.refresh();
    expect(primary()?.style.width).toBe(ownerWidth);
    expect(secondary()?.dataset.partId).toBe("option-2");
    expect(secondary()?.style.width).toBe("48px");
    expect(
      container.querySelectorAll("[data-soeditor-inline-part-focus]"),
    ).toHaveLength(1);

    focus = { ...focus, scope: "content" };
    surface.refresh();
    expect(secondary()).toBeNull();
    expect(primary()?.dataset.partId).toBe("option-2");
    expect(primary()?.style.width).toBe("56px");

    focus = { ...focus, scope: "owner", partId: "missing" };
    surface.refresh();
    expect(primary()?.style.width).toBe(ownerWidth);
    expect(secondary()).toBeNull();
    focus = null;
    surface.refresh();
    expect(primary()).toBeNull();
    expect(secondary()).toBeNull();
    expect(editor.getEditorState()).toBe(before);

    focus = { nodeKey, scope: "owner", partId: "option-0", color: "#2563eb" };
    surface.refresh();
    expect(secondary()).not.toBeNull();
    surface.dispose();
    expect(secondary()).toBeNull();
    expect(primary()).toBeNull();
  });

  it.each([240, 80])(
    "anchors and activates a text decoration placeholder at width %i",
    async (width) => {
      const command = createCommand<CanvasActivationCommandPayload>();
      const adapter = defineCanvasNodeAdapter({
        id: "fixture/PlaceholderHorizontalRule",
        node: HorizontalRuleNode,
        editing: "atomic",
        project(node, context) {
          return context.atom(node, {
            visual: [
              { kind: "text", text: "\u200b", width: 0, baselineAnchor: true },
            ],
            ownerSelection: "whole",
            transientScope: "owner",
            transientStyle: {
              hover: { background: { kind: "solid", color: "#eff6ff" } },
            },
            flowStyle: {
              textWrap: "inline",
              verticalAlignment: "text-baseline",
            },
            decorations: {
              before: [
                {
                  id: "label",
                  text: "Label: ",
                  source: {
                    key: node.getKey(),
                    type: "node-boundary",
                    edge: "before",
                  },
                  caret: {
                    start: "owner-before",
                    interior: "preserve",
                    end: "owner-before",
                  },
                },
                {
                  id: "interactive-value",
                  text: "Choose a value",
                  source: {
                    key: node.getKey(),
                    type: "node-boundary",
                    edge: "before",
                  },
                  caret: {
                    start: "owner-before",
                    interior: "preserve",
                    end: "owner-after",
                  },
                  interaction: {
                    type: "activate-command",
                    command,
                    context: { kind: "placeholder" },
                    targetKey: node.getKey(),
                    targetType: node.getType(),
                  },
                },
              ],
            },
          });
        },
      });
      const editor = createEditor({ extensions: [HorizontalRuleExtension] });
      cleanups.push(() => editor.dispose());
      cleanups.push(registerAdapter(editor, adapter));
      editor.update(
        () => {
          $getRoot().clear().append($createHorizontalRuleNode());
        },
        { discrete: true },
      );
      const layout = layoutEditorStateForTest(editor, { width, padding: 0 });
      const block = layout.blocks[0]!;
      const placeholder = block.inlineDecorationCaretRuns!.find(
        (run) => run.interaction !== undefined,
      )!;
      expect(
        block.textRuns!.every(
          (run) => run.transientKey === placeholder.ownerKey,
        ),
      ).toBe(true);
      const fragments = block
        .paragraph!.selectionRects({
          start: placeholder.start,
          end: placeholder.end,
        })
        .rects.map((rect) => ({
          x: rect.x + block.paragraphOrigin!.x,
          y: rect.y + block.paragraphOrigin!.y,
          width: rect.width,
          height: rect.height,
        }));
      const rect = fragments[0]!;
      const point = {
        x: rect.x + rect.width / 2,
        y: rect.y + rect.height / 2,
      };
      expect(hitTestLayout(layout, point.x, point.y)).toMatchObject({
        region: "text",
        interaction: {
          type: "activate-command",
          targetKey: placeholder.ownerKey,
        },
      });
      const activations: CanvasActivationCommandPayload[] = [];
      cleanups.push(
        editor.registerCommand(
          command,
          (payload) => {
            activations.push(payload);
            return true;
          },
          COMMAND_PRIORITY_EDITOR,
        ),
      );
      cleanups.push(stubCanvas2d(PATH_CONTEXT));
      const container = connectedContainer(240, 160);
      cleanups.push(() => container.remove());
      const surface = attachTestSurface(editor, {
        mode: "canvas",
        container,
        options: { width, height: 160, padding: 0 },
      });
      cleanups.push(() => surface.dispose());
      await surface.ready;
      surface.focus();

      const resolveRect = (
        scope: "content" | "owner",
        at?: { x: number; y: number },
      ): LayoutRect | undefined => {
        let result: LayoutRect | undefined;
        editor.dispatchCommand(RESOLVE_CANVAS_NODE_RECT_COMMAND, {
          nodeKey: placeholder.ownerKey,
          scope,
          ...(at === undefined ? {} : { point: at }),
          resolve: (rect) => {
            result = rect;
          },
        });
        return result;
      };
      expect(resolveRect("content")).toEqual(rect);
      if (width === 80) expect(fragments.length).toBeGreaterThan(1);
      for (const fragment of fragments) {
        expect(
          resolveRect("content", {
            x: fragment.x + fragment.width / 2,
            y: fragment.y + fragment.height / 2,
          }),
        ).toEqual(fragment);
      }
      const label = block.inlineDecorationCaretRuns![0]!;
      const labelRect = block.paragraph!.selectionRects({
        start: label.start,
        end: label.end,
      }).rects[0]!;
      const labelPoint = {
        x: block.paragraphOrigin!.x + labelRect.x + labelRect.width / 2,
        y: block.paragraphOrigin!.y + labelRect.y + labelRect.height / 2,
      };
      expect(resolveRect("content", labelPoint)).toBeUndefined();
      expect(resolveRect("owner", labelPoint)).toBeDefined();

      pointerDown(container, point.x, point.y);

      expect(activations).toEqual([
        {
          targetKey: placeholder.ownerKey,
          targetType: "horizontalrule",
          point,
          context: { kind: "placeholder" },
        },
      ]);
    },
  );

  it.each([false, true])(
    "shares owner hover across nested atom segments (inner scope: %s)",
    (innerScope) => {
      let ownerScope = true;
      const hover = {
        hover: { background: { kind: "solid" as const, color: "#eff6ff" } },
      };
      const decoration = (key: string, text: string) => ({
        id: text,
        text,
        source: {
          key,
          type: "node-boundary" as const,
          edge: "before" as const,
        },
        caret: {
          start: "owner-before" as const,
          interior: "preserve" as const,
          end: "owner-after" as const,
        },
      });
      class HoverOwnerNode extends ParagraphNode {
        static getType(): string {
          return "hover-owner-fixture";
        }
        static clone(node: HoverOwnerNode): HoverOwnerNode {
          return new HoverOwnerNode(node.getKey());
        }
      }
      const ownerExtension = defineExtension({
        name: "fixture/HoverOwner",
        nodes: [HoverOwnerNode],
      });
      const ownerAdapter = defineCanvasNodeAdapter({
        id: "fixture/HoverOwner",
        node: HoverOwnerNode,
        editing: "children",
        project(node, context) {
          return context.block(node, {
            children: context.projectChildren(node),
            content: {
              ...(ownerScope ? { transientScope: "owner" as const } : {}),
              contentTransientStyle: hover,
              contentChromeGeometry: "tight",
              decorations: {
                before: [decoration(node.getKey(), "prefix")],
                after: [decoration(node.getKey(), "suffix")],
              },
            },
          });
        },
      });
      const atomAdapter = defineCanvasNodeAdapter({
        ...SegmentedAtomAdapter,
        id: "fixture/NestedHoverAtom",
        project(node, context) {
          return {
            ...SegmentedAtomAdapter.project(node, context),
            ...(innerScope && ownerScope
              ? { transientScope: "owner" as const }
              : {}),
            decorations: {
              before: [decoration(node.getKey(), "open")],
              after: [decoration(node.getKey(), "close")],
            },
          };
        },
      });
      const editor = createEditor({
        extensions: [HorizontalRuleExtension, ownerExtension],
      });
      cleanups.push(() => editor.dispose());
      cleanups.push(
        registerAdapter(editor, ownerAdapter),
        registerAdapter(editor, atomAdapter),
      );
      editor.update(
        () => {
          $getRoot()
            .clear()
            .append(
              $applyNodeReplacement(new HoverOwnerNode()).append(
                $createTextNode("value"),
                $createHorizontalRuleNode(),
              ),
            );
        },
        { discrete: true },
      );
      const layout = layoutEditorStateForTest(editor, { width: 640 });
      const block = layout.blocks[0]!;
      const atom = block.atomRuns![0]!;
      const expectedAtomKey = innerScope ? atom.key : block.key;
      expect(atom.transientScope).toBe("owner");
      expect(atom.transientKey).toBe(expectedAtomKey);
      for (const part of atom.visualLayout.parts) {
        expect(
          hitTestLayout(
            layout,
            atom.visualOrigin.x + part.rect.x + part.rect.width / 2,
            atom.visualOrigin.y + part.rect.y + part.rect.height / 2,
          )?.transientKey,
        ).toBe(expectedAtomKey);
      }
      for (const run of block.textRuns!) {
        const text = block.text.slice(run.start, run.end);
        const expectedKey =
          innerScope && ["open", "close"].includes(text) ? atom.key : block.key;
        expect(run.transientKey).toBe(expectedKey);
        const rect = block.paragraph!.selectionRects({
          start: run.start,
          end: run.end,
        }).rects[0]!;
        expect(
          hitTestLayout(
            layout,
            block.paragraphOrigin!.x + rect.x + rect.width / 2,
            block.paragraphOrigin!.y + rect.y + rect.height / 2,
          )?.transientKey,
        ).toBe(expectedKey);
      }
      const geometry = {
        text: block.text,
        lines: block.lines,
        atomRect: atom.rect,
      };
      ownerScope = false;
      const unscoped = layoutEditorStateForTest(editor, { width: 640 })
        .blocks[0]!;
      expect({
        text: unscoped.text,
        lines: unscoped.lines,
        atomRect: unscoped.atomRuns![0]!.rect,
      }).toEqual(geometry);
      const paint = (hoveredKey: string | null) =>
        compileCanvasPrimitiveDisplayList({
          layout,
          cssWidth: layout.width,
          cssHeight: layout.height,
          dpr: 1,
          zoom: 1,
          color: "#111827",
          background: "#ffffff",
          caret: null,
          selection: null,
          showCaret: false,
          interactionState: { hoveredKey, pressedKey: null },
          pass: "background",
        }).commands.filter(
          (command) =>
            command.kind === "chrome" &&
            command.operation.kind === "fill" &&
            command.operation.paint.kind === "solid" &&
            command.operation.paint.color === "#eff6ff",
        );
      expect(paint(null)).toHaveLength(0);
      const hovered = paint(expectedAtomKey);
      expect(hovered.length).toBeGreaterThanOrEqual(
        atom.visualLayout.parts.length + 2,
      );
      expect(
        hovered.some(
          (command) =>
            command.kind === "chrome" &&
            command.operation.rect.x ===
              atom.visualOrigin.x + atom.visualLayout.parts[1]!.rect.x,
        ),
      ).toBe(true);
      expect({
        text: block.text,
        lines: block.lines,
        atomRect: atom.rect,
      }).toEqual(geometry);
    },
  );

  it("fails closed for invalid flow, dimension, and interaction policy", () => {
    type AtomOptions = Parameters<CanvasProjectionContext["atom"]>[1];
    const fixtures: readonly {
      readonly id: string;
      readonly options: unknown;
      readonly expected: RegExp;
    }[] = [
      {
        id: "invalid-transient-scope",
        options: { text: "atom", transientScope: "content" },
        expected: /transientScope must be owner/u,
      },
      {
        id: "invalid-flow",
        options: {
          text: "atom",
          flowStyle: { textWrap: "float-start" },
        },
        expected: /flowStyle\.textWrap must be inline or break-text/u,
      },
      {
        id: "missing-baseline-anchor",
        options: {
          visual: [{ kind: "text", text: "atom" }],
          flowStyle: {
            textWrap: "inline",
            verticalAlignment: "text-baseline",
          },
        },
        expected: /requires exactly one text visual with baselineAnchor true/u,
      },
      {
        id: "orphan-baseline-anchor",
        options: {
          visual: [{ kind: "text", text: "atom", baselineAnchor: true }],
          flowStyle: { textWrap: "inline" },
        },
        expected: /baselineAnchor is only valid when flowStyle/u,
      },
      {
        id: "duplicate-baseline-anchor",
        options: {
          visual: [
            { kind: "text", text: "before", baselineAnchor: true },
            { kind: "text", text: "after", baselineAnchor: true },
          ],
          flowStyle: {
            textWrap: "inline",
            verticalAlignment: "text-baseline",
          },
        },
        expected: /requires exactly one text visual with baselineAnchor true/u,
      },
      {
        id: "invalid-dimensions",
        options: {
          text: "atom",
          resize: {
            command: RESIZE_ATOM_COMMAND,
            minimumWidth: 40,
            minimumHeight: 30,
            maximumWidth: 20,
          },
        },
        expected: /maximumWidth must be finite and not smaller/u,
      },
      {
        id: "duplicate-handles",
        options: {
          text: "atom",
          resize: {
            command: RESIZE_ATOM_COMMAND,
            minimumWidth: 40,
            minimumHeight: 30,
            handles: ["n", "n"],
          },
        },
        expected: /handles must be unique/u,
      },
      {
        id: "unknown-handle",
        options: {
          text: "atom",
          resize: {
            command: RESIZE_ATOM_COMMAND,
            minimumWidth: 40,
            minimumHeight: 30,
            handles: ["north"],
          },
        },
        expected: /handles must be unique/u,
      },
      {
        id: "empty-handles",
        options: {
          text: "atom",
          resize: {
            command: RESIZE_ATOM_COMMAND,
            minimumWidth: 40,
            minimumHeight: 30,
            handles: [],
          },
        },
        expected: /handles must be unique/u,
      },
      {
        id: "invalid-handle-inset",
        options: {
          text: "atom",
          resize: {
            command: RESIZE_ATOM_COMMAND,
            minimumWidth: 40,
            minimumHeight: 30,
            handleSize: 10,
            handleInset: 8,
          },
        },
        expected: /handleInset must be between/u,
      },
      {
        id: "invalid-color",
        options: {
          text: "atom",
          interactionStyle: {
            resizeOutlineColor: "var(--product-outline)",
          },
        },
        expected: /resizeOutlineColor is unsupported/u,
      },
    ];

    for (const fixture of fixtures) {
      const adapter = defineCanvasNodeAdapter({
        id: `fixture/${fixture.id}`,
        node: HorizontalRuleNode,
        editing: "atomic",
        project(node, context) {
          return context.atom(node, fixture.options as AtomOptions);
        },
      });
      const editor = createEditor({ extensions: [HorizontalRuleExtension] });
      const unregister = registerAdapter(editor, adapter);
      try {
        editor.update(
          () => {
            $getRoot().clear().append($createHorizontalRuleNode());
          },
          { discrete: true },
        );
        const registry = getCanvasSurfaceRegistry(editor)!;
        expect(() =>
          projectEditorState(editor.getEditorState(), registry, "error"),
        ).toThrow(fixture.expected);
      } finally {
        unregister();
        editor.dispose();
      }
    }
  });

  it("aligns atom text baselines and centers non-text visuals on the anchor line rect", () => {
    const adapter = defineCanvasNodeAdapter({
      id: "fixture/TextAlignedHorizontalRule",
      node: HorizontalRuleNode,
      editing: "atomic",
      project(node, context) {
        return context.atom(node, {
          visual: Object.freeze([
            Object.freeze({
              kind: "text" as const,
              text: "small",
              textStyle: Object.freeze({ fontSize: 10 }),
            }),
            Object.freeze({
              kind: "vector" as const,
              fallbackText: "□",
              width: 18,
              height: 18,
              primitives: Object.freeze([]),
            }),
            Object.freeze({
              kind: "text" as const,
              text: "anchor",
              baselineAnchor: true as const,
            }),
          ]),
          flowStyle: Object.freeze({
            textWrap: "inline" as const,
            verticalAlignment: "text-baseline" as const,
          }),
        });
      },
    });
    const editor = createEditor({ extensions: [HorizontalRuleExtension] });
    cleanups.push(() => editor.dispose());
    cleanups.push(registerAdapter(editor, adapter));
    editor.update(
      () => {
        $getRoot().clear().append($createHorizontalRuleNode());
      },
      { discrete: true },
    );

    const registry = getCanvasSurfaceRegistry(editor)!;
    const layout = layoutEditorState(
      editor.getEditorState(),
      createDeterministicLayoutOptions({
        contentWidth: 400,
        lineHeight: 24,
      }),
      { registry },
    );
    const atom = layout.blocks[0]!.atomRuns![0]!;
    const [small, indicator, anchor] = atom.visualLayout.parts;
    if (
      small?.kind !== "text" ||
      indicator?.kind !== "vector" ||
      anchor?.kind !== "text"
    ) {
      throw new Error("expected text/vector/text atom visuals");
    }
    const smallLine = small.paragraph.lines[0]!;
    const anchorLine = anchor.paragraph.lines[0]!;
    const smallBaseline = small.paragraphOrigin.y + smallLine.baseline;
    const anchorBaseline = anchor.paragraphOrigin.y + anchorLine.baseline;
    const anchorLineCenter =
      anchor.paragraphOrigin.y + anchorLine.rect.y + anchorLine.rect.height / 2;

    expect(smallBaseline).toBeCloseTo(anchorBaseline, 6);
    expect(indicator.rect.y + indicator.rect.height / 2).toBeCloseTo(
      anchorLineCenter,
      6,
    );
    expect(atom.visualLayout.baseline).toBeCloseTo(anchorBaseline, 6);
  });

  it("uses one visual atom height as the shared placeholder, baseline, paint, and hit box", () => {
    const adapter = defineCanvasNodeAdapter({
      id: "fixture/ExternallySizedTextAlignedHorizontalRule",
      node: HorizontalRuleNode,
      editing: "atomic",
      project(node, context) {
        return context.atom(node, {
          height: 32,
          visual: Object.freeze([
            Object.freeze({
              kind: "text" as const,
              text: "value",
              baselineAnchor: true as const,
            }),
            Object.freeze({
              kind: "vector" as const,
              fallbackText: "⌄",
              width: 16,
              height: 16,
              primitives: Object.freeze([]),
            }),
          ]),
          paintStyle: Object.freeze({
            background: Object.freeze({ kind: "solid", color: "#dbeafe" }),
          }),
          flowStyle: Object.freeze({
            textWrap: "inline" as const,
            verticalAlignment: "text-baseline" as const,
          }),
        });
      },
    });
    const editor = createEditor({ extensions: [HorizontalRuleExtension] });
    cleanups.push(() => editor.dispose());
    cleanups.push(registerAdapter(editor, adapter));
    editor.update(
      () => {
        $getRoot().clear().append($createHorizontalRuleNode());
      },
      { discrete: true },
    );

    const registry = getCanvasSurfaceRegistry(editor)!;
    const projection = projectEditorState(
      editor.getEditorState(),
      registry,
      "error",
    );
    const projectedAtom = projection.children[0];
    if (projectedAtom?.kind !== "atom") {
      throw new Error("expected externally sized atom projection");
    }
    expect(projectedAtom.height).toBe(32);
    expect(Object.isFrozen(projectedAtom)).toBe(true);

    const options = createDeterministicLayoutOptions({
      contentWidth: 400,
      lineHeight: 24,
    });
    const layout = layoutEditorState(editor.getEditorState(), options, {
      registry,
    });
    const block = layout.blocks[0]!;
    const atom = block.atomRuns![0]!;
    const placeholder = block.paragraph!.placeholders[0]!;
    const anchor = atom.visualLayout.parts[0];
    if (anchor?.kind !== "text") {
      throw new Error("expected atom text baseline anchor");
    }
    const anchorLine = anchor.paragraph.lines[0]!;
    const visualBlockOffset = (atom.rect.height - atom.visualLayout.height) / 2;

    expect(atom.rect.height).toBe(32);
    expect(atom.visualLayout.height).toBeLessThan(atom.rect.height);
    expect(placeholder.height).toBe(atom.rect.height);
    expect(placeholder.baselineOffset).toBeCloseTo(
      visualBlockOffset + atom.visualLayout.baseline!,
      6,
    );
    expect(atom.visualOrigin.y).toBeCloseTo(atom.rect.y + visualBlockOffset, 6);
    expect(
      atom.visualOrigin.y + anchor.paragraphOrigin.y + anchorLine.baseline,
    ).toBeCloseTo(block.lines[0]!.baseline, 6);

    const outerBoxHit = hitTestLayout(
      layout,
      atom.rect.x + atom.rect.width / 2,
      atom.rect.y + 1,
    );
    expect(outerBoxHit?.region).toBe("atom");

    const draft = applyCompositionDraft(
      layout,
      {
        blockKey: block.key,
        startOffset: 0,
        endOffset: 0,
        preedit: "x",
      },
      options,
    );
    const draftBlock = draft.blocks[0]!;
    const draftAtom = draftBlock.atomRuns![0]!;
    const draftAnchor = draftAtom.visualLayout.parts[0];
    if (draftAnchor?.kind !== "text") {
      throw new Error("expected draft atom text baseline anchor");
    }
    expect(draftAtom.height).toBe(32);
    expect(draftAtom.flowStyle).toEqual(projectedAtom.flowStyle);
    expect(draftAtom.visualOrigin.y).toBeCloseTo(
      draftAtom.rect.y +
        (draftAtom.rect.height - draftAtom.visualLayout.height) / 2,
      6,
    );
    expect(
      draftAtom.visualOrigin.y +
        draftAnchor.paragraphOrigin.y +
        draftAnchor.paragraph.lines[0]!.baseline,
    ).toBeCloseTo(draftBlock.lines[0]!.baseline, 6);
  });

  it("keeps declared atom chrome height independent from internal paragraph leading", () => {
    const adapter = defineCanvasNodeAdapter({
      id: "fixture/FixedHeightTextAlignedHorizontalRule",
      node: HorizontalRuleNode,
      editing: "atomic",
      project(node, context) {
        const spacer = Object.freeze({
          kind: "text" as const,
          text: "\u00a0",
          fallbackText: "",
          width: 4,
          height: 20,
        });
        return context.atom(node, {
          visual: Object.freeze([
            spacer,
            Object.freeze({
              kind: "text" as const,
              text: "fixed",
              height: 20,
              baselineAnchor: true as const,
              textStyle: Object.freeze({
                fontSize: 14,
                heightMultiplier: 1.5,
              }),
            }),
            spacer,
          ]),
          paintStyle: Object.freeze({
            background: Object.freeze({ kind: "solid", color: "#dbeafe" }),
          }),
          flowStyle: Object.freeze({
            textWrap: "inline" as const,
            verticalAlignment: "text-baseline" as const,
          }),
        });
      },
    });
    const editor = createEditor({ extensions: [HorizontalRuleExtension] });
    cleanups.push(() => editor.dispose());
    cleanups.push(registerAdapter(editor, adapter));
    editor.update(
      () => {
        $getRoot().clear().append($createHorizontalRuleNode());
      },
      { discrete: true },
    );

    const registry = getCanvasSurfaceRegistry(editor)!;
    const layout = layoutEditorState(
      editor.getEditorState(),
      createDeterministicLayoutOptions({
        contentWidth: 400,
        lineHeight: 24,
      }),
      { registry },
    );
    const atom = layout.blocks[0]!.atomRuns![0]!;
    const [leadingSpacer, anchor] = atom.visualLayout.parts;
    if (leadingSpacer?.kind !== "text" || anchor?.kind !== "text") {
      throw new Error("expected fixed-height text atom visuals");
    }
    const anchorLine = anchor.paragraph.lines[0]!;

    expect(leadingSpacer.paragraph.height).toBeGreaterThan(
      leadingSpacer.rect.height,
    );
    expect(anchor.paragraph.height).toBeGreaterThan(anchor.rect.height);
    expect(atom.visualLayout.height).toBe(20);
    expect(atom.rect.height).toBe(20);
    expect(atom.visualLayout.baseline).toBeCloseTo(
      anchor.paragraphOrigin.y + anchorLine.baseline,
      6,
    );
    expect(
      atom.visualOrigin.y + anchor.paragraphOrigin.y + anchorLine.baseline,
    ).toBeCloseTo(layout.blocks[0]!.lines[0]!.baseline, 6);
  });
});

function registerAdapter<TNode extends LexicalNode>(
  editor: LexicalEditor,
  adapter: CanvasNodeAdapter<TNode>,
): () => void {
  return getExtensionDependencyFromEditor(
    editor,
    CanvasSurfaceExtension,
  ).output.registerNodeAdapter(adapter);
}

function pointerDown(container: HTMLElement, x: number, y: number): void {
  container
    .querySelector<HTMLCanvasElement>("[data-soeditor-canvas-target]")!
    .dispatchEvent(
      new PointerEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
        clientX: x,
        clientY: y,
        pointerId: 1,
      }),
    );
}

const PATH_CONTEXT = {
  strokeStyle: "",
  globalAlpha: 1,
  lineWidth: 1,
  strokeRect() {},
  beginPath() {},
  closePath() {},
  moveTo() {},
  lineTo() {},
  rect() {},
  roundRect() {},
  clip() {},
  fill() {},
  stroke() {},
  save() {},
  restore() {},
};
