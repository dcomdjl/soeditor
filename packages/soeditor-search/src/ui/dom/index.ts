import type { LexicalEditor } from "lexical";

import {
  MAX_SEARCH_QUERY_LENGTH,
  MAX_SEARCH_REPLACEMENT_LENGTH,
} from "../../model/options.js";
import type { SearchOutput, SearchQueryOptions } from "../../model/types.js";

export interface SearchPanelOptions {
  readonly search: SearchOutput;
  /** The editor that owns search; used only for readonly state. */
  readonly editor: LexicalEditor;
  /** A host-owned container outside the Surface editing root. */
  readonly container: HTMLElement;
  /** Called after an explicit close has released the view and restored focus. */
  readonly onClose?: () => void;
}

const mountedContainers = new WeakSet<HTMLElement>();
const focusOptions = Object.freeze({ preserveDOMFocus: true });

/** Optional non-modal view of the existing editor-lifetime SearchOutput. */
export function mountSearchPanel({
  search,
  editor,
  container,
  onClose,
}: SearchPanelOptions): () => void {
  const document = container.ownerDocument;
  const window = document.defaultView;
  if (window === null || !container.isConnected) {
    throw new Error("Search panel requires a connected host container");
  }
  if (editor.getRootElement()?.contains(container)) {
    throw new Error("Search panel must be outside the Surface editing root");
  }
  if (mountedContainers.has(container)) {
    throw new Error("A search panel is already mounted in this container");
  }
  const previousFocus = document.activeElement;
  const panel = document.createElement("section");
  panel.className = "soeditor-search-ui";
  panel.setAttribute("aria-label", "查找与替换");
  let active = true;
  let message = "";
  const releases: Array<() => void> = [];

  const cleanup = (): void => {
    if (!active) return;
    active = false;
    const errors: unknown[] = [];
    for (const release of releases.reverse()) {
      try {
        release();
      } catch (error) {
        errors.push(error);
      }
    }
    panel.remove();
    mountedContainers.delete(container);
    if (errors.length > 0) {
      throw new AggregateError(errors, "Search panel cleanup failed");
    }
  };
  const close = (): void => {
    if (!active) return;
    const restoreFocus = panel.contains(document.activeElement);
    cleanup();
    if (
      restoreFocus &&
      previousFocus instanceof window.HTMLElement &&
      previousFocus.isConnected
    ) {
      previousFocus.focus();
    }
    onClose?.();
  };
  const run = (action: () => void): void => {
    if (!active) return;
    message = "";
    try {
      action();
    } catch {
      message = "操作未完成，请检查查询或重新打开查找面板。";
    }
    render();
  };
  const input = (label: string, maxLength: number): HTMLInputElement => {
    const wrapper = document.createElement("label");
    wrapper.textContent = label;
    const element = document.createElement("input");
    element.type = "text";
    element.maxLength = maxLength;
    element.setAttribute("aria-label", label);
    wrapper.append(element);
    panel.append(wrapper);
    return element;
  };
  const button = (label: string, action: () => void): HTMLButtonElement => {
    const element = document.createElement("button");
    element.type = "button";
    element.textContent = label;
    element.onclick = () => run(action);
    panel.append(element);
    return element;
  };
  const query = input("查找内容", MAX_SEARCH_QUERY_LENGTH);
  const previous = button("上一个匹配", () => {
    search.previous(focusOptions);
  });
  const next = button("下一个匹配", () => {
    search.next(focusOptions);
  });
  const optionInputs = new Map<keyof SearchQueryOptions, HTMLInputElement>();
  for (const [name, label] of [
    ["matchCase", "区分大小写"],
    ["wholeWord", "整词匹配"],
    ["useRegex", "正则表达式"],
  ] as const) {
    const wrapper = document.createElement("label");
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.onchange = () =>
      run(() => {
        search.setQuery(query.value, {
          ...search.getSnapshot().options,
          [name]: checkbox.checked,
        });
      });
    wrapper.append(checkbox, document.createTextNode(label));
    panel.append(wrapper);
    optionInputs.set(name, checkbox);
  }
  const replacement = input("替换为", MAX_SEARCH_REPLACEMENT_LENGTH);
  const replace = (all: boolean): void => {
    const result = all
      ? search.replaceAll(replacement.value, focusOptions)
      : search.replaceNext(replacement.value, focusOptions);
    message =
      result.replacedCount > 0
        ? `已替换 ${result.replacedCount.toString()} 处`
        : "没有可替换的匹配，请检查只读状态或重新查找。";
  };
  const replaceNext = button("替换下一个", () => replace(false));
  const replaceAll = button("全部替换", () => replace(true));
  const closeButton = button("关闭查找", close);
  closeButton.onclick = close;
  const status = document.createElement("p");
  status.setAttribute("role", "status");
  panel.append(status);

  function render(): void {
    if (!active) return;
    const snapshot = search.getSnapshot();
    // Avoid resetting the native caret when a query did not change.
    if (query.value !== snapshot.query) query.value = snapshot.query;
    for (const [name, checkbox] of optionInputs) {
      checkbox.checked = snapshot.options[name];
    }
    const hasMatches = snapshot.error === null && snapshot.matches.length > 0;
    previous.disabled = next.disabled = !hasMatches;
    replacement.disabled = !editor.isEditable();
    replaceNext.disabled = !hasMatches || !editor.isEditable();
    replaceAll.disabled = replaceNext.disabled || snapshot.truncated;
    query.setAttribute("aria-invalid", String(snapshot.error !== null));
    status.setAttribute("role", snapshot.error === null ? "status" : "alert");
    status.textContent =
      snapshot.error !== null
        ? snapshot.error.code === "INVALID_REGULAR_EXPRESSION"
          ? "正则表达式无效，请检查括号、转义或量词。"
          : "暂不支持会产生零长度结果的正则表达式。"
        : message ||
          (!editor.isEditable()
            ? "只读文档：可以查找，不能替换。"
            : snapshot.query.length === 0
              ? "输入查找内容；Enter 下一个，Shift + Enter 上一个。"
              : snapshot.matches.length === 0
                ? "未找到匹配内容"
                : `${snapshot.activeIndex + 1} / ${snapshot.matches.length}${snapshot.truncated ? "+；结果过多，全部替换已禁用。" : ""}`);
  }
  query.oninput = () =>
    run(() => {
      search.setQuery(query.value, search.getSnapshot().options);
    });
  panel.onkeydown = (event) => {
    if (event.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      close();
    } else if (
      event.key === "Enter" &&
      event.target === query &&
      !next.disabled
    ) {
      event.preventDefault();
      run(() => {
        if (event.shiftKey) search.previous(focusOptions);
        else search.next(focusOptions);
      });
    } else if (
      event.key === "Enter" &&
      event.target === replacement &&
      !replaceNext.disabled
    ) {
      event.preventDefault();
      run(() => replace(false));
    }
  };
  mountedContainers.add(container);
  try {
    // Subscribe before the initial read; no revision is lost during mounting.
    releases.push(search.subscribe(render));
    releases.push(editor.registerEditableListener(render));
    render();
    container.append(panel);
    query.focus();
  } catch (error) {
    try {
      cleanup();
    } catch (cleanupError) {
      throw new AggregateError(
        [error, cleanupError],
        "Search panel mount rollback failed",
      );
    }
    throw error;
  }
  return cleanup;
}
