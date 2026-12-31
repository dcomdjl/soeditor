import {
  focusToolbarControl,
  mountToolbar,
  runToolbarAction,
} from "@soeditor/toolbar/ui/dom";
import type {
  ImageInteractionController,
  ImagePropertiesDraft,
} from "../../plugins/interaction/index.js";
import {
  IMAGE_WIDTH_PRESETS,
  IMAGE_WRAP_MARGIN_PRESETS,
} from "../../plugins/toolbar/index.js";

export interface MountImageToolbarDOMOptions {
  readonly controller: ImageInteractionController;
  /** Independent overlay root owned by the host, outside the Surface editing root. */
  readonly overlayRoot: HTMLElement;
  /** Optional Surface editing container used for Alt+F10 keyboard entry. */
  readonly container?: HTMLElement;
  readonly onFocusEditor?: () => void;
}

const layouts = [
  ["inline", "嵌入文字", "M3 5h18M3 19h18M3 9h3v6H3zM9 8h12v8H9z"],
  [
    "wrap-text",
    "文字环绕",
    "M3 5h18M3 9h8v7H3zM14 9h7M14 13h7M14 17h7M3 20h18",
  ],
  ["block", "上下断行", "M3 4h18M7 8h10v8H7zM3 20h18"],
] as const;

const alignments = [
  ["start", "左对齐", "M4 6h16M4 12h10M4 18h14"],
  ["center", "居中对齐", "M4 6h16M7 12h10M5 18h14"],
  ["end", "右对齐", "M4 6h16M10 12h10M6 18h14"],
] as const;

