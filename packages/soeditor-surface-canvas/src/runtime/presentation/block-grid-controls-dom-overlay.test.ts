import {
  COMMAND_PRIORITY_EDITOR,
  createCommand,
  createEditor,
  type EditorState,
  type LexicalCommand,
} from "lexical";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createCanvasSurfaceGestureArbiter } from "../interaction/surface-gesture-arbiter.js";
import type {
  CanvasBlockGridControlsConfig,
  CanvasBlockGridControlsPayload,
} from "@soeditor/render-kernel";
import {
  createBlockGridControlsDomOverlay,
  type BlockGridControlsDomOverlayView,
} from "./block-grid-controls-dom-overlay.js";

const COMMAND: LexicalCommand<CanvasBlockGridControlsPayload> = createCommand(
  "BLOCK_GRID_CONTROLS_DOM_TEST",
);

const CONFIG = Object.freeze({
  command: COMMAND,
  railSize: 10,
  railGap: 6,
  addButtonSize: 18,
  dragThreshold: 4,
  reorder: true,
  style: Object.freeze({
    railColor: "#cbd5e1",
    dividerColor: "#94a3b8",
    hoverColor: "rgba(37, 99, 235, 0.045)",
    activeColor: "rgba(37, 99, 235, 0.1)",
    activeBorderColor: "#2563eb",
    dropTargetColor: "#1d4ed8",
    focusRingColor: "rgba(37, 99, 235, 0.2)",
    buttonBackgroundColor: "#ffffff",
    buttonBorderColor: "#94a3b8",
    buttonForegroundColor: "#2563eb",
  }),
}) satisfies CanvasBlockGridControlsConfig;

const gestureArbiters: ReturnType<typeof createCanvasSurfaceGestureArbiter>[] =
  [];

