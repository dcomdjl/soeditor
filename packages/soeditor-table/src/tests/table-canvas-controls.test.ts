// @vitest-environment happy-dom

import { signal, type ReadonlySignal } from "@lexical/extension";
import {
  $createTableNodeWithDimensions,
  $isTableCellNode,
  $isTableNode,
  $isTableRowNode,
  $isTableSelection,
  type TableCellNode,
} from "@lexical/table";
import {
  $createParagraphNode,
  $createTextNode,
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  $isTextNode,
  COMMAND_PRIORITY_CRITICAL,
  configExtension,
  defineExtension,
} from "lexical";
import { afterEach, describe, expect, it } from "vitest";

import {
  attachTestSurface,
  createCanvasContextRecorder,
  createDeterministicCanvasGraphicsProvider,
  createTestEditor,
  layoutEditorStateForTest,
  type CanvasContextRecorder,
  type DocumentLayout,
} from "@soeditor/testing";

import { TableCanvasPluginExtension } from "../canvas/extension.js";
import { TableExtension } from "../extension.js";
import { TABLE_CONTROLS_ACTION_COMMAND } from "../interaction/controls/commands.js";
import { TableEditingPluginExtension } from "../plugins/editing/index.js";
import { TableControlsPluginExtension } from "../plugins/controls/index.js";

const DEFAULT_SURFACE_WIDTH = 360;
const SURFACE_HEIGHT = 240;
const SURFACE_PADDING = 24;
const LINE_HEIGHT = 24;
const measureText = (text: string): number => text.length * 8;

const CanvasControlsTestExtension = defineExtension({
  name: "@soeditor/table/tests/CanvasControlsRuntime",
  dependencies: [
    configExtension(TableExtension, {
      defaultColumnWidth: 80,
      minimumRowHeight: 40,
      cellPadding: 8,
      minimumLineHeight: 20,
    }),
    TableCanvasPluginExtension,
    TableControlsPluginExtension,
  ],
});

type TestEditor = ReturnType<typeof createTestEditor>;
type GridCellLayout = NonNullable<
  DocumentLayout["blocks"][number]["grid"]
>["cells"][number];
type ControlAxis = "column" | "row";

interface CellFixture {
  readonly cellKey: string;
  readonly textKey: string;
}

interface TableFixture {
  readonly editor: TestEditor;
  readonly tableKey: string;
  readonly cells: readonly CellFixture[];
}

interface CanvasRuntimeFixture {
  readonly surface: ReturnType<typeof attachTestSurface>;
  readonly host: HTMLElement;
  readonly canvas: HTMLCanvasElement;
  readonly ime: HTMLTextAreaElement;
  readonly recorder: CanvasContextRecorder;
  readonly width: number;
}

