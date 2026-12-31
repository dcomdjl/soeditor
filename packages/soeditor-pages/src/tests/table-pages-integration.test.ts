// @vitest-environment happy-dom

import {
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  $isTextNode,
  configExtension,
  defineExtension,
  type LexicalEditor,
  type LexicalNode,
} from "lexical";
import { afterEach, describe, expect, it } from "vitest";

import {
  attachTestSurface,
  createCanvasContextRecorder,
  createDeterministicCanvasGraphicsProvider,
  createTestEditor,
  type CanvasContextRecorder,
} from "@soeditor/testing";
import { TableExtension, type TableConfig } from "@soeditor/table";
import {
  $createTableNodeWithDimensions,
  $isTableCellNode,
  $isTableNode,
  $isTableRowNode,
  type TableCellNode,
  type TableNode,
} from "@lexical/table";
import { TableCanvasPluginExtension } from "@soeditor/table/plugins/canvas";
import { TableControlsPluginExtension } from "@soeditor/table/plugins/controls";
import { NestedTablePluginExtension } from "@soeditor/table/plugins/nested";

import { PagesExtension } from "../extension.js";
import { getPagesLayoutSummary } from "../headless/layout-summary.js";
import { $createPageSectionNode } from "../document/page-section-node.js";

const SURFACE_WIDTH = 520;
const SURFACE_HEIGHT = 480;
const PAGE_WIDTH = 220;
const PAGE_HEIGHT = 138;
const PAGE_MARGIN = 24;
const BODY_HEIGHT = PAGE_HEIGHT - PAGE_MARGIN * 2;

const TABLE_CONFIG = Object.freeze({
  defaultColumnWidth: 80,
  minimumRowHeight: 40,
  cellPadding: 8,
  minimumLineHeight: 20,
  repeatedHeaderRows: "repeat-leading",
} satisfies Partial<TableConfig>);

const PagedTableIntegrationExtension = defineExtension({
  name: "@soeditor/pages/tests/PagedTableIntegration",
  dependencies: [
    PagesExtension,
    configExtension(TableExtension, TABLE_CONFIG),
    TableCanvasPluginExtension,
    TableControlsPluginExtension,
    NestedTablePluginExtension,
  ],
});

type TestEditor = ReturnType<typeof createTestEditor>;
type TestSurface = ReturnType<typeof attachTestSurface>;
type CanvasTestSurface = Extract<TestSurface, { readonly kind: "canvas" }>;

interface PagedRuntime {
  readonly surface: CanvasTestSurface;
  readonly host: HTMLElement;
  readonly container: HTMLDivElement;
}

