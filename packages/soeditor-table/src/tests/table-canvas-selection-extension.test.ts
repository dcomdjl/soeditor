// @vitest-environment happy-dom

import {
  $createTableNodeWithDimensions,
  $isTableCellNode,
  $isTableNode,
  $isTableRowNode,
  $isTableSelection,
} from "@lexical/table";
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  $isTextNode,
  type RangeSelection,
} from "lexical";
import { afterEach, describe, expect, it } from "vitest";

import {
  attachTestSurface,
  createCanvasContextRecorder,
  createDeterministicCanvasGraphicsProvider,
  createTestEditor,
  layoutEditorStateForTest,
  type DocumentLayout,
} from "@soeditor/testing";

import { configureTableFullTestExtension } from "./test-extensions.js";

const WIDTH = 320;
const HEIGHT = 320;
const measureText = (text: string): number => text.length * 8;

type TestEditor = ReturnType<typeof createTestEditor>;
type GridCellLayout = NonNullable<
  DocumentLayout["blocks"][number]["grid"]
>["cells"][number];

interface Fixture {
  readonly editor: TestEditor;
  readonly tableKey: string;
  readonly leadKey: string;
  readonly tailKey: string;
  /** Row-major cells of the 2x2 table. */
  readonly cells: ReadonlyArray<{ cellKey: string; textKey: string }>;
}

/**
 * Canvas Shift+click / Shift+Arrow follow the official Lexical TableObserver
 * semantics the DOM Surface gets natively (see the playground
 * table-selection-parity browser suite for the trusted-input comparison).
 */