describe("@soeditor/table Canvas controls runtime", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()!();
    }
    document.body.replaceChildren();
  });

  it("withdraws and restores Canvas Controls when structure permission changes", async () => {
    const enabled = signal(true);
    const fixture = createTableFixture(2, 3, enabled);
    cleanups.push(() => fixture.editor.dispose());
    const runtime = await attachCanvasRuntime(fixture.editor, cleanups);
    focusCell(fixture, runtime, fixture.cells[1]!);
    await nextAnimationFrame();
    expect(controlsRoot(runtime).hidden).toBe(false);
    const before = fixture.editor.getEditorState().toJSON();
    enabled.value = false;
    fixture.editor.update(() => $getNodeByKey(fixture.tableKey)!.markDirty(), {
      discrete: true,
    });
    await nextAnimationFrame();
    expect(
      runtime.host.querySelector<HTMLElement>(
        "[data-soeditor-block-grid-controls]",
      )?.hidden ?? true,
    ).toBe(true);
    expect(
      tableLayout(fixture.editor, runtime.width).blocks.find(
        (block) => block.key === fixture.tableKey,
      )?.grid?.controls,
    ).toBeUndefined();
    expect(fixture.editor.getEditorState().toJSON()).toEqual(before);
    enabled.value = true;
    fixture.editor.update(() => $getNodeByKey(fixture.tableKey)!.markDirty(), {
      discrete: true,
    });
    await nextAnimationFrame();
    expect(controlsRoot(runtime).hidden).toBe(false);
  });

  it("hits focused rails and appends a real column and row", async () => {
    const fixture = createTableFixture(2, 3);
    cleanups.push(() => fixture.editor.dispose());
    const runtime = await attachCanvasRuntime(fixture.editor, cleanups);
    const payloads: unknown[] = [];
    cleanups.push(
      fixture.editor.registerCommand(
        TABLE_CONTROLS_ACTION_COMMAND,
        (payload) => {
          payloads.push(payload);
          return false;
        },
        COMMAND_PRIORITY_CRITICAL,
      ),
    );

    focusCell(fixture, runtime, fixture.cells[1]!);
    await nextAnimationFrame();

    const controls = controlsRoot(runtime);
    expect(controls.hidden).toBe(false);
    expect(controlSegments(runtime, "column")).toHaveLength(3);
    expect(controlSegments(runtime, "row")).toHaveLength(2);
    expect(appendControl(runtime, "column")).toBeInstanceOf(HTMLButtonElement);
    expect(appendControl(runtime, "row")).toBeInstanceOf(HTMLButtonElement);

    appendControl(runtime, "column").click();
    expect(payloads).toHaveLength(1);
    flushEditor(fixture.editor);
    expect(readTableShape(fixture)).toEqual({ rows: 2, columns: 4 });

    await nextAnimationFrame();
    expect(controlSegments(runtime, "column")).toHaveLength(4);
    appendControl(runtime, "row").click();
    flushEditor(fixture.editor);
    expect(readTableShape(fixture)).toEqual({ rows: 3, columns: 4 });
    await nextAnimationFrame();
    expect(controlSegments(runtime, "row")).toHaveLength(3);
  });

  it("focuses before the drag threshold and reorders once after crossing it", async () => {
    const fixture = createTableFixture(2, 3);
    cleanups.push(() => fixture.editor.dispose());
    const runtime = await attachCanvasRuntime(fixture.editor, cleanups);

    focusCell(fixture, runtime, fixture.cells[0]!);
    await nextAnimationFrame();
    let layout = tableLayout(fixture.editor, runtime.width);
    const secondColumn = controlSegmentPoint(layout, "column", 1);
    const secondColumnControl = controlSegment(runtime, "column", 1);

    pointer(secondColumnControl, "pointerdown", secondColumn, 21);
    pointer(
      document,
      "pointerup",
      { x: secondColumn.x + 2, y: secondColumn.y },
      21,
    );

    expect(readPhysicalCellTexts(fixture)).toEqual([
      ["A", "B", "C"],
      ["D", "E", "F"],
    ]);
    expectCollapsedTextPoint(fixture.editor, fixture.cells[1]!.textKey, 0);

    await nextAnimationFrame();
    layout = tableLayout(fixture.editor, runtime.width);
    const firstColumn = controlSegmentPoint(layout, "column", 0);
    const finalColumn = controlSegmentPoint(layout, "column", 2);
    pointer(
      controlSegment(runtime, "column", 0),
      "pointerdown",
      firstColumn,
      22,
    );
    pointer(document, "pointermove", finalColumn, 22);
    pointer(document, "pointerup", finalColumn, 22);
    flushEditor(fixture.editor);

    expect(readPhysicalCellTexts(fixture)).toEqual([
      ["B", "C", "A"],
      ["E", "F", "D"],
    ]);
  });

  it("moves the focused column and row through Alt+Arrow", async () => {
    const fixture = createTableFixture(2, 3);
    cleanups.push(() => fixture.editor.dispose());
    const runtime = await attachCanvasRuntime(fixture.editor, cleanups);

    focusCell(fixture, runtime, fixture.cells[0]!);
    await nextAnimationFrame();

    expect(
      key(runtime.host, "ArrowRight", { altKey: true }).defaultPrevented,
    ).toBe(true);
    flushEditor(fixture.editor);
    expect(readPhysicalCellTexts(fixture)).toEqual([
      ["B", "A", "C"],
      ["E", "D", "F"],
    ]);

    await nextAnimationFrame();
    expect(
      key(runtime.host, "ArrowDown", { altKey: true }).defaultPrevented,
    ).toBe(true);
    flushEditor(fixture.editor);
    expect(readPhysicalCellTexts(fixture)).toEqual([
      ["E", "D", "F"],
      ["B", "A", "C"],
    ]);
  });

  it("makes native controls inert for the complete Canvas composition lease", async () => {
    const fixture = createTableFixture(2, 3);
    cleanups.push(() => fixture.editor.dispose());
    const runtime = await attachCanvasRuntime(fixture.editor, cleanups);

    focusCell(fixture, runtime, fixture.cells[0]!);
    await nextAnimationFrame();
    const before = readPhysicalCellTexts(fixture);
    runtime.ime.dispatchEvent(compositionEvent("compositionstart", ""));
    runtime.ime.dispatchEvent(compositionEvent("compositionupdate", "中"));
    await nextAnimationFrame();
    await nextAnimationFrame();

    const segment = controlSegment(runtime, "column", 0);
    expect(segment.disabled).toBe(true);
    expect(appendControl(runtime, "column").hidden).toBe(true);
    appendControl(runtime, "column").click();
    pointer(
      segment,
      "pointerdown",
      controlSegmentPoint(
        tableLayout(fixture.editor, runtime.width),
        "column",
        0,
      ),
      29,
    );
    pointer(document, "pointerup", { x: 180, y: 12 }, 29);
    flushEditor(fixture.editor);
    expect(readPhysicalCellTexts(fixture)).toEqual(before);

    runtime.ime.dispatchEvent(compositionEvent("compositionend", ""));
    await nextAnimationFrame();
    await nextAnimationFrame();
    expect(controlSegment(runtime, "column", 0).disabled).toBe(false);
    expect(appendControl(runtime, "column").hidden).toBe(false);
  });

  it("rejects merged reordering and readonly append or move gestures", async () => {
    const merged = createMergedTableFixture();
    cleanups.push(() => merged.editor.dispose());
    const mergedRuntime = await attachCanvasRuntime(merged.editor, cleanups);

    focusCell(merged, mergedRuntime, merged.cells[0]!);
    await nextAnimationFrame();
    let layout = tableLayout(merged.editor, mergedRuntime.width);
    const mergedStart = controlSegmentPoint(layout, "column", 0);
    const mergedEnd = controlSegmentPoint(layout, "column", 2);
    pointer(
      controlSegment(mergedRuntime, "column", 0),
      "pointerdown",
      mergedStart,
      31,
    );
    pointer(document, "pointermove", mergedEnd, 31);
    pointer(document, "pointerup", mergedEnd, 31);
    key(mergedRuntime.host, "ArrowRight", { altKey: true });
    flushEditor(merged.editor);
    expect(readPhysicalCellTexts(merged)).toEqual([
      ["A", "B"],
      ["C", "D", "E"],
    ]);

    mergedRuntime.surface.dispose();
    await mergedRuntime.surface.closed;

    const readonly = createTableFixture(2, 3);
    cleanups.push(() => readonly.editor.dispose());
    const readonlyRuntime = await attachCanvasRuntime(
      readonly.editor,
      cleanups,
    );
    focusCell(readonly, readonlyRuntime, readonly.cells[0]!);
    await nextAnimationFrame();
    readonly.editor.setEditable(false);
    await nextAnimationFrame();

    layout = tableLayout(readonly.editor, readonlyRuntime.width);
    appendControl(readonlyRuntime, "column").click();
    appendControl(readonlyRuntime, "row").click();
    const readonlyStart = controlSegmentPoint(layout, "column", 0);
    const readonlyEnd = controlSegmentPoint(layout, "column", 2);
    pointer(
      controlSegment(readonlyRuntime, "column", 0),
      "pointerdown",
      readonlyStart,
      34,
    );
    pointer(document, "pointermove", readonlyEnd, 34);
    pointer(document, "pointerup", readonlyEnd, 34);
    key(readonlyRuntime.host, "ArrowRight", { altKey: true });
    flushEditor(readonly.editor);

    expect(readTableShape(readonly)).toEqual({ rows: 2, columns: 3 });
    expect(readPhysicalCellTexts(readonly)).toEqual([
      ["A", "B", "C"],
      ["D", "E", "F"],
    ]);
  });

  it("keeps scrolled rails and append chrome visible and hit-testable without a scroll mutation", async () => {
    const fixture = createTableFixture(2, 6);
    cleanups.push(() => fixture.editor.dispose());
    const runtime = await attachCanvasRuntime(fixture.editor, cleanups, 280);
    focusCell(fixture, runtime, fixture.cells[2]!);
    await nextAnimationFrame();

    const beforeScroll = fixture.editor.getEditorState();
    runtime.host.scrollLeft = 120;
    runtime.host.dispatchEvent(new Event("scroll"));
    await nextAnimationFrame();

    expect(fixture.editor.getEditorState()).toBe(beforeScroll);
    const topRail = controlRail(runtime, "column");
    const rightRail = controlRail(runtime, "row");
    const appendColumn = appendControl(runtime, "column");
    const viewportRight = runtime.host.scrollLeft + runtime.width;
    expect(styleMetric(topRail, "left")).toBe(runtime.host.scrollLeft);
    expect(
      styleMetric(topRail, "left") + styleMetric(topRail, "width"),
    ).toBeLessThanOrEqual(viewportRight);
    expect(
      styleMetric(rightRail, "left") + styleMetric(rightRail, "width"),
    ).toBeLessThanOrEqual(viewportRight);
    expect(
      styleMetric(appendColumn, "left") + styleMetric(appendColumn, "width"),
    ).toBeLessThanOrEqual(viewportRight);

    appendColumn.click();
    flushEditor(fixture.editor);
    expect(readTableShape(fixture)).toEqual({ rows: 2, columns: 7 });
  });

  it("keeps controls out of the Canvas paint and pointer path", async () => {
    const fixture = createTableFixture(2, 3);
    cleanups.push(() => fixture.editor.dispose());
    const runtime = await attachCanvasRuntime(fixture.editor, cleanups);
    focusCell(fixture, runtime, fixture.cells[0]!);
    await nextAnimationFrame();

    const pointerDown = pointer(
      controlSegment(runtime, "column", 0),
      "pointerdown",
      controlSegmentPoint(
        tableLayout(fixture.editor, runtime.width),
        "column",
        0,
      ),
      51,
    );
    expect(pointerDown.defaultPrevented).toBe(true);
    expect(
      runtime.recorder.records.some(
        (record) => record.kind === "roundRect" && record.height === 10,
      ),
    ).toBe(false);
    pointer(document, "pointercancel", { x: 0, y: 0 }, 51);
  });

  it("keeps selection gesture authority across control chrome and rejects competing drags", async () => {
    const fixture = createTableFixture(2, 3);
    cleanups.push(() => fixture.editor.dispose());
    fixture.editor.update(
      () => {
        $getRoot().append(
          $createParagraphNode().append($createTextNode("after table")),
        );
      },
      { discrete: true },
    );
    const runtime = await attachCanvasRuntime(fixture.editor, cleanups);
    const layout = tableLayout(fixture.editor, runtime.width);
    const firstCell = gridCell(layout, fixture.cells[0]!.cellKey);
    const finalCell = gridCell(layout, fixture.cells[5]!.cellKey);
    const trailingBlock = layout.blocks[1];
    const trailingParagraph = trailingBlock?.paragraph;
    const trailingOrigin = trailingBlock?.paragraphOrigin;
    if (
      trailingBlock === undefined ||
      trailingParagraph === undefined ||
      trailingOrigin === undefined
    ) {
      throw new Error("expected trailing paragraph geometry");
    }
    const trailingCaret = trailingParagraph.caretRect(0, "downstream");
    const trailingPoint = Object.freeze({
      x: trailingOrigin.x + trailingCaret.rect.x,
      y:
        trailingOrigin.y + trailingCaret.rect.y + trailingCaret.rect.height / 2,
    });
    const pointerId = 52;

    pointer(
      runtime.canvas,
      "pointerdown",
      pointAtOffset(firstCell, 0),
      pointerId,
    );
    await nextAnimationFrame();
    const before = readPhysicalCellTexts(fixture);
    const competingPointerDown = pointer(
      controlSegment(runtime, "column", 0),
      "pointerdown",
      controlSegmentPoint(layout, "column", 0),
      pointerId + 1,
    );
    expect(competingPointerDown.defaultPrevented).toBe(true);
    pointer(
      document,
      "pointermove",
      controlSegmentPoint(layout, "column", 2),
      pointerId + 1,
    );
    pointer(
      document,
      "pointerup",
      controlSegmentPoint(layout, "column", 2),
      pointerId + 1,
    );
    flushEditor(fixture.editor);
    expect(readPhysicalCellTexts(fixture)).toEqual(before);

    // Pointer capture routes the active selection through the Surface host.
    // Crossing source-free native chrome may temporarily resolve to adjacent
    // document content, but it must not terminate the original cell gesture.
    pointer(runtime.host, "pointermove", trailingPoint, pointerId);
    pointer(
      runtime.canvas,
      "pointermove",
      pointAtOffset(finalCell, 1),
      pointerId,
    );
    pointer(
      runtime.canvas,
      "pointerup",
      pointAtOffset(finalCell, 1),
      pointerId,
    );

    fixture.editor.getEditorState().read(() => {
      const selection = $getSelection();
      expect($isTableSelection(selection)).toBe(true);
      if (!$isTableSelection(selection)) {
        throw new Error("expected the cell selection gesture to resume");
      }
      expect(selection.tableKey).toBe(fixture.tableKey);
      expect(selection.anchor.key).toBe(fixture.cells[0]!.cellKey);
      expect(selection.focus.key).toBe(fixture.cells[5]!.cellKey);
    });
  });
});

