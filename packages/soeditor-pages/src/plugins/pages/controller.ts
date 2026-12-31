import {
  HISTORY_PUSH_TAG,
  SKIP_DOM_SELECTION_TAG,
  type LexicalEditor,
} from "lexical";
import { RESOLVE_CANVAS_SELECTION_TARGET_COMMAND } from "@soeditor/surface-canvas/extension";

import {
  CONFIGURE_PAGE_NUMBERS_COMMAND,
  EDIT_PAGE_REGION_COMMAND,
  EXIT_PAGE_REGION_COMMAND,
  INSERT_BLANK_PAGE_COMMAND,
  INSERT_PAGE_BREAK_COMMAND,
  INSERT_PAGE_FIELD_COMMAND,
  INSERT_SECTION_BREAK_COMMAND,
  MERGE_PAGE_SECTION_COMMAND,
  REMOVE_PAGE_REGION_COMMAND,
  SET_BLOCK_PAGINATION_POLICY_COMMAND,
  SET_PAGE_REGION_LINK_COMMAND,
  UPDATE_PAGE_COLUMNS_COMMAND,
  UPDATE_PAGE_FORMAT_COMMAND,
  UPDATE_PAGE_NUMBERING_COMMAND,
  UPDATE_PAGE_SECTION_START_COMMAND,
  UPDATE_PAGE_TEMPLATE_OPTIONS_COMMAND,
  type ConfigurePageNumbersPayload,
  type PagesApplyScope,
} from "../../commands.js";
import {
  $getPageTemplateIds,
  type PageSectionNode,
} from "../../document/page-section-node.js";
import {
  $getAllPageSections,
  $getPageSectionIndex,
  $resolveEffectivePageRegion,
} from "../../document/section-inheritance.js";
import { $getPagesActiveEditingRegion } from "../../editing/active-region.js";
import { getPagesRuntimeConfig } from "../../editing/policy-registry.js";
import { $resolveSelectedSection } from "../../editing/section-editing.js";
import type { PageFieldInput } from "../../fields/page-field-model.js";
import {
  getPagesLayoutSummary,
  getPagesSectionRegionMetrics,
  registerPagesLayoutSummaryListener,
} from "../../headless/layout-summary.js";
import { pageColumnsEqual, pageColumnWidth } from "../../model/page-columns.js";
import {
  PAGE_MARGIN_PRESETS,
  PAGE_SIZE_PRESETS,
  matchPageMarginPreset,
  matchPageSizePreset,
  normalizePageFormat,
  orientationForSize,
  pageFormatsEqual,
  unitToCssPixels,
  type PageFormatInput,
  type PageLengthUnit,
} from "../../model/page-format.js";
import { pageNumberingsEqual } from "../../model/page-numbering.js";
import {
  DEFAULT_PAGES_EDITING_POLICY,
  isPageBreakEditingAllowed,
  isPageRegionEditingAllowed,
  isPageSectionModificationAllowed,
  isPageSetupModificationAllowed,
} from "../../model/page-policy.js";
import {
  DEFAULT_PAGE_TEMPLATE_ID,
  isPageRegionLinkedToPrevious,
  pageTemplateOptionsEqual,
} from "../../model/page-template.js";
import type { BlockPaginationPolicyInput } from "../../pagination/block-pagination-policy.js";
import {
  DEFAULT_PAGES_LABELS,
  formatActiveRegionGuideLabel,
  getPagesLabelsForEditor,
} from "../../presentation/labels.js";
import type {
  PagesActionErrorCode,
  PagesActionResult,
  PagesActiveRegionSnapshot,
  PagesCapabilities,
  PagesController,
  PagesControllerOptions,
  PagesControllerSnapshot,
  PagesPageLocationSnapshot,
  PagesRegionWarning,
  PagesSectionSnapshot,
} from "./types.js";

const OK_RESULT: PagesActionResult = Object.freeze({ ok: true });

function fail(code: PagesActionErrorCode, message: string): PagesActionResult {
  return Object.freeze({ ok: false, code, message });
}

interface ListenerLease {
  readonly listener: () => void;
  active: boolean;
}

/**
 * Framework-agnostic Pages interaction controller (zero React/Vue/DOM runtime
 * dependencies). Designed for OEM hosts to drive custom page-setup dialogs,
 * ribbons, status bars, and header/footer inline toolbars over one source of
 * truth.
 */