describe("@soeditor/table Canvas selection extension", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()!();
    document.body.replaceChildren();
  });

  it("Shift+click across cells installs the official TableSelection", async () => {
    const fixture = createFixture();
    const runtime = await attach(fixture.editor, cleanups);
    const layout = layoutFor(fixture.editor);

    click(
      runtime.canvas,
      pointAtOffset(cell(layout, fixture.cells[0]!.cellKey), 0),
    );
    click(
      runtime.canvas,
      pointAtOffset(cell(layout, fixture.cells[3]!.cellKey), 1),
      true,
    );

    expectTableSelection(
      fixture.editor,
      fixture.cells[0]!.cellKey,
      fixture.cells[3]!.cellKey,
    );
  });

  it("Shift+click inside one cell extends a text range", async () => {
    const fixture = createFixture();
    const runtime = await attach(fixture.editor, cleanups);
    const target = cell(layoutFor(fixture.editor), fixture.cells[1]!.cellKey);

    click(runtime.canvas, pointAtOffset(target, 0));
    click(runtime.canvas, pointAtOffset(target, 2), true);

    readRange(fixture.editor, (selection) => {
      expect(selection.anchor).toMatchObject({
        key: fixture.cells[1]!.textKey,
        offset: 0,
      });
      expect(selection.focus).toMatchObject({
        key: fixture.cells[1]!.textKey,
        offset: 2,
      });
    });
  });

  it("Shift+click from a paragraph into a cell covers the whole table", async () => {
    const fixture = createFixture();
    const runtime = await attach(fixture.editor, cleanups);
    const layout = layoutFor(fixture.editor);

    click(runtime.canvas, pointInBlock(layout, fixture.leadKey, 2));
    click(
      runtime.canvas,
      pointAtOffset(cell(layout, fixture.cells[0]!.cellKey), 1),
      true,
    );

    readRange(fixture.editor, (selection) => {
      expect(selection.anchor).toMatchObject({
        key: fixture.leadKey,
        offset: 2,
      });
      expect(selection.focus).toMatchObject({
        key: fixture.cells[3]!.cellKey,
        offset: 1,
        type: "element",
      });
    });
  });

  it("Shift+Arrow at a cell edge promotes, moves the grid focus, and Arrow collapses", async () => {
    const fixture = createFixture();
    const runtime = await attach(fixture.editor, cleanups);
    const layout = layoutFor(fixture.editor);

    click(
      runtime.canvas,
      pointAtOffset(cell(layout, fixture.cells[0]!.cellKey), 2),
    );
    expect(key(runtime.host, "ArrowRight", true).defaultPrevented).toBe(true);
    expectTableSelection(
      fixture.editor,
      fixture.cells[0]!.cellKey,
      fixture.cells[1]!.cellKey,
    );

    expect(key(runtime.host, "ArrowDown", true).defaultPrevented).toBe(true);
    expectTableSelection(
      fixture.editor,
      fixture.cells[0]!.cellKey,
      fixture.cells[3]!.cellKey,
    );

    // The focus cannot leave the grid: the selection is kept.
    expect(key(runtime.host, "ArrowRight", true).defaultPrevented).toBe(true);
    expectTableSelection(
      fixture.editor,
      fixture.cells[0]!.cellKey,
      fixture.cells[3]!.cellKey,
    );

    expect(key(runtime.host, "ArrowLeft").defaultPrevented).toBe(true);
    readRange(fixture.editor, (selection) => {
      expect(selection.isCollapsed()).toBe(true);
      expect(selection.focus).toMatchObject({
        key: fixture.cells[3]!.textKey,
        offset: 2,
      });
    });
  });

  it("a click on a shared column line lands in the right cell", async () => {
    const fixture = createFixture();
    const runtime = await attach(fixture.editor, cleanups);
    const right = cell(layoutFor(fixture.editor), fixture.cells[1]!.cellKey);
    const line = pointAtOffset(right, 0);
    // Readonly: the column line is not a resize affordance, only a hit.
    fixture.editor.setEditable(false);

    click(runtime.canvas, { x: right.rect.x, y: line.y });

    readRange(fixture.editor, (selection) => {
      expect(selection.focus).toMatchObject({
        key: fixture.cells[1]!.textKey,
        offset: 0,
      });
    });
  });

  it("drags smoothly from lead text into the table, across to tail text, and back", async () => {
    const fixture = createFixture();
    const runtime = await attach(fixture.editor, cleanups);
    const layout = layoutFor(fixture.editor);
    const leadStart = pointInBlock(layout, fixture.leadKey, 2);
    const leadEnd = pointInBlock(layout, fixture.leadKey, 4);
    const cellPoint = pointAtOffset(cell(layout, fixture.cells[0]!.cellKey), 1);
    const tailPoint = pointInBlock(layout, fixture.tailKey, 2);

    pointer(runtime.canvas, "pointerdown", leadStart);
    pointer(runtime.canvas, "pointermove", cellPoint);
    readRange(fixture.editor, (selection) => {
      expect(selection.anchor).toMatchObject({
        key: fixture.leadKey,
        offset: 2,
        type: "text",
      });
      expect(selection.focus).toMatchObject({
        key: fixture.cells[3]!.cellKey,
        offset: 1,
        type: "element",
      });
    });

    pointer(runtime.canvas, "pointermove", tailPoint);
    readRange(fixture.editor, (selection) => {
      expect(selection.anchor).toMatchObject({
        key: fixture.leadKey,
        offset: 2,
        type: "text",
      });
      expect(selection.focus).toMatchObject({
        key: fixture.tailKey,
        offset: 2,
        type: "text",
      });
    });

    pointer(runtime.canvas, "pointermove", leadEnd);
    pointer(runtime.canvas, "pointerup", leadEnd);
    readRange(fixture.editor, (selection) => {
      expect(selection.anchor).toMatchObject({
        key: fixture.leadKey,
        offset: 2,
        type: "text",
      });
      expect(selection.focus).toMatchObject({
        key: fixture.leadKey,
        offset: 4,
        type: "text",
      });
    });
  });

  it("drags backward from tail text across the table to lead text", async () => {
    const fixture = createFixture();
    const runtime = await attach(fixture.editor, cleanups);
    const layout = layoutFor(fixture.editor);
    const tailPoint = pointInBlock(layout, fixture.tailKey, 2);
    const cellPoint = pointAtOffset(cell(layout, fixture.cells[3]!.cellKey), 1);
    const leadPoint = pointInBlock(layout, fixture.leadKey, 2);

    pointer(runtime.canvas, "pointerdown", tailPoint);
    pointer(runtime.canvas, "pointermove", cellPoint);
    readRange(fixture.editor, (selection) => {
      expect(selection.anchor).toMatchObject({
        key: fixture.tailKey,
        offset: 2,
        type: "text",
      });
      expect(selection.focus).toMatchObject({
        key: fixture.cells[0]!.cellKey,
        offset: 0,
        type: "element",
      });
    });

    pointer(runtime.canvas, "pointermove", leadPoint);
    pointer(runtime.canvas, "pointerup", leadPoint);
    readRange(fixture.editor, (selection) => {
      expect(selection.anchor).toMatchObject({
        key: fixture.tailKey,
        offset: 2,
        type: "text",
      });
      expect(selection.focus).toMatchObject({
        key: fixture.leadKey,
        offset: 2,
        type: "text",
      });
    });
  });

  it("drags from a cell out to surrounding text and covers the anchor table", async () => {
    const fixture = createFixture();
    const runtime = await attach(fixture.editor, cleanups);
    const layout = layoutFor(fixture.editor);
    const cellPoint = pointAtOffset(cell(layout, fixture.cells[2]!.cellKey), 1);
    const tailPoint = pointInBlock(layout, fixture.tailKey, 2);

    pointer(runtime.canvas, "pointerdown", cellPoint);
    pointer(runtime.canvas, "pointermove", tailPoint);
    pointer(runtime.canvas, "pointerup", tailPoint);

    readRange(fixture.editor, (selection) => {
      expect(selection.anchor).toMatchObject({
        key: fixture.cells[0]!.cellKey,
        offset: 0,
        type: "element",
      });
      expect(selection.focus).toMatchObject({
        key: fixture.tailKey,
        offset: 2,
        type: "text",
      });
    });
  });

  it("allows deleting a normalized range that covers a table", async () => {
    const fixture = createFixture();
    const runtime = await attach(fixture.editor, cleanups);
    const layout = layoutFor(fixture.editor);
    const leadPoint = pointInBlock(layout, fixture.leadKey, 2);
    const cellPoint = pointAtOffset(cell(layout, fixture.cells[0]!.cellKey), 1);

    pointer(runtime.canvas, "pointerdown", leadPoint);
    pointer(runtime.canvas, "pointermove", cellPoint);
    pointer(runtime.canvas, "pointerup", cellPoint);

    expect(key(runtime.host, "Backspace").defaultPrevented).toBe(true);
    fixture.editor.getEditorState().read(() => {
      expect($getRoot().getTextContent()).toBe("Le\n\n\n\nTail");
    });
  });

  it("allows deleting a dragged range across the table between paragraphs", async () => {
    const fixture = createFixture();
    const runtime = await attach(fixture.editor, cleanups);
    const layout = layoutFor(fixture.editor);
    const leadPoint = pointInBlock(layout, fixture.leadKey, 2);
    const cellPoint = pointAtOffset(cell(layout, fixture.cells[0]!.cellKey), 1);
    const tailPoint = pointInBlock(layout, fixture.tailKey, 2);

    pointer(runtime.canvas, "pointerdown", leadPoint);
    pointer(runtime.canvas, "pointermove", cellPoint);
    pointer(runtime.canvas, "pointermove", tailPoint);
    pointer(runtime.canvas, "pointerup", tailPoint);

    expect(key(runtime.host, "Backspace").defaultPrevented).toBe(true);
    fixture.editor.getEditorState().read(() => {
      const children = $getRoot().getChildren();
      expect(children.some((node) => $isTableNode(node))).toBe(false);
      expect($getRoot().getTextContent()).toBe("Leil");
    });
  });

  it("paints whole-table cell highlight when a dragged RangeSelection covers or crosses the table", async () => {
    const fixture = createFixture();
    const runtime = await attach(fixture.editor, cleanups);
    const layout = layoutFor(fixture.editor);
    const tableBlock = layout.blocks.find((block) => block.grid !== undefined)!;
    const gridSelectionColor =
      tableBlock.grid!.interactionStyle?.selectionBackgroundColor ??
      "rgba(37, 99, 235, 0.2)";
    const leadPoint = pointInBlock(layout, fixture.leadKey, 2);
    const tailPoint = pointInBlock(layout, fixture.tailKey, 2);

    pointer(runtime.canvas, "pointerdown", leadPoint);
    runtime.recorder.reset();
    pointer(runtime.canvas, "pointermove", tailPoint);
    pointer(runtime.canvas, "pointerup", tailPoint);
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => resolve()),
    );

    const cellHighlightRects = runtime.recorder.records.filter(
      (record) =>
        record.kind === "fillRect" && record.fillStyle === gridSelectionColor,
    );
    expect(cellHighlightRects).toHaveLength(4);
    expect(cellHighlightRects).toEqual(
      expect.arrayContaining(
        tableBlock.grid!.cells.map((gridCell) =>
          expect.objectContaining({
            x: expect.closeTo(gridCell.rect.x + 1, 5),
            y: expect.closeTo(gridCell.rect.y + 1, 5),
            width: expect.closeTo(gridCell.rect.width - 2, 5),
            height: expect.closeTo(gridCell.rect.height - 2, 5),
          }),
        ),
      ),
    );
    const textSelectionRectsInsideTable = runtime.recorder.records.filter(
      (record) =>
        record.kind === "fillRect" &&
        record.fillStyle === "rgba(37, 99, 235, 0.28)" &&
        record.y >= tableBlock.box.borderBox.y &&
        record.y < tableBlock.box.borderBox.y + tableBlock.box.borderBox.height,
    );
    expect(textSelectionRectsInsideTable).toHaveLength(0);
  });
});