describe("Pages + Table accepted-scene integration", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()!();
    }
    document.body.replaceChildren();
  });

  it("scrolls a fixed-width table through the accepted page placements without changing its document", async () => {
    const editor = createTestEditor(PagedTableIntegrationExtension);
    cleanups.push(() => editor.dispose());
    let pageKey = "";
    let lastTextKey = "";
    editor.update(
      () => {
        const page = createPage();
        pageKey = page.getKey();
        const table = $createTableNodeWithDimensions(3, 3, false);
        table.setColWidths([120, 120, 120]);
        for (const [rowIndex, row] of table.getChildren().entries()) {
          if (!$isTableRowNode(row)) throw new Error("expected row");
          for (const [columnIndex, child] of row.getChildren().entries()) {
            const key = setCellText(
              requireCell(child),
              `r${rowIndex}c${columnIndex}`,
            );
            if (rowIndex === 0 && columnIndex === 2) lastTextKey = key;
          }
        }
        page.clear().append(table);
        $getRoot().clear().append(page);
        table.getFirstDescendant()!.selectStart();
      },
      { discrete: true },
    );
    const before = editor.getEditorState().toJSON();
    const runtime = await attachPagedRuntime(editor, cleanups);
    const bars = [
      ...runtime.host.querySelectorAll<HTMLElement>(
        "[data-soeditor-grid-scroll]",
      ),
    ];
    expect(bars.length).toBeGreaterThan(1);
    bars[0]!.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "End",
        bubbles: true,
        cancelable: true,
      }),
    );
    await nextAnimationFrame();
    expect(editor.getEditorState().toJSON()).toEqual(before);
    for (const bar of runtime.host.querySelectorAll<HTMLElement>(
      "[data-soeditor-grid-scroll]",
    ))
      expect(Number(bar.getAttribute("aria-valuenow"))).toBe(188);
    const controls = runtime.host.querySelector<HTMLElement>(
      ".soeditor-block-grid-controls",
    )!;
    expect(controls.hidden).toBe(false);
    expect(controlIndices(runtime.host, "column")).toEqual([1, 2]);
    expect(controlIndices(runtime.host, "row")).toEqual([0, 1]);
    expect(appendControl(runtime.host, "column").hidden).toBe(false);
    clickCanvas(pageCanvas(runtime.container, pageKey, 1), {
      x: PAGE_MARGIN + 105,
      y: PAGE_MARGIN + 18,
    });
    expectSelectionTextKey(editor, lastTextKey);
  });

  it("owns repeated headers as explicit later-page placements with reversible hit and controls", async () => {
    const editor = createTestEditor(PagedTableIntegrationExtension);
    cleanups.push(() => editor.dispose());
    let pageKey = "";
    let tableKey = "";
    let headerCellKey = "";
    let headerTextKey = "";
    let secondPageBodyCellKey = "";

    editor.update(
      () => {
        const page = createPage();
        pageKey = page.getKey();
        const table = $createTableNodeWithDimensions(4, 2, true);
        tableKey = table.getKey();
        for (const [rowIndex, row] of table.getChildren().entries()) {
          if (!$isTableRowNode(row)) {
            throw new Error("expected repeated-header fixture row");
          }
          for (const [columnIndex, child] of row.getChildren().entries()) {
            const cell = requireCell(child);
            const textKey = setCellText(cell, `r${rowIndex}c${columnIndex}`);
            if (rowIndex === 0 && columnIndex === 0) {
              headerCellKey = cell.getKey();
              headerTextKey = textKey;
            }
            if (rowIndex === 2 && columnIndex === 0) {
              secondPageBodyCellKey = cell.getKey();
            }
          }
        }
        page.clear().append(table);
        $getRoot().clear().append(page);
      },
      { discrete: true },
    );

    const runtime = await attachPagedRuntime(editor, cleanups);
    expect(getPagesLayoutSummary(editor)?.pageCount).toBe(3);
    expect(pageTargetIds(runtime.container)).toEqual([
      `page:${pageKey}:1`,
      `page:${pageKey}:2`,
      `page:${pageKey}:3`,
    ]);

    clickCanvas(pageCanvas(runtime.container, pageKey, 1), {
      x: PAGE_MARGIN + 10,
      y: PAGE_MARGIN + 18,
    });
    expectNearestCell(editor, headerCellKey, tableKey);
    expectSelectionTextKey(editor, headerTextKey);
    await nextAnimationFrame();
    expect(controlIndices(runtime.host, "row")).toEqual([0, 1]);

    // The same source header is a distinct authoritative placement on page 2.
    clickCanvas(pageCanvas(runtime.container, pageKey, 2), {
      x: PAGE_MARGIN + 10,
      y: PAGE_MARGIN + 18,
    });
    expectNearestCell(editor, headerCellKey, tableKey);
    expectSelectionTextKey(editor, headerTextKey);
    await nextAnimationFrame();
    expect(controlIndices(runtime.host, "row")).toEqual([0, 2]);
    expect(appendControl(runtime.host, "row").hidden).toBe(true);

    // The canonical page-2 continuation begins below the repeated 40px header.
    clickCanvas(pageCanvas(runtime.container, pageKey, 2), {
      x: PAGE_MARGIN + 10,
      y: PAGE_MARGIN + 40 + 18,
    });
    expectNearestCell(editor, secondPageBodyCellKey, tableKey);
    await nextAnimationFrame();
    expect(controlIndices(runtime.host, "row")).toEqual([0, 2]);
    expect(appendControl(runtime.host, "row").hidden).toBe(true);
  });

  it("keeps rowSpan groups whole and derives controls from the active real page placement", async () => {
    const editor = createTestEditor(PagedTableIntegrationExtension);
    cleanups.push(() => editor.dispose());
    let pageKey = "";
    let tableKey = "";
    let firstPageCellKey = "";
    let secondPageCellKey = "";
    let secondPageTextKey = "";

    editor.update(
      () => {
        const page = createPage();
        pageKey = page.getKey();
        const table = $createTableNodeWithDimensions(4, 2, false);
        tableKey = table.getKey();
        const rows = table.getChildren();
        const firstRow = rows[0];
        const secondRow = rows[1];
        if (!$isTableRowNode(firstRow) || !$isTableRowNode(secondRow)) {
          throw new Error("expected rowSpan fixture rows");
        }
        const spanning = firstRow.getChildAtIndex(0);
        const covered = secondRow.getChildAtIndex(0);
        if (!$isTableCellNode(spanning) || !$isTableCellNode(covered)) {
          throw new Error("expected rowSpan fixture cells");
        }
        spanning.setRowSpan(2);
        covered.remove();

        for (const [rowIndex, row] of rows.entries()) {
          if (!$isTableRowNode(row)) {
            throw new Error("expected direct TableRowNode");
          }
          for (const cell of row.getChildren()) {
            if (!$isTableCellNode(cell)) {
              throw new Error("expected direct TableCellNode");
            }
            const logicalColumn =
              cell === spanning
                ? 0
                : row.getChildren().indexOf(cell) + (rowIndex === 1 ? 1 : 0);
            const textKey = setCellText(cell, `r${rowIndex}c${logicalColumn}`);
            if (rowIndex === 0 && logicalColumn === 1) {
              firstPageCellKey = cell.getKey();
            }
            if (rowIndex === 2 && logicalColumn === 1) {
              secondPageCellKey = cell.getKey();
              secondPageTextKey = textKey;
            }
          }
        }
        page.clear().append(table);
        $getRoot().clear().append(page);
      },
      { discrete: true },
    );

    const runtime = await attachPagedRuntime(editor, cleanups);
    expect(BODY_HEIGHT).toBe(90);
    expect(getPagesLayoutSummary(editor)?.pageCount).toBe(2);
    expect(pageTargetIds(runtime.container)).toEqual([
      `page:${pageKey}:1`,
      `page:${pageKey}:2`,
    ]);

    clickCanvas(pageCanvas(runtime.container, pageKey, 1), {
      x: PAGE_MARGIN + 80 + 10,
      y: PAGE_MARGIN + 18,
    });
    expectNearestCell(editor, firstPageCellKey, tableKey);
    await nextAnimationFrame();

    expect(controlIndices(runtime.host, "row")).toEqual([0, 1]);
    expect(appendControl(runtime.host, "column").hidden).toBe(false);
    expect(appendControl(runtime.host, "row").hidden).toBe(true);

    clickCanvas(pageCanvas(runtime.container, pageKey, 2), {
      x: PAGE_MARGIN + 80 + 10,
      y: PAGE_MARGIN + 18,
    });
    expectNearestCell(editor, secondPageCellKey, tableKey);
    await nextAnimationFrame();

    expect(controlIndices(runtime.host, "row")).toEqual([2, 3]);
    expect(appendControl(runtime.host, "row").hidden).toBe(false);
    expect(
      controlCellKeys(runtime.host, "row").every((key) => key.length > 0),
    ).toBe(true);

    editor.update(
      () => {
        const text = $getNodeByKey(secondPageTextKey);
        if (!$isTextNode(text)) {
          throw new Error("expected second-page TextNode");
        }
        text.setTextContent(text.getTextContent().toUpperCase());
      },
      { discrete: true },
    );
    runtime.surface.getCapabilities();
    await nextAnimationFrame();
    expectNearestCell(editor, secondPageCellKey, tableKey);
    expectSelectionTextKey(editor, secondPageTextKey);
    expect(controlIndices(runtime.host, "row")).toEqual([2, 3]);
    expect(appendControl(runtime.host, "row").hidden).toBe(false);

    // Dispatch through the native overlay owned by the accepted second-page
    // placement. The durable mutation still targets the one Lexical TableNode.
    appendControl(runtime.host, "row").click();
    flushEditor(editor);
    runtime.surface.getCapabilities();
    await nextAnimationFrame();

    expect(tableRowCount(editor, tableKey)).toBe(5);
    expect(getPagesLayoutSummary(editor)?.pageCount).toBe(3);
    const appendedCellKey = lastRowFirstCellKey(editor, tableKey);
    expectNearestCell(editor, appendedCellKey, tableKey);
    expect(pageTargetIds(runtime.container)).toContain(`page:${pageKey}:3`);
    // The product command deliberately focuses the new source row. Hit the
    // accepted page-3 placement independently to prove its reverse address is
    // also the appended cell, rather than stale page-2 geometry.
    clickCanvas(pageCanvas(runtime.container, pageKey, 3), {
      x: PAGE_MARGIN + 10,
      y: PAGE_MARGIN + 18,
    });
    expectNearestCell(editor, appendedCellKey, tableKey);
  });

  it("maps a nested table hit on a later physical page back to the inner source grid", async () => {
    const editor = createTestEditor(PagedTableIntegrationExtension);
    cleanups.push(() => editor.dispose());
    let pageKey = "";
    let innerTableKey = "";
    let innerCellKey = "";
    let innerTextKey = "";

    editor.update(
      () => {
        const page = createPage({ width: 248 });
        pageKey = page.getKey();
        const outer = $createTableNodeWithDimensions(2, 1, false);
        const firstRow = outer.getChildAtIndex(0);
        const secondRow = outer.getChildAtIndex(1);
        if (!$isTableRowNode(firstRow) || !$isTableRowNode(secondRow)) {
          throw new Error("expected nested fixture outer rows");
        }
        const firstCell = requireCell(firstRow.getFirstChild());
        const ownerCell = requireCell(secondRow.getFirstChild());
        setCellText(firstCell, "before");
        setCellText(ownerCell, "owner");

        const inner = $createTableNodeWithDimensions(1, 2, false);
        innerTableKey = inner.getKey();
        const innerRow = inner.getFirstChild();
        if (!$isTableRowNode(innerRow)) {
          throw new Error("expected nested fixture inner row");
        }
        const innerFirst = requireCell(innerRow.getChildAtIndex(0));
        const innerSecond = requireCell(innerRow.getChildAtIndex(1));
        innerCellKey = innerFirst.getKey();
        innerTextKey = setCellText(innerFirst, "I1");
        setCellText(innerSecond, "I2");
        ownerCell.append(inner);

        page.clear().append(outer);
        $getRoot().clear().append(page);
      },
      { discrete: true },
    );

    const runtime = await attachPagedRuntime(editor, cleanups);
    expect(getPagesLayoutSummary(editor)?.pageCount).toBe(2);
    expect(pageTargetIds(runtime.container)).toEqual([
      `page:${pageKey}:1`,
      `page:${pageKey}:2`,
    ]);

    // Measured nested-flow fragmentation starts page 2 at the inner-grid seam.
    // This point is inside the first inner-cell paragraph.
    clickCanvas(pageCanvas(runtime.container, pageKey, 2), {
      x: PAGE_MARGIN + 18,
      y: PAGE_MARGIN + 18,
    });
    expectNearestCell(editor, innerCellKey, innerTableKey);
    expectSelectionTextKey(editor, innerTextKey);
    await nextAnimationFrame();

    expect(controlIndices(runtime.host, "column")).toEqual([0, 1]);
    expect(controlIndices(runtime.host, "row")).toEqual([0]);
    expect(controlCellKeys(runtime.host, "column")).toContain(innerCellKey);
    expect(controlCellKeys(runtime.host, "row")).toEqual([innerCellKey]);
    expect(appendControl(runtime.host, "row").hidden).toBe(false);
    expectColumnRailOutsideFocusedGridPoint(
      runtime.host,
      pageCanvas(runtime.container, pageKey, 2),
      PAGE_MARGIN + 18,
    );

    editor.update(
      () => {
        const text = $getNodeByKey(innerTextKey);
        if (!$isTextNode(text)) {
          throw new Error("expected nested TextNode");
        }
        text.setTextContent("J1");
      },
      { discrete: true },
    );
    runtime.surface.getCapabilities();
    await nextAnimationFrame();

    expectNearestCell(editor, innerCellKey, innerTableKey);
    expect(controlCellKeys(runtime.host, "row")).toEqual([innerCellKey]);
    expect(pageTargetIds(runtime.container)).toContain(`page:${pageKey}:2`);
  });
});