export function createPagesController(
  editor: LexicalEditor,
  options: PagesControllerOptions = {},
): PagesController {
  const defaultUnit: PageLengthUnit = options.defaultUnit ?? "mm";
  const listeners = new Set<ListenerLease>();
  let mounted = false;
  let disposed = false;
  let mountCleanup: (() => void) | null = null;
  let currentSnapshot: PagesControllerSnapshot | null = null;

  const computeSnapshot = (): PagesControllerSnapshot | null => {
    if (disposed) {
      return null;
    }
    const runtimeConfig = getPagesRuntimeConfig(editor);
    const policy = runtimeConfig?.editingPolicy ?? DEFAULT_PAGES_EDITING_POLICY;
    const labels = getPagesLabelsForEditor(editor);
    const sizePresets = runtimeConfig?.sizePresets ?? PAGE_SIZE_PRESETS;
    const marginPresets = runtimeConfig?.marginPresets ?? PAGE_MARGIN_PRESETS;
    const isEditable = editor.isEditable();
    const summary = getPagesLayoutSummary(editor);

    const stateData = editor.read("latest", () => {
      const sections = $getAllPageSections();
      const sectionCount = sections.length;
      if (sectionCount === 0) {
        return {
          isPaged: false as const,
          sectionCount: 0,
          activeSection: null,
          activeRegion: emptyActiveRegion(),
          capabilities: emptyCapabilities(),
        };
      }
      const selectedSection = $resolveSelectedSection() ?? sections[0]!;
      const sectionIndex = Math.max(0, $getPageSectionIndex(selectedSection));
      const format = selectedSection.getPageFormat();
      const columns = selectedSection.getPageColumns();
      const sectionStart = selectedSection.getSectionStart();
      const templateOptions = selectedSection.getPageTemplateOptions();
      const numbering = selectedSection.getPageNumbering();
      const enabledTemplates = $getPageTemplateIds(selectedSection);
      const headerLinkedToPrevious = isPageRegionLinkedToPrevious(
        templateOptions,
        "header",
        sectionIndex,
      );
      const footerLinkedToPrevious = isPageRegionLinkedToPrevious(
        templateOptions,
        "footer",
        sectionIndex,
      );

      const activeSection: PagesSectionSnapshot = Object.freeze({
        sectionKey: selectedSection.getKey(),
        sectionIndex,
        sectionNumber: sectionIndex + 1,
        format,
        columns,
        sectionStart,
        templateOptions,
        numbering,
        orientation: orientationForSize(format.size),
        sizePreset: matchPageSizePreset(format.size, sizePresets) ?? "custom",
        marginPreset:
          matchPageMarginPreset(format.margins, marginPresets) ?? "custom",
        enabledTemplates,
        headerLinkedToPrevious,
        footerLinkedToPrevious,
      });

      const active = $getPagesActiveEditingRegion();
      const activeRegion = buildActiveRegionSnapshot(
        active,
        selectedSection,
        sectionIndex,
        sectionCount,
        labels,
      );

      const policyContext = {
        sectionKey: selectedSection.getKey(),
        sectionIndex,
      };
      const canEditHeader =
        isEditable &&
        isPageRegionEditingAllowed(policy, {
          ...policyContext,
          region: "header",
        });
      const canEditFooter =
        isEditable &&
        isPageRegionEditingAllowed(policy, {
          ...policyContext,
          region: "footer",
        });
      const canModifyPageSetup =
        isEditable && isPageSetupModificationAllowed(policy, policyContext);
      const canModifySections =
        isEditable && isPageSectionModificationAllowed(policy, policyContext);
      const canEditPageBreaks =
        isEditable &&
        active.kind === "body" &&
        isPageBreakEditingAllowed(policy, { ...policyContext, region: "body" });
      const canInsertPageField =
        isEditable && (active.kind === "header" || active.kind === "footer");

      const capabilities: PagesCapabilities = Object.freeze({
        canEditHeader,
        canEditFooter,
        canModifyPageSetup,
        canModifySections,
        canEditPageBreaks,
        canInsertPageField,
        canLinkHeaderToPrevious: canEditHeader && sectionIndex > 0,
        canLinkFooterToPrevious: canEditFooter && sectionIndex > 0,
        canMergeWithPreviousSection: canModifySections && sectionIndex > 0,
      });

      return {
        isPaged: true as const,
        sectionCount,
        activeSection,
        activeRegion,
        capabilities,
      };
    });

    const pageLocation = resolvePageLocation(
      editor,
      summary,
      stateData.activeSection?.sectionKey ?? null,
    );
    const regionWarning = resolveRegionWarning(editor, stateData.activeSection);

    const next: PagesControllerSnapshot = Object.freeze({
      isPaged: stateData.isPaged,
      isEditable,
      defaultUnit,
      sectionCount: stateData.sectionCount,
      pageCount: summary?.pageCount ?? null,
      activeSection: stateData.activeSection,
      activeRegion: stateData.activeRegion,
      pageLocation,
      regionWarning,
      capabilities: stateData.capabilities,
      sizePresets,
      marginPresets,
      labels,
    });

    if (currentSnapshot !== null && snapshotsEqual(currentSnapshot, next)) {
      return currentSnapshot;
    }
    return next;
  };

  const refresh = (): void => {
    if (disposed) return;
    const next = computeSnapshot();
    if (next === currentSnapshot) {
      return;
    }
    currentSnapshot = next;
    for (const lease of [...listeners]) {
      if (!lease.active) continue;
      try {
        lease.listener();
      } catch {
        // Isolate subscriber errors.
      }
    }
  };

  const requireActiveSection = ():
    | Readonly<{
        ok: true;
        section: PagesSectionSnapshot;
        snapshot: PagesControllerSnapshot;
      }>
    | Readonly<{ ok: false; result: PagesActionResult }> => {
    if (disposed) {
      return { ok: false, result: fail("DISPOSED", "控制器已释放") };
    }
    const snapshot = currentSnapshot ?? computeSnapshot();
    if (
      snapshot === null ||
      !snapshot.isPaged ||
      snapshot.activeSection === null
    ) {
      return {
        ok: false,
        result: fail("NOT_PAGED", "当前文档未处于分页模式"),
      };
    }
    if (!snapshot.isEditable) {
      return { ok: false, result: fail("READONLY", "文档当前为只读") };
    }
    return { ok: true, section: snapshot.activeSection, snapshot };
  };

  const runPreserveFocus = (fn: () => boolean): boolean => {
    let applied = false;
    editor.update(
      () => {
        applied = fn();
      },
      { discrete: true, tag: [HISTORY_PUSH_TAG, SKIP_DOM_SELECTION_TAG] },
    );
    return applied;
  };

  const runDiscrete = (fn: () => boolean): boolean => {
    let applied = false;
    editor.update(
      () => {
        applied = fn();
      },
      { discrete: true },
    );
    return applied;
  };

  const updateFormatInternal = (
    format: PageFormatInput,
    scope: PagesApplyScope = "section",
  ): PagesActionResult => {
    const check = requireActiveSection();
    if (!check.ok) return check.result;
    if (!check.snapshot.capabilities.canModifyPageSetup) {
      return fail("POLICY_DENIED", "当前策略不允许修改页面设置");
    }
    const current = check.section.format;
    try {
      const candidate = normalizePageFormat({
        size: format.size ?? current.size,
        orientation:
          format.orientation ??
          (format.size === undefined
            ? orientationForSize(current.size)
            : typeof format.size === "string"
              ? orientationForSize(current.size)
              : orientationForSize(format.size)),
        margins:
          format.margins === undefined
            ? current.margins
            : { ...current.margins, ...format.margins },
        headerDistance: format.headerDistance ?? current.headerDistance,
        footerDistance: format.footerDistance ?? current.footerDistance,
        pageColor:
          format.pageColor === undefined ? current.pageColor : format.pageColor,
      });
      pageColumnWidth(candidate, check.section.columns);
    } catch {
      return fail(
        "INVALID_VALUE",
        "设置超出范围：请保留正文空间及合理的页眉页脚距离",
      );
    }
    const ok = runPreserveFocus(() =>
      editor.dispatchCommand(UPDATE_PAGE_FORMAT_COMMAND, {
        sectionKey: check.section.sectionKey,
        scope,
        format,
      }),
    );
    return ok ? OK_RESULT : fail("POLICY_DENIED", "无法应用页面格式设置");
  };

  const controller: PagesController = Object.freeze<PagesController>({
    getSnapshot() {
      if (disposed) return null;
      if (currentSnapshot === null) {
        currentSnapshot = computeSnapshot();
      }
      return currentSnapshot;
    },
    subscribe(listener: () => void) {
      if (typeof listener !== "function") {
        throw new TypeError("PagesController listener must be a function");
      }
      if (disposed) {
        return () => {};
      }
      const lease: ListenerLease = { listener, active: true };
      listeners.add(lease);
      return () => {
        if (!lease.active) return;
        lease.active = false;
        listeners.delete(lease);
      };
    },
    mount() {
      if (disposed) {
        throw new Error("Cannot mount a disposed PagesController");
      }
      if (mounted) {
        throw new Error("PagesController is already mounted");
      }
      mounted = true;
      let activeMount = true;
      const cleanups: Array<() => void> = [];
      const unmount = (): void => {
        if (!activeMount) return;
        activeMount = false;
        mounted = false;
        if (mountCleanup === unmount) {
          mountCleanup = null;
        }
        const errors: unknown[] = [];
        for (const cleanup of cleanups.reverse()) {
          try {
            cleanup();
          } catch (error) {
            errors.push(error);
          }
        }
        if (errors.length > 0) {
          throw new AggregateError(errors, "PagesController unmount failed");
        }
      };
      try {
        cleanups.push(editor.registerUpdateListener(refresh));
        cleanups.push(editor.registerEditableListener(refresh));
        cleanups.push(registerPagesLayoutSummaryListener(editor, refresh));
        mountCleanup = unmount;
        refresh();
      } catch (error) {
        try {
          unmount();
        } catch (cleanupError) {
          throw new AggregateError(
            [error, cleanupError],
            "PagesController mount failed",
          );
        }
        throw error;
      }
      return unmount;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      try {
        mountCleanup?.();
      } finally {
        mountCleanup = null;
        mounted = false;
        currentSnapshot = null;
        listeners.clear();
      }
    },
    updateFormat(format, opts) {
      return updateFormatInternal(format, opts?.scope);
    },
    setPageSizePreset(presetName, opts) {
      const check = requireActiveSection();
      if (!check.ok) return check.result;
      const preset = check.snapshot.sizePresets[presetName];
      if (preset === undefined) {
        return fail("INVALID_VALUE", `未知纸张规格：${presetName}`);
      }
      return updateFormatInternal(
        {
          size: preset,
          orientation: check.section.orientation,
        },
        opts?.scope,
      );
    },
    setOrientation(orientation, opts) {
      return updateFormatInternal({ orientation }, opts?.scope);
    },
    setMarginPreset(presetName, opts) {
      const check = requireActiveSection();
      if (!check.ok) return check.result;
      const preset = check.snapshot.marginPresets[presetName];
      if (preset === undefined) {
        return fail("INVALID_VALUE", `未知页边距预设：${presetName}`);
      }
      return updateFormatInternal({ margins: preset }, opts?.scope);
    },
    setMargin(side, value, unit = defaultUnit, opts) {
      if (!Number.isFinite(value) || value < 0) {
        return fail("INVALID_VALUE", "请输入有效的非负页边距");
      }
      const pixels = unitToCssPixels(value, unit);
      return updateFormatInternal({ margins: { [side]: pixels } }, opts?.scope);
    },
    setRegionDistance(region, value, unit = defaultUnit, opts) {
      if (!Number.isFinite(value) || value < 0) {
        return fail("INVALID_VALUE", "请输入有效的非负距离");
      }
      const pixels = unitToCssPixels(value, unit);
      return updateFormatInternal(
        region === "header"
          ? { headerDistance: pixels }
          : { footerDistance: pixels },
        opts?.scope,
      );
    },
    setPageColor(color, opts) {
      return updateFormatInternal({ pageColor: color }, opts?.scope);
    },
    updateColumns(columns, opts) {
      const check = requireActiveSection();
      if (!check.ok) return check.result;
      if (!check.snapshot.capabilities.canModifyPageSetup) {
        return fail("POLICY_DENIED", "当前策略不允许修改分栏");
      }
      try {
        pageColumnWidth(check.section.format, {
          count: columns.count ?? check.section.columns.count,
          gap: columns.gap ?? check.section.columns.gap,
        });
      } catch {
        return fail("INVALID_VALUE", "分栏数或栏间距超出可用纸张宽度");
      }
      const ok = runPreserveFocus(() =>
        editor.dispatchCommand(UPDATE_PAGE_COLUMNS_COMMAND, {
          sectionKey: check.section.sectionKey,
          scope: opts?.scope ?? "section",
          columns,
        }),
      );
      return ok ? OK_RESULT : fail("POLICY_DENIED", "无法更新分栏设置");
    },
    setSectionStart(sectionStart) {
      const check = requireActiveSection();
      if (!check.ok) return check.result;
      if (!check.snapshot.capabilities.canModifyPageSetup) {
        return fail("POLICY_DENIED", "当前策略不允许修改分节设置");
      }
      const ok = runPreserveFocus(() =>
        editor.dispatchCommand(UPDATE_PAGE_SECTION_START_COMMAND, {
          sectionKey: check.section.sectionKey,
          sectionStart,
        }),
      );
      return ok ? OK_RESULT : fail("INVALID_VALUE", "无法更新分节起始方式");
    },
    updateTemplateOptions(templateOptions, apply) {
      const check = requireActiveSection();
      if (!check.ok) return check.result;
      if (!check.snapshot.capabilities.canModifyPageSetup) {
        return fail("POLICY_DENIED", "当前策略不允许修改页眉页脚选项");
      }
      const ok = runPreserveFocus(() =>
        editor.dispatchCommand(UPDATE_PAGE_TEMPLATE_OPTIONS_COMMAND, {
          sectionKey: check.section.sectionKey,
          scope: apply?.scope ?? "section",
          options: templateOptions,
        }),
      );
      return ok ? OK_RESULT : fail("INVALID_VALUE", "无法更新页眉页脚选项");
    },
    updateNumbering(numbering, opts) {
      const check = requireActiveSection();
      if (!check.ok) return check.result;
      if (!check.snapshot.capabilities.canModifyPageSetup) {
        return fail("POLICY_DENIED", "当前策略不允许修改页码编号设置");
      }
      const ok = runPreserveFocus(() =>
        editor.dispatchCommand(UPDATE_PAGE_NUMBERING_COMMAND, {
          sectionKey: check.section.sectionKey,
          scope: opts?.scope ?? "section",
          numbering,
        }),
      );
      return ok ? OK_RESULT : fail("INVALID_VALUE", "无效的页码编号设置");
    },
    setRegionLink(kind, linked) {
      const check = requireActiveSection();
      if (!check.ok) return check.result;
      if (check.section.sectionIndex === 0) {
        return fail("UNSUPPORTED", "第一节不能链接到上一节");
      }
      const allowed =
        kind === "header"
          ? check.snapshot.capabilities.canLinkHeaderToPrevious
          : check.snapshot.capabilities.canLinkFooterToPrevious;
      if (!allowed) {
        return fail("POLICY_DENIED", "当前策略不允许更改页眉页脚链接状态");
      }
      const ok = runDiscrete(() =>
        editor.dispatchCommand(SET_PAGE_REGION_LINK_COMMAND, {
          sectionKey: check.section.sectionKey,
          kind,
          linked,
        }),
      );
      return ok ? OK_RESULT : fail("UNSUPPORTED", "无法切换链接到上一节状态");
    },
    enterRegion(kind, templateId) {
      const check = requireActiveSection();
      if (!check.ok) return check.result;
      const allowed =
        kind === "header"
          ? check.snapshot.capabilities.canEditHeader
          : check.snapshot.capabilities.canEditFooter;
      if (!allowed) {
        return fail(
          "POLICY_DENIED",
          kind === "header" ? "当前策略已锁定页眉" : "当前策略已锁定页脚",
        );
      }
      const ok = runDiscrete(() =>
        editor.dispatchCommand(EDIT_PAGE_REGION_COMMAND, {
          sectionKey: check.section.sectionKey,
          kind,
          ...(templateId === undefined ? {} : { templateId }),
        }),
      );
      return ok ? OK_RESULT : fail("POLICY_DENIED", "无法进入目标区域");
    },
    exitRegion() {
      if (disposed) return fail("DISPOSED", "控制器已释放");
      const ok = runDiscrete(() =>
        editor.dispatchCommand(EXIT_PAGE_REGION_COMMAND, undefined),
      );
      return ok ? OK_RESULT : fail("UNSUPPORTED", "当前未在页眉或页脚编辑中");
    },
    removeRegion(kind, templateId) {
      const check = requireActiveSection();
      if (!check.ok) return check.result;
      const allowed =
        kind === "header"
          ? check.snapshot.capabilities.canEditHeader
          : check.snapshot.capabilities.canEditFooter;
      if (!allowed) {
        return fail("POLICY_DENIED", "当前策略不允许移除该区域内容");
      }
      const ok = runDiscrete(() =>
        editor.dispatchCommand(REMOVE_PAGE_REGION_COMMAND, {
          sectionKey: check.section.sectionKey,
          kind,
          ...(templateId === undefined ? {} : { templateId }),
        }),
      );
      return ok ? OK_RESULT : fail("POLICY_DENIED", "无法移除区域内容");
    },
    insertPageBreak() {
      const check = requireActiveSection();
      if (!check.ok) return check.result;
      if (!check.snapshot.capabilities.canEditPageBreaks) {
        return fail("POLICY_DENIED", "当前位置或策略不允许插入分页符");
      }
      const ok = runDiscrete(() =>
        editor.dispatchCommand(INSERT_PAGE_BREAK_COMMAND, undefined),
      );
      return ok ? OK_RESULT : fail("UNSUPPORTED", "请在正文内插入分页符");
    },
    insertBlankPage() {
      const check = requireActiveSection();
      if (!check.ok) return check.result;
      if (!check.snapshot.capabilities.canEditPageBreaks) {
        return fail("POLICY_DENIED", "当前位置或策略不允许插入空白页");
      }
      const ok = runDiscrete(() =>
        editor.dispatchCommand(INSERT_BLANK_PAGE_COMMAND, undefined),
      );
      return ok ? OK_RESULT : fail("UNSUPPORTED", "请在正文内插入空白页");
    },
    insertSectionBreak(sectionStart = "next") {
      const check = requireActiveSection();
      if (!check.ok) return check.result;
      if (!check.snapshot.capabilities.canModifySections) {
        return fail("POLICY_DENIED", "当前策略不允许插入分节符");
      }
      const ok = runDiscrete(() =>
        editor.dispatchCommand(INSERT_SECTION_BREAK_COMMAND, {
          sectionStart,
        }),
      );
      return ok ? OK_RESULT : fail("UNSUPPORTED", "请在正文内插入分节符");
    },
    mergeWithPreviousSection() {
      const check = requireActiveSection();
      if (!check.ok) return check.result;
      if (!check.snapshot.capabilities.canMergeWithPreviousSection) {
        return fail("UNSUPPORTED", "当前节无法与上一节合并");
      }
      const ok = runDiscrete(() =>
        editor.dispatchCommand(MERGE_PAGE_SECTION_COMMAND, {
          sectionKey: check.section.sectionKey,
        }),
      );
      return ok ? OK_RESULT : fail("UNSUPPORTED", "无法合并上一节");
    },
    insertPageField(input: PageFieldInput) {
      const check = requireActiveSection();
      if (!check.ok) return check.result;
      if (!check.snapshot.capabilities.canInsertPageField) {
        return fail("UNSUPPORTED", "请先进入页眉或页脚再插入页码字段");
      }
      const ok = runDiscrete(() =>
        editor.dispatchCommand(INSERT_PAGE_FIELD_COMMAND, input),
      );
      return ok ? OK_RESULT : fail("INVALID_VALUE", "无法插入页码字段");
    },
    configurePageNumbers(
      payload: Omit<ConfigurePageNumbersPayload, "sectionKey">,
    ) {
      const check = requireActiveSection();
      if (!check.ok) return check.result;
      const allowed =
        payload.region === "header"
          ? check.snapshot.capabilities.canEditHeader
          : check.snapshot.capabilities.canEditFooter;
      if (!allowed) {
        return fail("POLICY_DENIED", "当前策略不允许配置该区域页码");
      }
      const ok = runDiscrete(() =>
        editor.dispatchCommand(CONFIGURE_PAGE_NUMBERS_COMMAND, {
          ...payload,
          sectionKey: check.section.sectionKey,
        }),
      );
      return ok ? OK_RESULT : fail("INVALID_VALUE", "无法配置页码");
    },
    setBlockPaginationPolicy(policyInput: BlockPaginationPolicyInput) {
      const check = requireActiveSection();
      if (!check.ok) return check.result;
      if (!check.snapshot.capabilities.canModifyPageSetup) {
        return fail("POLICY_DENIED", "当前策略不允许修改段落分页属性");
      }
      const ok = runPreserveFocus(() =>
        editor.dispatchCommand(
          SET_BLOCK_PAGINATION_POLICY_COMMAND,
          policyInput,
        ),
      );
      return ok ? OK_RESULT : fail("UNSUPPORTED", "请在正文段落中设置分页属性");
    },
  });

  return controller;
}