function createFixture(): Fixture {
  const editor = createTestEditor(
    configureTableFullTestExtension({
      defaultColumnWidth: 100,
      minimumRowHeight: 40,
      cellPadding: 8,
      minimumLineHeight: 20,
    }),
  );
  let tableKey = "";
  let leadKey = "";
  let tailKey = "";
  const cells: Array<{ cellKey: string; textKey: string }> = [];
  editor.update(
    () => {
      const table = $createTableNodeWithDimensions(2, 2, false);
      table.setColWidths([100, 100]);
      tableKey = table.getKey();
      const texts = ["AB", "CD", "EF", "GH"];
      for (const row of table.getChildren()) {
        if (!$isTableRowNode(row)) throw new Error("expected a row");
        for (const tableCell of row.getChildren()) {
          if (!$isTableCellNode(tableCell)) throw new Error("expected a cell");
          const text = tableCell.getFirstDescendant();
          if (!$isTextNode(text)) throw new Error("expected cell text");
          text.setTextContent(texts[cells.length]!);
          cells.push({ cellKey: tableCell.getKey(), textKey: text.getKey() });
        }
      }
      const lead = $createTextNode("Lead");
      const tail = $createTextNode("Tail");
      leadKey = lead.getKey();
      tailKey = tail.getKey();
      $getRoot()
        .clear()
        .append(
          $createParagraphNode().append(lead),
          table,
          $createParagraphNode().append(tail),
        );
    },
    { discrete: true },
  );
  return { editor, tableKey, leadKey, tailKey, cells };
}

