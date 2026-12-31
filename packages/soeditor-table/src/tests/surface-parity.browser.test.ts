/**
 * DOM/Canvas parity matrix for Table presentation.
 *
 * Every case renders one EditorState on both Surfaces and compares cell
 * geometry (≤1px), first-line text placement and key pixel colors. Both
 * Surfaces compile the same structure/presentation/border plan; any drift
 * here means a Surface re-interpreted product state.
 */
import { getExtensionDependencyFromEditor, signal } from "@lexical/extension";
import robotoFontUrl from "@fontsource/roboto/files/roboto-latin-400-normal.woff?url";
import {
  $createTableNodeWithDimensions,
  $isTableCellNode,
  $isTableRowNode,
  TableCellHeaderStates,
  type TableCellNode,
  TableNode,
} from "@lexical/table";
import canvasKitWasmUrl from "canvaskit-wasm/bin/canvaskit.wasm?url";
import {
  $createParagraphNode,
  $createTextNode,
  $getNodeByKey,
  $getRoot,
  $isTextNode,
  configExtension,
  type LexicalEditor,
} from "lexical";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";

import {
  CanvasSurfaceExtension,
  RESOLVE_CANVAS_SOURCE_RECTS_COMMAND,
  type CanvasLinearFlowFragmentationArtifact,
} from "@soeditor/surface-canvas/extension";
import { attachDomSurface } from "@soeditor/surface-dom";
import {
  CANVAS_PARITY_FONT_FAMILY,
  attachTestSurface,
  createCanvasKitParityGraphicsProviderForTest,
  createTestEditor,
  getCanvasFlowLayoutForTest,
  layoutEditorStateWithGraphicsForTest,
} from "@soeditor/testing";

import { TableCanvasPluginExtension } from "../canvas/extension.js";
import type { TableConfig } from "../config/types.js";
import {
  $setTableBorder,
  $setTableCellBorder,
} from "../document/border-style.js";
import { $setTableRowProperties } from "../document/row-properties.js";
import { NestedTablePluginExtension } from "../document/nested-table-extension.js";
import { TableExtension } from "../extension.js";
import { DEFAULT_TABLE_VISUAL_THEME } from "../presentation/visual-theme.js";
import "../styles.css";
import {
  fragmentationPlan,
  fragmentationScene,
} from "./table-fragmentation-scene.js";

type Mode = "dom" | "canvas";
type Names = Record<string, string>;
interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}
interface Scenario {
  readonly name: string;
  readonly config?: Partial<TableConfig>;
  readonly width?: number;
  readonly build: (names: Names) => TableNode;
  /** Named pixels sampled on both Surfaces, from DOM cell rects. */
  readonly pixels?: Readonly<
    Record<
      string,
      (cells: Readonly<Record<string, Rect>>) => readonly [number, number]
    >
  >;
  /** Expected exact colors for some sampled pixels. */
  readonly colors?: Readonly<Record<string, string>>;
}

const LINE = 24;
const HEIGHT = 420;
const theme = DEFAULT_TABLE_VISUAL_THEME;
const textStyle = Object.freeze({
  fontFamilies: Object.freeze([CANVAS_PARITY_FONT_FAMILY]),
  fontSize: 16,
  fontWeight: 400,
  heightMultiplier: LINE / 16,
  halfLeading: true,
});
const BASE: TableConfig = {
  defaultColumnWidth: 120,
  minimumColumnWidth: 40,
  minimumRowHeight: 40,
  cellPadding: 8,
  minimumLineHeight: 20,
  visualTheme: theme,
  showHiddenRows: signal(true),
};