function emptyActiveRegion(): PagesActiveRegionSnapshot {
  return Object.freeze({
    kind: "none",
    sectionKey: null,
    sectionIndex: null,
    templateId: null,
    effectiveOwnerSectionKey: null,
    effectiveOwnerSectionIndex: null,
    linkedFromPrevious: false,
    canLinkToPrevious: false,
    guideLabel: null,
  });
}

function emptyCapabilities(): PagesCapabilities {
  return Object.freeze({
    canEditHeader: false,
    canEditFooter: false,
    canModifyPageSetup: false,
    canModifySections: false,
    canEditPageBreaks: false,
    canInsertPageField: false,
    canLinkHeaderToPrevious: false,
    canLinkFooterToPrevious: false,
    canMergeWithPreviousSection: false,
  });
}

function buildActiveRegionSnapshot(
  active: ReturnType<typeof $getPagesActiveEditingRegion>,
  selectedSection: PageSectionNode,
  sectionIndex: number,
  sectionCount: number,
  labels: typeof DEFAULT_PAGES_LABELS,
): PagesActiveRegionSnapshot {
  if (active.kind === "body") {
    return Object.freeze({
      kind: "body",
      sectionKey: selectedSection.getKey(),
      sectionIndex,
      templateId: null,
      effectiveOwnerSectionKey: selectedSection.getKey(),
      effectiveOwnerSectionIndex: sectionIndex,
      linkedFromPrevious: false,
      canLinkToPrevious: false,
      guideLabel: null,
    });
  }
  if (active.kind === "none") {
    return emptyActiveRegion();
  }
  const resolved = $resolveEffectivePageRegion(
    selectedSection,
    active.kind,
    active.templateId,
  );
  const guideLabel = formatActiveRegionGuideLabel({
    labels,
    kind: active.kind,
    templateId: active.templateId,
    options: selectedSection.getPageTemplateOptions(),
    sectionNumber: sectionIndex + 1,
    sectionCount,
    linkedFromPrevious: resolved.linkedFromPrevious,
  });
  return Object.freeze({
    kind: active.kind,
    sectionKey: active.sectionKey,
    sectionIndex,
    templateId: active.templateId,
    effectiveOwnerSectionKey: resolved.ownerSection.getKey(),
    effectiveOwnerSectionIndex: resolved.ownerSectionIndex,
    linkedFromPrevious: resolved.linkedFromPrevious,
    canLinkToPrevious: sectionIndex > 0,
    guideLabel,
  });
}

