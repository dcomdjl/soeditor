import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  $setSelection,
  configExtension,
  HISTORY_PUSH_TAG,
  type LexicalEditor,
  type LexicalNode,
} from "lexical";
import {
  isEditorComposing,
  type CreateEditorOptions,
  type EditorSurface,
} from "@soeditor/core";
import {
  $createLinkNode,
  $isLinkNode,
  LinkExtension,
  TOGGLE_LINK_COMMAND,
} from "@soeditor/link";
import {
  $createListItemNode,
  $createListNode,
  $isListNode,
  ListExtension,
  INSERT_ORDERED_LIST_COMMAND,
  INSERT_UNORDERED_LIST_COMMAND,
  REMOVE_LIST_COMMAND,
} from "@soeditor/list";
import { WordSelectionExtension } from "@soeditor/word-selection";
import {
  $getTextFormatSnapshot,
  TEXT_FORMATS,
  TextFormatExtension,
  toggleTextFormat,
} from "@soeditor/text-format";
import { createTextFormatToolbarController } from "@soeditor/text-format/plugins/selection-toolbar";
import { mountTextFormatToolbarDOM } from "@soeditor/text-format/ui/dom";
import {
  SearchExtension,
  getSearchOutput,
  MAX_SEARCH_QUERY_LENGTH,
  MAX_SEARCH_REPLACEMENT_LENGTH,
} from "@soeditor/search";
import "@soeditor/link/styles.css";
import "@soeditor/list/styles.css";
import "@soeditor/toolbar/styles.css";
import "@soeditor/text-format/ui/styles.css";
import "./rich-text.css";
import { text } from "./language.js";

function validUrl(value: string) {
  try {
    const url = new URL(value);
    return /^https?:\/\//i.test(value) && !url.username && !url.password;
  } catch {
    return false;
  }
}

export const extensions: NonNullable<CreateEditorOptions["extensions"]> = [
  TextFormatExtension,
  WordSelectionExtension,
  SearchExtension,
  configExtension(ListExtension, {
    visualTheme: { orderedMarkerFontWeight: 700 },
  }),
  configExtension(LinkExtension, {
    validateUrl: validUrl,
    attributes: { target: "_blank", rel: "noopener noreferrer" },
  }),
];

export function $insertExample() {
  const word = $createTextNode;
  const p = $createParagraphNode;
  const list = $createListNode("bullet");
  for (const item of [
    text(
      "上午，沿着河岸去旧书店。",
      "Morning — browse the waterfront bookshop.",
    ),
    text("傍晚，乘最后一班渡船回城。", "Evening — catch the last ferry home."),
  ])
    list.append($createListItemNode().append(word(item)));
  $getRoot().append(
    p().append(
      word(text("周末漫游计划", "A weekend by the river")).toggleFormat("bold"),
    ),
    p().append(
      word(text("把地图收起来，在", "Put the map away and take the ")),
      word(text("渡船", "ferry")).toggleFormat("underline"),
      word(
        text(
          "上选下一站。沿途记录喜欢的街巷，留一点时间给偶遇。",
          " across the river. Save a little time for unexpected turns.",
        ),
      ),
    ),
    list,
    p().append(
      word(text("用 ", "Made with ")),
      $createLinkNode("https://github.com/dcomdjl/soeditor", {
        target: "_blank",
        rel: "noopener noreferrer",
      }).append(word("Soeditor")),
      word(text(" 记录这次旅行。", ".")),
    ),
  );
}

function $context() {
  const selection = $getSelection();
  let node: LexicalNode | null = $isRangeSelection(selection)
    ? selection.anchor.getNode()
    : null;
  let list: string | undefined;
  let url: string | undefined;
  while (node) {
    if ($isListNode(node)) list ??= node.getListType();
    if ($isLinkNode(node)) url = node.getURL();
    node = node.getParent();
  }
  return {
    list,
    url,
    formats: $getTextFormatSnapshot(),
    selected: $isRangeSelection(selection) && !selection.isCollapsed(),
  };
}

