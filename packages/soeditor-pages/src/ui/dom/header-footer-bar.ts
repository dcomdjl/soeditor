import type { LexicalEditor } from "lexical";
import {
  RESOLVE_CANVAS_SELECTION_TARGET_COMMAND,
  RESOLVE_CANVAS_TARGET_RECT_COMMAND,
  type CanvasTargetViewportRect,
} from "@soeditor/surface-canvas/extension";
import type { ToolbarRect } from "@soeditor/toolbar";
import { mountToolbar, runToolbarAction } from "@soeditor/toolbar/ui/dom";

import { PAGE_DOM_ATTRIBUTES } from "../../document/dom.js";
import { getPagesLayoutSummary } from "../../headless/layout-summary.js";
import { pageTemplateLabel } from "../../presentation/labels.js";
import type {
  PagesController,
  PagesControllerSnapshot,
} from "../../plugins/pages/types.js";

export interface PagesHeaderFooterBarFeatures {
  readonly showDifferentFirstPage?: boolean;
  readonly showDifferentOddEven?: boolean;
  readonly showLinkToPrevious?: boolean;
  readonly showInsertPageNumber?: boolean;
  readonly showRemoveRegion?: boolean;
  readonly showCloseButton?: boolean;
}

export interface PagesHeaderFooterBarOptions {
  readonly controller: PagesController;
  readonly editor: LexicalEditor;
  /** Surface container used for viewport clipping and Alt+F10 keyboard focus. */
  readonly container: HTMLElement;
  /** Dedicated overlay container outside the Surface-owned editing root. */
  readonly overlayContainer: HTMLElement;
  readonly surfaceMode: "dom" | "canvas";
  /** OEM switches to tailor controls visible in the inline bar. */
  readonly features?: PagesHeaderFooterBarFeatures;
  /** Optional callback to return focus to the active Surface after closing. */
  readonly onRequestFocusEditor?: () => void;
}

const EXTERNAL_BAR_ATTRIBUTE = "data-soeditor-page-external-bar";

/**
 * Google-Docs-style inline header/footer context bar shared across DOM and
 * Canvas surfaces. Zero DOM globals are touched at module import time; all
 * elements and listeners live strictly between mount and cleanup.
 */