/** Optional native view; the caller owns controller mount and disposal. */
export function mountImageToolbarDOM({
  controller,
  overlayRoot,
  container,
  onFocusEditor,
}: MountImageToolbarDOMOptions): () => void {
  const doc = overlayRoot.ownerDocument;
  const view = doc.defaultView;
  if (view === null) throw new Error("Image UI requires a document window");
  let disposed = false;
  let previousFocus: HTMLElement | null = null;
  let sessionOpen = false;
  let releaseToolbar: (() => void) | undefined;
  let dialog: HTMLDialogElement | undefined;
  let dialogKind: "form" | "json" | undefined;
  let restoreButton: HTMLButtonElement | undefined;
  let copyRevision = 0;

  const toolbar = doc.createElement("div");
  toolbar.className = "soeditor-image-ui-toolbar";
  toolbar.setAttribute("role", "toolbar");
  toolbar.setAttribute("aria-label", "图片工具栏");
  toolbar.setAttribute("aria-keyshortcuts", "Alt+F10");
  toolbar.setAttribute("data-image-toolbar-owner", controller.ownerId);

  const makeSeparator = (): HTMLSpanElement => {
    const sep = doc.createElement("span");
    sep.className = "soeditor-image-ui-separator";
    sep.setAttribute("aria-hidden", "true");
    return sep;
  };

  const button = (
    label: string,
    action: () => void,
    path?: string,
    syncAction = true,
  ): HTMLButtonElement => {
    const result = doc.createElement("button");
    result.type = "button";
    result.tabIndex = -1;
    result.className = "soeditor-image-ui-button";
    result.title = label;
    result.setAttribute("aria-label", label);
    if (path) {
      const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("viewBox", "0 0 24 24");
      svg.setAttribute("aria-hidden", "true");
      const shape = doc.createElementNS(svg.namespaceURI, "path");
      shape.setAttribute("d", path);
      svg.append(shape);
      result.append(svg);
    } else result.textContent = label;
    result.addEventListener("click", () => {
      if (syncAction && releaseToolbar !== undefined) {
        runToolbarAction(toolbar, action);
      } else {
        action();
      }
    });
    return result;
  };

  const focusEditor = () => {
    if (onFocusEditor) onFocusEditor();
    else if (previousFocus?.isConnected)
      previousFocus.focus({ preventScroll: true });
  };

  const restoreToolbarFocus = () => {
    if (!restoreButton?.isConnected || releaseToolbar === undefined) {
      focusEditor();
      return;
    }
    focusToolbarControl(toolbar, restoreButton);
  };

  const close = () => {
    controller.close();
    focusEditor();
  };

  const layoutButtons = layouts.map(([layout, label, path]) => {
    const result = button(
      label,
      () => {
        controller.setLayout(layout);
      },
      path,
    );
    result.dataset.imageLayout = layout;
    toolbar.append(result);
    return result;
  });

  toolbar.append(makeSeparator());

  const alignButtons = alignments.map(([alignment, label, path]) => {
    const result = button(
      label,
      () => {
        controller.setAlignment(alignment);
      },
      path,
    );
    result.dataset.imageAlignment = alignment;
    toolbar.append(result);
    return result;
  });

  const wrapMarginSelect = doc.createElement("select");
  wrapMarginSelect.className =
    "soeditor-image-ui-input soeditor-image-ui-compact-select";
  wrapMarginSelect.setAttribute("aria-label", "环绕边距");
  wrapMarginSelect.title = "环绕边距";
  for (const margin of IMAGE_WRAP_MARGIN_PRESETS) {
    const option = doc.createElement("option");
    option.value = String(margin);
    option.textContent = `${margin} px`;
    wrapMarginSelect.append(option);
  }
  wrapMarginSelect.addEventListener("change", () => {
    controller.setWrapMargin(Number(wrapMarginSelect.value));
  });
  toolbar.append(wrapMarginSelect);

  toolbar.append(makeSeparator());

  const sizePreset = doc.createElement("select");
  sizePreset.className =
    "soeditor-image-ui-input soeditor-image-ui-compact-select";
  sizePreset.setAttribute("aria-label", "图片尺寸预设");
  sizePreset.title = "图片尺寸预设";
  for (const value of ["custom", ...IMAGE_WIDTH_PRESETS.map(String)]) {
    const option = doc.createElement("option");
    option.value = value;
    option.textContent = value === "custom" ? "自定义尺寸" : `${value}%`;
    sizePreset.append(option);
  }
  sizePreset.addEventListener("change", () => {
    if (sizePreset.value === "custom") controller.openForm();
    else controller.setWidth(Number(sizePreset.value), "percent");
  });
  toolbar.append(sizePreset);

  const resetSize = button(
    "恢复原始尺寸",
    () => {
      controller.resetToNaturalSize();
    },
    "M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5",
  );
  toolbar.append(resetSize);

  toolbar.append(makeSeparator());

  const replace = button(
    "更换图片",
    () => controller.replaceSource(),
    "M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8M3 3v5h5M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16M21 21v-5h-5",
    false,
  );
  const caption = button(
    "图片图注",
    () => controller.toggleCaption(),
    "M4 6h16v12H4zM7 14h4M13 14h4",
  );
  const edit = button(
    "编辑图片属性",
    () => {
      restoreButton = edit;
      controller.openForm();
    },
    "m4 16 12-12 4 4-12 12H4zM14 6l4 4",
    false,
  );
  const jsonButton = button(
    "查看图片 JSON",
    () => {
      restoreButton = jsonButton;
      controller.openJson();
    },
    "M8 4H4v16h4M16 4h4v16h-4",
    false,
  );
  const remove = button(
    "删除图片",
    () => {
      if (controller.remove()) focusEditor();
    },
    "M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7",
    false,
  );
  remove.classList.add("soeditor-image-ui-danger");
  const context = button(
    "上下文操作",
    () => {
      controller.runContextAction();
    },
    undefined,
    false,
  );
  toolbar.append(replace, caption, edit);

  const more = doc.createElement("details");
  more.className = "soeditor-image-ui-more";
  const summary = doc.createElement("summary");
  summary.textContent = "更多";
  summary.setAttribute("aria-label", "更多图片操作");
  const menu = doc.createElement("div");
  menu.className = "soeditor-image-ui-more-content";
  menu.append(jsonButton, remove, context);
  more.append(summary, menu);
  toolbar.append(more);

  const primaryButtons = [
    ...layoutButtons,
    ...alignButtons,
    resetSize,
    replace,
    caption,
    edit,
  ];
  const syncRovingTabIndex = () => {
    const enabled = primaryButtons.filter((b) => !b.hidden && !b.disabled);
    const active = enabled.find((b) => b.tabIndex === 0) ?? enabled[0];
    for (const b of primaryButtons) {
      b.tabIndex = b === active ? 0 : -1;
    }
  };

  const fields = new Map<
    keyof ImagePropertiesDraft,
    HTMLInputElement | HTMLSelectElement
  >();
  const errors = new Map<string, HTMLElement>();
  let jsonText: HTMLTextAreaElement | undefined;
  let save: HTMLButtonElement | undefined;

  const clearDialog = () => {
    copyRevision++;
    if (dialog?.open) dialog.close();
    dialog?.remove();
    dialog = undefined;
    dialogKind = undefined;
    fields.clear();
    errors.clear();
    jsonText = undefined;
    save = undefined;
  };
  const closeDialog = () => {
    if (dialogKind === "form") controller.cancelForm();
    else controller.closeJson();
    restoreToolbarFocus();
  };
  const createDialog = (kind: "form" | "json") => {
    clearDialog();
    dialogKind = kind;
    dialog = doc.createElement("dialog");
    dialog.className = "soeditor-image-ui-dialog";
    dialog.setAttribute("data-image-toolbar-owner", controller.ownerId);
    dialog.setAttribute(
      "aria-label",
      kind === "form" ? "编辑图片属性" : "图片 JSON",
    );
    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      closeDialog();
    });
    const heading = doc.createElement("h2");
    heading.textContent = kind === "form" ? "编辑图片属性" : "图片 JSON";
    dialog.append(heading);
    const actions = doc.createElement("div");
    actions.className = "soeditor-image-ui-actions";
    if (kind === "json") {
      jsonText = doc.createElement("textarea");
      jsonText.className = "soeditor-image-ui-json";
      jsonText.readOnly = true;
      jsonText.spellcheck = false;
      jsonText.setAttribute("aria-label", "图片 JSON 内容");
      dialog.append(jsonText);
      const status = doc.createElement("span");
      status.setAttribute("role", "status");
      const copy = button(
        "复制 JSON",
        () => {
          const revision = ++copyRevision;
          const text = jsonText?.value ?? "";
          const clipboard = view.navigator.clipboard;
          if (!clipboard) {
            status.textContent = "无法访问剪贴板，请选择并复制文本";
            return;
          }
          void clipboard.writeText(text).then(
            () => {
              if (!disposed && revision === copyRevision)
                status.textContent = "已复制";
            },
            () => {
              if (!disposed && revision === copyRevision)
                status.textContent = "复制失败，请选择并复制文本";
            },
          );
        },
        undefined,
        false,
      );
      actions.append(
        status,
        copy,
        button("关闭", closeDialog, undefined, false),
      );
    } else {
      const form = doc.createElement("form");
      form.noValidate = true;
      const appendField = (
        key: keyof ImagePropertiesDraft,
        label: string,
        options?: readonly string[],
        placeholder?: string,
      ) => {
        const field = doc.createElement("label");
        field.className = "soeditor-image-ui-field";
        const captionEl = doc.createElement("span");
        captionEl.textContent = label;
        const input = options
          ? doc.createElement("select")
          : doc.createElement("input");
        input.className = "soeditor-image-ui-input";
        input.setAttribute("aria-label", label);
        if (options && input instanceof view.HTMLSelectElement) {
          for (const value of options) {
            const option = doc.createElement("option");
            option.value = value;
            option.textContent =
              key === "widthUnit"
                ? ({ px: "像素", percent: "容器宽度百分比" }[value] ?? value)
                : key === "alignment"
                  ? ({ start: "起始对齐", center: "居中", end: "末尾对齐" }[
                      value
                    ] ?? value)
                  : key === "layout"
                    ? (layouts.find(([layout]) => layout === value)?.[1] ??
                      value)
                    : ({
                        contain: "完整显示",
                        cover: "裁切填充",
                        fill: "拉伸填充",
                      }[value] ?? value);
            input.append(option);
          }
        } else if (input instanceof view.HTMLInputElement) {
          input.type = key === "preserveAspectRatio" ? "checkbox" : "text";
          if (
            key === "width" ||
            key === "height" ||
            key === "wrapMargin" ||
            key === "borderWidth" ||
            key === "borderRadius"
          )
            input.inputMode = "decimal";
          if (placeholder) input.placeholder = placeholder;
        }
        input.addEventListener(
          input instanceof view.HTMLSelectElement ||
            key === "preserveAspectRatio"
            ? "change"
            : "input",
          () => {
            const value =
              input instanceof view.HTMLInputElement &&
              input.type === "checkbox"
                ? input.checked
                : input.value;
            controller.updateDraft({ [key]: value });
          },
        );
        const error = doc.createElement("span");
        error.className = "soeditor-image-ui-error";
        error.id = `${controller.ownerId}-${key}-error`;
        input.setAttribute("aria-describedby", error.id);
        fields.set(key, input);
        errors.set(key, error);
        field.append(captionEl, input, error);
        form.append(field);
      };
      appendField("src", "图片地址");
      appendField("alt", "替代文本");
      appendField("title", "标题");
      appendField("width", "宽度");
      appendField("height", "高度");
      appendField("preserveAspectRatio", "锁定宽高比");
      appendField(
        "layout",
        "图片排版",
        layouts.map(([layout]) => layout),
      );
      appendField("alignment", "图片对齐", ["start", "center", "end"]);
      appendField("wrapMargin", "环绕边距 (px)", undefined, "12");
      appendField("widthUnit", "图片尺寸单位", ["px", "percent"]);
      appendField("fit", "填充方式", ["contain", "cover", "fill"]);
      appendField(
        "borderColor",
        "边框颜色",
        undefined,
        "默认主题（如 #cbd5e1）",
      );
      appendField(
        "borderWidth",
        "边框粗细 (px)",
        undefined,
        "默认主题（0 无边框）",
      );
      appendField("borderRadius", "圆角 (px)", undefined, "默认主题（如 4）");
      const error = doc.createElement("div");
      error.className = "soeditor-image-ui-error";
      error.setAttribute("role", "alert");
      errors.set("form", error);
      form.append(error);
      save = button("保存", () => {}, undefined, false);
      save.type = "submit";
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        if (controller.saveForm()) {
          restoreToolbarFocus();
        } else {
          const invalid = [...fields.values()].find(
            (input) => input.getAttribute("aria-invalid") === "true",
          );
          invalid?.focus();
        }
      });
      actions.append(button("取消", closeDialog, undefined, false), save);
      form.append(actions);
      dialog.append(form);
    }
    if (kind === "json") dialog.append(actions);
    overlayRoot.append(dialog);
    dialog.showModal();
  };

  const render = () => {
    const snapshot = controller.getSnapshot();
    if (snapshot === null) {
      sessionOpen = false;
      clearDialog();
      releaseToolbar?.();
      releaseToolbar = undefined;
      toolbar.remove();
      return;
    }
    if (!sessionOpen) {
      sessionOpen = true;
      previousFocus =
        doc.activeElement instanceof view.HTMLElement
          ? doc.activeElement
          : null;
    }
    if (!toolbar.isConnected) {
      overlayRoot.append(toolbar);
      releaseToolbar = mountToolbar({
        element: toolbar,
        container: container ?? overlayRoot,
        getAnchorRect: () => controller.getAnchorRect(),
        preferredSide: "bottom",
        onClose: close,
      });
    }
    toolbar.dir = snapshot.direction;
    layoutButtons.forEach((element, i) => {
      element.disabled = !snapshot.canChangeLayout;
      element.setAttribute(
        "aria-pressed",
        String(snapshot.layout === layouts[i]![0]),
      );
    });
    alignButtons.forEach((element, i) => {
      const value = alignments[i]![0];
      element.disabled = !snapshot.canAlign;
      element.setAttribute(
        "aria-pressed",
        String(snapshot.alignment === value),
      );
    });
    wrapMarginSelect.hidden = snapshot.layout !== "wrap-text";
    wrapMarginSelect.disabled = !snapshot.canChangeLayout;
    const marginStr = String(snapshot.wrapMargin);
    if (![...wrapMarginSelect.options].some((opt) => opt.value === marginStr)) {
      const customOpt = doc.createElement("option");
      customOpt.value = marginStr;
      customOpt.textContent = `${snapshot.wrapMargin} px`;
      wrapMarginSelect.append(customOpt);
    }
    wrapMarginSelect.value = marginStr;

    sizePreset.disabled = !snapshot.canEdit;
    sizePreset.value =
      snapshot.definition.widthUnit === "percent" &&
      IMAGE_WIDTH_PRESETS.some((p) => p === snapshot.definition.width)
        ? String(snapshot.definition.width)
        : "custom";

    resetSize.hidden = !snapshot.hasNaturalSize;
    resetSize.disabled = !snapshot.canResetSize;

    replace.disabled = !snapshot.canReplaceSource;
    caption.hidden = !snapshot.canCaption;
    caption.setAttribute("aria-pressed", String(snapshot.captionVisible));
    edit.disabled = !snapshot.canEdit;
    remove.disabled = !snapshot.canDelete;
    remove.title = snapshot.deleteLabel;
    remove.setAttribute("aria-label", snapshot.deleteLabel);
    context.hidden = snapshot.contextActionLabel === null;
    context.textContent = snapshot.contextActionLabel;
    context.setAttribute(
      "aria-label",
      snapshot.contextActionLabel ?? "上下文操作",
    );
    syncRovingTabIndex();

    const kind =
      snapshot.form !== null
        ? "form"
        : snapshot.json !== null
          ? "json"
          : undefined;
    if (kind === undefined) {
      clearDialog();
      return;
    }
    if (kind !== dialogKind) createDialog(kind);
    if (jsonText) jsonText.value = snapshot.json ?? "";
    if (snapshot.form) {
      for (const [key, input] of fields) {
        const value = snapshot.form.draft[key];
        if (input instanceof view.HTMLInputElement && input.type === "checkbox")
          input.checked = Boolean(value);
        else if (input.value !== String(value)) input.value = String(value);
        input.disabled =
          !snapshot.canEdit ||
          (key === "src" && !snapshot.canReplaceSource) ||
          (key === "alignment" &&
            (!snapshot.canAlign || snapshot.form.draft.layout === "inline")) ||
          (key === "layout" && !snapshot.canChangeLayout) ||
          (key === "wrapMargin" &&
            (!snapshot.canChangeLayout ||
              snapshot.form.draft.layout !== "wrap-text"));
        if (key === "alignment" && input instanceof view.HTMLSelectElement) {
          const centerOpt = [...input.options].find(
            (opt) => opt.value === "center",
          );
          if (centerOpt) {
            centerOpt.disabled = snapshot.form.draft.layout === "wrap-text";
          }
        }
        input.setAttribute(
          "aria-invalid",
          String(Boolean(snapshot.form.errors[key])),
        );
        errors.get(key)!.textContent = snapshot.form.errors[key] ?? "";
      }
      errors.get("form")!.textContent =
        snapshot.form.errors.form ??
        (snapshot.form.conflict
          ? "图片已被其他操作修改，请取消后重新编辑。"
          : "");
      if (save) save.disabled = !snapshot.canEdit || snapshot.form.conflict;
    }
  };

  // A fullscreen transition invalidates the host's portal ownership.
  const onFullscreen = () => controller.close();
  doc.addEventListener("fullscreenchange", onFullscreen);
  const unsubscribe = controller.subscribe(render);
  render();
  return () => {
    if (disposed) return;
    disposed = true;
    unsubscribe();
    doc.removeEventListener("fullscreenchange", onFullscreen);
    clearDialog();
    releaseToolbar?.();
    releaseToolbar = undefined;
    toolbar.remove();
  };
}