const row = (table: TableNode, index: number) => {
  const node = table.getChildAtIndex(index);
  if (!$isTableRowNode(node)) throw new Error("Expected row");
  return node;
};
const cell = (table: TableNode, r: number, c: number): TableCellNode => {
  const node = row(table, r).getChildAtIndex(c);
  if (!$isTableCellNode(node)) throw new Error("Expected cell");
  return node;
};
function setText(
  target: TableCellNode,
  names: Names,
  name: string,
  ...paragraphs: string[]
) {
  target.clear();
  paragraphs.forEach((text, index) => {
    const node = $createTextNode(text);
    names[`${name}.t${index}`] = node.getKey();
    target.append($createParagraphNode().append(node));
  });
  names[name] = target.getKey();
}
function grid(rows: number, columns: number, names: Names, widths?: number[]) {
  const table = $createTableNodeWithDimensions(rows, columns, false);
  if (widths !== undefined) table.setColWidths(widths);
  for (let r = 0; r < rows; r += 1)
    for (let c = 0; c < columns; c += 1)
      setText(cell(table, r, c), names, `c${r}${c}`, `r${r}c${c}`);
  return table;
}
const inside = (rect: Rect) => [rect.x + 3, rect.y + 3] as const;
const leftLine = (rect: Rect) => [rect.x, rect.y + rect.height / 2] as const;
const topLine = (rect: Rect) => [rect.x + rect.width / 2, rect.y] as const;

const SCENARIOS: readonly Scenario[] = [
  { name: "auto columns", build: (n) => grid(2, 3, n) },
  { name: "persisted widths", build: (n) => grid(2, 3, n, [90, 150, 210]) },
  {
    name: "row heights: wrap, persisted and paragraphs",
    build: (n) => {
      const table = grid(3, 2, n, [140, 200]);
      setText(
        cell(table, 0, 1),
        n,
        "c01",
        "The quick brown fox jumps over the lazy dog again",
      );
      row(table, 1).setHeight(90);
      setText(cell(table, 2, 0), n, "c20", "one", "two", "three");
      return table;
    },
  },
  {
    name: "minimum row height",
    config: { minimumRowHeight: 64 },
    build: (n) => grid(2, 2, n, [150, 150]),
  },
  {
    name: "padding 0",
    config: { cellPadding: 0, minimumRowHeight: 24 },
    build: (n) => grid(2, 2, n, [150, 150]),
  },
  {
    name: "padding 16",
    config: { cellPadding: 16 },
    build: (n) => grid(2, 2, n, [150, 150]),
  },
  {
    name: "header and striping",
    build: (n) => {
      const table = grid(4, 2, n, [150, 150]);
      table.setRowStriping(true);
      cell(table, 0, 0).setHeaderStyles(1);
      cell(table, 0, 1).setHeaderStyles(1);
      return table;
    },
    pixels: {
      header: (c) => inside(c.c00!),
      odd: (c) => inside(c.c20!),
      even: (c) => inside(c.c10!),
    },
    colors: {
      header: theme.headerSurface,
      odd: theme.surface,
      even: theme.stripedSurface,
    },
  },
  {
    name: "vertical alignment",
    build: (n) => {
      const table = grid(1, 3, n, [120, 120, 120]);
      row(table, 0).setHeight(120);
      cell(table, 0, 1).setVerticalAlign("middle");
      cell(table, 0, 2).setVerticalAlign("bottom");
      return table;
    },
  },
  {
    name: "column and row spans",
    build: (n) => {
      const table = grid(3, 3, n, [100, 100, 100]);
      cell(table, 0, 0).setColSpan(2);
      cell(table, 0, 1).remove();
      cell(table, 1, 2).setRowSpan(2);
      cell(table, 2, 2).remove();
      return table;
    },
  },
  {
    name: "nested table",
    build: (n) => {
      const table = grid(2, 2, n, [260, 140]);
      const inner = $createTableNodeWithDimensions(2, 2, false);
      for (let r = 0; r < 2; r += 1)
        for (let c = 0; c < 2; c += 1)
          setText(cell(inner, r, c), n, `i${r}${c}`, `in${r}${c}`);
      cell(table, 0, 0).append(inner);
      return table;
    },
  },
  {
    name: "custom border conflicts",
    build: (n) => {
      const table = grid(3, 3, n, [100, 100, 100]);
      $setTableBorder(table, { color: "#0000ff", width: 2 });
      $setTableCellBorder(cell(table, 1, 1), { color: "#ff0000", width: 3 });
      $setTableCellBorder(cell(table, 0, 2), { color: "#00aa00", width: 0 });
      return table;
    },
    pixels: {
      tableLine: (c) => leftLine(c.c10!),
      ownLeft: (c) => leftLine(c.c11!),
      sharedRight: (c) => leftLine(c.c12!),
      ownTop: (c) => topLine(c.c11!),
      zeroWidth: (c) => leftLine(c.c02!),
    },
    colors: {
      tableLine: "#0000ff",
      ownLeft: "#ff0000",
      sharedRight: "#ff0000",
      ownTop: "#ff0000",
    },
  },
  {
    name: "merged cell under a custom border",
    build: (n) => {
      const table = grid(2, 2, n, [120, 120]);
      $setTableCellBorder(cell(table, 0, 0), { color: "#ff0000", width: 1 });
      cell(table, 1, 0).setColSpan(2);
      cell(table, 1, 1).remove();
      return table;
    },
    pixels: {
      redSegment: (c) => [c.c00!.x + 30, c.c10!.y] as const,
      defaultSegment: (c) => [c.c01!.x + 30, c.c10!.y] as const,
    },
    colors: { redSegment: "#ff0000", defaultSegment: theme.border },
  },
  {
    name: "revealed hidden row",
    build: (n) => {
      const table = grid(3, 2, n, [150, 150]);
      $setTableRowProperties(row(table, 1), { name: "", visible: false });
      return table;
    },
    pixels: {
      hiddenLeft: (c) => leftLine(c.c10!),
      hiddenTop: (c) => topLine(c.c11!),
    },
    colors: { hiddenLeft: theme.hiddenRow, hiddenTop: theme.hiddenRow },
  },
  {
    name: "center alignment",
    build: (n) => {
      const table = grid(2, 2, n, [120, 120]);
      table.setFormat("center");
      return table;
    },
  },
  {
    name: "right alignment",
    build: (n) => {
      const table = grid(2, 2, n, [120, 120]);
      table.setFormat("right");
      return table;
    },
  },
];

