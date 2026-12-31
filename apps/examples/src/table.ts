import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  configExtension,
  type LexicalEditor,
} from "lexical";
import { $createHeadingNode } from "@lexical/rich-text";
import {
  $createTableNodeWithDimensions,
  $isTableCellNode,
  $isTableRowNode,
  INSERT_TABLE_COMMAND,
} from "@lexical/table";
import {
  isEditorComposing,
  type EditorSurface,
  type CreateEditorOptions,
} from "@soeditor/core";
import { TableExtension, DEFAULT_TABLE_VISUAL_THEME } from "@soeditor/table";
import { TableCanvasPluginExtension } from "@soeditor/table/plugins/canvas";
import { TableControlsPluginExtension } from "@soeditor/table/plugins/controls";
import { TableEditingPluginExtension } from "@soeditor/table/plugins/editing";
import { NestedTablePluginExtension } from "@soeditor/table/plugins/nested";
import {
  TableResizePluginExtension,
  SET_TABLE_COLUMN_WIDTHS_COMMAND,
  SET_TABLE_ROW_HEIGHT_COMMAND,
} from "@soeditor/table/plugins/resize";
import {
  createTableToolbarController,
  type TableToolbarAction,
} from "@soeditor/table/plugins/toolbar";
import {
  mountTableControlsDom,
  mountTableResizeDom,
} from "@soeditor/table/ui/dom";
import "@soeditor/table/styles.css";
import "@soeditor/table/plugins/controls/styles.css";
import "@soeditor/table/plugins/editing/styles.css";
import "@soeditor/table/plugins/resize/styles.css";
import "./table.css";
import { text } from "./language.js";
import { $createExampleSection } from "./page-document.js";

export const tableExtensions: NonNullable<CreateEditorOptions["extensions"]> = [
  configExtension(TableExtension, {
    repeatedHeaderRows: "repeat-leading",
    headerFontWeight: 700,
    cellPadding: 9,
    visualTheme: {
      ...DEFAULT_TABLE_VISUAL_THEME,
      headerSurface: "#dfeaff",
      stripedSurface: "#f6f9ff",
    },
  }),
  TableCanvasPluginExtension,
  TableEditingPluginExtension,
  TableControlsPluginExtension,
  TableResizePluginExtension,
  NestedTablePluginExtension,
];

export function $insertTableDocument() {
  const page = $createExampleSection(
    text("春日市集     /     参展手册", "SPRING MARKET     /     DIRECTORY"),
  );
  const booths = [
    ["蓝染方巾", "Indigo scarves", "织物", "Textiles"],
    ["手捏陶杯", "Clay cups", "陶艺", "Ceramics"],
    ["手工线装书", "Sewn journals", "纸品", "Paper"],
    ["木刻明信片", "Woodcut cards", "版画", "Prints"],
    ["玻璃花器", "Glass vases", "玻璃", "Glass"],
    ["植物拓印", "Leaf prints", "版画", "Prints"],
    ["帆布托特包", "Canvas bags", "织物", "Textiles"],
    ["山茶香皂", "Tea soap", "香氛", "Scents"],
    ["黄铜书签", "Brass marks", "金工", "Metal"],
    ["水彩地图", "Painted maps", "纸品", "Paper"],
    ["榉木餐具", "Beech spoons", "木作", "Wood"],
    ["亚麻桌布", "Linen cloths", "织物", "Textiles"],
    ["拼布杯垫", "Quilt coasters", "织物", "Textiles"],
    ["手绘瓷碟", "Porcelain", "陶艺", "Ceramics"],
    ["压花书签", "Floral marks", "纸品", "Paper"],
    ["丝网海报", "Screen prints", "版画", "Prints"],
    ["彩色风铃", "Wind chimes", "玻璃", "Glass"],
    ["油印小报", "Market zines", "纸品", "Paper"],
    ["羊毛毡挂件", "Felt charms", "织物", "Textiles"],
    ["柑橘蜡烛", "Citrus candles", "香氛", "Scents"],
    ["银丝手环", "Silver cuffs", "金工", "Metal"],
    ["纸雕夜灯", "Paper lamps", "纸品", "Paper"],
    ["樱桃木托盘", "Cherry trays", "木作", "Wood"],
    ["棉线壁挂", "Wall hangings", "织物", "Textiles"],
  ] as const;
  const items = [
    [
      text("展位", "Booth"),
      text("作品", "Item"),
      text("类别", "Category"),
      text("布展状态", "Setup"),
    ],
    ...booths.map(([zh, en, group, category], index) => [
      `${index < 12 ? "A" : "B"}–${String((index % 12) + 1).padStart(2, "0")}`,
      text(zh, en),
      text(group, category),
      index % 4 === 1
        ? text("待确认", "Pending")
        : index % 4 === 3
          ? text("准备中", "In progress")
          : text("已就绪", "Ready"),
    ]),
  ];
  const table = $createTableNodeWithDimensions(items.length, 4, {
    rows: true,
    columns: false,
  });
  table.setRowStriping(true);
  table.getChildren().forEach((row, i) => {
    if (!$isTableRowNode(row)) throw new Error("Expected a row");
    row.getChildren().forEach((cell, j) => {
      if (!$isTableCellNode(cell)) throw new Error("Expected a cell");
      const value = items[i]![j]!;
      if (i > 0 && j === 3)
        cell.setBackgroundColor(
          ["#dcf4eb", "#fff0cd", "#dcf4eb", "#e4edff"][(i - 1) % 4]!,
        );
      const line = $createParagraphNode().append($createTextNode(value));
      cell.clear().append(line);
    });
  });
  page.append(
    $createHeadingNode("h1").append(
      $createTextNode(text("春日市集展位表", "Spring market booths")),
    ),
    $createParagraphNode().append(
      $createTextNode(
        text(
          "河畔广场     /     手作区与设计区",
          "Riverside Square     /     Craft and design",
        ),
      ),
    ),
    table,
    $createParagraphNode().append(
      $createTextNode(
        text(
          "备注：确认布展后，请更新最后一列。",
          "Notes: Update the last column after setup.",
        ),
      ),
    ),
  );
  $getRoot().append(page);
  const row = table.getChildAtIndex(1);
  if ($isTableRowNode(row)) row.getFirstChildOrThrow().selectStart();
}