export function mountPagesHeaderFooterBar(
  options: PagesHeaderFooterBarOptions,
): () => void {
  const {
    controller,
    editor,
    container,
    overlayContainer,
    surfaceMode,
    onRequestFocusEditor,
  } = options;
  const features: Required<PagesHeaderFooterBarFeatures> = {
    showDifferentFirstPage: options.features?.showDifferentFirstPage !== false,
    showDifferentOddEven: options.features?.showDifferentOddEven !== false,
    showLinkToPrevious: options.features?.showLinkToPrevious !== false,
    showInsertPageNumber: options.features?.showInsertPageNumber !== false,
    showRemoveRegion: options.features?.showRemoveRegion !== false,
    showCloseButton: options.features?.showCloseButton !== false,
  };

  if (!overlayContainer.isConnected || !container.isConnected) {
    throw new Error(
      "Pages header/footer bar requires connected container and overlayContainer",
    );
  }
  const doc = overlayContainer.ownerDocument;
  if (doc !== container.ownerDocument) {
    throw new Error(
      "Pages header/footer bar container and overlayContainer must share one document",
    );
  }

  let disposed = false;
  let optionsMenuOpen = false;
  let currentToolbarCleanup: (() => void) | null = null;
  let currentPreferredSide: "top" | "bottom" | null = null;
  let markedRootElement: HTMLElement | null = null;

  const toolbarElement = doc.createElement("div");
  toolbarElement.className = "soeditor-pages-hf-bar";
  toolbarElement.setAttribute("role", "toolbar");
  toolbarElement.setAttribute("data-soeditor-pages-hf-bar", "");
  toolbarElement.hidden = true;
  overlayContainer.append(toolbarElement);

  const restoreRootFlag = (): void => {
    if (markedRootElement !== null) {
      markedRootElement.removeAttribute(EXTERNAL_BAR_ATTRIBUTE);
      markedRootElement = null;
    }
  };

  const syncRootFlag = (): void => {
    if (surfaceMode !== "dom") return;
    const root = editor.getRootElement();
    if (root === markedRootElement) return;
    restoreRootFlag();
    if (root !== null) {
      root.setAttribute(EXTERNAL_BAR_ATTRIBUTE, "true");
      markedRootElement = root;
    }
  };

  const getAnchorRect = (): ToolbarRect | null => {
    if (disposed) return null;
    const snapshot = controller.getSnapshot();
    if (
      snapshot === null ||
      !snapshot.isEditable ||
      (snapshot.activeRegion.kind !== "header" &&
        snapshot.activeRegion.kind !== "footer")
    ) {
      return null;
    }
    const regionKind = snapshot.activeRegion.kind;

    if (surfaceMode === "dom") {
      const sectionKey = snapshot.activeRegion.sectionKey;
      if (sectionKey === null) return null;
      const pageDOM = editor.getElementByKey(sectionKey);
      if (pageDOM === null) return null;
      const attr =
        regionKind === "header"
          ? PAGE_DOM_ATTRIBUTES.header
          : PAGE_DOM_ATTRIBUTES.footer;
      const strip = pageDOM.querySelector<HTMLElement>(`[${attr}]`);
      if (strip === null) return null;
      const rect = strip.getBoundingClientRect();
      if (rect.width <= 0 && rect.height <= 0) return null;
      // Anchor a thin line at the boundary separating header/footer from body.
      const boundaryY = regionKind === "header" ? rect.bottom : rect.top;
      return {
        x: rect.left,
        y: boundaryY,
        width: rect.width,
        height: 1,
      };
    }

    // Canvas mode: resolve exact accepted page rect + region boundary.
    let targetId: string | null = null;
    editor.dispatchCommand(RESOLVE_CANVAS_SELECTION_TARGET_COMMAND, {
      resolve: (address) => {
        targetId = address.targetId;
      },
    });
    const summary = getPagesLayoutSummary(editor);
    const pageSummary =
      (targetId !== null
        ? summary?.pages.find((page) => page.id === targetId)
        : undefined) ??
      summary?.pages.find(
        (page) => page.id === snapshot.pageLocation?.targetId,
      );
    if (pageSummary === undefined) return null;

    let targetRect: CanvasTargetViewportRect | null = null;
    editor.dispatchCommand(RESOLVE_CANVAS_TARGET_RECT_COMMAND, {
      targetId: pageSummary.id,
      resolve: (rect) => {
        targetRect = rect;
      },
    });
    if (targetRect === null) return null;
    const resolvedTarget = targetRect as CanvasTargetViewportRect;
    const boundaryOffset =
      regionKind === "header" ? pageSummary.bodyTop : pageSummary.bodyBottom;
    const boundaryY = resolvedTarget.y + boundaryOffset * resolvedTarget.zoom;
    return {
      x: resolvedTarget.x,
      y: boundaryY,
      width: resolvedTarget.width,
      height: 1,
    };
  };

  const ensureToolbarMounted = (preferredSide: "top" | "bottom"): void => {
    if (
      currentToolbarCleanup !== null &&
      currentPreferredSide === preferredSide
    ) {
      return;
    }
    currentToolbarCleanup?.();
    currentPreferredSide = preferredSide;
    currentToolbarCleanup = mountToolbar({
      element: toolbarElement,
      container,
      preferredSide,
      preferredAlignment: "start",
      gap: 6,
      getAnchorRect,
      onClose: () => {
        optionsMenuOpen = false;
        controller.exitRegion();
        onRequestFocusEditor?.();
      },
    });
  };

  const render = (): void => {
    if (disposed) return;
    syncRootFlag();
    const snapshot = controller.getSnapshot();
    const isActive =
      snapshot !== null &&
      snapshot.isEditable &&
      snapshot.activeSection !== null &&
      (snapshot.activeRegion.kind === "header" ||
        snapshot.activeRegion.kind === "footer");

    if (!isActive || snapshot === null || snapshot.activeSection === null) {
      optionsMenuOpen = false;
      toolbarElement.hidden = true;
      currentToolbarCleanup?.();
      currentToolbarCleanup = null;
      currentPreferredSide = null;
      return;
    }

    const regionKind = snapshot.activeRegion.kind as "header" | "footer";
    const labels = snapshot.labels;
    toolbarElement.setAttribute(
      "aria-label",
      regionKind === "header" ? labels.header : labels.footer,
    );
    toolbarElement.hidden = false;
    renderBarContent(
      doc,
      toolbarElement,
      snapshot,
      regionKind,
      surfaceMode,
      features,
      optionsMenuOpen,
      {
        toggleOptionsMenu: () => {
          optionsMenuOpen = !optionsMenuOpen;
          render();
        },
        closeOptionsMenu: () => {
          if (!optionsMenuOpen) return;
          optionsMenuOpen = false;
          render();
        },
        runAction: (fn: () => void) => {
          runToolbarAction(toolbarElement, fn);
        },
        onExit: () => {
          optionsMenuOpen = false;
          controller.exitRegion();
          onRequestFocusEditor?.();
        },
        controller,
      },
    );
    ensureToolbarMounted(regionKind === "header" ? "bottom" : "top");
  };

  const onDocumentPointerDown = (event: PointerEvent): void => {
    if (!optionsMenuOpen) return;
    const target = event.target as Node | null;
    if (target !== null && toolbarElement.contains(target)) {
      return;
    }
    optionsMenuOpen = false;
    render();
  };

  doc.addEventListener("pointerdown", onDocumentPointerDown, true);
  const unsubscribe = controller.subscribe(render);
  const unregisterRoot = editor.registerRootListener(() => {
    syncRootFlag();
    render();
  });

  render();

  return () => {
    if (disposed) return;
    disposed = true;
    const errors: unknown[] = [];
    for (const cleanup of [
      () => doc.removeEventListener("pointerdown", onDocumentPointerDown, true),
      unregisterRoot,
      unsubscribe,
      () => currentToolbarCleanup?.(),
      () => toolbarElement.remove(),
      restoreRootFlag,
    ]) {
      try {
        cleanup();
      } catch (error) {
        errors.push(error);
      }
    }
    currentToolbarCleanup = null;
    currentPreferredSide = null;
    if (errors.length > 0) {
      throw new AggregateError(
        errors,
        "Pages header/footer bar cleanup failed",
      );
    }
  };
}

