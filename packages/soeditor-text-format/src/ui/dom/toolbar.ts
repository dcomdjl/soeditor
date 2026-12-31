import { TEXT_FORMATS } from "../../editing/format.js";
import type { TextFormatToolbarController } from "../../plugins/selection-toolbar/controller.js";
import { mountToolbar, runToolbarAction } from "@soeditor/toolbar/ui/dom";

export interface MountTextFormatToolbarDOMOptions {
  readonly locale?: "zh" | "en";
  readonly controller: TextFormatToolbarController;
  readonly container: HTMLElement;
  readonly overlayRoot: HTMLElement;
  onFocusEditor(): void;
}

export function mountTextFormatToolbarDOM({
  locale = "zh",
  controller,
  container,
  overlayRoot,
  onFocusEditor,
}: MountTextFormatToolbarDOMOptions): () => void {
  const en = locale === "en";
  const document = overlayRoot.ownerDocument;
  const toolbar = document.createElement("div");
  toolbar.className = "soeditor-text-format-ui-toolbar";
  toolbar.setAttribute("role", "toolbar");
  toolbar.setAttribute("aria-label", en ? "Text formatting" : "文本格式工具栏");
  toolbar.setAttribute("aria-keyshortcuts", "Alt+F10");
  toolbar.dataset.textFormatToolbarOwner = controller.ownerId;
  const labels = en
    ? { bold: "Bold", italic: "Italic", underline: "Underline" }
    : { bold: "加粗", italic: "斜体", underline: "下划线" };
  const symbols = { bold: "B", italic: "I", underline: "U" };
  const status = document.createElement("span");
  status.setAttribute("role", "status");
  status.className = "soeditor-text-format-ui-status";
  const buttons = TEXT_FORMATS.map((format, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "soeditor-text-format-ui-button";
    button.dataset.format = format;
    button.tabIndex = index === 0 ? 0 : -1;
    button.setAttribute("aria-label", labels[format]);
    button.textContent = symbols[format];
    button.onclick = () => {
      const snapshot = controller.getSnapshot();
      if (snapshot === null) return;
      const result = runToolbarAction(toolbar, () =>
        controller.commit(format, snapshot.sessionId),
      );
      status.textContent =
        result.status === "rejected"
          ? en
            ? "Select editable text to change its formatting."
            : "无法修改当前选区，请重新选择可编辑文本"
          : "";
    };
    toolbar.append(button);
    return button;
  });
  toolbar.append(status);
  const actionButtons = new Map<string, HTMLButtonElement>();
  let releasePosition: (() => void) | undefined;
  const render = () => {
    const snapshot = controller.getSnapshot();
    if (snapshot === null) {
      releasePosition?.();
      releasePosition = undefined;
      toolbar.remove();
      status.textContent = "";
      return;
    }
    if (!toolbar.isConnected) {
      overlayRoot.append(toolbar);
      releasePosition = mountToolbar({
        element: toolbar,
        container,
        getAnchorRect: controller.getAnchorRect,
        onClose: () => {
          controller.close();
          onFocusEditor();
        },
      });
    }
    TEXT_FORMATS.forEach((format, index) => {
      const button = buttons[index]!;
      const state = snapshot.formats[format];
      button.setAttribute(
        "aria-pressed",
        state === "mixed" ? "mixed" : String(state === "on"),
      );
      button.disabled = !snapshot.canFormat;
      button.title = `${labels[format]}${state === "mixed" ? (en ? " (mixed)" : "（部分文本已开启）") : ""}`;
    });
    const actionIds = new Set(snapshot.actions.map(({ id }) => id));
    for (const [id, button] of actionButtons) {
      if (actionIds.has(id)) continue;
      button.remove();
      actionButtons.delete(id);
    }
    let previous: Node = buttons[buttons.length - 1]!;
    for (const action of snapshot.actions) {
      let button = actionButtons.get(action.id);
      if (button === undefined) {
        button = document.createElement("button");
        button.type = "button";
        button.className = "soeditor-text-format-ui-button";
        button.dataset.action = action.id;
        button.tabIndex = -1;
        button.onclick = () => {
          const current = controller.getSnapshot();
          const presentation = current?.actions.find(
            ({ id }) => id === action.id,
          );
          if (current === null || presentation === undefined) return;
          const result = runToolbarAction(
            toolbar,
            () => controller.runAction(action.id, current.sessionId),
            { restoreFocus: presentation.focus !== "handoff" },
          );
          status.textContent =
            result.status === "rejected"
              ? en
                ? "Select text to use this action."
                : "当前操作不可用，请重新选择文本"
              : "";
        };
        actionButtons.set(action.id, button);
      }
      button.disabled = !action.enabled;
      button.setAttribute("aria-label", action.label);
      button.title = action.label;
      button.textContent = action.icon ?? action.label;
      if (previous.nextSibling !== button)
        toolbar.insertBefore(button, previous.nextSibling);
      previous = button;
    }
    const enabledButtons = [
      ...toolbar.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"),
    ];
    const tabStop =
      enabledButtons.find(({ tabIndex }) => tabIndex === 0) ??
      enabledButtons[0];
    for (const button of toolbar.querySelectorAll<HTMLButtonElement>("button"))
      button.tabIndex = button === tabStop ? 0 : -1;
  };
  const unsubscribe = controller.subscribe(render);
  render();
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    unsubscribe();
    releasePosition?.();
    toolbar.remove();
  };
}