async function attach(editor: TestEditor, cleanups: Array<() => void>) {
  cleanups.push(() => editor.dispose());
  const graphicsProvider = createDeterministicCanvasGraphicsProvider({
    measureText,
  });
  cleanups.push(() => graphicsProvider.dispose());
  const recorder = createCanvasContextRecorder();
  const original = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function getContext(id: string) {
    return id === "2d"
      ? (recorder.context as unknown as CanvasRenderingContext2D)
      : null;
  } as typeof HTMLCanvasElement.prototype.getContext;
  cleanups.push(() => {
    HTMLCanvasElement.prototype.getContext = original;
  });
  const container = document.createElement("div");
  Object.defineProperty(container, "clientWidth", { value: WIDTH });
  Object.defineProperty(container, "clientHeight", { value: HEIGHT });
  document.body.appendChild(container);
  const surface = attachTestSurface(editor, {
    mode: "canvas",
    container,
    options: {
      width: WIDTH,
      height: HEIGHT,
      padding: 0,
      textStyle: { heightMultiplier: 24 / 16 },
      graphicsProvider,
    },
  });
  cleanups.push(() => surface.dispose());
  await surface.ready;
  const host = container.firstElementChild;
  const canvas = container.querySelector("canvas");
  if (!(host instanceof HTMLElement) || canvas === null) {
    throw new Error("expected a mounted Canvas Surface runtime");
  }
  return { host, canvas, recorder };
}