function renderBarContent(
  doc: Document,
  root: HTMLElement,
  snapshot: PagesControllerSnapshot,
  regionKind: "header" | "footer",
  surfaceMode: "dom" | "canvas",
  features: Required<PagesHeaderFooterBarFeatures>,
  optionsMenuOpen: boolean,
  actions: {
    readonly toggleOptionsMenu: () => void;
    readonly closeOptionsMenu: () => void;
    readonly runAction: (fn: () => void) => void;
    readonly onExit: () => void;
    readonly controller: PagesController;
  },
): void {
  const section = snapshot.activeSection!;
  const labels = snapshot.labels;
  const activeTemplateId = snapshot.activeRegion.templateId ?? "default";
  const children: HTMLElement[] = [];

  // 1. Region identity badge
  const badge = doc.createElement("span");
  badge.className = "soeditor-pages-hf-badge";
  badge.textContent =
    snapshot.activeRegion.guideLabel ??
    (regionKind === "header" ? labels.header : labels.footer);
  children.push(badge);

  // 2. Variant switcher in DOM mode when multiple variants are enabled
  if (surfaceMode === "dom" && section.enabledTemplates.length > 1) {
    const group = doc.createElement("div");
    group.className = "soeditor-pages-hf-variants";
    for (const templateId of section.enabledTemplates) {
      const btn = doc.createElement("button");
      btn.type = "button";
      btn.className = "soeditor-pages-hf-btn";
      btn.setAttribute("aria-pressed", String(templateId === activeTemplateId));
      btn.tabIndex = -1;
      btn.textContent = pageTemplateLabel(
        labels,
        regionKind,
        templateId,
        section.templateOptions,
      );
      btn.addEventListener("mousedown", (event) => event.preventDefault());
      btn.addEventListener("click", () => {
        actions.runAction(() => {
          actions.controller.enterRegion(regionKind, templateId);
        });
      });
      group.append(btn);
    }
    children.push(group);
  }

  // 3. Inline checkboxes (Google Docs style)
  if (
    features.showDifferentFirstPage &&
    snapshot.capabilities.canModifyPageSetup
  ) {
    children.push(
      createToggleCheckbox(
        doc,
        labels.differentFirstPage,
        section.templateOptions.differentFirstPage,
        (checked) => {
          actions.runAction(() => {
            actions.controller.updateTemplateOptions({
              differentFirstPage: checked,
            });
          });
        },
      ),
    );
  }

  const canLink =
    regionKind === "header"
      ? snapshot.capabilities.canLinkHeaderToPrevious
      : snapshot.capabilities.canLinkFooterToPrevious;
  if (features.showLinkToPrevious && canLink) {
    const isLinked =
      regionKind === "header"
        ? section.headerLinkedToPrevious
        : section.footerLinkedToPrevious;
    children.push(
      createToggleCheckbox(
        doc,
        labels.linkedToPrevious,
        isLinked,
        (checked) => {
          actions.runAction(() => {
            actions.controller.setRegionLink(regionKind, checked);
          });
        },
      ),
    );
  }

  // 4. Options dropdown (differentOddEven, insert page number, remove region)
  const hasMenuItems =
    (features.showDifferentOddEven &&
      snapshot.capabilities.canModifyPageSetup) ||
    (features.showInsertPageNumber &&
      snapshot.capabilities.canInsertPageField) ||
    features.showRemoveRegion;

  if (hasMenuItems) {
    const menuWrapper = doc.createElement("div");
    menuWrapper.className = "soeditor-pages-hf-menu-wrap";

    const trigger = doc.createElement("button");
    trigger.type = "button";
    trigger.className = "soeditor-pages-hf-btn";
    trigger.setAttribute("aria-haspopup", "menu");
    trigger.setAttribute("aria-expanded", String(optionsMenuOpen));
    trigger.tabIndex = 0;
    trigger.textContent = `${labels.options} ▾`;
    trigger.addEventListener("mousedown", (event) => event.preventDefault());
    trigger.addEventListener("click", () => actions.toggleOptionsMenu());
    menuWrapper.append(trigger);

    if (optionsMenuOpen) {
      const menu = doc.createElement("div");
      menu.className = "soeditor-pages-hf-menu";
      menu.setAttribute("role", "menu");

      if (
        features.showDifferentOddEven &&
        snapshot.capabilities.canModifyPageSetup
      ) {
        const oddEvenItem = createMenuItem(
          doc,
          `${section.templateOptions.differentOddEven ? "✓ " : ""}${labels.differentOddEven}`,
          () => {
            actions.closeOptionsMenu();
            actions.runAction(() => {
              actions.controller.updateTemplateOptions({
                differentOddEven: !section.templateOptions.differentOddEven,
              });
            });
          },
        );
        menu.append(oddEvenItem);
      }

      if (
        features.showInsertPageNumber &&
        snapshot.capabilities.canInsertPageField
      ) {
        menu.append(
          createMenuItem(doc, `插入${labels.fields["page-number"]}`, () => {
            actions.closeOptionsMenu();
            actions.runAction(() => {
              actions.controller.insertPageField({ kind: "page-number" });
            });
          }),
          createMenuItem(doc, `插入${labels.fields["total-pages"]}`, () => {
            actions.closeOptionsMenu();
            actions.runAction(() => {
              actions.controller.insertPageField({ kind: "total-pages" });
            });
          }),
        );
      }

      if (features.showRemoveRegion) {
        const removeLabel =
          regionKind === "header" ? labels.removeHeader : labels.removeFooter;
        const removeItem = createMenuItem(doc, removeLabel, () => {
          actions.closeOptionsMenu();
          actions.controller.removeRegion(regionKind, activeTemplateId);
        });
        removeItem.classList.add("soeditor-pages-hf-menu-item--danger");
        menu.append(removeItem);
      }

      menuWrapper.append(menu);
    }

    children.push(menuWrapper);
  }

  // 5. Close button
  if (features.showCloseButton) {
    const closeBtn = doc.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "soeditor-pages-hf-btn soeditor-pages-hf-close";
    closeBtn.tabIndex = hasMenuItems ? -1 : 0;
    closeBtn.textContent = labels.closeRegion;
    closeBtn.addEventListener("mousedown", (event) => event.preventDefault());
    closeBtn.addEventListener("click", () => actions.onExit());
    children.push(closeBtn);
  }

  root.replaceChildren(...children);
}

function createToggleCheckbox(
  doc: Document,
  labelText: string,
  checked: boolean,
  onChange: (checked: boolean) => void,
): HTMLElement {
  const label = doc.createElement("label");
  label.className = "soeditor-pages-hf-checkbox";
  const input = doc.createElement("input");
  input.type = "checkbox";
  input.checked = checked;
  input.tabIndex = -1;
  input.addEventListener("mousedown", (event) => event.preventDefault());
  input.addEventListener("change", () => onChange(input.checked));
  const span = doc.createElement("span");
  span.textContent = labelText;
  label.append(input, span);
  return label;
}

function createMenuItem(
  doc: Document,
  label: string,
  onClick: () => void,
): HTMLButtonElement {
  const item = doc.createElement("button");
  item.type = "button";
  item.className = "soeditor-pages-hf-menu-item";
  item.setAttribute("role", "menuitem");
  item.tabIndex = -1;
  item.textContent = label;
  item.addEventListener("mousedown", (event) => event.preventDefault());
  item.addEventListener("click", onClick);
  return item;
}