export function mountRichText(
  editor: LexicalEditor,
  root: HTMLElement,
  current: () => EditorSurface | undefined,
  signal: AbortSignal,
) {
  const tools = document.querySelector<HTMLElement>("#rich-tools")!;
  const find = document.querySelector<HTMLFormElement>("#find-panel")!;
  const dialog = document.querySelector<HTMLDialogElement>("#link-dialog")!;
  const url = dialog.querySelector("input")!;
  const query = find.querySelector<HTMLInputElement>("#query")!;
  const replacement = find.querySelector<HTMLInputElement>("#replacement")!;
  const search = getSearchOutput(editor);
  const controller = createTextFormatToolbarController(editor);
  const button = (id: string) =>
    document.getElementById(id) as HTMLButtonElement;
  const link = button("link");
  const remove = button("unlink");
  const focus = () => current()?.focus();
  let releaseToolbar: (() => void) | undefined;

  tools.hidden = false;
  document.querySelector("main")!.classList.add("rich");
  function action(id: string, run: () => void) {
    button(id).addEventListener("click", run, { signal });
  }
  function update() {
    const { list, url, formats, selected } = editor.read("latest", $context);
    for (const mode of ["bullet", "number"])
      button(mode).setAttribute("aria-pressed", String(mode === list));
    for (const format of TEXT_FORMATS) {
      const state = formats?.[format];
      button(format).setAttribute(
        "aria-pressed",
        state === "mixed" ? "mixed" : String(state === "on"),
      );
    }
    link.disabled = !selected && !url;
    link.setAttribute("aria-pressed", String(!!url));
  }
  const unsubscribe = editor.registerUpdateListener(update);
  for (const format of TEXT_FORMATS)
    action(format, () => {
      toggleTextFormat(editor, format);
      focus();
    });
  for (const [type, command] of [
    ["bullet", INSERT_UNORDERED_LIST_COMMAND],
    ["number", INSERT_ORDERED_LIST_COMMAND],
  ] as const) {
    action(type, () => {
      if (isEditorComposing(editor)) return;
      editor.dispatchCommand(
        editor.read("latest", $context).list === type
          ? REMOVE_LIST_COMMAND
          : command,
        undefined,
      );
      focus();
    });
  }

  // The modal prevents edits while the URL is entered. Reuse the original
  // Lexical range only if the host has not changed the document in between.
  action("link", () => {
    if (isEditorComposing(editor) || dialog.open) return;
    const state = editor.getEditorState();
    const context = state.read($context);
    if (!context.selected && !context.url) return;
    const watch = editor.registerUpdateListener(
      ({ dirtyElements, dirtyLeaves }) => {
        if (dirtyElements.size || dirtyLeaves.size) dialog.close();
      },
    );
    url.value = context.url ?? "";
    url.setCustomValidity("");
    remove.hidden = !context.url;
    dialog.returnValue = "cancel";
    dialog.addEventListener(
      "close",
      () => {
        watch();
        if (signal.aborted) return;
        const choice = dialog.returnValue;
        const target = url.value.trim();
        if (choice === "remove" || (choice === "apply" && validUrl(target))) {
          const selection = state.read(() => $getSelection()?.clone());
          if ($isRangeSelection(selection))
            editor.update(
              () => {
                $setSelection(selection);
                editor.dispatchCommand(
                  TOGGLE_LINK_COMMAND,
                  choice === "remove" ? null : target,
                );
              },
              { discrete: true, tag: HISTORY_PUSH_TAG },
            );
        }
        focus();
      },
      { once: true },
    );
    dialog.showModal();
    url.select();
  });
  dialog.querySelector("form")!.addEventListener(
    "submit",
    (e) => {
      if (
        (e.submitter as HTMLButtonElement | null)?.value === "apply" &&
        !validUrl(url.value.trim())
      ) {
        e.preventDefault();
        url.setCustomValidity(
          text(
            "请输入有效的 http:// 或 https:// 地址。",
            "Enter a valid http:// or https:// address.",
          ),
        );
        url.reportValidity();
      }
    },
    { signal },
  );
  url.addEventListener("input", () => url.setCustomValidity(""), { signal });

  const options = { preserveDOMFocus: true };
  query.maxLength = MAX_SEARCH_QUERY_LENGTH;
  replacement.maxLength = MAX_SEARCH_REPLACEMENT_LENGTH;
  const result = find.querySelector("output")!;
  function updateSearch() {
    const { activeIndex, matches, truncated } = search.getSnapshot();
    result.textContent = `${activeIndex + 1} / ${matches.length}${truncated ? "+" : ""}`;
    for (const id of ["previous", "next", "replace", "replace-all"])
      button(id).disabled =
        !matches.length || (id === "replace-all" && truncated);
  }
  const stopSearch = search.subscribe(updateSearch);
  function toggleSearch(open: boolean) {
    find.hidden = !open;
    button("find").setAttribute("aria-expanded", String(open));
    if (open) {
      search.setQuery(query.value);
      updateSearch();
      query.focus();
      query.select();
    } else {
      search.clear();
      focus();
    }
  }
  action("find", () => toggleSearch(!!find.hidden));
  action("close-find", () => toggleSearch(false));
  query.addEventListener("input", () => search.setQuery(query.value), {
    signal,
  });
  find.addEventListener("submit", (e) => e.preventDefault(), { signal });
  find.addEventListener(
    "keydown",
    (e) => {
      if (e.isComposing) return;
      if (e.key === "Escape") toggleSearch(false);
      if (e.key === "Enter") {
        e.preventDefault();
        button(
          e.target === replacement
            ? "replace"
            : e.shiftKey
              ? "previous"
              : "next",
        ).click();
      }
    },
    { signal },
  );
  action("previous", () => search.previous(options));
  action("next", () => search.next(options));
  action("replace", () => search.replaceNext(replacement.value, options));
  action("replace-all", () => search.replaceAll(replacement.value, options));
  signal.addEventListener(
    "abort",
    () => {
      if (dialog.open) dialog.close();
      unsubscribe();
      stopSearch();
      releaseToolbar?.();
      controller.dispose();
    },
    { once: true },
  );

  function render(surface: EditorSurface | undefined) {
    releaseToolbar?.();
    releaseToolbar = undefined;
    if (!surface) return;
    const labels: Record<string, string> = {
      bold: text("加粗", "Bold"),
      italic: text("斜体", "Italic"),
      underline: text("下划线", "Underline"),
      bullet: text("项目列表", "Bulleted list"),
      number: text("编号列表", "Numbered list"),
      link: text("编辑链接", "Edit link"),
      find: text("查找与替换", "Find and replace"),
      previous: text("上一个", "Previous"),
      next: text("下一个", "Next"),
      replace: text("替换", "Replace"),
      "replace-all": text("全部替换", "Replace all"),
      "close-find": text("关闭查找", "Close search"),
      unlink: text("移除链接", "Remove link"),
      "cancel-link": text("取消", "Cancel"),
      "apply-link": text("应用", "Apply"),
    };
    for (const [id, label] of Object.entries(labels)) {
      const el = button(id);
      el.title = label;
      el.setAttribute("aria-label", label);
      const span = el.querySelector("span");
      if (span) span.textContent = label;
    }
    query.placeholder = text("查找", "Find");
    replacement.placeholder = text("替换为", "Replace with");
    for (const input of [query, replacement])
      input.setAttribute("aria-label", input.placeholder);
    dialog.querySelector("label")!.textContent = text("链接地址", "Link URL");
    tools.setAttribute("aria-label", text("富文本工具", "Rich text tools"));
    update();
    updateSearch();
    const unmount = controller.mount({
      container: root,
      surfaceMode: surface.kind,
    });
    const release = mountTextFormatToolbarDOM({
      controller,
      container: root,
      overlayRoot: document.body,
      onFocusEditor: focus,
      locale: text("zh", "en") as "en" | "zh",
    });
    releaseToolbar = () => {
      release();
      unmount();
    };
  }
  return render;
}
