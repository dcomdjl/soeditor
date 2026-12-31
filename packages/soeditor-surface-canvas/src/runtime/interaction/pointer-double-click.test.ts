// @vitest-environment happy-dom
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  COMMAND_PRIORITY_LOW,
} from "lexical";
import { describe, expect, it, vi } from "vitest";
import { createEditor } from "@soeditor/core";
import type { BlockLayout, LayoutHit } from "@soeditor/render-kernel";
import {
  CANVAS_POINTER_DOUBLE_CLICK_COMMAND,
  type CanvasPointerDoubleClickPayload,
} from "../../extension/inline-interaction.js";
import type { AcceptedCanvasFrame } from "../frame.js";
import { createCanvasPointerController } from "./pointer-controller.js";
import { createCanvasSurfaceGestureArbiter } from "./surface-gesture-arbiter.js";

function createTestHarness(
  hitOverrides?: Partial<LayoutHit>,
  activation?: "double-click",
) {
  const editor = createEditor({ namespace: "canvas-pointer-dblclick-test" });
  let blockKey = "";
  let textKey = "";
  editor.update(
    () => {
      const paragraph = $createParagraphNode();
      const text = $createTextNode("Hello world");
      paragraph.append(text);
      $getRoot().append(paragraph);
      blockKey = paragraph.getKey();
      textKey = text.getKey();
    },
    { discrete: true },
  );

  const block = {
    key: blockKey,
    text: "Hello world",
    sourceRanges: [
      {
        type: "text",
        key: textKey,
        start: 0,
        end: 11,
        sourceStart: 0,
        sourceEnd: 11,
      },
    ],
    lines: [],
  } as unknown as BlockLayout;

  const frame = {
    editorState: editor.getEditorState(),
    formalLayout: {
      blocks: [block],
      textStyle: { locale: "en-US" },
    },
    geometry: { zoom: 1 },
  } as unknown as AcceptedCanvasFrame;

  const hit = {
    block,
    offset: 2,
    affinity: "downstream" as const,
    gridPath: [],
    ...hitOverrides,
  } as unknown as LayoutHit;

  const pointerTarget = document.createElement("div");
  const host = document.createElement("div");
  const focusTextInput = vi.fn();
  const schedulePaint = vi.fn();
  const onCaretActivity = vi.fn();
  const onSelectionTargetChange = vi.fn();
  const resetTransientText = vi.fn();

  const controller = createCanvasPointerController({
    editor,
    pointerTarget,
    host,
    resolvePointer: () => ({
      frame,
      hit,
      sourcePoint: { x: 10, y: 10 },
      ...(activation === undefined
        ? {}
        : {
            selectionTarget: {
              storyId: "header",
              targetId: "page-0",
              placementId: "header-0",
              activation,
            },
          }),
    }),
    onSelectionTargetChange,
    textInput: {
      resetTransientText,
      blur: vi.fn(),
      focus: vi.fn(),
      bind: () => () => {},
      syncPosition: vi.fn(),
    } as never,
    focusTextInput,
    acquireFrame: () => frame,
    acquireSelectionFrame: () => frame,
    isFrameCurrent: () => true,
    isSelectionFrameCurrent: () => true,
    gestureArbiter: createCanvasSurfaceGestureArbiter({
      ownerDocument: document,
      onError: () => {},
    }),
    canInteract: () => true,
    onCaretActivity,
    onPointerStateChange: vi.fn(),
    onGridResizePreviewChange: vi.fn(),
    onAtomResizePreviewChange: vi.fn(),
    onCursorChange: vi.fn(),
    schedulePaint,
    dispatch(command, payload, updateTag) {
      let handled = false;
      if (updateTag === undefined) {
        handled = editor.dispatchCommand(command, payload);
      } else {
        editor.update(
          () => {
            handled = editor.dispatchCommand(command, payload);
          },
          { discrete: true, tag: updateTag },
        );
      }
      return handled;
    },
    publishCaretAffinity: vi.fn(),
    clearInputReceipt: vi.fn(),
    resetKeyboardNavigation: vi.fn(),
    hasActiveCompositionLease: () => false,
    invalidateComposition: vi.fn(),
  });

  return {
    editor,
    blockKey,
    textKey,
    controller,
    focusTextInput,
    schedulePaint,
    onCaretActivity,
    onSelectionTargetChange,
  };
}

describe("Canvas pointer controller double-click command SPI", () => {
  it("dispatches CANVAS_POINTER_DOUBLE_CLICK_COMMAND on selectable text hits", () => {
    const harness = createTestHarness();
    const received: CanvasPointerDoubleClickPayload[] = [];
    const unregister = harness.editor.registerCommand(
      CANVAS_POINTER_DOUBLE_CLICK_COMMAND,
      (payload) => {
        received.push(payload);
        return true;
      },
      COMMAND_PRIORITY_LOW,
    );

    const event = new MouseEvent("dblclick", {
      button: 0,
      cancelable: true,
    });
    harness.controller.onDoubleClick(event);

    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({
      blockKey: harness.blockKey,
      point: { key: harness.textKey, offset: 2, type: "text" },
      affinity: "downstream",
      locale: "en-US",
    });
    expect(event.defaultPrevented).toBe(true);
    expect(harness.focusTextInput).toHaveBeenCalledTimes(1);
    expect(harness.schedulePaint).toHaveBeenCalledTimes(1);

    unregister();
    harness.editor.dispose();
  });

  it("still dispatches text double-click command in read-only mode", () => {
    const harness = createTestHarness();
    harness.editor.setEditable(false);
    const handler = vi.fn(() => true);
    const unregister = harness.editor.registerCommand(
      CANVAS_POINTER_DOUBLE_CLICK_COMMAND,
      handler,
      COMMAND_PRIORITY_LOW,
    );

    const event = new MouseEvent("dblclick", { button: 0, cancelable: true });
    harness.controller.onDoubleClick(event);

    expect(handler).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);

    unregister();
    harness.editor.dispose();
  });

  it("does not dispatch text double-click command on double-click region activation or preserve/atomic hits", () => {
    for (const scenario of [
      createTestHarness(undefined, "double-click"),
      createTestHarness({ ownerSelectionKey: "atom-1" }),
      createTestHarness({ selectionBehavior: "preserve" }),
    ]) {
      const handler = vi.fn(() => true);
      const unregister = scenario.editor.registerCommand(
        CANVAS_POINTER_DOUBLE_CLICK_COMMAND,
        handler,
        COMMAND_PRIORITY_LOW,
      );
      scenario.controller.onDoubleClick(
        new MouseEvent("dblclick", { button: 0, cancelable: true }),
      );
      expect(handler).not.toHaveBeenCalled();
      unregister();
      scenario.editor.dispose();
    }
  });
});
