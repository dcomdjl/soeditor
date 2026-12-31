import { createEditor, type EditorSurface } from "@soeditor/core";
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  CAN_REDO_COMMAND,
  CAN_UNDO_COMMAND,
  CLEAR_HISTORY_COMMAND,
  COMMAND_PRIORITY_LOW,
  REDO_COMMAND,
  UNDO_COMMAND,
} from "lexical";
import { text, sample, toggleLanguage } from "./language.js";
import { createSession } from "./surface-switch.js";

const request = new URLSearchParams(location.search).get("example");
const example =
  request === "table" ||
  request === "pages" ||
  request === "rich" ||
  request === "canvas" ||
  request === "dom"
    ? request
    : "switch";
const link = document.querySelector<HTMLAnchorElement>(
  `[data-example="${example}"]`,
)!;
link.setAttribute("aria-current", "page");

const root = document.querySelector<HTMLElement>("#editor")!;
const status = document.querySelector<HTMLElement>("#status")!;
const error = document.querySelector<HTMLElement>("#error")!;
const modes = document.querySelector<HTMLElement>("#modes")!;
const undo = document.querySelector<HTMLButtonElement>("#undo")!;
const redo = document.querySelector<HTMLButtonElement>("#redo")!;
const details = document.querySelector("details")!;
const count = document.querySelector<HTMLElement>("#count")!;
const buttons = modes.querySelectorAll<HTMLButtonElement>("button");
const lifetime = new AbortController();
const { signal } = lifetime;
const language = document.querySelector<HTMLButtonElement>("#language")!;
const source = document.querySelector<HTMLAnchorElement>("#source")!;
const copy = document.querySelector<HTMLButtonElement>("#copy")!;
const copied = document.querySelector<HTMLElement>("#copied")!;
const file =
  example === "table"
    ? "table"
    : example === "pages"
      ? "paged"
      : example === "rich"
        ? "rich-text"
        : example === "switch"
          ? "surface-switch"
          : "basic-" + example;
source.href = `https://github.com/dcomdjl/soeditor/blob/main/apps/examples/src/${file}.ts`;
modes.hidden = example === "dom" || example === "canvas";

function renderLabels() {
  const labels = {
    table: text("表格文档", "Tables"),
    pages: text("分页文档", "Pages"),
    rich: text("富文本编辑器", "Rich text"),
    switch: text("双模式切换", "Switch modes"),
    dom: text("基础 DOM", "DOM only"),
    canvas: text("基础 Canvas", "Canvas only"),
  };
  for (const key of [
    "table",
    "pages",
    "rich",
    "switch",
    "dom",
    "canvas",
  ] as const) {
    const anchor = document.querySelector<HTMLAnchorElement>(
      `[data-example="${key}"]`,
    )!;
    anchor.textContent = labels[key];
    const url = new URL("./", location.href);
    if (key !== "switch") url.searchParams.set("example", key);
    if (document.documentElement.lang === "en")
      url.searchParams.set("lang", "en");
    anchor.href = url.href;
  }
  document.title = labels[example] + " · Soeditor";
  document.querySelector("h1")!.textContent = labels[example];
  document.querySelector("#intro")!.textContent = {
    table: text(
      "拖选多格进行合并或填色，拖动边线调整行列尺寸。Canvas 续页会重复表头。",
      "Drag across cells to merge or fill them. Drag a border to resize. Canvas repeats the header on each page.",
    ),
    pages: text(
      "用大纲跳转到标题，试试修改边距。双击页眉或页脚进行编辑，按 Esc 返回正文。",
      "Jump to a heading or adjust the margins. Double-click a header or footer to edit it. Press Esc to return.",
    ),
    rich: text(
      "双击选词，试试浮动工具栏。切换到 Canvas 后，仍可编辑列表、链接和查找替换。",
      "Double-click a word to format it. Try lists, links and find and replace in both modes.",
    ),
    switch: text(
      "选中一段文字，切到 Canvas 输入新文字，再回到 DOM 试试撤销。",
      "Select a word, switch to Canvas and replace it. Switch back to DOM and undo the edit.",
    ),
    dom: text(
      "试试输入中文、选择文字和粘贴。这个示例使用浏览器原生编辑区。",
      "Type, select and paste text in the browser’s native editing surface.",
    ),
    canvas: text(
      "试试中文输入和换行，观察 CanvasKit 排版后的文字和光标。",
      "Type a few lines and move the caret through text laid out by CanvasKit.",
    ),
  }[example];
  document
    .querySelector("nav")!
    .setAttribute("aria-label", text("示例", "Examples"));
  document
    .querySelector("section")!
    .setAttribute("aria-label", text("文档", "Document"));
  root.setAttribute("aria-label", text("正文", "Document body"));
  modes.setAttribute("aria-label", text("编辑方式", "Editing mode"));
  undo.querySelector("span")!.textContent = text("撤销", "Undo");
  redo.querySelector("span")!.textContent = text("重做", "Redo");
  source.querySelector("span")!.textContent = text("查看源码", "View source");
  language.lang = text("en", "zh-CN");
  language.textContent = text("English", "中文");
  document.querySelector("#scope")!.textContent =
    example === "pages" || example === "table"
      ? text(
          "本地图片不会上传，复制的 JSON 仅包含临时图片地址。刷新页面会重置文档。",
          "Local images stay in this tab. Copied JSON contains temporary image URLs. Reloading resets your document.",
        )
      : text(
          "文档仅保存在本页，刷新或打开其他示例会重置。",
          "Edits stay in this tab. Reloading or opening another example resets the document.",
        );
  details.querySelector("summary")!.textContent = text(
    "查看文档 JSON",
    "Inspect document JSON",
  );
  copy.textContent = text("复制 JSON", "Copy JSON");
  copied.textContent = "";
}
renderLabels();