function createPage(options: { readonly width?: number } = {}) {
  return $createPageSectionNode({
    format: {
      size: { width: options.width ?? PAGE_WIDTH, height: PAGE_HEIGHT },
      margins: {
        top: PAGE_MARGIN,
        right: PAGE_MARGIN,
        bottom: PAGE_MARGIN,
        left: PAGE_MARGIN,
      },
      headerDistance: 0,
      footerDistance: 0,
    },
  });
}

async function attachPagedRuntime(
  editor: TestEditor,
  cleanups: Array<() => void>,
): Promise<PagedRuntime> {
  const recorder = createCanvasContextRecorder();
  const graphicsProvider = createDeterministicCanvasGraphicsProvider({
    measureText: (text) => text.length * 8,
  });
  cleanups.push(() => graphicsProvider.dispose());
  cleanups.push(stubCanvas2d(recorder));
  const container = connectedContainer();
  const surface = attachTestSurface(editor, {
    mode: "canvas",
    container,
    options: {
      width: SURFACE_WIDTH,
      height: SURFACE_HEIGHT,
      padding: 0,
      textStyle: { heightMultiplier: 20 / 16 },
      blockGap: 7,
      graphicsProvider,
    },
  });
  if (surface.kind !== "canvas") {
    throw new Error("expected attachTestSurface to return a Canvas Surface");
  }
  cleanups.push(() => surface.dispose());
  await surface.ready;
  const host = container.firstElementChild;
  if (!(host instanceof HTMLElement)) {
    throw new Error("expected a mounted Canvas Surface host");
  }
  return { surface, host, container };
}