let graphicsProvider: Awaited<
  ReturnType<typeof createCanvasKitParityGraphicsProviderForTest>
>;
let font: FontFace;
const cleanups: Array<() => void> = [];

beforeAll(async () => {
  const bytes = await (await fetch(robotoFontUrl)).arrayBuffer();
  font = new FontFace(CANVAS_PARITY_FONT_FAMILY, bytes, { weight: "400" });
  await font.load();
  document.fonts.add(font);
  graphicsProvider = await createCanvasKitParityGraphicsProviderForTest({
    fontBytes: bytes,
    canvasKitWasmUrl,
  });
  const style = document.createElement("style");
  style.textContent =
    "[data-table-parity] p{margin:0;padding:0;font:inherit;line-height:inherit}";
  document.head.append(style);
  cleanups.push(() => style.remove());
}, 60_000);

afterEach(() => {
  document.body.replaceChildren();
});

afterAll(() => {
  while (cleanups.length > 0) cleanups.pop()!();
  graphicsProvider?.dispose();
  if (font !== undefined) document.fonts.delete(font);
});

interface Mounted {
  readonly editor: LexicalEditor;
  readonly host: HTMLElement;
  readonly names: Names;
  readonly width: number;
  dispose(): void;
}

async function mount(mode: Mode, scenario: Scenario): Promise<Mounted> {
  const width = scenario.width ?? 480;
  const editor = createTestEditor(
    configExtension(TableExtension, { ...BASE, ...scenario.config }),
    TableCanvasPluginExtension,
    NestedTablePluginExtension,
  );
  const names: Names = {};
  editor.update(
    () => {
      $getRoot().clear().append(scenario.build(names));
      // Cells removed while merging are not part of the presented grid.
      for (const [name, key] of Object.entries(names))
        if ($getNodeByKey(key)?.isAttached() !== true) delete names[name];
    },
    { discrete: true },
  );
  const host = document.createElement("div");
  host.setAttribute("data-table-parity", "");
  host.style.cssText = `position:absolute;left:0;top:0;width:${width}px;height:${HEIGHT}px;margin:0;padding:0;background:#fff;font-family:"${CANVAS_PARITY_FONT_FAMILY}";font-size:16px;line-height:${LINE}px;--soeditor-flow-block-gap:0px;`;
  document.body.append(host);
  const surface =
    mode === "dom"
      ? attachDomSurface(editor, { mode, root: host })
      : attachTestSurface(editor, {
          mode,
          container: host,
          options: {
            graphicsProvider,
            width,
            height: HEIGHT,
            padding: 0,
            blockGap: 0,
            textStyle,
          },
        });
  await surface.ready;
  await settle();
  return {
    editor,
    host,
    names,
    width,
    dispose() {
      surface.dispose();
      editor.dispose();
      host.remove();
    },
  };
}