function createTableFixture(
  rows: number,
  columns: number,
  structureEditing?: ReadonlySignal<boolean>,
): TableFixture {
  const editor = createTestEditor(
    CanvasControlsTestExtension,
    ...(structureEditing === undefined
      ? []
      : [
          configExtension(TableEditingPluginExtension, {
            structureEditing,
          }),
        ]),
  );
  let tableKey = "";
  let cells: readonly CellFixture[] = [];
  editor.update(
    () => {
      const table = $createTableNodeWithDimensions(rows, columns, false);
      tableKey = table.getKey();
      const nextCells: CellFixture[] = [];
      let labelIndex = 0;
      for (const row of table.getChildren()) {
        if (!$isTableRowNode(row)) {
          throw new Error("expected TableRowNode fixture");
        }
        for (const cell of row.getChildren()) {
          if (!$isTableCellNode(cell)) {
            throw new Error("expected TableCellNode fixture");
          }
          nextCells.push({
            cellKey: cell.getKey(),
            textKey: setCellText(cell, String.fromCharCode(65 + labelIndex++)),
          });
        }
      }
      cells = Object.freeze(nextCells);
      $getRoot().clear().append(table);
    },
    { discrete: true },
  );
  return { editor, tableKey, cells };
}

function createMergedTableFixture(): TableFixture {
  const editor = createTestEditor(CanvasControlsTestExtension);
  let tableKey = "";
  let cells: readonly CellFixture[] = [];
  editor.update(
    () => {
      const table = $createTableNodeWithDimensions(2, 3, false);
      tableKey = table.getKey();
      const firstRow = table.getChildAtIndex(0);
      if (!$isTableRowNode(firstRow)) {
        throw new Error("expected first TableRowNode fixture");
      }
      const spanning = firstRow.getChildAtIndex(0);
      const covered = firstRow.getChildAtIndex(1);
      if (!$isTableCellNode(spanning) || !$isTableCellNode(covered)) {
        throw new Error("expected mergeable cells");
      }
      spanning.setColSpan(2);
      covered.remove();

      const nextCells: CellFixture[] = [];
      let labelIndex = 0;
      for (const row of table.getChildren()) {
        if (!$isTableRowNode(row)) {
          throw new Error("expected TableRowNode fixture");
        }
        for (const cell of row.getChildren()) {
          if (!$isTableCellNode(cell)) {
            throw new Error("expected TableCellNode fixture");
          }
          nextCells.push({
            cellKey: cell.getKey(),
            textKey: setCellText(cell, String.fromCharCode(65 + labelIndex++)),
          });
        }
      }
      cells = Object.freeze(nextCells);
      $getRoot().clear().append(table);
    },
    { discrete: true },
  );
  return { editor, tableKey, cells };
}