describe("native DOM block-grid controls overlay", () => {
  afterEach(() => {
    for (const arbiter of gestureArbiters.splice(0)) {
      arbiter.dispose();
    }
    document.body.replaceChildren();
  });

  it("renders accepted geometry and dispatches append through the product command", () => {
    const editor = createEditor({
      namespace: "block-grid-controls-dom-overlay",
      onError(error) {
        throw error;
      },
    });
    const payloads: CanvasBlockGridControlsPayload[] = [];
    const unregister = editor.registerCommand(
      COMMAND,
      (payload) => {
        payloads.push(payload);
        return true;
      },
      COMMAND_PRIORITY_EDITOR,
    );
    const host = document.createElement("div");
    const overlayRoot = document.createElement("div");
    host.append(overlayRoot);
    document.body.append(host);
    const authority = {};
    const overlay = createBlockGridControlsDomOverlay({
      editor,
      host,
      overlayRoot,
      gestureArbiter: createGestureArbiter(),
      isAuthorityCurrent: (candidate) => candidate === authority,
      canInteract: () => true,
      focusCell: vi.fn(() => true),
      focusSurface: vi.fn(),
      onError(error) {
        throw error;
      },
    });
    overlay.render(createView(editor.getEditorState(), authority));

    const root = overlayRoot.querySelector<HTMLElement>(
      "[data-soeditor-block-grid-controls]",
    );
    const columnRail = root?.querySelector<HTMLElement>(
      '[data-control-rail="column"]',
    );
    const addColumn = root?.querySelector<HTMLButtonElement>(
      '[data-add-axis="column"]',
    );
    expect(root?.hidden).toBe(false);
    expect(columnRail?.style.left).toBe("20px");
    expect(columnRail?.style.width).toBe("200px");
    expect(
      root?.style.getPropertyValue("--soeditor-block-grid-controls-rail"),
    ).toBe(CONFIG.style.railColor);

    addColumn?.click();
    expect(payloads).toEqual([
      { kind: "append", gridKey: "grid", axis: "column" },
    ]);

    overlay.dispose();
    unregister();
  });

  it("uses native pointer events for focus and reorder without bubbling into Canvas", () => {
    const editor = createEditor({
      namespace: "block-grid-controls-dom-overlay-drag",
      onError(error) {
        throw error;
      },
    });
    const payloads: CanvasBlockGridControlsPayload[] = [];
    const unregister = editor.registerCommand(
      COMMAND,
      (payload) => {
        payloads.push(payload);
        return true;
      },
      COMMAND_PRIORITY_EDITOR,
    );
    const host = document.createElement("div");
    const overlayRoot = document.createElement("div");
    host.append(overlayRoot);
    document.body.append(host);
    const authority = {};
    const focusCell = vi.fn(() => true);
    const focusSurface = vi.fn();
    const canvasPointerDown = vi.fn();
    host.addEventListener("pointerdown", canvasPointerDown);
    const overlay = createBlockGridControlsDomOverlay({
      editor,
      host,
      overlayRoot,
      gestureArbiter: createGestureArbiter(),
      isAuthorityCurrent: (candidate) => candidate === authority,
      canInteract: () => true,
      focusCell,
      focusSurface,
      onError(error) {
        throw error;
      },
    });
    overlay.render(createView(editor.getEditorState(), authority));
    const segment = overlayRoot.querySelector<HTMLButtonElement>(
      '[data-control-axis="column"][data-control-index="0"]',
    )!;

    segment.dispatchEvent(pointerEvent("pointerdown", 1, 25, 10));
    document.dispatchEvent(pointerEvent("pointerup", 1, 25, 10));
    expect(focusCell).toHaveBeenCalledWith(expect.any(Object), "cell-a");
    expect(canvasPointerDown).not.toHaveBeenCalled();

    overlay.render(createView(editor.getEditorState(), authority));
    const refreshedSegment = overlayRoot.querySelector<HTMLButtonElement>(
      '[data-control-axis="column"][data-control-index="0"]',
    )!;
    refreshedSegment.dispatchEvent(pointerEvent("pointerdown", 2, 25, 10));
    document.dispatchEvent(pointerEvent("pointermove", 2, 180, 10));
    document.dispatchEvent(pointerEvent("pointerup", 2, 180, 10));
    expect(payloads).toEqual([
      {
        kind: "move",
        gridKey: "grid",
        axis: "column",
        sourceCellKey: "cell-a",
        fromIndex: 0,
        toIndex: 1,
      },
    ]);
    expect(focusSurface).toHaveBeenCalled();

    overlay.dispose();
    unregister();
  });

  it("moves across a clipped placement boundary with complete track bounds", () => {
    const editor = createEditor({
      namespace: "block-grid-controls-dom-overlay-keyboard",
      onError(error) {
        throw error;
      },
    });
    const payloads: CanvasBlockGridControlsPayload[] = [];
    const unregister = editor.registerCommand(
      COMMAND,
      (payload) => {
        payloads.push(payload);
        return true;
      },
      COMMAND_PRIORITY_EDITOR,
    );
    const host = document.createElement("div");
    const overlayRoot = document.createElement("div");
    host.append(overlayRoot);
    document.body.append(host);
    const authority = {};
    const overlay = createBlockGridControlsDomOverlay({
      editor,
      host,
      overlayRoot,
      gestureArbiter: createGestureArbiter(),
      isAuthorityCurrent: (candidate) => candidate === authority,
      canInteract: () => true,
      focusCell: vi.fn(() => true),
      focusSurface: vi.fn(),
      onError(error) {
        throw error;
      },
    });
    overlay.render(createView(editor.getEditorState(), authority));

    const finalVisibleRow = overlayRoot.querySelector<HTMLButtonElement>(
      '[data-control-axis="row"][data-control-index="1"]',
    )!;
    const event = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "ArrowDown",
      altKey: true,
    });
    finalVisibleRow.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(payloads).toEqual([
      {
        kind: "move",
        gridKey: "grid",
        axis: "row",
        sourceCellKey: "cell-c",
        fromIndex: 1,
        toIndex: 2,
      },
    ]);

    overlay.dispose();
    unregister();
  });

  it("consumes rejected Alt+Arrow chords at boundaries and readonly controls", () => {
    const editor = createEditor({
      namespace: "block-grid-controls-dom-overlay-rejected-keyboard",
      onError(error) {
        throw error;
      },
    });
    const payloads: CanvasBlockGridControlsPayload[] = [];
    const unregister = editor.registerCommand(
      COMMAND,
      (payload) => {
        payloads.push(payload);
        return true;
      },
      COMMAND_PRIORITY_EDITOR,
    );
    const host = document.createElement("div");
    const overlayRoot = document.createElement("div");
    host.append(overlayRoot);
    document.body.append(host);
    const authority = {};
    const overlay = createBlockGridControlsDomOverlay({
      editor,
      host,
      overlayRoot,
      gestureArbiter: createGestureArbiter(),
      isAuthorityCurrent: (candidate) => candidate === authority,
      canInteract: () => true,
      focusCell: vi.fn(() => true),
      focusSurface: vi.fn(),
      onError(error) {
        throw error;
      },
    });
    const view = createView(editor.getEditorState(), authority);
    overlay.render(view);

    const finalColumn = overlayRoot.querySelector<HTMLButtonElement>(
      '[data-control-axis="column"][data-control-index="1"]',
    )!;
    const boundaryEvent = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "ArrowRight",
      altKey: true,
    });
    finalColumn.dispatchEvent(boundaryEvent);
    expect(boundaryEvent.defaultPrevented).toBe(true);

    overlay.render(Object.freeze({ ...view, editable: false }));
    const readonlyColumn = overlayRoot.querySelector<HTMLButtonElement>(
      '[data-control-axis="column"][data-control-index="0"]',
    )!;
    const readonlyEvent = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "ArrowRight",
      altKey: true,
    });
    readonlyColumn.dispatchEvent(readonlyEvent);
    expect(readonlyEvent.defaultPrevented).toBe(true);

    const addColumn = overlayRoot.querySelector<HTMLButtonElement>(
      '[data-add-axis="column"]',
    )!;
    const addButtonEvent = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "ArrowLeft",
      altKey: true,
    });
    addColumn.dispatchEvent(addButtonEvent);
    expect(addButtonEvent.defaultPrevented).toBe(true);
    expect(payloads).toEqual([]);

    overlay.dispose();
    unregister();
  });

  it("gates native controls while Surface gesture authority is unavailable", () => {
    const editor = createEditor({
      namespace: "block-grid-controls-dom-overlay-interaction-gate",
      onError(error) {
        throw error;
      },
    });
    const payloads: CanvasBlockGridControlsPayload[] = [];
    const unregister = editor.registerCommand(
      COMMAND,
      (payload) => {
        payloads.push(payload);
        return true;
      },
      COMMAND_PRIORITY_EDITOR,
    );
    const host = document.createElement("div");
    const overlayRoot = document.createElement("div");
    host.append(overlayRoot);
    document.body.append(host);
    const authority = {};
    let canInteract = false;
    const focusCell = vi.fn(() => true);
    const gestureArbiter = createGestureArbiter();
    const overlay = createBlockGridControlsDomOverlay({
      editor,
      host,
      overlayRoot,
      gestureArbiter,
      isAuthorityCurrent: (candidate) => candidate === authority,
      canInteract: () => canInteract,
      focusCell,
      focusSurface: vi.fn(),
      onError(error) {
        throw error;
      },
    });
    overlay.render(createView(editor.getEditorState(), authority));

    const blockedAddButton = overlayRoot.querySelector<HTMLButtonElement>(
      '[data-add-axis="column"]',
    )!;
    expect(blockedAddButton.hidden).toBe(true);
    expect(blockedAddButton.disabled).toBe(true);
    blockedAddButton.click();
    const blockedSegment = overlayRoot.querySelector<HTMLButtonElement>(
      '[data-control-axis="column"][data-control-index="0"]',
    )!;
    expect(blockedSegment.disabled).toBe(true);
    blockedSegment.dispatchEvent(pointerEvent("pointerdown", 31, 25, 10));
    document.dispatchEvent(pointerEvent("pointerup", 31, 25, 10));
    blockedSegment.dispatchEvent(
      new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        key: "Enter",
      }),
    );
    expect(payloads).toEqual([]);
    expect(focusCell).not.toHaveBeenCalled();

    canInteract = true;
    overlay.render(createView(editor.getEditorState(), authority));
    const contentGesture = gestureArbiter.tryBegin({
      kind: "selection",
      pointerId: 30,
      onCancel: vi.fn(),
    });
    expect(contentGesture).not.toBeNull();
    const gestureBlockedSegment = overlayRoot.querySelector<HTMLButtonElement>(
      '[data-control-axis="column"][data-control-index="0"]',
    )!;
    gestureBlockedSegment.dispatchEvent(
      pointerEvent("pointerdown", 32, 25, 10),
    );
    document.dispatchEvent(pointerEvent("pointermove", 32, 180, 10));
    document.dispatchEvent(pointerEvent("pointerup", 32, 180, 10));
    overlayRoot
      .querySelector<HTMLButtonElement>('[data-add-axis="column"]')!
      .click();
    expect(payloads).toEqual([]);

    contentGesture?.complete();
    overlayRoot
      .querySelector<HTMLButtonElement>('[data-add-axis="column"]')!
      .click();
    expect(payloads).toEqual([
      { kind: "append", gridKey: "grid", axis: "column" },
    ]);

    overlay.dispose();
    unregister();
  });

  it("cancels reorder receipts on Escape and preserves a focused track across rerender", () => {
    const editor = createEditor({
      namespace: "block-grid-controls-dom-overlay-cancellation",
      onError(error) {
        throw error;
      },
    });
    const payloads: CanvasBlockGridControlsPayload[] = [];
    const unregister = editor.registerCommand(
      COMMAND,
      (payload) => {
        payloads.push(payload);
        return true;
      },
      COMMAND_PRIORITY_EDITOR,
    );
    const host = document.createElement("div");
    const overlayRoot = document.createElement("div");
    host.append(overlayRoot);
    document.body.append(host);
    const authority = {};
    const overlay = createBlockGridControlsDomOverlay({
      editor,
      host,
      overlayRoot,
      gestureArbiter: createGestureArbiter(),
      isAuthorityCurrent: (candidate) => candidate === authority,
      canInteract: () => true,
      focusCell: vi.fn(() => true),
      focusSurface: vi.fn(),
      onError(error) {
        throw error;
      },
    });
    overlay.render(createView(editor.getEditorState(), authority));

    const initialSegment = overlayRoot.querySelector<HTMLButtonElement>(
      '[data-control-axis="column"][data-control-index="0"]',
    )!;
    initialSegment.focus();
    overlay.render(createView(editor.getEditorState(), authority));
    const refreshedSegment = overlayRoot.querySelector<HTMLButtonElement>(
      '[data-control-axis="column"][data-control-index="0"]',
    )!;
    expect(document.activeElement).toBe(refreshedSegment);

    overlay.render(
      createView(editor.getEditorState(), authority, "another-grid"),
    );
    expect(document.activeElement).not.toBe(
      overlayRoot.querySelector<HTMLButtonElement>(
        '[data-control-axis="column"][data-control-index="0"]',
      ),
    );
    overlay.render(createView(editor.getEditorState(), authority));

    overlayRoot
      .querySelector<HTMLButtonElement>(
        '[data-control-axis="column"][data-control-index="0"]',
      )!
      .dispatchEvent(pointerEvent("pointerdown", 41, 25, 10));
    document.dispatchEvent(pointerEvent("pointermove", 41, 180, 10));
    const escape = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "Escape",
    });
    document.dispatchEvent(escape);
    document.dispatchEvent(pointerEvent("pointerup", 41, 180, 10));

    expect(escape.defaultPrevented).toBe(true);
    expect(payloads).toEqual([]);
    expect(
      overlayRoot.querySelector<HTMLElement>(
        "[data-soeditor-block-grid-controls]",
      )?.dataset.dragging,
    ).toBeUndefined();

    overlay.dispose();
    unregister();
  });
});

