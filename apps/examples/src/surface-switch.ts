import { isEditorComposing, type EditorSurface } from "@soeditor/core";
import type { createEditor } from "@soeditor/core";
import { text } from "./language.js";
import { mountDom } from "./basic-dom.js";
import type { prepareCanvas } from "./basic-canvas.js";

export function createSession(
  editor: ReturnType<typeof createEditor>,
  root: HTMLElement,
  report: (message: string) => void,
  rich = false,
) {
  const lifetime = new AbortController();
  const { signal } = lifetime;
  let canvas: Awaited<ReturnType<typeof prepareCanvas>> | undefined;
  let surface: EditorSurface | undefined;
  let pending: Promise<void> | undefined;

  async function close() {
    if (!surface) return;
    const previous = surface;
    surface = undefined;
    previous.dispose();
    await previous.closed;
  }

  async function attach(kind: EditorSurface["kind"]) {
    if (surface?.kind === kind) return;
    // Keep the current editor mounted while fetching fonts and WASM.
    if (kind === "canvas" && !canvas) {
      const { prepareCanvas } = await import("./basic-canvas.js");
      signal.throwIfAborted();
      canvas = await prepareCanvas(signal, rich);
    }
    signal.throwIfAborted();
    if (isEditorComposing(editor))
      throw new Error(
        text(
          "请先完成输入法组词。",
          "Finish composing text before switching modes.",
        ),
      );
    await close();
    signal.throwIfAborted();
    root.dataset.mode = kind;
    const mounted =
      kind === "dom"
        ? mountDom(editor, root)
        : canvas!.mount(editor, root, () =>
            report(
              text(
                "Canvas 渲染失败，请检查字体覆盖范围。",
                "Canvas rendering failed. Check font coverage.",
              ),
            ),
          );
    surface = mounted;
    void mounted.closed.then(() => {
      if (surface === mounted) {
        surface = undefined;
        report(
          text(
            "编辑区已关闭，请重新挂载。",
            "The editor closed. Reopen the editing surface.",
          ),
        );
      }
    });
    await mounted.ready;
  }

  return {
    get current() {
      return surface;
    },
    switchTo(kind: EditorSurface["kind"]) {
      if (pending || signal.aborted)
        throw new Error(
          text(
            "当前无法切换编辑方式。",
            "Cannot switch editing modes right now.",
          ),
        );
      pending = attach(kind).finally(() => {
        pending = undefined;
      });
      return pending;
    },
    async dispose() {
      lifetime.abort();
      try {
        await pending;
      } finally {
        try {
          await close();
        } finally {
          try {
            editor.dispose();
          } finally {
            canvas?.dispose();
          }
        }
      }
    },
  };
}