async function attachCanvasRuntime(
  editor: TestEditor,
  cleanups: Array<() => void>,
  width = DEFAULT_SURFACE_WIDTH,
): Promise<CanvasRuntimeFixture> {
  const recorder = createCanvasContextRecorder();
  const graphicsProvider = createDeterministicCanvasGraphicsProvider({
    measureText,
  });
  cleanups.push(() => graphicsProvider.dispose());
  cleanups.push(stubCanvas2d(recorder));
  const container = connectedContainer(width);
  const surface = attachTestSurface(editor, {
    mode: "canvas",
    container,
    options: {
      width,
      height: SURFACE_HEIGHT,
      padding: SURFACE_PADDING,
      textStyle: { heightMultiplier: LINE_HEIGHT / 16 },
      graphicsProvider,
    },
  });
  cleanups.push(() => surface.dispose());
  await surface.ready;
  const host = container.firstElementChild;
  const canvas = container.querySelector("canvas");
  const ime = container.querySelector("textarea");
  if (
    !(host instanceof HTMLElement) ||
    canvas === null ||
    !(ime instanceof HTMLTextAreaElement)
  ) {
    throw new Error("expected a mounted Canvas Surface runtime");
  }
  return { surface, host, canvas, ime, recorder, width };
}

function connectedContainer(width: number): HTMLDivElement {
  const container = document.createElement("div");
  Object.defineProperties(container, {
    clientWidth: { value: width },
    clientHeight: { value: SURFACE_HEIGHT },
  });
  document.body.appendChild(container);
  return container;
}