function layoutFor(editor: TestEditor): DocumentLayout {
  return layoutEditorStateForTest(editor, {
    width: WIDTH,
    padding: 0,
    lineHeight: 24,
    measureText,
  });
}

function cell(layout: DocumentLayout, cellKey: string): GridCellLayout {
  for (const block of layout.blocks) {
    const found = block.grid?.cells.find((item) => item.source.key === cellKey);
    if (found !== undefined) return found;
  }
  throw new Error(`expected Canvas grid cell ${cellKey}`);
}

function caretPoint(
  block: DocumentLayout["blocks"][number] | undefined,
  offset: number,
): { x: number; y: number } {
  const paragraph = block?.paragraph;
  const origin = block?.paragraphOrigin;
  if (paragraph === undefined || origin === undefined) {
    throw new Error("expected paragraph geometry");
  }
  const caret = paragraph.caretRect(offset, "downstream");
  return {
    x: origin.x + caret.rect.x,
    y: origin.y + caret.rect.y + caret.rect.height / 2,
  };
}

function pointAtOffset(target: GridCellLayout, offset: number) {
  return caretPoint(target.blocks[0], offset);
}

function pointInBlock(layout: DocumentLayout, textKey: string, offset: number) {
  return caretPoint(
    layout.blocks.find((block) => block.textNodeKeys.includes(textKey)),
    offset,
  );
}

function pointer(
  target: HTMLCanvasElement,
  type: "pointerdown" | "pointermove" | "pointerup",
  point: Readonly<{ x: number; y: number }>,
  shiftKey = false,
): void {
  target.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX: point.x,
      clientY: point.y,
      pointerId: 1,
      shiftKey,
    }),
  );
}

function click(
  target: HTMLCanvasElement,
  point: Readonly<{ x: number; y: number }>,
  shiftKey = false,
): void {
  pointer(target, "pointerdown", point, shiftKey);
  pointer(target, "pointerup", point, shiftKey);
}

function key(
  target: HTMLElement,
  value: string,
  shiftKey = false,
): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    bubbles: true,
    cancelable: true,
    key: value,
    shiftKey,
  });
  target.dispatchEvent(event);
  return event;
}

function expectTableSelection(
  editor: TestEditor,
  anchorCellKey: string,
  focusCellKey: string,
): void {
  editor.getEditorState().read(() => {
    const selection = $getSelection();
    expect($isTableSelection(selection)).toBe(true);
    if (!$isTableSelection(selection)) return;
    expect(selection.anchor.key).toBe(anchorCellKey);
    expect(selection.focus.key).toBe(focusCellKey);
  });
}

function readRange(
  editor: TestEditor,
  check: (selection: RangeSelection) => void,
): void {
  editor.getEditorState().read(() => {
    const selection = $getSelection();
    expect($isRangeSelection(selection)).toBe(true);
    if ($isRangeSelection(selection)) check(selection);
  });
}