function settle(): Promise<void> {
  return new Promise((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  );
}

function relative(rect: Rect, host: HTMLElement): Rect {
  const origin = host.getBoundingClientRect();
  return {
    x: rect.x - origin.x,
    y: rect.y - origin.y,
    width: rect.width,
    height: rect.height,
  };
}

/**
 * DOM: reconciled cell boxes. Canvas: the grid cell rects of the kernel
 * layout computed with the Surface's own options (padding 0, so layout
 * coordinates are host coordinates); pixels and text rects below come from
 * the mounted Canvas Surface itself.
 */
function cellRects(mounted: Mounted, mode: Mode): Record<string, Rect> {
  const named = Object.entries(mounted.names).filter(
    ([name]) => !name.includes("."),
  );
  if (mode === "dom") {
    return Object.fromEntries(
      named.map(([name, key]) => [
        name,
        relative(
          mounted.editor.getElementByKey(key)!.getBoundingClientRect(),
          mounted.host,
        ),
      ]),
    );
  }
  const layout = layoutEditorStateWithGraphicsForTest(mounted.editor, {
    graphicsProvider,
    textStyle,
    width: mounted.width,
    padding: 0,
    blockGap: 0,
  });
  try {
    const byKey = new Map<string, Rect>();
    const visit = (block: (typeof layout.layout.blocks)[number]) => {
      for (const gridCell of block.grid?.cells ?? []) {
        byKey.set(gridCell.source.key, gridCell.rect);
        gridCell.blocks.forEach(visit);
      }
    };
    layout.layout.blocks.forEach(visit);
    return Object.fromEntries(
      named.map(([name, key]) => {
        const rect = byKey.get(key);
        if (rect === undefined)
          throw new Error(`Canvas cell ${name} has no grid rect`);
        return [
          name,
          { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
        ];
      }),
    );
  } finally {
    layout.dispose();
  }
}

function firstLines(mounted: Mounted, mode: Mode): Record<string, Rect> {
  const lines: Record<string, Rect> = {};
  for (const [name, key] of Object.entries(mounted.names)) {
    if (!name.endsWith(".t0")) continue;
    if (mode === "dom") {
      const range = document.createRange();
      range.selectNodeContents(mounted.editor.getElementByKey(key)!);
      const rect = [...range.getClientRects()].find(
        (candidate) => candidate.width > 0,
      );
      if (rect !== undefined) lines[name] = relative(rect, mounted.host);
      continue;
    }
    let rects: readonly Rect[] = [];
    mounted.editor.dispatchCommand(RESOLVE_CANVAS_SOURCE_RECTS_COMMAND, {
      nodeKey: key,
      resolve: (value) => {
        rects = value;
      },
    });
    const rect = rects.find((candidate) => candidate.width > 0);
    if (rect !== undefined) lines[name] = relative(rect, mounted.host);
  }
  return lines;
}

function centerLines(
  lines: Readonly<Record<string, Rect>>,
): Record<string, Rect> {
  return Object.fromEntries(
    Object.entries(lines).map(([name, rect]) => [
      name,
      { ...rect, y: rect.y + rect.height / 2, height: 0 },
    ]),
  );
}

async function hostPixels(host: HTMLElement): Promise<ImageData> {
  const base64 = (await page.screenshot({
    element: host,
    base64: true,
    save: false,
  } as never)) as unknown as string;
  const image = document.createElement("img");
  image.src = `data:image/png;base64,${base64}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.drawImage(image, 0, 0);
  return context.getImageData(0, 0, canvas.width, canvas.height);
}

function pixel(data: ImageData, x: number, y: number): string {
  const offset = (Math.floor(y) * data.width + Math.floor(x)) * 4;
  return `#${[0, 1, 2]
    .map((channel) =>
      data.data[offset + channel]!.toString(16).padStart(2, "0"),
    )
    .join("")}`;
}

function expectRectsClose(
  dom: Readonly<Record<string, Rect>>,
  canvas: Readonly<Record<string, Rect>>,
  fields: readonly (keyof Rect)[],
) {
  const drift: string[] = [];
  for (const [name, expected] of Object.entries(dom)) {
    const actual = canvas[name];
    if (actual === undefined) {
      drift.push(`${name}: missing on Canvas`);
      continue;
    }
    for (const field of fields)
      if (Math.abs(actual[field] - expected[field]) > 1)
        drift.push(
          `${name}.${field}: dom=${expected[field].toFixed(2)} canvas=${actual[field].toFixed(2)}`,
        );
  }
  expect(drift).toEqual([]);
}

describe("Table DOM/Canvas surface parity", () => {
  it.each(SCENARIOS.map((scenario) => [scenario.name, scenario] as const))(
    "%s",
    async (_name, scenario) => {
      const dom = await mount("dom", scenario);
      const domCells = cellRects(dom, "dom");
      const domLines = firstLines(dom, "dom");
      const domPixels =
        scenario.pixels === undefined ? null : await hostPixels(dom.host);
      dom.dispose();
      const canvas = await mount("canvas", scenario);
      try {
        const canvasCells = cellRects(canvas, "canvas");
        expectRectsClose(domCells, canvasCells, ["x", "y", "width", "height"]);
        // DOM client rects cover the inline content area and Canvas rects the
        // line box; both are centered on the same line, so compare centers.
        expectRectsClose(
          centerLines(domLines),
          centerLines(firstLines(canvas, "canvas")),
          ["x", "y"],
        );
        if (scenario.pixels !== undefined) {
          const canvasPixels = await hostPixels(canvas.host);
          const sampled = Object.fromEntries(
            Object.entries(scenario.pixels).map(([label, at]) => {
              const [x, y] = at(domCells);
              return [
                label,
                {
                  dom: pixel(domPixels!, x, y),
                  canvas: pixel(canvasPixels, x, y),
                },
              ];
            }),
          );
          for (const [
            label,
            { dom: domColor, canvas: canvasColor },
          ] of Object.entries(sampled)) {
            expect(canvasColor, label).toBe(domColor);
            const expected = scenario.colors?.[label];
            if (expected !== undefined) expect(domColor, label).toBe(expected);
          }
        }
      } finally {
        canvas.dispose();
      }
    },
  );
});

it("reuses clean cell paragraphs after native input in a 300-row paginated grid and matches a full layout", async () => {
  const width = 720;
  const rows = 300;
  const columns = 6;
  const editor = createTestEditor(
    configExtension(TableExtension, {
      ...BASE,
      repeatedHeaderRows: "repeat-leading",
    }),
    TableCanvasPluginExtension,
  );
  const host = document.createElement("div");
  host.style.cssText = `width:${width}px;height:${HEIGHT}px`;
  document.body.append(host);
  const accepted: CanvasLinearFlowFragmentationArtifact[] = [];
  const unregister = getExtensionDependencyFromEditor(
    editor,
    CanvasSurfaceExtension,
  ).output.registerDocumentComposer<
    TableNode,
    null,
    CanvasLinearFlowFragmentationArtifact
  >({
    id: "test/paginated-grid",
    ownerNode: TableNode,
    createDocumentSpec(_, context) {
      context.requestFlow({
        id: "table",
        storyId: "body",
        root: $getRoot(),
        inlineSize: width,
      });
      return null;
    },
    compose({ flows }, previous, context) {
      const artifact = context.fragmentLinearFlow({
        flow: flows[0]!,
        fragmentainerAt: (index) => ({
          id: String(index),
          rect: { x: 0, y: 0, width, height: HEIGHT },
          blockSize: HEIGHT,
          writingMode: "horizontal-tb",
        }),
        intrinsicChangedObjectKeys: context.intrinsicChangedObjectKeys,
        previousAcceptedArtifact: previous,
      });
      return {
        artifact,
        placement: fragmentationPlan(artifact),
        diagnostics: [],
      };
    },
    onAcceptedArtifact(artifact) {
      if (artifact !== null) accepted.push(artifact);
    },
  });
  const names: Names = {};
  editor.update(
    () => {
      const table = grid(rows, columns, names);
      for (let column = 0; column < columns; column++)
        cell(table, 0, column).setHeaderStyles(TableCellHeaderStates.ROW);
      $getRoot().clear().append(table);
      const text = $getNodeByKey(names["c1502.t0"]!);
      if (!$isTextNode(text)) throw new Error("Expected the edited cell text");
      text.selectEnd();
    },
    { discrete: true },
  );
  const surface = attachTestSurface(editor, {
    mode: "canvas",
    container: host,
    options: {
      graphicsProvider,
      width,
      height: HEIGHT,
      padding: 0,
      blockGap: 0,
      textStyle,
    },
  });
  const cells = (artifact: CanvasLinearFlowFragmentationArtifact) =>
    getCanvasFlowLayoutForTest(artifact.flow).blocks[0]!.intrinsic.grid!.cells;
  const geometry = (artifact: CanvasLinearFlowFragmentationArtifact) =>
    fragmentationScene(artifact).targets.map((target) =>
      target.placements[0]!.layout.blocks[0]!.grid!.cells.map(
        ({ source, rect, blocks }) => [
          source.key,
          rect,
          blocks.map((block) => [
            block.key,
            block.text,
            block.sourceRanges,
            block.lines.map(
              ({ x, y, width, height, startOffset, endOffset }) => [
                x,
                y,
                width,
                height,
                startOffset,
                endOffset,
              ],
            ),
          ]),
        ],
      ),
    );
  try {
    await surface.ready;
    surface.focus?.();
    await settle();
    const before = cells(accepted.at(-1)!);
    expect(before).toHaveLength(rows * columns);
    await userEvent.keyboard("x");
    await settle();
    const edited = accepted.at(-1)!;
    const after = cells(edited);
    expect(edited.fragments.length).toBeGreaterThan(10);
    expect(after[150 * columns + 2]!.intrinsicBlocks[0]!.text).toBe("r150c2x");
    expect(
      before[150 * columns + 2]!.intrinsicBlocks[0]!.paragraph?.disposed,
    ).toBe(true);
    expect(
      after.filter(
        (item, index) =>
          item.intrinsicBlocks === before[index]!.intrinsicBlocks,
      ),
    ).toHaveLength(rows * columns - 1);
    expect(after[0]!.intrinsicBlocks[0]!.paragraph?.disposed).toBe(false);
    const incremental = geometry(edited);
    expect(incremental.every((page) => page[0]![0] === names.c00)).toBe(true);
    surface.refresh();
    const full = accepted.at(-1)!;
    expect(full).not.toBe(edited);
    expect(cells(full)[0]!.intrinsicBlocks).not.toBe(after[0]!.intrinsicBlocks);
    expect(after[0]!.intrinsicBlocks[0]!.paragraph?.disposed).toBe(true);
    expect(cells(full)[0]!.intrinsicBlocks[0]!.paragraph?.disposed).toBe(false);
    expect(geometry(full)).toEqual(incremental);
    expect(surface.getDiagnostics()).toEqual([]);
  } finally {
    surface.dispose();
    unregister();
    editor.dispose();
    host.remove();
  }
}, 30_000);