function resolvePageLocation(
  editor: LexicalEditor,
  summary: ReturnType<typeof getPagesLayoutSummary>,
  sectionKey: string | null,
): PagesPageLocationSnapshot | null {
  if (summary === null || summary.pages.length === 0) {
    return null;
  }
  let targetId: string | null = null;
  editor.dispatchCommand(RESOLVE_CANVAS_SELECTION_TARGET_COMMAND, {
    resolve: (address) => {
      targetId = address.targetId;
    },
  });
  const page =
    (targetId !== null
      ? summary.pages.find((candidate) => candidate.id === targetId)
      : undefined) ??
    (sectionKey !== null
      ? summary.pages.find(
          (candidate) =>
            candidate.sectionKey === sectionKey && !candidate.isBlank,
        )
      : undefined) ??
    summary.pages[0];
  if (page === undefined) {
    return null;
  }
  const sectionTotalPages = summary.pages.filter(
    (candidate) => candidate.sectionKey === page.sectionKey,
  ).length;
  return Object.freeze({
    targetId: page.id,
    pageNumber: page.pageNumber,
    logicalPageNumber: page.logicalPageNumber,
    formattedPageNumber: page.formattedPageNumber,
    totalPages: summary.pageCount,
    sectionPageNumber: page.sectionPageNumber,
    formattedSectionPageNumber: page.formattedSectionPageNumber,
    sectionTotalPages,
  });
}