function stubCanvas2d(recorder: CanvasContextRecorder): () => void {
  const original = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function getContext(id: string) {
    return id === "2d"
      ? (recorder.context as unknown as CanvasRenderingContext2D)
      : null;
  } as typeof HTMLCanvasElement.prototype.getContext;
  return () => {
    HTMLCanvasElement.prototype.getContext = original;
  };
}

function tableLayout(editor: TestEditor, width: number): DocumentLayout {
  return layoutEditorStateForTest(editor, {
    width,
    padding: SURFACE_PADDING,
    lineHeight: LINE_HEIGHT,
    measureText,
  });
}

function focusCell(
  fixture: TableFixture,
  runtime: CanvasRuntimeFixture,
  cell: CellFixture,
): void {
  const layout = tableLayout(fixture.editor, runtime.width);
  click(runtime.canvas, pointAtOffset(gridCell(layout, cell.cellKey), 0), 1);
  expectCollapsedTextNode(fixture.editor, cell.textKey);
}

function gridCell(layout: DocumentLayout, cellKey: string): GridCellLayout {
  const cell = layout.blocks[0]?.grid?.cells.find(
    (candidate) => candidate.source.key === cellKey,
  );
  if (cell === undefined) {
    throw new Error(`expected Canvas grid cell ${cellKey}`);
  }
  return cell;
}

