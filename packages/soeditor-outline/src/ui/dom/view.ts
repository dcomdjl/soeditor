import type { LexicalEditor } from "lexical";

import type {
  OutlineActionResult,
  OutlineHeadingLevel,
  OutlineTextMatchRange,
} from "../../model/types.js";
import {
  createOutlineController,
  type OutlineController,
  type OutlineControllerOptions,
  type OutlineRowViewModel,
  type OutlineViewOptionsPatch,
} from "../../plugins/outline/index.js";

export interface MountOutlineViewCommonOptions {
  /** Connected host container outside the Surface editing root. */
  readonly container: HTMLElement;
  /** Optional close callback; when provided, a close button and Escape-to-close are enabled. */
  readonly onClose?: () => void;
  /** Preserve outline focus when navigating via keyboard/click (default: false). */
  readonly preserveDOMFocusOnNavigate?: boolean;
  /** Show the search filter bar (default: true). */
  readonly showSearch?: boolean;
  /** Show the heading max-level filter select (default: true). */
  readonly showLevelFilter?: boolean;
  /** Show row action buttons (remove / more actions) (default: true). */
  readonly showRowActions?: boolean;
}

export interface MountOutlineViewWithControllerOptions extends MountOutlineViewCommonOptions {
  readonly controller: OutlineController;
  readonly editor?: never;
  readonly controllerOptions?: never;
}

export interface MountOutlineViewWithEditorOptions extends MountOutlineViewCommonOptions {
  readonly editor: LexicalEditor;
  readonly controller?: never;
  readonly controllerOptions?: OutlineControllerOptions;
}

export type MountOutlineViewOptions =
  MountOutlineViewWithControllerOptions | MountOutlineViewWithEditorOptions;

export interface OutlineViewHandle {
  readonly controller: OutlineController;
  readonly element: HTMLElement;
  setViewOptions(patch: OutlineViewOptionsPatch): void;
  focus(): void;
  dispose(): void;
}

const mountedContainers = new WeakSet<HTMLElement>();

function appendHighlightedText(
  doc: Document,
  target: HTMLElement,
  text: string,
  ranges: readonly OutlineTextMatchRange[],
): void {
  if (ranges.length === 0) {
    target.textContent = text;
    return;
  }
  target.textContent = "";
  let cursor = 0;
  for (const range of ranges) {
    const start = Math.max(cursor, Math.min(range.start, text.length));
    const end = Math.max(start, Math.min(range.end, text.length));
    if (start > cursor) {
      target.append(doc.createTextNode(text.slice(cursor, start)));
    }
    if (end > start) {
      const mark = doc.createElement("mark");
      mark.className = "soeditor-outline-match";
      mark.textContent = text.slice(start, end);
      target.append(mark);
    }
    cursor = end;
  }
  if (cursor < text.length) {
    target.append(doc.createTextNode(text.slice(cursor)));
  }
}