function connectedContainer(): HTMLDivElement {
  const container = document.createElement("div");
  Object.defineProperties(container, {
    clientWidth: { value: SURFACE_WIDTH },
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

function pageCanvas(
  container: HTMLElement,
  pageKey: string,
  pageNumber: number,
): HTMLCanvasElement {
  const targetId = `page:${pageKey}:${pageNumber}`;
  const canvas = Array.from(container.querySelectorAll("canvas")).find(
    (candidate) => candidate.dataset.soeditorCanvasTarget === targetId,
  );
  if (canvas === undefined) {
    throw new Error(`expected mounted Canvas page target ${targetId}`);
  }
  return canvas;
}

function pageTargetIds(container: HTMLElement): readonly string[] {
  return Array.from(container.querySelectorAll("canvas"))
    .map((canvas) => canvas.dataset.soeditorCanvasTarget)
    .filter((id): id is string => id !== undefined)
    .sort();
}

function clickCanvas(
  canvas: HTMLCanvasElement,
  point: Readonly<{ x: number; y: number }>,
): void {
  for (const type of ["pointerdown", "pointerup"] as const) {
    canvas.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        button: 0,
        clientX: point.x,
        clientY: point.y,
        pointerId: 1,
      }),
    );
  }
}

function controlsRoot(host: HTMLElement): HTMLElement {
  const root = host.querySelector<HTMLElement>(
    "[data-soeditor-block-grid-controls]",
  );
  if (root === null || root.hidden) {
    throw new Error("expected a visible accepted block-grid controls overlay");
  }
  return root;
}