function pointAtOffset(
  cell: GridCellLayout,
  offset: number,
): Readonly<{ x: number; y: number }> {
  const block = cell.blocks[0];
  const paragraph = block?.paragraph;
  const origin = block?.paragraphOrigin;
  if (paragraph === undefined || origin === undefined) {
    throw new Error("expected cell-local paragraph geometry");
  }
  const caret = paragraph.caretRect(offset, "downstream");
  return Object.freeze({
    x: origin.x + caret.rect.x,
    y: origin.y + caret.rect.y + caret.rect.height / 2,
  });
}

function controlSegmentPoint(
  layout: DocumentLayout,
  axis: ControlAxis,
  index: number,
): Readonly<{ x: number; y: number }> {
  const { grid, origin, controls } = gridControlsLayout(layout);
  const offsets = axis === "column" ? grid.columnOffsets : grid.rowOffsets;
  const start = offsets[index];
  const end = offsets[index + 1];
  if (start === undefined || end === undefined) {
    throw new Error(`expected ${axis} control segment ${index}`);
  }
  return axis === "column"
    ? Object.freeze({
        x: origin.x + (start + end) / 2,
        y: origin.y - controls.railGap - controls.railSize / 2,
      })
    : Object.freeze({
        x: origin.x + grid.width + controls.railGap + controls.railSize / 2,
        y: origin.y + (start + end) / 2,
      });
}

