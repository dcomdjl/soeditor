import type { LexicalEditor } from "lexical";
import { getExtensionDependencyFromEditor } from "@lexical/extension";
import type {
  TableAuthoringController,
  TableAuthoringResult,
} from "../../interaction/authoring/controller.js";
import type { TableDomMountOptions } from "../../interaction/dom/overlay-container.js";
import { resolveTableOverlayContainer } from "../../interaction/dom/overlay-container.js";
import {
  MAX_TABLE_BORDER_WIDTH,
  type TableBorderStyle,
} from "../../document/border-style.js";
import { TableExtension } from "../../extension.js";

const mounted = new WeakSet<TableAuthoringController>();

export interface TableAuthoringDomOptions extends TableDomMountOptions {
  /** Optional host-owned trigger, including a button in a contextual toolbar. */
  readonly trigger?: HTMLButtonElement;
  /** Host may restore focus once its transient anchor geometry is available. */
  readonly onReturnFocus?: () => void;
}

/** Optional, non-modal inspector. The host owns controller mounting and placement. */
export function mountTableAuthoringDom(
  editor: LexicalEditor,
  controller: TableAuthoringController,
  options: TableAuthoringDomOptions,
): () => void {
  const { container } = options;
  const root = editor.getRootElement();
  if (root !== null) resolveTableOverlayContainer(root, options);
  if (!container.isConnected)
    throw new Error("Table authoring requires a connected container");
  if (mounted.has(controller))
    throw new Error("Table authoring view is already mounted");
  const doc = container.ownerDocument;
  const view = doc.createElement("section");
  view.className = "soeditor-table-authoring";
  view.tabIndex = -1;
  view.setAttribute("aria-label", "表格设计");
  const trigger = options.trigger ?? doc.createElement("button");
  if (
    trigger.ownerDocument !== doc ||
    (options.trigger !== undefined && !trigger.isConnected)
  )
    throw new Error(
      "Table authoring trigger must be connected in the same document",
    );
  if (options.trigger === undefined) {
    trigger.type = "button";
    trigger.textContent = "表格属性与批量插入";
  }
  const panel = doc.createElement("div");
  panel.className = "soeditor-table-authoring-panel";
  const status = doc.createElement("p");
  status.setAttribute("role", "status");
  const error = doc.createElement("p");
  error.setAttribute("role", "alert");
  const fields = doc.createElement("div");
  const cancel = doc.createElement("button");
  cancel.type = "button";
  cancel.textContent = "关闭表格属性";
  panel.append(status, fields, error, cancel);
  if (options.trigger === undefined) view.append(trigger);
  view.append(panel);
  let activeId: number | null = null;
  let active = true;
  const returnFocus = () => {
    if (options.onReturnFocus !== undefined) options.onReturnFocus();
    else trigger.focus({ preventScroll: true });
  };

  function field<T extends HTMLInputElement | HTMLSelectElement>(
    name: string,
    input: T,
  ): T {
    const label = doc.createElement("label");
    const caption = doc.createElement("span");
    caption.textContent = name;
    input.setAttribute("aria-label", name);
    label.append(caption, input);
    fields.append(label);
    return input;
  }
  function select(
    name: string,
    choices: readonly (readonly [string, string])[],
  ) {
    const input = doc.createElement("select");
    for (const [value, label] of choices) {
      const option = doc.createElement("option");
      option.value = value;
      option.textContent = label;
      input.append(option);
    }
    return field(name, input);
  }
  function borderFields(
    name: string,
    current: TableBorderStyle | null,
    inherited: TableBorderStyle,
  ): () => TableBorderStyle | null | undefined {
    const shown = current ?? inherited;
    const color = field(`${name}边框颜色`, doc.createElement("input"));
    color.value = shown.color;
    const picker = field(`${name}边框选色`, doc.createElement("input"));
    picker.type = "color";
    picker.value = /^#[0-9a-f]{6}$/iu.test(shown.color)
      ? shown.color
      : "#ffffff";
    picker.addEventListener("input", () => {
      color.value = picker.value;
      clear.checked = false;
    });
    color.addEventListener("input", () => {
      if (/^#[0-9a-f]{6}$/iu.test(color.value)) picker.value = color.value;
      clear.checked = false;
    });
    const width = field(`${name}边框粗细（px）`, doc.createElement("input"));
    width.type = "number";
    width.min = "0";
    width.max = String(MAX_TABLE_BORDER_WIDTH);
    width.step = "0.5";
    width.value = String(shown.width);
    const clear = field(`清除${name}边框设置`, doc.createElement("input"));
    clear.type = "checkbox";
    return () =>
      clear.checked
        ? null
        : color.value.trim() !== shown.color ||
            width.value !== String(shown.width)
          ? {
              color: color.value.trim(),
              width: width.value.trim() === "" ? NaN : Number(width.value),
            }
          : undefined;
  }
  function button(
    label: string,
    action: () => TableAuthoringResult,
    rejectedMessage = "无法应用，请检查输入内容和当前选区。",
  ) {
    const element = doc.createElement("button");
    element.type = "button";
    element.textContent = label;
    element.addEventListener("click", () => {
      if (!active) return;
      const result = action();
      if (result === "applied") returnFocus();
      else
        error.textContent =
          result === "conflict"
            ? "表格属性已变化，请关闭后重新打开。"
            : result === "unavailable"
              ? "目标已失效，请重新选择表格。"
              : rejectedMessage;
    });
    fields.append(element);
  }
  function render() {
    if (!active) return;
    const snapshot = controller.getSnapshot();
    trigger.disabled = !snapshot.editable || snapshot.target === null;
    const session = snapshot.session;
    panel.hidden = session === null;
    trigger.setAttribute("aria-expanded", String(session !== null));
    if (session === null) {
      if (activeId !== null && panel.contains(doc.activeElement)) {
        if (trigger.disabled) view.focus({ preventScroll: true });
        else returnFocus();
      }
      activeId = null;
      return;
    }
    if (activeId !== session.id) {
      activeId = session.id;
      fields.replaceChildren();
      error.textContent = "";
      const { target, id } = session;
      status.textContent = `已固定 ${target.cells.length} 个单元格`;
      if (session.rows !== null) {
        const rows = session.rows.rows;
        const rowName =
          rows.length === 1
            ? field("行名称", doc.createElement("input"))
            : null;
        if (rowName !== null) rowName.value = rows[0]!.properties.name;
        const visible = select("行可见性", [
          ["", "保持不变"],
          ["true", "显示"],
          ["false", "隐藏"],
        ]);
        if (
          rows.every(
            (row) => row.properties.visible === rows[0]!.properties.visible,
          )
        )
          visible.value = String(rows[0]!.properties.visible);
        button(
          "保存行属性",
          () =>
            controller.setRowProperties(id, {
              ...(rowName === null ? {} : { name: rowName.value }),
              ...(visible.value === ""
                ? {}
                : { visible: visible.value === "true" }),
            }),
          "行名称不能重复；跨行合并的各行必须保持相同可见性。",
        );
      }
      if (session.batch !== null) {
        const prefix = field("序列前缀", doc.createElement("input"));
        prefix.value = "项目";
        const separator = field("序列分隔符", doc.createElement("input"));
        separator.value = "_";
        separator.maxLength = 8;
        const start = field("起始序号", doc.createElement("input"));
        start.type = "number";
        start.min = "0";
        start.step = "1";
        start.value = "1";
        const order = select("填充顺序", [
          ["row-major", "按行"],
          ["column-major", "按列"],
        ]);
        button("批量插入序列", () =>
          controller.insertSequence(
            id,
            {
              baseName: prefix.value,
              separator: separator.value,
              start: start.value.trim() === "" ? NaN : Number(start.value),
            },
            order.value as "row-major" | "column-major",
          ),
        );
      }
      const striping = field("隔行底色", doc.createElement("input"));
      striping.type = "checkbox";
      striping.checked = target.rowStriping;
      const inheritedBorder = getExtensionDependencyFromEditor(
        editor,
        TableExtension,
      ).output.presentation.grid.border;
      const tableBorder = borderFields("整表", target.border, inheritedBorder);
      button("保存表格属性", () => {
        const border = tableBorder();
        return controller.setTableProperties(id, {
          rowStriping: striping.checked,
          ...(border === undefined ? {} : { border }),
        });
      });
      if (target.cells.length > 0) {
        const color = field("单元格背景色", doc.createElement("input"));
        color.placeholder = "#ffffff；留空保持不变";
        const sameColor = target.cells.every(
          (cell) => cell.backgroundColor === target.cells[0]!.backgroundColor,
        );
        color.value = sameColor ? (target.cells[0]!.backgroundColor ?? "") : "";
        const initialColor = color.value;
        const picker = field("选择单元格背景色", doc.createElement("input"));
        picker.type = "color";
        picker.value = /^#[0-9a-f]{6}$/iu.test(color.value)
          ? color.value
          : "#ffffff";
        const clear = field("清除单元格背景色", doc.createElement("input"));
        clear.type = "checkbox";
        picker.addEventListener("input", () => {
          color.value = picker.value;
          clear.checked = false;
        });
        color.addEventListener("input", () => {
          if (/^#[0-9a-f]{6}$/iu.test(color.value)) picker.value = color.value;
          clear.checked = false;
        });
        const header = select("单元格类型", [
          ["", "保持不变"],
          ["0", "普通单元格"],
          ["1", "行表头"],
          ["2", "列表头"],
          ["3", "行列表头"],
        ]);
        const alignment = select("单元格垂直对齐", [
          ["", "保持不变"],
          ["top", "顶端"],
          ["middle", "居中"],
          ["bottom", "底端"],
        ]);
        const firstBorder = target.cells[0]!.border;
        const sameBorder = target.cells.every(
          (cell) =>
            cell.border?.color === firstBorder?.color &&
            cell.border?.width === firstBorder?.width,
        );
        const cellBorder = borderFields(
          "单元格",
          sameBorder ? firstBorder : null,
          target.border ?? inheritedBorder,
        );
        button("保存单元格属性", () => {
          const border = cellBorder();
          return controller.setCellProperties(id, {
            ...(clear.checked
              ? { backgroundColor: null }
              : color.value !== initialColor && color.value.trim()
                ? { backgroundColor: color.value.trim() }
                : {}),
            ...(header.value
              ? { headerState: Number(header.value) as 0 | 1 | 2 | 3 }
              : {}),
            ...(alignment.value
              ? {
                  verticalAlignment: alignment.value as
                    "top" | "middle" | "bottom",
                }
              : {}),
            ...(border === undefined ? {} : { border }),
          });
        });
      }
    }
    for (const input of fields.querySelectorAll<
      HTMLInputElement | HTMLSelectElement | HTMLButtonElement
    >("input, select, button"))
      input.disabled = session.conflict || !snapshot.editable;
    if (session.conflict)
      error.textContent = "表格属性已变化，请关闭后重新打开。";
  }
  function close() {
    if (!active) return;
    const id = activeId;
    if (id !== null) controller.close(id);
    returnFocus();
  }
  const preserveFocus = (event: MouseEvent) => event.preventDefault();
  const toggle = () => {
    if (!active) return;
    if (activeId !== null) close();
    else if (controller.open() !== null)
      fields.querySelector<HTMLElement>("input, select, button")?.focus();
  };
  trigger.addEventListener("mousedown", preserveFocus);
  trigger.addEventListener("click", toggle);
  cancel.addEventListener("click", close);
  view.addEventListener("keydown", (event) => {
    if (!active) return;
    if (event.key === "Escape" && activeId !== null) {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  });
  let unsubscribe: (() => void) | undefined;
  try {
    mounted.add(controller);
    container.append(view);
    unsubscribe = controller.subscribe(render);
    render();
  } catch (cause) {
    trigger.removeEventListener("mousedown", preserveFocus);
    trigger.removeEventListener("click", toggle);
    unsubscribe?.();
    view.remove();
    mounted.delete(controller);
    throw cause;
  }
  return () => {
    if (!active) return;
    active = false;
    trigger.removeEventListener("mousedown", preserveFocus);
    trigger.removeEventListener("click", toggle);
    unsubscribe?.();
    if (activeId !== null) controller.close(activeId);
    view.remove();
    mounted.delete(controller);
  };
}
