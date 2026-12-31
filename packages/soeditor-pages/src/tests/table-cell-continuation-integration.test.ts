// @vitest-environment happy-dom

import {
  $createParagraphNode,
  $createTextNode,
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
  createCanvasFlowArtifactForTest,
  createCanvasContextRecorder,
  createDeterministicCanvasGraphicsProvider,
  createTestEditor,
  layoutEditorStateForTest,
  type CanvasContextRecorder,
  fragmentCanvasLinearFlow,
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
const PAGE_WIDTH = 208;
const PAGE_MARGIN = 24;
const COLUMN_WIDTH = 80;
const LINE_HEIGHT = 20;

const TABLE_CONFIG = Object.freeze({
  defaultColumnWidth: COLUMN_WIDTH,
  minimumRowHeight: LINE_HEIGHT,
  cellPadding: 0,
  minimumLineHeight: LINE_HEIGHT,
  repeatedHeaderRows: "repeat-leading",
} satisfies Partial<TableConfig>);

const TableCellContinuationIntegrationExtension = defineExtension({
  name: "@soeditor/pages/tests/TableCellContinuationIntegration",
  dependencies: [
    PagesExtension,
    configExtension(TableExtension, TABLE_CONFIG),
    TableCanvasPluginExtension,
    NestedTablePluginExtension,
    configExtension(TableControlsPluginExtension, {
      railSize: 4,
      railGap: 2,
      addButtonSize: 6,
      dragThreshold: 4,
    }),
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

describe("Pages + Table cell continuation integration", () => {
  const cleanups: Array<() => void> = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()!();
    }
    document.body.replaceChildren();
  });

  it("continues non-collinear middle-aligned peer cells with reversible later-page hits", async () => {
    const editor = createTestEditor(TableCellContinuationIntegrationExtension);
    cleanups.push(() => editor.dispose());
    let pageKey = "";
    let tableKey = "";
    let rightCellKey = "";
    let leftTextKeys: readonly string[] = [];
    let rightTextKeys: readonly string[] = [];
    editor.update(
      () => {
        const page = createPage(40);
        pageKey = page.getKey();
        const table = $createTableNodeWithDimensions(1, 2, false);
        tableKey = table.getKey();
        const row = table.getFirstChild();
        if (!$isTableRowNode(row)) throw new Error("expected row");
        const left = requireCell(row.getChildAtIndex(0));
        const right = requireCell(row.getChildAtIndex(1));
        rightCellKey = right.getKey();
        leftTextKeys = setCellParagraphs(left, ["L1", "L2", "L3", "L4"]);
        rightTextKeys = setCellParagraphs(right, ["R1", "R2", "R3"]);
        right.setVerticalAlign("middle");
        page.clear().append(table);
        $getRoot().clear().append(page);
      },
      { discrete: true },
    );

    const runtime = await attachPagedRuntime(editor, cleanups);
    expect(runtime.surface.getDiagnostics()).toEqual([]);
    expect(getPagesLayoutSummary(editor)?.pageCount).toBe(2);
    clickPage(runtime.container, pageKey, 1, {
      x: PAGE_MARGIN + COLUMN_WIDTH + 10,
      y: PAGE_MARGIN + 30,
    });
    expectSelectionTextKey(editor, rightTextKeys[1]!);
    clickPage(runtime.container, pageKey, 2, {
      x: PAGE_MARGIN + 10,
      y: PAGE_MARGIN + 30,
    });
    expectSelectionTextKey(editor, leftTextKeys[3]!);
    clickPage(runtime.container, pageKey, 2, {
      x: PAGE_MARGIN + COLUMN_WIDTH + 10,
      y: PAGE_MARGIN + 20,
    });
    expectSelectionTextKey(editor, rightTextKeys[2]!);
    expectNearestCell(editor, rightCellKey, tableKey);
  });

  it("reserves repeated-header capacity before recursively continuing a nested table", async () => {
    const editor = createTestEditor(TableCellContinuationIntegrationExtension);
    cleanups.push(() => editor.dispose());
    let pageKey = "";
    let innerTableKey = "";
    let tailCellKey = "";
    let tailTextKey = "";
    editor.update(
      () => {
        const page = createPage(100);
        pageKey = page.getKey();
        const outer = $createTableNodeWithDimensions(2, 1, true);
        const headerRow = outer.getChildAtIndex(0);
        const bodyRow = outer.getChildAtIndex(1);
        if (!$isTableRowNode(headerRow) || !$isTableRowNode(bodyRow))
          throw new Error("expected outer rows");
        setCellParagraphs(requireCell(headerRow.getFirstChild()), ["header"]);
        const body = requireCell(bodyRow.getFirstChild());
        setCellParagraphs(body, ["intro"]);
        const inner = $createTableNodeWithDimensions(3, 1, false);
        innerTableKey = inner.getKey();
        for (const [index, row] of inner.getChildren().entries()) {
          if (!$isTableRowNode(row)) throw new Error("expected inner row");
          row.setHeight(30);
          const cell = requireCell(row.getFirstChild());
          const keys = setCellParagraphs(cell, [`inner-${index + 1}`]);
          if (index === 2) {
            tailCellKey = cell.getKey();
            tailTextKey = keys[0]!;
          }
        }
        body.append(inner);
        page.clear().append(outer);
        $getRoot().clear().append(page);
      },
      { discrete: true },
    );

    const runtime = await attachPagedRuntime(editor, cleanups);
    expect(runtime.surface.getDiagnostics()).toEqual([]);
    expect(getPagesLayoutSummary(editor)?.pageCount).toBe(2);
    clickPage(runtime.container, pageKey, 2, {
      x: PAGE_MARGIN + 10,
      y: PAGE_MARGIN + 30,
    });
    expectSelectionTextKey(editor, tailTextKey);
    expectNearestCell(editor, tailCellKey, innerTableKey);
  });

  it("maps a multi-paragraph cell continuation to its later TextNode", async () => {
    const editor = createTestEditor(TableCellContinuationIntegrationExtension);
    cleanups.push(() => editor.dispose());
    let pageKey = "";
    let tableKey = "";
    let cellKey = "";
    let textKeys: readonly string[] = [];

    editor.update(
      () => {
        const page = createPage(40);
        pageKey = page.getKey();
        const table = $createTableNodeWithDimensions(1, 1, false);
        tableKey = table.getKey();
        const row = table.getFirstChild();
        if (!$isTableRowNode(row)) {
          throw new Error("expected one continuation fixture row");
        }
        const cell = requireCell(row.getFirstChild());
        cellKey = cell.getKey();
        textKeys = setCellParagraphs(cell, ["first", "second", "third"]);
        page.clear().append(table);
        $getRoot().clear().append(page);
      },
      { discrete: true },
    );

    const runtime = await attachPagedRuntime(editor, cleanups);
    expect(runtime.surface.getDiagnostics()).toEqual([]);
    expect(getPagesLayoutSummary(editor)?.pageCount).toBe(2);
    expect(pageTargetIds(runtime.container)).toEqual([
      `page:${pageKey}:1`,
      `page:${pageKey}:2`,
    ]);

    clickPage(runtime.container, pageKey, 1, {
      x: PAGE_MARGIN + 10,
      y: PAGE_MARGIN + 30,
    });
    expectSelectionTextKey(editor, textKeys[1]!);
    expectNearestCell(editor, cellKey, tableKey);

    clickPage(runtime.container, pageKey, 2, {
      x: PAGE_MARGIN + 10,
      y: PAGE_MARGIN + 10,
    });
    expectSelectionTextKey(editor, textKeys[2]!);
    expectNearestCell(editor, cellKey, tableKey);
    await nextAnimationFrame();
    expect(controlIndices(runtime.host, "row")).toEqual([0]);
    expect(controlCellKeys(runtime.host, "row")).toEqual([cellKey]);
  });

  it("places a complete repeated header before the remaining body-cell slice", async () => {
    const editor = createTestEditor(TableCellContinuationIntegrationExtension);
    cleanups.push(() => editor.dispose());
    let pageKey = "";
    let tableKey = "";
    let headerCellKey = "";
    let headerTextKey = "";
    let bodyCellKey = "";
    let bodyTextKeys: readonly string[] = [];

    editor.update(
      () => {
        const table = $createTableNodeWithDimensions(2, 1, true);
        tableKey = table.getKey();
        const headerRow = table.getChildAtIndex(0);
        const bodyRow = table.getChildAtIndex(1);
        if (!$isTableRowNode(headerRow) || !$isTableRowNode(bodyRow)) {
          throw new Error("expected header and body continuation rows");
        }
        const headerCell = requireCell(headerRow.getFirstChild());
        const bodyCell = requireCell(bodyRow.getFirstChild());
        headerCellKey = headerCell.getKey();
        bodyCellKey = bodyCell.getKey();
        headerTextKey = setCellParagraphs(headerCell, ["header"])[0]!;
        bodyTextKeys = setCellParagraphs(bodyCell, [
          "body-one",
          "body-two",
          "body-three",
        ]);
        $getRoot().clear().append(table);
      },
      { discrete: true },
    );

    const layout = layoutEditorStateForTest(editor, {
      width: COLUMN_WIDTH,
      padding: 0,
      lineHeight: LINE_HEIGHT,
      blockGap: 0,
      measureText: (text) => text.length * 8,
    });
    const fragmentation = fragmentCanvasLinearFlow({
      flow: createCanvasFlowArtifactForTest({
        id: "pages-repeat-split-table",
        layout,
      }),
      fragmentainerAt(index) {
        return Object.freeze({
          id: `page-body-${index}`,
          rect: Object.freeze({
            x: 0,
            y: 0,
            width: COLUMN_WIDTH,
            height: 60,
          }),
          blockSize: 60,
          writingMode: "horizontal-tb" as const,
        });
      },
    });
    expect(fragmentation.fragments).toHaveLength(2);
    expect(
      fragmentation.fragments.map(
        (fragment) => fragment.layoutFragment?.height,
      ),
    ).toEqual([60, 40]);

    editor.update(
      () => {
        const table = $getNodeByKey(tableKey);
        if (!$isTableNode(table)) {
          throw new Error("expected repeat-split TableNode");
        }
        table.remove();
        const page = createPage(60);
        pageKey = page.getKey();
        page.clear().append(table);
        $getRoot().clear().append(page);
      },
      { discrete: true },
    );

    const runtime = await attachPagedRuntime(editor, cleanups);
    expect(runtime.surface.getDiagnostics()).toEqual([]);
    expect(getPagesLayoutSummary(editor)?.pageCount).toBe(2);

    clickPage(runtime.container, pageKey, 2, {
      x: PAGE_MARGIN + 10,
      y: PAGE_MARGIN + 10,
    });
    expectSelectionTextKey(editor, headerTextKey);
    expectNearestCell(editor, headerCellKey, tableKey);
    await nextAnimationFrame();
    expect(controlIndices(runtime.host, "row")).toEqual([0, 1]);
    expect(controlCellKeys(runtime.host, "row")).toEqual([
      headerCellKey,
      bodyCellKey,
    ]);
    expect(appendControl(runtime.host, "row").hidden).toBe(false);

    clickPage(runtime.container, pageKey, 2, {
      x: PAGE_MARGIN + 10,
      y: PAGE_MARGIN + LINE_HEIGHT + 10,
    });
    expectSelectionTextKey(editor, bodyTextKeys[2]!);
    expectNearestCell(editor, bodyCellKey, tableKey);
    await nextAnimationFrame();
    expect(controlIndices(runtime.host, "row")).toEqual([0, 1]);
    expect(controlCellKeys(runtime.host, "row")).toEqual([
      headerCellKey,
      bodyCellKey,
    ]);
  });

  it("continues a rowSpan cell through the real second-page placement", async () => {
    const editor = createTestEditor(TableCellContinuationIntegrationExtension);
    cleanups.push(() => editor.dispose());
    let pageKey = "";
    let tableKey = "";
    let spanningCellKey = "";
    let spanningTextKeys: readonly string[] = [];

    editor.update(
      () => {
        const page = createPage(40);
        pageKey = page.getKey();
        const table = $createTableNodeWithDimensions(2, 2, false);
        tableKey = table.getKey();
        const firstRow = table.getChildAtIndex(0);
        const secondRow = table.getChildAtIndex(1);
        if (!$isTableRowNode(firstRow) || !$isTableRowNode(secondRow)) {
          throw new Error("expected rowSpan continuation rows");
        }
        const spanning = requireCell(firstRow.getChildAtIndex(0));
        const covered = requireCell(secondRow.getChildAtIndex(0));
        spanning.setRowSpan(2);
        covered.remove();
        spanningCellKey = spanning.getKey();
        spanningTextKeys = setCellParagraphs(spanning, [
          "span-one",
          "span-two",
          "span-three",
          "span-four",
        ]);
        setCellParagraphs(requireCell(firstRow.getChildAtIndex(1)), ["side-a"]);
        setCellParagraphs(requireCell(secondRow.getFirstChild()), ["side-b"]);
        page.clear().append(table);
        $getRoot().clear().append(page);
      },
      { discrete: true },
    );

    const runtime = await attachPagedRuntime(editor, cleanups);
    expect(runtime.surface.getDiagnostics()).toEqual([]);
    expect(getPagesLayoutSummary(editor)?.pageCount).toBe(2);

    clickPage(runtime.container, pageKey, 1, {
      x: PAGE_MARGIN + 10,
      y: PAGE_MARGIN + 30,
    });
    expectSelectionTextKey(editor, spanningTextKeys[1]!);
    expectNearestCell(editor, spanningCellKey, tableKey);

    clickPage(runtime.container, pageKey, 2, {
      x: PAGE_MARGIN + 10,
      y: PAGE_MARGIN + 10,
    });
    expectSelectionTextKey(editor, spanningTextKeys[2]!);
    expectNearestCell(editor, spanningCellKey, tableKey);
    await nextAnimationFrame();
    expect(controlIndices(runtime.host, "row")).toEqual([1]);

    editor.update(
      () => {
        const text = $getNodeByKey(spanningTextKeys[2]!);
        if (!$isTextNode(text)) {
          throw new Error("expected continued rowSpan TextNode");
        }
        text.setTextContent("SPAN-THREE");
      },
      { discrete: true },
    );
    runtime.surface.getCapabilities();
    await nextAnimationFrame();
    expectSelectionTextKey(editor, spanningTextKeys[2]!);
    expectNearestCell(editor, spanningCellKey, tableKey);
    expect(getPagesLayoutSummary(editor)?.pageCount).toBe(2);
  });
});

function createPage(contentHeight: number) {
  return $createPageSectionNode({
    format: {
      size: {
        width: PAGE_WIDTH,
        height: contentHeight + PAGE_MARGIN * 2,
      },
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

function setCellParagraphs(
  cell: TableCellNode,
  values: readonly string[],
): readonly string[] {
  if (values.length === 0) {
    throw new Error("continuation fixture requires at least one paragraph");
  }
  cell.clear();
  const keys: string[] = [];
  for (const value of values) {
    const text = $createTextNode(value);
    keys.push(text.getKey());
    cell.append($createParagraphNode().append(text));
  }
  return Object.freeze(keys);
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
      textStyle: { heightMultiplier: LINE_HEIGHT / 16 },
      blockGap: 0,
      graphicsProvider,
    },
  });
  if (surface.kind !== "canvas") {
    throw new Error("expected a Canvas Surface");
  }
  cleanups.push(() => surface.dispose());
  await surface.ready;
  const host = container.firstElementChild;
  if (!(host instanceof HTMLElement)) {
    throw new Error("expected a mounted Canvas Surface host");
  }
  return Object.freeze({ surface, host, container });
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

function pageTargetIds(container: HTMLElement): readonly string[] {
  return Array.from(container.querySelectorAll("canvas"))
    .map((canvas) => canvas.dataset.soeditorCanvasTarget)
    .filter((id): id is string => id !== undefined)
    .sort();
}

function clickPage(
  container: HTMLElement,
  pageKey: string,
  pageNumber: number,
  point: Readonly<{ readonly x: number; readonly y: number }>,
): void {
  const targetId = `page:${pageKey}:${pageNumber}`;
  const canvas = Array.from(container.querySelectorAll("canvas")).find(
    (candidate) => candidate.dataset.soeditorCanvasTarget === targetId,
  );
  if (canvas === undefined) {
    throw new Error(`expected mounted Canvas page target ${targetId}`);
  }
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
    throw new Error("expected a visible block-grid controls overlay");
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

async function nextAnimationFrame(): Promise<void> {
  await new Promise<void>((resolve) => {
    requestAnimationFrame(() => resolve());
  });
}