function resolveRegionWarning(
  editor: LexicalEditor,
  section: PagesSectionSnapshot | null,
): PagesRegionWarning | null {
  if (section === null) return null;
  const metrics = getPagesSectionRegionMetrics(editor, section.sectionKey);
  if (metrics === null) return null;
  const headerOverflow =
    metrics.headerHeight >
    (metrics.bodyTop ?? section.format.margins.top) -
      section.format.headerDistance;
  const footerOverflow =
    metrics.footerHeight >
    section.format.size.height -
      (metrics.bodyBottom ??
        section.format.size.height - section.format.margins.bottom) -
      section.format.footerDistance;
  if (!headerOverflow && !footerOverflow) {
    return null;
  }
  const regions: string[] = [];
  if (headerOverflow) regions.push("页眉");
  if (footerOverflow) regions.push("页脚");
  return Object.freeze({
    headerOverflow,
    footerOverflow,
    message: `本节${regions.join("、")}内容超出可用空间，请调整页边距或距边界距离`,
  });
}

function snapshotsEqual(
  left: PagesControllerSnapshot,
  right: PagesControllerSnapshot,
): boolean {
  if (
    left.isPaged !== right.isPaged ||
    left.isEditable !== right.isEditable ||
    left.defaultUnit !== right.defaultUnit ||
    left.sectionCount !== right.sectionCount ||
    left.pageCount !== right.pageCount ||
    left.sizePresets !== right.sizePresets ||
    left.marginPresets !== right.marginPresets ||
    left.labels !== right.labels
  ) {
    return false;
  }
  if (!sectionSnapshotsEqual(left.activeSection, right.activeSection)) {
    return false;
  }
  if (
    left.activeRegion.kind !== right.activeRegion.kind ||
    left.activeRegion.sectionKey !== right.activeRegion.sectionKey ||
    left.activeRegion.sectionIndex !== right.activeRegion.sectionIndex ||
    left.activeRegion.templateId !== right.activeRegion.templateId ||
    left.activeRegion.effectiveOwnerSectionKey !==
      right.activeRegion.effectiveOwnerSectionKey ||
    left.activeRegion.effectiveOwnerSectionIndex !==
      right.activeRegion.effectiveOwnerSectionIndex ||
    left.activeRegion.linkedFromPrevious !==
      right.activeRegion.linkedFromPrevious ||
    left.activeRegion.canLinkToPrevious !==
      right.activeRegion.canLinkToPrevious ||
    left.activeRegion.guideLabel !== right.activeRegion.guideLabel
  ) {
    return false;
  }
  if (
    left.pageLocation?.targetId !== right.pageLocation?.targetId ||
    left.pageLocation?.pageNumber !== right.pageLocation?.pageNumber ||
    left.pageLocation?.logicalPageNumber !==
      right.pageLocation?.logicalPageNumber ||
    left.pageLocation?.formattedPageNumber !==
      right.pageLocation?.formattedPageNumber ||
    left.pageLocation?.totalPages !== right.pageLocation?.totalPages ||
    left.pageLocation?.sectionPageNumber !==
      right.pageLocation?.sectionPageNumber ||
    left.pageLocation?.sectionTotalPages !==
      right.pageLocation?.sectionTotalPages ||
    (left.pageLocation === null) !== (right.pageLocation === null)
  ) {
    return false;
  }
  if (
    left.regionWarning?.headerOverflow !==
      right.regionWarning?.headerOverflow ||
    left.regionWarning?.footerOverflow !==
      right.regionWarning?.footerOverflow ||
    left.regionWarning?.message !== right.regionWarning?.message
  ) {
    return false;
  }
  return (
    left.capabilities.canEditHeader === right.capabilities.canEditHeader &&
    left.capabilities.canEditFooter === right.capabilities.canEditFooter &&
    left.capabilities.canModifyPageSetup ===
      right.capabilities.canModifyPageSetup &&
    left.capabilities.canModifySections ===
      right.capabilities.canModifySections &&
    left.capabilities.canEditPageBreaks ===
      right.capabilities.canEditPageBreaks &&
    left.capabilities.canInsertPageField ===
      right.capabilities.canInsertPageField &&
    left.capabilities.canLinkHeaderToPrevious ===
      right.capabilities.canLinkHeaderToPrevious &&
    left.capabilities.canLinkFooterToPrevious ===
      right.capabilities.canLinkFooterToPrevious &&
    left.capabilities.canMergeWithPreviousSection ===
      right.capabilities.canMergeWithPreviousSection
  );
}

function sectionSnapshotsEqual(
  left: PagesSectionSnapshot | null,
  right: PagesSectionSnapshot | null,
): boolean {
  if (left === right) return true;
  if (left === null || right === null) return false;
  return (
    left.sectionKey === right.sectionKey &&
    left.sectionIndex === right.sectionIndex &&
    left.sectionNumber === right.sectionNumber &&
    left.sectionStart === right.sectionStart &&
    left.orientation === right.orientation &&
    left.sizePreset === right.sizePreset &&
    left.marginPreset === right.marginPreset &&
    left.headerLinkedToPrevious === right.headerLinkedToPrevious &&
    left.footerLinkedToPrevious === right.footerLinkedToPrevious &&
    left.enabledTemplates.length === right.enabledTemplates.length &&
    left.enabledTemplates.every(
      (id, index) => id === right.enabledTemplates[index],
    ) &&
    pageFormatsEqual(left.format, right.format) &&
    pageColumnsEqual(left.columns, right.columns) &&
    pageTemplateOptionsEqual(left.templateOptions, right.templateOptions) &&
    pageNumberingsEqual(left.numbering, right.numbering)
  );
}

export { DEFAULT_PAGE_TEMPLATE_ID };
