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
import { createSession } from "./surface-switch.js";

const request = new URLSearchParams(location.search).get("example");
const example = request === "canvas" || request === "dom" ? request : "switch";
const link = document.querySelector<HTMLAnchorElement>(
  `[data-example="${example}"]`,
)!;
link.setAttribute("aria-current", "page");
document.querySelector("h1")!.textContent = link.textContent;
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
if (example !== "switch") {
  modes.hidden = true;
  document.querySelector("#intro")!.textContent =
    example === "dom"
      ? "使用浏览器原生编辑区。试试输入中文、选择文字和粘贴。"
      : "使用 CanvasKit 排版。试试中文输入和换行，观察字体与光标。";
}

const extensions =
  example === "dom"
    ? []
    : [
        (await import("@soeditor/surface-canvas/extension"))
          .CanvasSurfaceExtension,
      ];
const editor = createEditor({ extensions });
const session = createSession(editor, root, (message) => {
  error.textContent = message;
  if (!session.current) showStatus();
});

function updateDocument() {
  const state = editor.getEditorState();
  const text = state.read(() => $getRoot().getTextContent());
  count.textContent = `${Array.from(text.replaceAll("\n", "")).length} 字符`;
  if (details.open)
    details.querySelector("pre")!.textContent = JSON.stringify(
      state.toJSON(),
      null,
      2,
    );
}

editor.registerUpdateListener(updateDocument);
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
    const lines = [
      "你好，Soeditor！",
      "清晨的第一班渡船离开码头，江面上留下一道细长的白线。岸边的咖啡店刚开门，有人坐在窗前，摊开一张旧地图。",
      "下一站，你想去哪里？",
    ];
    for (const text of lines)
      $getRoot().append($createParagraphNode().append($createTextNode(text)));
  },
  { discrete: true },
);
editor.dispatchCommand(CLEAR_HISTORY_COMMAND, undefined);

function showStatus() {
  const kind = session.current?.kind;
  if (kind) status.dataset.ready = kind;
  else delete status.dataset.ready;
  status.textContent = kind
    ? kind === "dom"
      ? "DOM 编辑"
      : "Canvas 编辑"
    : "未挂载";
  for (const button of buttons) {
    button.setAttribute("aria-pressed", String(button.dataset.kind === kind));
    button.disabled = false;
  }
}

async function switchTo(kind: EditorSurface["kind"]) {
  for (const button of buttons) button.disabled = true;
  delete status.dataset.ready;
  error.textContent = "";
  status.textContent = kind === "canvas" ? "正在准备 Canvas…" : "正在挂载 DOM…";
  const editing = root.contains(document.activeElement);
  try {
    await session.switchTo(kind);
    if (editing && !signal.aborted) session.current?.focus();
  } catch (cause) {
    if (!signal.aborted)
      error.textContent =
        cause instanceof Error ? cause.message : "加载失败，请刷新重试。";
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
await switchTo(example === "canvas" ? "canvas" : "dom");