export function mountOutlineView(
  options: MountOutlineViewOptions,
): OutlineViewHandle {
  const { container } = options;
  const doc = container.ownerDocument;
  const win = doc.defaultView;
  if (win === null || !container.isConnected) {
    throw new Error(
      "@soeditor/outline view requires a connected host container with a window",
    );
  }
  if (mountedContainers.has(container)) {
    throw new Error(
      "@soeditor/outline view is already mounted in this container",
    );
  }

  const ownsController = options.controller === undefined;
  const controller = ownsController
    ? createOutlineController(options.editor, options.controllerOptions)
    : options.controller;

  if (controller.editor.getRootElement()?.contains(container)) {
    throw new Error(
      "@soeditor/outline view container must be outside the Surface editing root",
    );
  }

  const showSearch = options.showSearch ?? true;
  const showLevelFilter = options.showLevelFilter ?? true;
  const showRowActions = options.showRowActions ?? true;
  const preserveDOMFocusOnNavigate =
    options.preserveDOMFocusOnNavigate ?? false;

  const previousFocus = doc.activeElement;
  const root = doc.createElement("section");
  root.className = "soeditor-outline-ui";

  let active = true;
  let openMenuKey: string | null = null;
  let statusMessage = "";
  const releases: Array<() => void> = [];

  // Header
  const header = doc.createElement("header");
  header.className = "soeditor-outline-header";
  const titleEl = doc.createElement("h2");
  titleEl.className = "soeditor-outline-title";
  const countEl = doc.createElement("span");
  countEl.className = "soeditor-outline-count";
  const numberingButton = doc.createElement("button");
  numberingButton.type = "button";
  numberingButton.className = "soeditor-outline-icon-btn";
  numberingButton.textContent = "#";
  const expandCollapseButton = doc.createElement("button");
  expandCollapseButton.type = "button";
  expandCollapseButton.className = "soeditor-outline-icon-btn";
  header.append(titleEl, countEl, numberingButton, expandCollapseButton);

  let closeButton: HTMLButtonElement | null = null;
  if (options.onClose !== undefined) {
    closeButton = doc.createElement("button");
    closeButton.type = "button";
    closeButton.className = "soeditor-outline-icon-btn";
    closeButton.textContent = "×";
    header.append(closeButton);
  }
  root.append(header);

  // Controls (search + level filter)
  let searchInput: HTMLInputElement | null = null;
  let searchClearButton: HTMLButtonElement | null = null;
  let levelSelect: HTMLSelectElement | null = null;
  if (showSearch || showLevelFilter) {
    const controls = doc.createElement("div");
    controls.className = "soeditor-outline-controls";
    if (showSearch) {
      const searchWrap = doc.createElement("div");
      searchWrap.className = "soeditor-outline-search-wrap";
      searchInput = doc.createElement("input");
      searchInput.type = "search";
      searchInput.className = "soeditor-outline-search-input";
      searchClearButton = doc.createElement("button");
      searchClearButton.type = "button";
      searchClearButton.className =
        "soeditor-outline-icon-btn soeditor-outline-search-clear";
      searchClearButton.textContent = "×";
      searchWrap.append(searchInput, searchClearButton);
      controls.append(searchWrap);
    }
    if (showLevelFilter) {
      levelSelect = doc.createElement("select");
      levelSelect.className = "soeditor-outline-level-select";
      for (const level of [6, 5, 4, 3, 2, 1] as const) {
        const opt = doc.createElement("option");
        opt.value = String(level);
        levelSelect.append(opt);
      }
      controls.append(levelSelect);
    }
    root.append(controls);
  }

  // Banners
  const readonlyBanner = doc.createElement("div");
  readonlyBanner.className =
    "soeditor-outline-banner soeditor-outline-banner-readonly";
  readonlyBanner.hidden = true;
  root.append(readonlyBanner);

  const diagnosticsBanner = doc.createElement("div");
  diagnosticsBanner.className =
    "soeditor-outline-banner soeditor-outline-banner-diagnostics";
  diagnosticsBanner.hidden = true;
  root.append(diagnosticsBanner);

  // Body & tree
  const body = doc.createElement("div");
  body.className = "soeditor-outline-body";
  const emptyBox = doc.createElement("div");
  emptyBox.className = "soeditor-outline-empty";
  const emptyTitle = doc.createElement("p");
  emptyTitle.className = "soeditor-outline-empty-title";
  const emptyHint = doc.createElement("p");
  emptyHint.className = "soeditor-outline-empty-hint";
  emptyBox.append(emptyTitle, emptyHint);

  const treeEl = doc.createElement("ol");
  treeEl.className = "soeditor-outline-tree";
  treeEl.setAttribute("role", "tree");
  body.append(emptyBox, treeEl);
  root.append(body);

  // Live region for action announcements
  const statusEl = doc.createElement("p");
  statusEl.className = "soeditor-outline-status";
  statusEl.setAttribute("role", "status");
  statusEl.setAttribute("aria-live", "polite");
  root.append(statusEl);

  const rowButtonByKey = new Map<string, HTMLButtonElement>();
  let activeRenameInput: HTMLInputElement | null = null;
  let activeRenameSessionId: number | null = null;
  let lastStructuralSignature: string | null = null;

  function announce(message: string): void {
    statusMessage = message;
    statusEl.textContent = message;
  }

  function handleActionResult(
    result: OutlineActionResult,
    successMessage?: string,
  ): void {
    if (result.status === "committed" || result.status === "navigated") {
      if (successMessage !== undefined) {
        announce(successMessage);
      }
      return;
    }
    if (result.reason !== undefined && result.reason.length > 0) {
      announce(result.reason);
    }
  }

  function focusRowButton(key: string | null): void {
    if (key === null) {
      return;
    }
    const button = rowButtonByKey.get(key);
    if (button !== undefined && button.isConnected) {
      button.focus();
    }
  }

  function dispose(): void {
    if (!active) {
      return;
    }
    active = false;
    const errors: unknown[] = [];
    for (const release of releases.reverse()) {
      try {
        release();
      } catch (error) {
        errors.push(error);
      }
    }
    root.remove();
    mountedContainers.delete(container);
    if (errors.length > 0) {
      throw new AggregateError(errors, "@soeditor/outline view cleanup failed");
    }
  }

  function close(): void {
    if (!active) {
      return;
    }
    const hadFocus = root.contains(doc.activeElement);
    dispose();
    if (
      hadFocus &&
      previousFocus instanceof win!.HTMLElement &&
      previousFocus.isConnected
    ) {
      previousFocus.focus();
    }
    options.onClose?.();
  }

  function buildActionMenu(
    row: OutlineRowViewModel,
    labels: ReturnType<OutlineController["getState"]>["view"]["labels"],
  ): HTMLElement {
    const menu = doc.createElement("div");
    menu.className = "soeditor-outline-menu";
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", labels.moreActions);

    const addMenuItem = (
      label: string,
      disabled: boolean,
      danger: boolean,
      onClick: () => void,
    ): void => {
      const item = doc.createElement("button");
      item.type = "button";
      item.className = "soeditor-outline-menu-item";
      item.setAttribute("role", "menuitem");
      item.disabled = disabled;
      if (danger) {
        item.dataset.danger = "true";
      }
      item.textContent = label;
      item.addEventListener("click", (event) => {
        event.stopPropagation();
        openMenuKey = null;
        onClick();
        render();
      });
      menu.append(item);
    };

    addMenuItem(labels.renameHeading, !row.canRename, false, () => {
      handleActionResult(controller.beginRename(row.key));
    });
    addMenuItem(labels.promoteHeading, !row.canPromote, false, () => {
      handleActionResult(
        controller.promoteHeading(row.key, { preserveDOMFocus: true }),
      );
    });
    addMenuItem(labels.demoteHeading, !row.canDemote, false, () => {
      handleActionResult(
        controller.demoteHeading(row.key, { preserveDOMFocus: true }),
      );
    });
    if (row.hasChildren) {
      addMenuItem(labels.promoteSubtree, !row.canPromote, false, () => {
        handleActionResult(
          controller.promoteHeading(row.key, {
            includeSubtree: true,
            preserveDOMFocus: true,
          }),
        );
      });
      addMenuItem(labels.demoteSubtree, !row.canDemote, false, () => {
        handleActionResult(
          controller.demoteHeading(row.key, {
            includeSubtree: true,
            preserveDOMFocus: true,
          }),
        );
      });
    }
    addMenuItem(labels.moveSectionUp, !row.canMoveUp, false, () => {
      handleActionResult(
        controller.moveSectionByStep(row.key, "up", { preserveDOMFocus: true }),
      );
    });
    addMenuItem(labels.moveSectionDown, !row.canMoveDown, false, () => {
      handleActionResult(
        controller.moveSectionByStep(row.key, "down", {
          preserveDOMFocus: true,
        }),
      );
    });
    addMenuItem(labels.copyHeadingLink, !row.canCopyLink, false, () => {
      handleActionResult(controller.copyHeadingLink(row.key));
    });
    addMenuItem(labels.removeFromOutline, !row.canRemove, false, () => {
      handleActionResult(
        controller.removeHeading(row.key, {
          mode: "convert-to-paragraph",
          preserveDOMFocus: true,
        }),
      );
    });
    addMenuItem(labels.deleteSection, !row.canDeleteSection, true, () => {
      handleActionResult(
        controller.removeHeading(row.key, {
          mode: "delete-section",
          preserveDOMFocus: true,
        }),
      );
    });

    return menu;
  }

  function render(): void {
    if (!active) {
      return;
    }
    const state = controller.getState();
    const { view, viewModel, editable, renameSession } = state;
    const { labels } = view;

    if (
      openMenuKey !== null &&
      !viewModel.rows.some((row) => row.key === openMenuKey)
    ) {
      openMenuKey = null;
    }

    root.setAttribute("aria-label", labels.panelTitle);
    titleEl.textContent = labels.panelTitle;
    countEl.textContent = viewModel.hasQuery
      ? `${viewModel.directMatchCount}/${viewModel.totalCount}`
      : String(viewModel.totalCount);

    numberingButton.setAttribute("aria-label", labels.toggleNumbering);
    numberingButton.title = labels.toggleNumbering;
    numberingButton.setAttribute("aria-pressed", String(view.showNumbering));

    const collapseActionLabel = viewModel.allCollapsed
      ? labels.expandAll
      : labels.collapseAll;
    expandCollapseButton.setAttribute("aria-label", collapseActionLabel);
    expandCollapseButton.title = collapseActionLabel;
    expandCollapseButton.textContent = viewModel.allCollapsed ? "+" : "−";
    expandCollapseButton.disabled =
      !viewModel.hasCollapsibleItems || viewModel.hasQuery;

    if (closeButton !== null) {
      closeButton.setAttribute("aria-label", labels.closePanel);
      closeButton.title = labels.closePanel;
    }

    if (searchInput !== null) {
      searchInput.placeholder = labels.searchPlaceholder;
      searchInput.setAttribute("aria-label", labels.searchLabel);
      if (searchInput.value !== view.filterQuery) {
        searchInput.value = view.filterQuery;
      }
    }
    if (searchClearButton !== null) {
      searchClearButton.setAttribute("aria-label", labels.clearSearch);
      searchClearButton.title = labels.clearSearch;
      searchClearButton.hidden = view.filterQuery.length === 0;
    }
    if (levelSelect !== null) {
      levelSelect.setAttribute("aria-label", labels.maxLevelLabel);
      for (const opt of Array.from(levelSelect.options)) {
        const level = Number(opt.value) as OutlineHeadingLevel;
        opt.textContent =
          level === 6 ? labels.allLevels : labels.levelUpTo(level);
      }
      if (levelSelect.value !== String(view.maxLevel)) {
        levelSelect.value = String(view.maxLevel);
      }
    }

    readonlyBanner.hidden = editable;
    readonlyBanner.textContent = labels.readonlyNotice;

    const showDiag = view.showDiagnostics && viewModel.diagnostics.length > 0;
    diagnosticsBanner.hidden = !showDiag;
    if (showDiag) {
      diagnosticsBanner.textContent = labels.diagnosticsSummary(
        viewModel.diagnostics.length,
      );
      diagnosticsBanner.title = viewModel.diagnostics
        .map((diag) => diag.message)
        .join("\n");
    }

    treeEl.setAttribute("aria-label", labels.treeLabel);

    const structuralSignature = JSON.stringify([
      editable,
      view.showNumbering,
      view.filterQuery,
      view.maxLevel,
      openMenuKey,
      renameSession?.sessionId ?? null,
      renameSession?.key ?? null,
      viewModel.rows.map((row) => [
        row.key,
        row.displayText,
        row.depth,
        row.level,
        row.numberLabel,
        row.hasChildren,
        row.expanded,
        row.active,
        row.isEmpty,
        row.renaming,
        row.matchRanges,
        row.diagnostics.length,
        row.canRemove,
        row.canRename,
        row.canPromote,
        row.canDemote,
        row.canMoveUp,
        row.canMoveDown,
      ]),
    ]);

    if (
      lastStructuralSignature === structuralSignature &&
      viewModel.rows.length > 0
    ) {
      if (renameSession !== null && activeRenameInput !== null) {
        if (activeRenameInput.value !== renameSession.draftText) {
          activeRenameInput.value = renameSession.draftText;
        }
      } else {
        for (const row of viewModel.rows) {
          const btn = rowButtonByKey.get(row.key);
          if (btn !== undefined) {
            btn.tabIndex = row.focused ? 0 : -1;
          }
        }
      }
      if (statusMessage.length > 0) {
        statusEl.textContent = statusMessage;
      }
      return;
    }
    lastStructuralSignature = structuralSignature;

    rowButtonByKey.clear();

    if (viewModel.rows.length === 0) {
      emptyBox.hidden = false;
      treeEl.hidden = true;
      treeEl.textContent = "";
      emptyTitle.textContent = viewModel.isFiltered
        ? labels.noMatchesTitle
        : labels.emptyTitle;
      emptyHint.textContent = viewModel.isFiltered
        ? labels.noMatchesHint
        : labels.emptyHint;
      activeRenameInput = null;
      activeRenameSessionId = null;
      return;
    }

    emptyBox.hidden = true;
    treeEl.hidden = false;

    const focusedInsideTree =
      doc.activeElement !== null && treeEl.contains(doc.activeElement);
    const fragment = doc.createDocumentFragment();
    let nextRenameInput: HTMLInputElement | null = null;

    for (const row of viewModel.rows) {
      const li = doc.createElement("li");
      li.setAttribute("role", "none");

      const rowEl = doc.createElement("div");
      rowEl.className = "soeditor-outline-row";
      rowEl.setAttribute("role", "treeitem");
      rowEl.setAttribute("aria-level", String(row.ariaLevel));
      rowEl.setAttribute("aria-posinset", String(row.ariaPosInSet));
      rowEl.setAttribute("aria-setsize", String(row.ariaSetSize));
      rowEl.setAttribute("aria-selected", String(row.active));
      if (row.hasChildren) {
        rowEl.setAttribute("aria-expanded", String(row.expanded));
      }
      rowEl.dataset.key = row.key;
      rowEl.dataset.level = String(row.level);
      rowEl.dataset.active = String(row.active);
      rowEl.dataset.empty = String(row.isEmpty);
      rowEl.dataset.menuOpen = String(openMenuKey === row.key);
      rowEl.style.paddingInlineStart = `calc(6px + ${row.depth} * var(--soeditor-outline-indent-step))`;

      if (row.hasChildren) {
        const toggleBtn = doc.createElement("button");
        toggleBtn.type = "button";
        toggleBtn.className =
          "soeditor-outline-icon-btn soeditor-outline-toggle";
        toggleBtn.tabIndex = -1;
        toggleBtn.disabled = viewModel.hasQuery;
        toggleBtn.textContent = row.expanded ? "▾" : "▸";
        toggleBtn.setAttribute(
          "aria-label",
          row.expanded ? labels.collapseItem : labels.expandItem,
        );
        toggleBtn.addEventListener("click", (event) => {
          event.stopPropagation();
          controller.toggleCollapsed(row.key);
        });
        rowEl.append(toggleBtn);
      } else {
        const spacer = doc.createElement("span");
        spacer.className = "soeditor-outline-toggle-spacer";
        spacer.setAttribute("aria-hidden", "true");
        rowEl.append(spacer);
      }

      if (row.renaming && renameSession !== null) {
        const input = doc.createElement("input");
        input.type = "text";
        input.className = "soeditor-outline-rename-input";
        input.setAttribute("aria-label", labels.renameInputLabel);
        input.value = renameSession.draftText;
        input.addEventListener("input", () => {
          controller.updateRenameDraft(input.value);
        });
        input.addEventListener("keydown", (event) => {
          if (event.isComposing) {
            return;
          }
          if (event.key === "Enter") {
            event.preventDefault();
            event.stopPropagation();
            const result = controller.commitRename({ preserveDOMFocus: true });
            handleActionResult(result);
            focusRowButton(row.key);
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            controller.cancelRename("user-escape");
            focusRowButton(row.key);
          }
        });
        input.addEventListener("blur", () => {
          if (!active) {
            return;
          }
          if (
            controller.getState().renameSession?.sessionId ===
            renameSession.sessionId
          ) {
            controller.commitRename({ preserveDOMFocus: true });
          }
        });
        rowEl.append(input);
        nextRenameInput = input;
      } else {
        const navBtn = doc.createElement("button");
        navBtn.type = "button";
        navBtn.className = "soeditor-outline-row-button";
        navBtn.tabIndex = row.focused ? 0 : -1;
        if (row.active) {
          navBtn.setAttribute("aria-current", "location");
        }
        navBtn.title = row.displayText;

        if (view.showNumbering) {
          const numSpan = doc.createElement("span");
          numSpan.className = "soeditor-outline-number";
          numSpan.textContent = row.numberLabel;
          navBtn.append(numSpan);
        }

        const labelSpan = doc.createElement("span");
        labelSpan.className = "soeditor-outline-row-label";
        appendHighlightedText(doc, labelSpan, row.displayText, row.matchRanges);
        navBtn.append(labelSpan);

        if (row.diagnostics.length > 0) {
          const dot = doc.createElement("span");
          dot.className = "soeditor-outline-diagnostic-dot";
          dot.title = row.diagnostics.map((d) => d.message).join("; ");
          dot.setAttribute("aria-hidden", "true");
          navBtn.append(dot);
        }

        navBtn.addEventListener("focus", () => {
          controller.focusKey(row.key);
        });
        navBtn.addEventListener("click", () => {
          openMenuKey = null;
          handleActionResult(
            controller.navigateTo(row.key, {
              preserveDOMFocus: preserveDOMFocusOnNavigate,
            }),
          );
        });

        rowButtonByKey.set(row.key, navBtn);
        rowEl.append(navBtn);

        if (showRowActions) {
          const actionsWrap = doc.createElement("div");
          actionsWrap.className = "soeditor-outline-row-actions";

          if (row.canRemove) {
            const removeBtn = doc.createElement("button");
            removeBtn.type = "button";
            removeBtn.className = "soeditor-outline-icon-btn";
            removeBtn.tabIndex = -1;
            removeBtn.textContent = "×";
            removeBtn.setAttribute("aria-label", labels.removeFromOutline);
            removeBtn.title = labels.removeFromOutline;
            removeBtn.addEventListener("click", (event) => {
              event.stopPropagation();
              openMenuKey = null;
              handleActionResult(
                controller.removeHeading(row.key, {
                  mode: "convert-to-paragraph",
                  preserveDOMFocus: true,
                }),
              );
            });
            actionsWrap.append(removeBtn);
          }

          const moreBtn = doc.createElement("button");
          moreBtn.type = "button";
          moreBtn.className = "soeditor-outline-icon-btn";
          moreBtn.tabIndex = -1;
          moreBtn.textContent = "⋯";
          moreBtn.setAttribute("aria-label", labels.moreActions);
          moreBtn.setAttribute("aria-haspopup", "menu");
          moreBtn.setAttribute(
            "aria-expanded",
            String(openMenuKey === row.key),
          );
          moreBtn.title = labels.moreActions;
          moreBtn.addEventListener("click", (event) => {
            event.stopPropagation();
            openMenuKey = openMenuKey === row.key ? null : row.key;
            render();
          });
          actionsWrap.append(moreBtn);
          rowEl.append(actionsWrap);
        }
      }

      li.append(rowEl);
      if (openMenuKey === row.key && !row.renaming) {
        li.append(buildActionMenu(row, labels));
      }
      fragment.append(li);
    }

    treeEl.textContent = "";
    treeEl.append(fragment);

    if (nextRenameInput !== null && renameSession !== null) {
      const isNewSession = activeRenameSessionId !== renameSession.sessionId;
      activeRenameInput = nextRenameInput;
      activeRenameSessionId = renameSession.sessionId;
      if (isNewSession) {
        activeRenameInput.focus();
        activeRenameInput.select();
      }
    } else {
      activeRenameInput = null;
      activeRenameSessionId = null;
      if (focusedInsideTree && viewModel.focusedKey !== null) {
        focusRowButton(viewModel.focusedKey);
      }
    }

    if (statusMessage.length > 0) {
      statusEl.textContent = statusMessage;
    }
  }

  // Event wiring
  numberingButton.addEventListener("click", () => {
    const current = controller.getState().view.showNumbering;
    controller.setViewOptions({ showNumbering: !current });
  });

  expandCollapseButton.addEventListener("click", () => {
    if (controller.getState().viewModel.allCollapsed) {
      controller.expandAll();
    } else {
      controller.collapseAll();
    }
  });

  closeButton?.addEventListener("click", close);

  searchInput?.addEventListener("input", () => {
    controller.setFilterQuery(searchInput!.value);
  });

  searchClearButton?.addEventListener("click", () => {
    controller.setFilterQuery("");
    searchInput?.focus();
  });

  levelSelect?.addEventListener("change", () => {
    const parsed = Number(levelSelect!.value);
    if (parsed >= 1 && parsed <= 6) {
      controller.setMaxLevel(parsed as OutlineHeadingLevel);
    }
  });

  const onTreeKeyDown = (event: KeyboardEvent): void => {
    if (event.isComposing) {
      return;
    }
    const state = controller.getState();
    if (state.renameSession !== null) {
      return;
    }
    const focusKey = controller.handleTreeNavigationKey(event.key);
    if (focusKey !== undefined) {
      event.preventDefault();
      focusRowButton(focusKey);
      return;
    }
    const focused = state.focusedKey;
    if (focused === null) return;
    if (
      (event.key === "Enter" || event.key === " ") &&
      event.target === rowButtonByKey.get(focused)
    ) {
      event.preventDefault();
      handleActionResult(
        controller.navigateTo(focused, {
          preserveDOMFocus: preserveDOMFocusOnNavigate,
        }),
      );
    } else if (event.key === "F2") {
      event.preventDefault();
      openMenuKey = null;
      handleActionResult(controller.beginRename(focused));
    }
  };

  const onRootKeyDown = (event: KeyboardEvent): void => {
    if (event.isComposing || event.key !== "Escape") {
      return;
    }
    if (openMenuKey !== null) {
      event.preventDefault();
      const returnKey = openMenuKey;
      openMenuKey = null;
      render();
      focusRowButton(returnKey);
      return;
    }
    if (controller.getState().renameSession !== null) {
      event.preventDefault();
      const returnKey = controller.getState().renameSession!.key;
      controller.cancelRename("user-escape");
      focusRowButton(returnKey);
      return;
    }
    if (
      event.target === searchInput &&
      controller.getState().view.filterQuery.length > 0
    ) {
      event.preventDefault();
      controller.setFilterQuery("");
      return;
    }
    if (options.onClose !== undefined) {
      event.preventDefault();
      close();
    }
  };

  treeEl.addEventListener("keydown", onTreeKeyDown);
  root.addEventListener("keydown", onRootKeyDown);

  mountedContainers.add(container);
  try {
    releases.push(() => {
      treeEl.removeEventListener("keydown", onTreeKeyDown);
      root.removeEventListener("keydown", onRootKeyDown);
    });
    if (ownsController) {
      const unmountController = controller.mount();
      releases.push(() => {
        unmountController();
        controller.dispose();
      });
    }
    releases.push(controller.subscribe(render));
    render();
    container.append(root);
  } catch (error) {
    try {
      dispose();
    } catch (cleanupError) {
      throw new AggregateError(
        [error, cleanupError],
        "@soeditor/outline view mount rollback failed",
      );
    }
    throw error;
  }

  return Object.freeze({
    controller,
    element: root,
    setViewOptions(patch: OutlineViewOptionsPatch) {
      if (!active) {
        return;
      }
      controller.setViewOptions(patch);
    },
    focus() {
      if (!active) {
        return;
      }
      const focused = controller.getState().viewModel.focusedKey;
      if (focused !== null && rowButtonByKey.has(focused)) {
        focusRowButton(focused);
      } else if (searchInput !== null) {
        searchInput.focus();
      } else {
        numberingButton.focus();
      }
    },
    dispose,
  });
}