function controlIndices(
  host: HTMLElement,
  axis: "column" | "row",
): readonly number[] {
  return Array.from(
    controlsRoot(host).querySelectorAll<HTMLElement>(
      `[data-control-axis="${axis}"]`,
    ),
  ).map((control) => Number(control.dataset.controlIndex));
}

function controlCellKeys(
  host: HTMLElement,
  axis: "column" | "row",
): readonly string[] {
  return Array.from(
    controlsRoot(host).querySelectorAll<HTMLElement>(
      `[data-control-axis="${axis}"]`,
    ),
  ).map((control) => control.dataset.cellKey ?? "");
}

function appendControl(
  host: HTMLElement,
  axis: "column" | "row",
): HTMLButtonElement {
  const button = controlsRoot(host).querySelector<HTMLButtonElement>(
    `[data-add-axis="${axis}"]`,
  );
  if (button === null) {
    throw new Error(`expected native ${axis} append control`);
  }
  return button;
}

function expectColumnRailOutsideFocusedGridPoint(
  host: HTMLElement,
  canvas: HTMLCanvasElement,
  focusedTargetY: number,
): void {
  const rail = controlsRoot(host).querySelector<HTMLElement>(
    '[data-control-rail="column"]',
  );
  if (rail === null) {
    throw new Error("expected native column controls rail");
  }
  const railBottom =
    Number.parseFloat(rail.style.top) + Number.parseFloat(rail.style.height);
  const focusedDocumentY = Number.parseFloat(canvas.style.top) + focusedTargetY;
  expect(railBottom).toBeLessThanOrEqual(focusedDocumentY);
}

