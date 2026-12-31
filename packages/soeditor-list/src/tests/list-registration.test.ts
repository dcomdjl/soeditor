// @vitest-environment happy-dom

import {
  $createListItemNode,
  $createListNode,
  ListExtension as LexicalListExtension,
  ListItemNode,
  ListNode,
} from "@lexical/list";
import { getExtensionDependencyFromEditor } from "@lexical/extension";
import { $createTextNode, $getRoot } from "lexical";
import { describe, expect, it } from "vitest";

import {
  createTestEditor,
  getCanvasNodeAdapterForTest,
} from "@soeditor/testing";
import { CanvasSurfaceExtension } from "@soeditor/surface-canvas/extension";
import { attachDomSurface } from "@soeditor/surface-dom";

import { createListItemCanvasNodeAdapter } from "../canvas/list-canvas-node-adapters.js";
import { TOGGLE_CHECK_LIST_ITEM_COMMAND } from "../editing/commands.js";
import { ListExtension } from "../extension.js";
import { createListRenderPlan } from "../presentation/render-plan.js";
import { DEFAULT_LIST_VISUAL_THEME } from "../presentation/visual-theme.js";

describe("@soeditor/list registration rollback", () => {
  it.each([false, true])(
    "releases commands, CSS and the first adapter after a later adapter fails (cleanup throws: %s)",
    async (failCleanup) => {
      const editor = createTestEditor(LexicalListExtension);
      const root = document.createElement("div");
      root.style.setProperty(
        "--soeditor-list-accent-color",
        "#111827",
        "important",
      );
      document.body.append(root);
      let itemKey = "";
      editor.update(
        () => {
          const item = $createListItemNode(false).append(
            $createTextNode("task"),
          );
          itemKey = item.getKey();
          $getRoot().clear().append($createListNode("check").append(item));
        },
        { discrete: true },
      );
      const surface = attachDomSurface(editor, { mode: "dom", root });
      const plan = createListRenderPlan(DEFAULT_LIST_VISUAL_THEME);
      const canvas = getExtensionDependencyFromEditor(
        editor,
        CanvasSurfaceExtension,
      );
      // A pre-existing owner makes the second registration fail through the
      // real registry. The first adapter and prior resources must roll back.
      const releaseConflict = canvas.output.registerNodeAdapter(
        createListItemCanvasNodeAdapter(plan),
      );
      const cleanupError = new Error("synthetic adapter cleanup failure");
      let originalError: unknown;
      const peer = {
        ...canvas,
        output: {
          ...canvas.output,
          registerNodeAdapter: ((adapter) => {
            try {
              const unregister = canvas.output.registerNodeAdapter(adapter);
              return () => {
                unregister();
                if (failCleanup) throw cleanupError;
              };
            } catch (error) {
              originalError = error;
              throw error;
            }
          }) satisfies typeof canvas.output.registerNodeAdapter,
        },
      };
      const state = {
        getPeer: () => peer,
        getDependency: () => ({
          output: {
            hasStrictIndent: { peek: () => true, value: true },
            shouldPreserveNumbering: { peek: () => true, value: true },
            disableTakeFocusOnClick: { peek: () => false, value: false },
          },
        }),
        getInitResult: () => ({
          renderPlan: plan,
          hasStrictIndent: true,
          shouldPreserveNumbering: true,
          disableTakeFocusOnClick: false,
        }),
      } as unknown as Parameters<NonNullable<typeof ListExtension.register>>[2];
      let releaseList: (() => void) | undefined;
      try {
        await surface.ready;
        const before = root.getAttribute("style");
        let failure: unknown;
        try {
          ListExtension.register!(
            editor,
            { visualTheme: DEFAULT_LIST_VISUAL_THEME },
            state,
          );
        } catch (error) {
          failure = error;
        }
        expect(originalError).toBeInstanceOf(Error);
        if (failCleanup) {
          expect(failure).toBeInstanceOf(AggregateError);
          expect((failure as AggregateError).errors).toEqual([
            originalError,
            cleanupError,
          ]);
        } else {
          expect(failure).toBe(originalError);
        }
        expect(root.getAttribute("style")).toBe(before);
        expect(
          root.style.getPropertyPriority("--soeditor-list-accent-color"),
        ).toBe("important");
        expect(getCanvasNodeAdapterForTest(editor, ListNode)).toBeUndefined();
        expect(getCanvasNodeAdapterForTest(editor, ListItemNode)).toBeDefined();
        expect(
          editor.dispatchCommand(TOGGLE_CHECK_LIST_ITEM_COMMAND, {
            nodeKey: itemKey,
          }),
        ).toBe(false);

        releaseConflict();
        releaseList = ListExtension.register!(
          editor,
          { visualTheme: DEFAULT_LIST_VISUAL_THEME },
          {
            getPeer: () => canvas,
            getDependency: state.getDependency,
            getInitResult: state.getInitResult,
          } as unknown as Parameters<
            NonNullable<typeof ListExtension.register>
          >[2],
        );
        expect(
          root.style.getPropertyValue("--soeditor-list-accent-color"),
        ).toBe("#2563eb");
        expect(getCanvasNodeAdapterForTest(editor, ListNode)).toBeDefined();
        expect(getCanvasNodeAdapterForTest(editor, ListItemNode)).toBeDefined();
        editor.update(
          () => {
            expect(
              editor.dispatchCommand(TOGGLE_CHECK_LIST_ITEM_COMMAND, {
                nodeKey: itemKey,
              }),
            ).toBe(true);
          },
          { discrete: true },
        );
        releaseList();
        releaseList = undefined;
        expect(root.getAttribute("style")).toBe(before);
        expect(getCanvasNodeAdapterForTest(editor, ListNode)).toBeUndefined();
        expect(
          getCanvasNodeAdapterForTest(editor, ListItemNode),
        ).toBeUndefined();
        expect(
          editor.dispatchCommand(TOGGLE_CHECK_LIST_ITEM_COMMAND, {
            nodeKey: itemKey,
          }),
        ).toBe(false);
      } finally {
        releaseList?.();
        releaseConflict();
        surface.dispose();
        editor.dispose();
        root.remove();
      }
    },
  );
});