export function mountTableTools(
  editor: LexicalEditor,
  current: () => EditorSurface | undefined,
  signal: AbortSignal,
) {
  const aside = document.querySelector<HTMLElement>("#page-outline")!;
  const title = document.querySelector<HTMLElement>("#outline-title")!;
  const toggle = document.querySelector<HTMLButtonElement>("#outline-toggle")!;
  const tools = document.createElement("div");
  tools.id = "table-tools";
  aside.append(tools);
  document.querySelector("main")!.classList.add("tables");
  const summary = document.createElement("div");
  summary.id = "table-summary";
  const controls = document.createElement("div");
  controls.className = "table-actions";
  const palette = document.createElement("div");
  palette.className = "cell-colors";
  const label = document.createElement("div");
  label.className = "cell-color-label";
  const feedback = document.createElement("div");
  feedback.setAttribute("role", "status");
  // Clip fixed-position table rails and resize handles to the editor viewport.
  const container = document.createElement("div");
  container.className = "table-overlays";
  document.querySelector(".paper")!.append(container);
  const controller = createTableToolbarController(editor);
  const unmount = controller.mount();
  let releaseViews: (() => void) | undefined;
  const actions = new Map<TableToolbarAction, HTMLButtonElement>();
  function button(host: HTMLElement, id: string, run: () => boolean) {
    const b = document.createElement("button");
    b.type = "button";
    b.dataset.action = id;
    b.onclick = () => {
      if (isEditorComposing(editor)) return;
      const ok = run();
      feedback.textContent = ok
        ? ""
        : text("选区已变化，请重新选择。", "Select the cells again.");
      if (ok) current()?.focus();
    };
    host.append(b);
    return b;
  }
  tools.addEventListener("mousedown", (event) => event.preventDefault(), {
    signal,
  });
  const labels = [
    ["insert-row-before", "上方插行", "Row above"],
    ["insert-row-after", "下方插行", "Row below"],
    ["insert-column-before", "左侧插列", "Column left"],
    ["insert-column-after", "右侧插列", "Column right"],
    ["delete-row", "删除行", "Delete row"],
    ["delete-column", "删除列", "Delete column"],
    ["merge-cells", "合并单元格", "Merge"],
    ["unmerge-cell", "取消合并", "Unmerge"],
  ] as const;
  for (const [action] of labels) {
    actions.set(
      action,
      button(controls, action, () => {
        const snapshot = controller.getSnapshot();
        return !!snapshot && controller.execute(snapshot, action) === "applied";
      }),
    );
  }
  const colors = [
    [null, "清除底色", "No fill"],
    ["#dfeaff", "蓝色", "Blue"],
    ["#dcf4eb", "绿色", "Green"],
    ["#fff0cd", "黄色", "Yellow"],
    ["#ffe0e2", "粉色", "Pink"],
    ["#ede3ff", "紫色", "Purple"],
  ] as const;
  const swatches = colors.map(([backgroundColor], i) => {
    const b = button(palette, "fill-" + i, () => {
      const snapshot = controller.getSnapshot();
      return (
        !!snapshot &&
        controller.applyProperties(snapshot, {
          kind: "cells",
          patch: { backgroundColor },
        }) === "applied"
      );
    });
    if (backgroundColor) b.style.backgroundColor = backgroundColor;
    else b.textContent = "∅";
    return b;
  });
  const reset = button(controls, "reset-widths", () => {
    const state = controller.getSnapshot()?.state;
    return (
      !!state &&
      editor.dispatchCommand(SET_TABLE_COLUMN_WIDTHS_COMMAND, {
        tableKey: state.tableKey,
        widths: undefined,
      })
    );
  });
  const resetHeight = button(controls, "reset-height", () => {
    const state = controller.getSnapshot()?.state;
    return (
      !!state?.rowKey &&
      editor.dispatchCommand(SET_TABLE_ROW_HEIGHT_COMMAND, {
        tableKey: state.tableKey,
        rowKey: state.rowKey,
        height: undefined,
      })
    );
  });
  const insert = button(controls, "insert-table", () =>
    editor.dispatchCommand(INSERT_TABLE_COMMAND, {
      rows: "2",
      columns: "2",
      includeHeaders: false,
    }),
  );
  tools.append(summary, controls, label, palette, feedback);
  function update() {
    const snapshot = controller.getSnapshot();
    const state = snapshot?.state;
    summary.textContent = state
      ? text(
          `${state.rowCount} 行 × ${state.columnCount} 列 · 选中 ${state.selectedCellCount} 格`,
          `${state.rowCount} × ${state.columnCount} · ${state.selectedCellCount} selected`,
        )
      : text("请先选择单元格", "Select a cell");
    for (const [id, el] of actions)
      el.disabled = !snapshot?.actions[id].enabled;
    swatches.forEach((el, i) => {
      el.disabled = !snapshot?.canAuthor;
      el.setAttribute(
        "aria-pressed",
        String(
          !!snapshot?.target.cells.every(
            (c) => c.backgroundColor === colors[i]![0],
          ),
        ),
      );
    });
    reset.disabled = !state?.columnWidths;
    resetHeight.disabled = state?.rowHeight == null;
    insert.textContent = state
      ? text("嵌套 2 × 2 表格", "Nest 2 × 2 table")
      : text("插入 2 × 2 表格", "Insert 2 × 2 table");
    insert.title = state
      ? text("嵌套表格为实验性功能", "Nested tables are experimental")
      : insert.textContent;
    insert.disabled =
      !editor.read("latest", () => {
        const sel = $getSelection();
        return $isRangeSelection(sel) && sel.isCollapsed();
      }) || isEditorComposing(editor);
  }
  const unsubscribe = controller.subscribe(update);
  const releaseUpdate = editor.registerUpdateListener(update);
  signal.addEventListener(
    "abort",
    () => {
      releaseViews?.();
      releaseUpdate();
      unsubscribe();
      unmount();
      controller.dispose();
      container.remove();
      tools.remove();
    },
    { once: true },
  );
  return function render(surface: EditorSurface | undefined) {
    releaseViews?.();
    releaseViews = undefined;
    if (surface?.kind === "dom") {
      const offControls = mountTableControlsDom(editor, { container });
      try {
        const offResize = mountTableResizeDom(editor, { container });
        releaseViews = () => {
          try {
            offResize();
          } finally {
            offControls();
          }
        };
      } catch (cause) {
        offControls();
        throw cause;
      }
    }
    title.textContent = toggle.textContent = text("表格工具", "Table tools");
    for (const [id, zh, en] of labels)
      actions.get(id)!.textContent = text(zh, en);
    label.textContent = text("单元格底色", "Cell fill");
    reset.textContent = text("自动列宽", "Auto width");
    resetHeight.textContent = text("自动行高", "Auto height");
    swatches.forEach((el, i) => {
      el.title = text(colors[i]![1], colors[i]![2]);
      el.setAttribute("aria-label", el.title);
    });
    update();
  };
}