function setCellText(cell: TableCellNode, text: string): string {
  const textNode = cell.getFirstDescendant();
  if (!$isTextNode(textNode)) {
    throw new Error("expected an initial cell TextNode");
  }
  textNode.setTextContent(text);
  return textNode.getKey();
}

function requireCell(node: LexicalNode | null): TableCellNode {
  if (!$isTableCellNode(node)) {
    throw new Error("expected TableCellNode");
  }
  return node;
}

function expectNearestCell(
  editor: LexicalEditor,
  cellKey: string,
  tableKey: string,
): void {
  editor.getEditorState().read(() => {
    const selection = $getSelection();
    expect($isRangeSelection(selection)).toBe(true);
    if (!$isRangeSelection(selection)) {
      throw new Error("expected a RangeSelection");
    }
    let current: LexicalNode | null = selection.focus.getNode();
    let cell: TableCellNode | null = null;
    let table: TableNode | null = null;
    while (current !== null) {
      if (cell === null && $isTableCellNode(current)) {
        cell = current;
      }
      if ($isTableNode(current)) {
        table = current;
        break;
      }
      current = current.getParent();
    }
    expect(cell?.getKey()).toBe(cellKey);
    expect(table?.getKey()).toBe(tableKey);
  });
}

function expectSelectionTextKey(editor: LexicalEditor, textKey: string): void {
  editor.getEditorState().read(() => {
    const selection = $getSelection();
    expect($isRangeSelection(selection)).toBe(true);
    if ($isRangeSelection(selection)) {
      expect(selection.focus.key).toBe(textKey);
    }
  });
}

function tableRowCount(editor: LexicalEditor, tableKey: string): number {
  return editor.getEditorState().read(() => {
    const table = $getNodeByKey(tableKey);
    if (!$isTableNode(table)) {
      throw new Error(`expected TableNode ${tableKey}`);
    }
    return table.getChildrenSize();
  });
}

function lastRowFirstCellKey(editor: LexicalEditor, tableKey: string): string {
  return editor.getEditorState().read(() => {
    const table = $getNodeByKey(tableKey);
    if (!$isTableNode(table)) {
      throw new Error(`expected TableNode ${tableKey}`);
    }
    const row = table.getLastChild();
    if (!$isTableRowNode(row)) {
      throw new Error("expected appended TableRowNode");
    }
    const cell = row.getFirstChild();
    if (!$isTableCellNode(cell)) {
      throw new Error("expected appended TableCellNode");
    }
    return cell.getKey();
  });
}

function flushEditor(editor: LexicalEditor): void {
  editor.read(() => undefined);
}

async function nextAnimationFrame(): Promise<void> {
  await new Promise<void>((resolve) => {
    requestAnimationFrame(() => resolve());
  });
}