function gridControlsLayout(layout: DocumentLayout) {
  const block = layout.blocks[0];
  const grid = block?.grid;
  const controls = grid?.controls;
  const first = grid?.cells[0];
  if (block === undefined || grid === undefined || controls === undefined) {
    throw new Error("expected a controls-enabled Canvas block-grid");
  }
  const origin = Object.freeze({
    x:
      first === undefined
        ? block.box.marginBox.x
        : first.rect.x - (grid.columnOffsets[first.source.column] ?? 0),
    y:
      first === undefined
        ? block.box.marginBox.y
        : first.rect.y - (grid.rowOffsets[first.source.row] ?? 0),
  });
  return { grid, controls, origin };
}

function click(
  target: HTMLElement,
  point: Readonly<{ x: number; y: number }>,
  pointerId: number,
): void {
  pointer(target, "pointerdown", point, pointerId);
  pointer(target, "pointerup", point, pointerId);
}

function pointer(
  target: EventTarget,
  type: "pointerdown" | "pointermove" | "pointerup" | "pointercancel",
  point: Readonly<{ x: number; y: number }>,
  pointerId: number,
): PointerEvent {
  const event = new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    button: 0,
    clientX: point.x,
    clientY: point.y,
    pointerId,
  });
  target.dispatchEvent(event);
  return event;
}

function compositionEvent(
  type: "compositionstart" | "compositionupdate" | "compositionend",
  data: string,
): CompositionEvent {
  const event = new CompositionEvent(type);
  Object.defineProperty(event, "data", { value: data });
  return event;
}

function controlsRoot(runtime: CanvasRuntimeFixture): HTMLElement {
  const root = runtime.host.querySelector<HTMLElement>(
    "[data-soeditor-block-grid-controls]",
  );
  if (root === null) {
    throw new Error("expected a native DOM block-grid controls overlay");
  }
  return root;
}

function controlRail(
  runtime: CanvasRuntimeFixture,
  axis: ControlAxis,
): HTMLElement {
  const rail = controlsRoot(runtime).querySelector<HTMLElement>(
    `[data-control-rail="${axis}"]`,
  );
  if (rail === null) {
    throw new Error(`expected a native ${axis} controls rail`);
  }
  return rail;
}

function controlSegments(
  runtime: CanvasRuntimeFixture,
  axis: ControlAxis,
): readonly HTMLButtonElement[] {
  return Array.from(
    controlsRoot(runtime).querySelectorAll<HTMLButtonElement>(
      `[data-control-axis="${axis}"]`,
    ),
  );
}