function createView(
  editorState: EditorState,
  authority: object,
  gridKey = "grid",
): BlockGridControlsDomOverlayView {
  return Object.freeze({
    authority,
    editorState,
    gridKey,
    config: CONFIG,
    editable: true,
    zoom: 2,
    trackCounts: Object.freeze({ column: 2, row: 4 }),
    columnRail: Object.freeze({ x: 10, y: 2, width: 100, height: 5 }),
    rowRail: Object.freeze({ x: 118, y: 10, width: 5, height: 60 }),
    segments: Object.freeze([
      Object.freeze({
        axis: "column" as const,
        index: 0,
        cellKey: "cell-a",
        rect: Object.freeze({ x: 10, y: 2, width: 50, height: 5 }),
        active: true,
      }),
      Object.freeze({
        axis: "column" as const,
        index: 1,
        cellKey: "cell-b",
        rect: Object.freeze({ x: 60, y: 2, width: 50, height: 5 }),
        active: false,
      }),
      Object.freeze({
        axis: "row" as const,
        index: 0,
        cellKey: "cell-a",
        rect: Object.freeze({ x: 118, y: 10, width: 5, height: 30 }),
        active: true,
      }),
      Object.freeze({
        axis: "row" as const,
        index: 1,
        cellKey: "cell-c",
        rect: Object.freeze({ x: 118, y: 40, width: 5, height: 30 }),
        active: false,
      }),
    ]),
    appendButtons: Object.freeze([
      Object.freeze({
        axis: "column" as const,
        rect: Object.freeze({ x: 114, y: -2, width: 9, height: 9 }),
      }),
      Object.freeze({
        axis: "row" as const,
        rect: Object.freeze({ x: 114, y: 76, width: 9, height: 9 }),
      }),
    ]),
  });
}

function pointerEvent(
  type: string,
  pointerId: number,
  clientX: number,
  clientY: number,
): PointerEvent {
  return new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    button: 0,
    pointerId,
    clientX,
    clientY,
  });
}

function createGestureArbiter() {
  const arbiter = createCanvasSurfaceGestureArbiter({
    ownerDocument: document,
    onError(error) {
      throw error;
    },
  });
  gestureArbiters.push(arbiter);
  return arbiter;
}