status.textContent = text("正在初始化…", "Starting editor…");
language.disabled = true;
const extensions =
  example === "dom"
    ? []
    : [
        (await import("@soeditor/surface-canvas/extension"))
          .CanvasSurfaceExtension,
      ];
const table = example === "table" ? await import("./table.js") : null;
const pages = example === "pages" || table ? await import("./paged.js") : null;
const rich =
  example === "rich" || pages ? await import("./rich-text.js") : null;
const editor = createEditor({
  extensions: [
    ...extensions,
    ...(rich?.extensions ?? []),
    ...(pages?.pageExtensions ?? []),
    ...(table?.tableExtensions ?? []),
  ],
  ...(rich
    ? {
        theme: {
          text: {
            bold: "rt-bold",
            italic: "rt-italic",
            underline: "rt-underline",
          },
        },
      }
    : {}),
});
const session = createSession(
  editor,
  root,
  (message) => {
    error.textContent = message;
    if (!session.current) showStatus();
  },
  !!rich,
);
const renderRich = rich?.mountRichText(
  editor,
  root,
  () => session.current,
  signal,
);

const renderPages = pages?.mountPages(
  editor,
  root,
  () => session.current,
  signal,
);

const renderTable = table?.mountTableTools(
  editor,
  () => session.current,
  signal,
);

function updateDocument() {
  const state = editor.getEditorState();
  const content = state.read(() => $getRoot().getTextContent());
  const size = Array.from(content.replaceAll("\n", "")).length;
  count.textContent =
    size + text(" 字符", size === 1 ? " character" : " characters");
  if (details.open)
    details.querySelector("pre")!.textContent = JSON.stringify(
      state.toJSON(),
      null,
      2,
    );
}

editor.registerUpdateListener(({ editorState, prevEditorState }) => {
  if (editorState !== prevEditorState) copied.textContent = "";
  updateDocument();
});
copy.addEventListener(
  "click",
  async () => {
    try {
      await navigator.clipboard.writeText(
        JSON.stringify(editor.getEditorState().toJSON(), null, 2),
      );
      copied.textContent = text("已复制", "Copied");
    } catch {
      copied.textContent = text(
        "请手动复制下方内容。",
        "Select the JSON below and copy it manually.",
      );
    }
  },
  { signal },
);
language.addEventListener(
  "click",
  () => {
    toggleLanguage();
    renderLabels();
    updateDocument();
    showStatus();
  },
  { signal },
);
details.addEventListener("toggle", updateDocument, { signal });
for (const [button, canRun, run] of [
  [undo, CAN_UNDO_COMMAND, UNDO_COMMAND],
  [redo, CAN_REDO_COMMAND, REDO_COMMAND],
] as const) {
  editor.registerCommand(
    canRun,
    (enabled) => {
      button.disabled = !enabled;
      return false;
    },
    COMMAND_PRIORITY_LOW,
  );
  button.addEventListener(
    "click",
    () => editor.dispatchCommand(run, undefined),
    { signal },
  );
}
editor.update(
  () => {
    $getRoot().clear();
    if (table) return table.$insertTableDocument();
    if (pages) return pages.$insertPagedDocument();
    if (rich) return rich.$insertExample();
    for (const line of sample())
      $getRoot().append($createParagraphNode().append($createTextNode(line)));
  },
  { discrete: true },
);
editor.dispatchCommand(CLEAR_HISTORY_COMMAND, undefined);

function showStatus() {
  renderRich?.(session.current);
  renderPages?.();
  renderTable?.(session.current);
  language.disabled = false;
  const kind = session.current?.kind;
  if (kind) status.dataset.ready = kind;
  else delete status.dataset.ready;
  status.textContent = kind
    ? kind === "dom"
      ? text("DOM 编辑", "DOM editing")
      : text("Canvas 编辑", "Canvas editing")
    : text("未挂载", "Not connected");
  for (const button of buttons) {
    button.setAttribute("aria-pressed", String(button.dataset.kind === kind));
    button.disabled = false;
  }
}

async function switchTo(kind: EditorSurface["kind"]) {
  language.disabled = true;
  for (const button of buttons) button.disabled = true;
  delete status.dataset.ready;
  error.textContent = "";
  status.textContent =
    kind === "canvas"
      ? text("正在准备 Canvas…", "Loading Canvas…")
      : text("正在挂载 DOM…", "Loading DOM…");
  const editing = root.contains(document.activeElement);
  try {
    await session.switchTo(kind);
    if (editing && !signal.aborted) session.current?.focus();
  } catch (cause) {
    if (!signal.aborted)
      error.textContent =
        cause instanceof Error
          ? cause.message
          : text(
              "加载失败，请刷新重试。",
              "Could not load the editor. Please refresh.",
            );
  } finally {
    if (!signal.aborted) showStatus();
  }
}

for (const button of buttons) {
  button.addEventListener(
    "click",
    () => void switchTo(button.dataset.kind === "canvas" ? "canvas" : "dom"),
    { signal },
  );
}
// Keep the active text selection when clicking a command with the mouse.
document
  .querySelector(".controls")!
  .addEventListener("mousedown", (event) => event.preventDefault(), { signal });
function dispose() {
  if (signal.aborted) return;
  lifetime.abort();
  void session.dispose().catch((cause) => {
    if (cause?.name !== "AbortError") console.error(cause);
  });
}
window.addEventListener(
  "pagehide",
  (event) => {
    if (!event.persisted) dispose();
  },
  { signal },
);
import.meta.hot?.dispose(dispose);
await switchTo(example === "canvas" || pages ? "canvas" : "dom");