function controlSegment(
  runtime: CanvasRuntimeFixture,
  axis: ControlAxis,
  index: number,
): HTMLButtonElement {
  const segment = controlsRoot(runtime).querySelector<HTMLButtonElement>(
    `[data-control-axis="${axis}"][data-control-index="${index}"]`,
  );
  if (segment === null) {
    throw new Error(`expected native ${axis} control segment ${index}`);
  }
  return segment;
}

function appendControl(
  runtime: CanvasRuntimeFixture,
  axis: ControlAxis,
): HTMLButtonElement {
  const button = controlsRoot(runtime).querySelector<HTMLButtonElement>(
    `[data-add-axis="${axis}"]`,
  );
  if (button === null) {
    throw new Error(`expected native ${axis} append control`);
  }
  return button;
}

function styleMetric(element: HTMLElement, property: "left" | "width"): number {
  const value = Number.parseFloat(element.style[property]);
  if (!Number.isFinite(value)) {
    throw new Error(`expected numeric ${property} style`);
  }
  return value;
}

function key(
  target: HTMLElement,
  value: string,
  options: { readonly altKey?: boolean } = {},
): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    bubbles: true,
    cancelable: true,
    key: value,
    altKey: options.altKey ?? false,
  });
  target.dispatchEvent(event);
  return event;
}

function setCellText(cell: TableCellNode, text: string): string {
  const textNode = cell.getFirstDescendant();
  if (!$isTextNode(textNode)) {
    throw new Error("expected an initial cell TextNode");
  }
  textNode.setTextContent(text);
  return textNode.getKey();
}

function readTableShape(fixture: TableFixture): {
  readonly rows: number;
  readonly columns: number;
} {
  return fixture.editor.getEditorState().read(() => {
    const table = $getNodeByKey(fixture.tableKey);
    if (!$isTableNode(table)) {
      throw new Error("expected TableNode");
    }
    return {
      rows: table.getChildrenSize(),
      columns: table.getColumnCount(),
    };
  });
}

function readPhysicalCellTexts(
  fixture: TableFixture,
): readonly (readonly string[])[] {
  return fixture.editor.getEditorState().read(() => {
    const table = $getNodeByKey(fixture.tableKey);
    if (!$isTableNode(table)) {
      throw new Error("expected TableNode");
    }
    return table.getChildren().map((row) => {
      if (!$isTableRowNode(row)) {
        throw new Error("expected TableRowNode");
      }
      return row.getChildren().map((cell) => {
        if (!$isTableCellNode(cell)) {
          throw new Error("expected TableCellNode");
        }
        return cell.getTextContent();
      });
    });
  });
}

function expectCollapsedTextPoint(
  editor: TestEditor,
  textKey: string,
  offset: number,
): void {
  editor.getEditorState().read(() => {
    const selection = $getSelection();
    expect($isRangeSelection(selection)).toBe(true);
    if (!$isRangeSelection(selection)) {
      throw new Error("expected a collapsed RangeSelection");
    }
    expect(selection.isCollapsed()).toBe(true);
    expect(selection.focus).toMatchObject({
      key: textKey,
      offset,
      type: "text",
    });
  });
}

function expectCollapsedTextNode(editor: TestEditor, textKey: string): void {
  editor.getEditorState().read(() => {
    const selection = $getSelection();
    expect($isRangeSelection(selection)).toBe(true);
    if (!$isRangeSelection(selection)) {
      throw new Error("expected a collapsed RangeSelection");
    }
    expect(selection.isCollapsed()).toBe(true);
    expect(selection.focus).toMatchObject({ key: textKey, type: "text" });
  });
}

function flushEditor(editor: TestEditor): void {
  editor.read(() => undefined);
}

async function nextAnimationFrame(): Promise<void> {
  await new Promise<void>((resolve) => {
    requestAnimationFrame(() => resolve());
  });
}
