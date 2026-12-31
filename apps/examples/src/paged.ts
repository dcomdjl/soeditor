import { $getSelection, $isRangeSelection, type LexicalEditor } from "lexical";
import { isEditorComposing, type EditorSurface } from "@soeditor/core";
import { INSERT_IMAGE_COMMAND } from "@soeditor/image";
import { getOutlineOutput } from "@soeditor/outline";
import {
  $getAllPageSections,
  $getPageStoryAddress,
  getPagesLayoutSummary,
  INSERT_PAGE_BREAK_COMMAND,
  INSERT_SECTION_BREAK_COMMAND,
  matchPageMarginPreset,
  matchPageSizePreset,
  PAGE_MARGIN_PRESETS,
  PAGE_SIZE_PRESETS,
  registerPagesLayoutSummaryListener,
  UPDATE_PAGE_FORMAT_COMMAND,
} from "@soeditor/pages";
import { mountRulerView, type RulerViewHandle } from "@soeditor/ruler/ui/dom";
import type { CanvasSurface } from "@soeditor/surface-canvas";
import { SCROLL_CANVAS_SOURCE_INTO_VIEW_COMMAND } from "@soeditor/surface-canvas/extension";
import "@soeditor/image/styles.css";
import "@soeditor/pages/styles.css";
import "@soeditor/ruler/ui/styles.css";
import "./paged.css";
import { text } from "./language.js";

export { pageExtensions, $insertPagedDocument } from "./page-document.js";

// Verify a raster signature as well as the file picker MIME hint before
// giving the browser a local URL. The decoder checks the remaining bytes.
function matchesRaster(file: File, bytes: Uint8Array) {
  const starts = (prefix: number[], offset = 0) =>
    prefix.every((byte, i) => bytes[offset + i] === byte);
  switch (file.type) {
    case "image/png":
      return starts([137, 80, 78, 71, 13, 10, 26, 10]);
    case "image/jpeg":
      return starts([255, 216, 255]);
    case "image/webp":
      return starts([82, 73, 70, 70]) && starts([87, 69, 66, 80], 8);
    default:
      return false;
  }
}

function $activeSection() {
  const selection = $getSelection();
  return (
    ($isRangeSelection(selection)
      ? $getPageStoryAddress(selection.anchor.getNode())?.section
      : null) ?? $getAllPageSections()[0]
  );
}

export function mountPages(
  editor: LexicalEditor,
  root: HTMLElement,
  current: () => EditorSurface | undefined,
  signal: AbortSignal,
) {
  const main = document.querySelector("main")!;
  main.classList.add("paged");
  const stage = document.querySelector<HTMLElement>("#page-stage")!;
  const outline = document.querySelector<HTMLElement>("#page-outline")!;
  const headings = document.querySelector<HTMLElement>("#headings")!;
  const count = document.querySelector<HTMLElement>("#pages-count")!;
  const h = document.querySelector<HTMLElement>("#ruler-x")!;
  const v = document.querySelector<HTMLElement>("#ruler-y")!;
  const size = document.querySelector<HTMLSelectElement>("#page-size")!;
  const margin = document.querySelector<HTMLSelectElement>("#margins")!;
  const zoom = document.querySelector<HTMLSelectElement>("#zoom")!;
  const message = document.querySelector<HTMLElement>("#page-message")!;
  const picker = document.querySelector<HTMLInputElement>("#photo")!;
  const tools = document.querySelector<HTMLElement>("#page-tools")!;
  const toggle = document.querySelector<HTMLButtonElement>("#outline-toggle")!;
  const rulerToggle =
    document.querySelector<HTMLButtonElement>("#ruler-toggle")!;
  const nav = getOutlineOutput(editor);
  const objectURLs = new Set<string>();
  const small = matchMedia("(max-width: 980px)");
  let ruler: RulerViewHandle | undefined;
  let width = PAGE_SIZE_PRESETS.A4.width;
  let showRuler = true;
  tools.hidden = false;

  function toggleOutline(open: boolean) {
    outline.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
  }
  toggleOutline(!small.matches);
  small.addEventListener("change", () => toggleOutline(!small.matches), {
    signal,
  });
  toggle.addEventListener(
    "click",
    () => toggleOutline(outline.hidden === true),
    { signal },
  );
  function canvas() {
    const surface = current();
    return surface?.kind === "canvas" ? (surface as CanvasSurface) : undefined;
  }
  function alignZoom() {
    const surface = canvas();
    if (!current()) return;
    const fit = Math.max(
      0.25,
      Math.min(1, (root.clientWidth - 28) / (width + (surface ? 40 : 0))),
    );
    const factor = zoom.value === "fit" ? fit : Number(zoom.value) / 100;
    if (surface) {
      if (Math.abs(surface.getZoom() - factor) > 0.0001)
        surface.setZoom(factor);
    } else stage.style.setProperty("--page-scale", String(factor));
    ruler?.setViewOptions({ zoom: factor * 100 });
    zoom.options[0]!.text =
      text("适宽", "Fit") + " " + Math.round(fit * 100) + "%";
  }
  const resize = new ResizeObserver(alignZoom);
  resize.observe(root);
  zoom.addEventListener("change", alignZoom, { signal });
  function syncFormat() {
    const format = editor.read("latest", () =>
      $activeSection()?.getPageFormat(),
    );
    if (!format) return;
    size.value = matchPageSizePreset(format.size) ?? "";
    margin.value = matchPageMarginPreset(format.margins) ?? "custom";
    if (width !== format.size.width) {
      width = format.size.width;
      alignZoom();
    }
  }
  const syncPages = () => {
    const summary = getPagesLayoutSummary(editor);
    count.textContent = summary
      ? text(
          `共 ${summary.pageCount} 页`,
          `${summary.pageCount} ${summary.pageCount === 1 ? "page" : "pages"}`,
        )
      : text("连续纸面", "Continuous");
  };
  const updateOutline = () => {
    const { entries, activeKey } = nav.getSnapshot();
    const buttons = Array.from(headings.querySelectorAll("button"));
    for (const [i, entry] of entries.entries()) {
      const b = buttons[i] ?? document.createElement("button");
      const title = entry.text || text("无标题", "Untitled");
      if (b.textContent !== title) b.textContent = title;
      b.title = title;
      b.dataset.key = entry.key;
      b.style.paddingInlineStart = 14 + 14 * entry.depth + "px";
      if (entry.key === activeKey) b.setAttribute("aria-current", "location");
      else b.removeAttribute("aria-current");
      if (!b.isConnected) headings.append(b);
    }
    for (const b of buttons.slice(entries.length)) b.remove();
  };
  const releases = [
    editor.registerUpdateListener(syncFormat),
    nav.subscribe(updateOutline),
    registerPagesLayoutSummaryListener(editor, syncPages),
  ];
  headings.addEventListener(
    "click",
    (e) => {
      const key = (e.target as HTMLElement).closest("button")?.dataset.key;
      if (!key || isEditorComposing(editor)) return;
      if (nav.navigateTo(key).status !== "navigated") return;
      if (small.matches) toggleOutline(false);
      current()?.focus();
      const surface = canvas();
      if (!surface) {
        editor
          .getElementByKey(key)
          ?.scrollIntoView({ block: "center", inline: "nearest" });
        return;
      }
      editor.dispatchCommand(SCROLL_CANVAS_SOURCE_INTO_VIEW_COMMAND, {
        nodeKey: key,
        scope: "content",
        block: "center",
        inline: "nearest",
      });
    },
    { signal },
  );
  size.addEventListener(
    "change",
    () => {
      editor.dispatchCommand(UPDATE_PAGE_FORMAT_COMMAND, {
        scope: "document",
        format: { size: size.value === "Letter" ? "Letter" : "A4" },
      });
    },
    { signal },
  );
  margin.addEventListener(
    "change",
    () => {
      const value = margin.value;
      if (value === "normal" || value === "moderate" || value === "narrow") {
        editor.dispatchCommand(UPDATE_PAGE_FORMAT_COMMAND, {
          scope: "document",
          format: { margins: PAGE_MARGIN_PRESETS[value] },
        });
      }
    },
    { signal },
  );
  const requestCaret = () =>
    text(
      "请先在正文中放置光标。",
      "Place the caret in the document body first.",
    );
  for (const [id, command] of [
    ["page-break", INSERT_PAGE_BREAK_COMMAND],
    ["section-break", INSERT_SECTION_BREAK_COMMAND],
  ] as const) {
    document.getElementById(id)!.addEventListener(
      "click",
      () => {
        message.textContent =
          !isEditorComposing(editor) &&
          editor.dispatchCommand(command, undefined)
            ? ""
            : requestCaret();
        current()?.focus();
      },
      { signal },
    );
  }
  tools.addEventListener(
    "mousedown",
    (e) => {
      if ((e.target as Element).closest("button")) e.preventDefault();
    },
    { signal },
  );
  const insert = document.querySelector<HTMLButtonElement>("#insert-photo")!;
  insert.addEventListener("click", () => picker.click(), { signal });
  picker.addEventListener(
    "change",
    async () => {
      const file = picker.files?.[0];
      picker.value = "";
      if (!file) return;
      const invalid = text(
        "请选择 8 MB 以内、最长边不超过 4096 像素的 PNG、JPEG 或 WebP。",
        "Choose a PNG, JPEG or WebP up to 8 MB and 4096 pixels per side.",
      );
      message.textContent = "";
      if (
        file.size > 8 * 1024 * 1024 ||
        !["image/png", "image/jpeg", "image/webp"].includes(file.type)
      ) {
        message.textContent = invalid;
        return;
      }
      const url = URL.createObjectURL(file);
      insert.disabled = true;
      const state = editor.getEditorState();
      try {
        const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
        if (signal.aborted) return;
        if (!matchesRaster(file, bytes)) throw new Error("Invalid image");
        const img = new Image();
        img.src = url;
        await img.decode();
        if (signal.aborted) return;
        const { naturalWidth: w, naturalHeight: h } = img;
        if (!w || !h || Math.max(w, h) > 4096) throw new Error("Dimensions");
        if (state !== editor.getEditorState() || isEditorComposing(editor)) {
          message.textContent = requestCaret();
          return;
        }
        const scale = Math.min(1, 420 / w, 360 / h);
        if (
          !editor.dispatchCommand(INSERT_IMAGE_COMMAND, {
            src: url,
            alt: text("本地图片", "Local image"),
            naturalWidth: w,
            naturalHeight: h,
            width: Math.max(24, Math.round(w * scale)),
            height: Math.max(24, Math.round(h * scale)),
            preserveAspectRatio: true,
            fit: "contain",
            layout: "block",
            alignment: "center",
          })
        ) {
          message.textContent = requestCaret();
          return;
        }
        objectURLs.add(url);
        current()?.focus();
      } catch {
        if (!signal.aborted) message.textContent = invalid;
      } finally {
        if (!objectURLs.has(url)) URL.revokeObjectURL(url);
        insert.disabled = false;
      }
    },
    { signal },
  );

  function mountRuler() {
    ruler?.dispose();
    ruler = undefined;
    const surface = current();
    h.hidden = !showRuler;
    v.hidden = !showRuler || surface?.kind !== "canvas";
    rulerToggle.setAttribute("aria-pressed", String(showRuler));
    if (!showRuler || !surface) return;
    ruler = mountRulerView({
      editor,
      horizontalRoot: h,
      ...(surface.kind === "canvas" ? { verticalRoot: v } : {}),
      layoutRoot: stage,
      surfaceMode: surface.kind,
      zoom: (canvas()?.getZoom() ?? 1) * 100,
      unit: "centimeter",
      ...(document.documentElement.lang === "en"
        ? {
            labels: {
              horizontalRuler: "Horizontal ruler",
              verticalRuler: "Vertical ruler",
              pageMarginLeft: "Left margin",
              pageMarginRight: "Right margin",
              pageMarginTop: "Top margin",
              pageMarginBottom: "Bottom margin",
              paragraphStart: "Start indent",
              paragraphFirstLine: "First line",
              paragraphEnd: "End indent",
              headerDistance: "Header distance",
              footerDistance: "Footer distance",
              mixedValue: "Mixed",
              unsupportedInCanvas: "Unavailable in Canvas",
            },
          }
        : {}),
      pageElement: () => {
        const top = root.getBoundingClientRect().top;
        return (
          Array.from(
            root.querySelectorAll<HTMLElement>(
              surface.kind === "canvas"
                ? "canvas[data-soeditor-canvas-target]"
                : ".soeditor-page",
            ),
          ).find((el) => el.getBoundingClientRect().bottom > top) ?? null
        );
      },
    });
  }
  rulerToggle.addEventListener(
    "click",
    () => {
      showRuler = !showRuler;
      mountRuler();
    },
    { signal },
  );
  signal.addEventListener(
    "abort",
    () => {
      resize.disconnect();
      ruler?.dispose();
      for (const release of releases) release();
      for (const url of objectURLs) URL.revokeObjectURL(url);
    },
    { once: true },
  );
  return function render() {
    const captions: Record<string, string> = {
      "outline-toggle": text("大纲", "Outline"),
      "ruler-toggle": text("标尺", "Ruler"),
      "insert-photo": text("插入图片", "Image"),
      "page-break": text("分页符", "Page break"),
      "section-break": text("分节符", "Section break"),
      "outline-title": text("文档大纲", "Document outline"),
    };
    for (const [id, label] of Object.entries(captions))
      document.getElementById(id)!.textContent = label;
    for (const [el, label] of [
      [size, text("纸张大小", "Paper size")],
      [margin, text("页边距", "Margins")],
      [zoom, text("缩放", "Zoom")],
    ] as const)
      el.setAttribute("aria-label", label);
    [
      text("普通边距", "Normal margins"),
      text("适中边距", "Moderate margins"),
      text("窄边距", "Narrow margins"),
      text("自定义边距", "Custom margins"),
    ].forEach((label, i) => (margin.options[i]!.text = label));

    syncFormat();
    syncPages();
    updateOutline();
    mountRuler();
    alignZoom();
  };
}
