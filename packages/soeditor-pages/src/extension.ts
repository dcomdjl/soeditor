import { PageBreakImportRules } from "./pagination/page-break-import-rules.js";
import { CoreImportExtension, DOMImportExtension } from "@lexical/html";
import { PageFieldImportRules } from "./fields/page-field-import-rules.js";
import { registerPagesResources } from "./editing/lifecycle.js";
import {
  $getNodeByKey,
  COMMAND_PRIORITY_EDITOR,
  COMMAND_PRIORITY_LOW,
  KEY_DOWN_COMMAND,
  RootNode,
  configExtension,
  declarePeerDependency,
  defineExtension,
  safeCast,
} from "lexical";

import {
  CanvasSurfaceExtension,
  RESOLVE_CANVAS_SELECTION_TARGET_COMMAND,
} from "@soeditor/surface-canvas/extension";
import type { PagesComposeArtifact } from "./composition/pages-compose-artifact.js";
import { $getPagesActiveEditingRegion } from "./editing/active-region.js";
import { registerEditorRootCssVariables } from "@soeditor/core/surface";

import { createPagesDocumentComposer } from "./composition/document-composer.js";
import {
  $preparePagesDOMSelection,
  registerPagesDOMRegionActivation,
} from "./surface/dom/region-activation.js";
import { PageDOMRenderExtension } from "./surface/dom/page-dom-render-extension.js";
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
} from "./commands.js";
import { createPagesRegionEditing } from "./editing/region-editing.js";
import {
  $configurePageNumbers,
  $insertBlankPage,
  $insertSectionBreak,
  $mergePageSectionWithPrevious,
  $removePageRegion,
  $setPageRegionLink,
  $setSelectionBlockPaginationPolicy,
  $updatePageColumns,
  $updatePageFormat,
  $updatePageNumbering,
  $updatePageSectionStart,
  $updatePageTemplateOptions,
} from "./editing/section-editing.js";
import { registerPagesRuntimeConfig } from "./editing/policy-registry.js";
import {
  $validatePageRegionBlockPaginationPolicies,
  $validatePageSectionBlockPaginationPolicies,
  $validatePagesRootBlockPaginationPolicies,
} from "./pagination/block-pagination-policy.js";
import {
  $isPageSectionNode,
  PageSectionNode,
} from "./document/page-section-node.js";
import { $getPageSectionIndex } from "./document/section-inheritance.js";
import { PageBreakCanvasNodeAdapter } from "./surface/canvas/page-break-adapter.js";
import { PageBreakNode } from "./pagination/page-break-node.js";
import { createPageFieldCanvasNodeAdapter } from "./surface/canvas/page-field-adapter.js";
import {
  $insertPageFieldAtSelection,
  $validatePageFieldNode,
} from "./fields/page-field-editing.js";
import { PageFieldNode } from "./fields/page-field-node.js";
import {
  $insertPageBreakAtSelection,
  $validatePageBreakNode,
} from "./editing/page-break-editing.js";
import { registerPageBreakKeyBinding } from "./editing/page-break-keybinding.js";
import { PageRegionNode } from "./document/page-region-node.js";
import {
  $normalizePageRegionNode,
  $normalizePageSectionNode,
  $validatePagesRootNode,
} from "./document/structure.js";
import {
  DEFAULT_PAGE_GAP,
  assertPagesNonNegativeFinite,
} from "./composition/pages-compose-artifact.js";
import { createPagesLayoutSummaryLifecycle } from "./headless/layout-summary.js";
import {
  DEFAULT_PAGE_FORMAT,
  PAGE_MARGIN_PRESETS,
  PAGE_SIZE_PRESETS,
  normalizePageFormat,
  type PageFormatInput,
  type PageMargins,
  type PageSize,
} from "./model/page-format.js";
import {
  DEFAULT_PAGES_EDITING_POLICY,
  isPageRegionEditingAllowed,
  normalizePagesEditingPolicy,
  type PagesEditingPolicy,
} from "./model/page-policy.js";
import {
  DEFAULT_PAGES_VISUAL_THEME,
  normalizePagesVisualTheme,
  toPagesDomCssVariables,
  type PagesVisualTheme,
  type PagesVisualThemeInput,
} from "./presentation/visual-theme.js";
import {
  normalizePagesLabels,
  registerPagesLabelsForEditor,
  toPagesLabelCssVariables,
  type PagesLabelsInput,
} from "./presentation/labels.js";

export interface PagesConfig {
  /** Default format used by OEM helpers/controllers when creating new sections. */
  readonly defaultFormat?: PageFormatInput;
  /** Custom paper size presets merged over/replacing built-in presets for UI & controllers. */
  readonly sizePresets?: Readonly<Record<string, PageSize>>;
  /** Custom margin presets for UI & controllers. */
  readonly marginPresets?: Readonly<Record<string, PageMargins>>;
  /** Show view-only margin corner guides on both surfaces. Defaults to true. */
  readonly showCropMarks?: boolean;
  /** Show inactive dimming, region dividers, and region labels. Defaults to true. */
  readonly showEditingGuides?: boolean;
  /** Show visible page-break dividers in DOM view. Defaults to true. */
  readonly showBreakMarkers?: boolean;
  /** Show section-break headers on non-first sections in DOM view. Defaults to true. */
  readonly showSectionMarkers?: boolean;
  /** View-only gap between physical page targets, in logical CSS pixels. */
  readonly pageGap: number;
  /**
   * View-only breathing room between the outermost page and the Canvas scroll
   * surface edge. Hosts can mirror the same value as padding on their DOM
   * scroll owner. It never enters PageSectionNode state.
   */
  readonly surfaceEdgeGap?: number;
  /** Shared DOM/Canvas page and field visual tokens (partial overrides allowed). */
  readonly visualTheme: PagesVisualThemeInput | PagesVisualTheme;
  /** View-only copy for guides, markers, fields, Canvas hints, and default UI. */
  readonly labels?: PagesLabelsInput;
  /** Dynamic OEM editing-permission policy (e.g. locking section headers in authoring mode). */
  readonly editingPolicy?: PagesEditingPolicy;
}

const DEFAULT_PAGES_CONFIG: Readonly<PagesConfig> = Object.freeze({
  showCropMarks: true,
  showEditingGuides: true,
  showBreakMarkers: true,
  showSectionMarkers: true,
  pageGap: DEFAULT_PAGE_GAP,
  surfaceEdgeGap: 0,
  visualTheme: DEFAULT_PAGES_VISUAL_THEME,
  editingPolicy: DEFAULT_PAGES_EDITING_POLICY,
});

function assertOptionalBoolean(value: unknown, name: string): void {
  if (value !== undefined && typeof value !== "boolean") {
    throw new TypeError(`@soeditor/pages ${name} must be a boolean`);
  }
}

/**
 * Registers PageSectionNode schema/DOM slots, formal commands, OEM policy
 * enforcement, and the optional Pages-owned Canvas document composer.
 */
export const PagesExtension = defineExtension({
  name: "@soeditor/pages",
  config: safeCast<PagesConfig>(DEFAULT_PAGES_CONFIG),
  dependencies: [
    PageDOMRenderExtension,
    CoreImportExtension,
    configExtension(DOMImportExtension, {
      rules: [...PageFieldImportRules, ...PageBreakImportRules],
    }),
  ],
  peerDependencies: [
    declarePeerDependency<typeof CanvasSurfaceExtension>(
      CanvasSurfaceExtension.name,
    ),
  ],
  nodes: [PageSectionNode, PageRegionNode, PageBreakNode, PageFieldNode],
  init(_editorConfig, config) {
    assertOptionalBoolean(config.showCropMarks, "showCropMarks");
    assertOptionalBoolean(config.showEditingGuides, "showEditingGuides");
    assertOptionalBoolean(config.showBreakMarkers, "showBreakMarkers");
    assertOptionalBoolean(config.showSectionMarkers, "showSectionMarkers");
    if (config.defaultFormat !== undefined) {
      normalizePageFormat(config.defaultFormat);
    }
    assertPagesNonNegativeFinite(config.pageGap, "pageGap");
    assertPagesNonNegativeFinite(config.surfaceEdgeGap ?? 0, "surfaceEdgeGap");
    normalizePagesVisualTheme(config.visualTheme);
    normalizePagesLabels(config.labels);
    normalizePagesEditingPolicy(config.editingPolicy);
  },
  register(editor, config, state) {
    const canvas = state.getPeer<typeof CanvasSurfaceExtension>(
      CanvasSurfaceExtension.name,
    );
    const normalizedTheme = normalizePagesVisualTheme(config.visualTheme);
    const visualTheme =
      config.showCropMarks === false
        ? Object.freeze({ ...normalizedTheme, cropMarks: null })
        : normalizedTheme;
    const labels = normalizePagesLabels(config.labels);
    const editingPolicy = normalizePagesEditingPolicy(config.editingPolicy);
    const defaultFormat =
      config.defaultFormat === undefined
        ? DEFAULT_PAGE_FORMAT
        : normalizePageFormat(config.defaultFormat);
    const sizePresets = Object.freeze({
      ...PAGE_SIZE_PRESETS,
      ...(config.sizePresets ?? {}),
    });
    const marginPresets = Object.freeze({
      ...PAGE_MARGIN_PRESETS,
      ...(config.marginPresets ?? {}),
    });
    const showCropMarks = config.showCropMarks !== false;
    const showEditingGuides = config.showEditingGuides !== false;
    const showBreakMarkers = config.showBreakMarkers !== false;
    const showSectionMarkers = config.showSectionMarkers !== false;

    const layoutSummary = createPagesLayoutSummaryLifecycle(editor);
    const regionEditing = createPagesRegionEditing(editor, editingPolicy);
    let acceptedPages: PagesComposeArtifact | null = null;
    let enforcingRegionPolicy = false;

    const unregister = registerPagesResources(
      () =>
        registerPagesRuntimeConfig(
          editor,
          Object.freeze({
            defaultFormat,
            sizePresets,
            marginPresets,
            editingPolicy,
            showCropMarks,
            showEditingGuides,
            showBreakMarkers,
            showSectionMarkers,
          }),
        ),
      () => registerPagesLabelsForEditor(editor, labels),
      () => () => {
        acceptedPages = null;
        layoutSummary.dispose();
      },
      () => () => regionEditing.dispose(),
      // Enforce OEM header/footer lock consistently across DOM, Canvas
      // double-click, and programmatic selection updates.
      () =>
        editor.registerUpdateListener(({ editorState }) => {
          if (enforcingRegionPolicy || !editor.isEditable()) return;
          const lockedSectionKey = editor.read(editorState, () => {
            const active = $getPagesActiveEditingRegion();
            if (active.kind !== "header" && active.kind !== "footer") {
              return null;
            }
            const section = $getNodeByKey(active.sectionKey);
            if (!$isPageSectionNode(section)) {
              return null;
            }
            const sectionIndex = Math.max(0, $getPageSectionIndex(section));
            return isPageRegionEditingAllowed(editingPolicy, {
              sectionKey: section.getKey(),
              sectionIndex,
              region: active.kind,
              templateId: active.templateId,
            })
              ? null
              : section.getKey();
          });
          if (lockedSectionKey === null) return;
          enforcingRegionPolicy = true;
          try {
            editor.update(
              () => {
                if (!regionEditing.exit()) {
                  const section = $getNodeByKey(lockedSectionKey);
                  if ($isPageSectionNode(section)) {
                    section.selectStart();
                  }
                }
                $preparePagesDOMSelection(editor);
              },
              { discrete: true },
            );
          } finally {
            enforcingRegionPolicy = false;
          }
        }),
      () =>
        editor.registerCommand(
          EDIT_PAGE_REGION_COMMAND,
          (target) => {
            let templateId = target.templateId;
            const active = $getPagesActiveEditingRegion();
            if (
              templateId === undefined &&
              (active.kind === "header" || active.kind === "footer") &&
              active.sectionKey === target.sectionKey
            ) {
              templateId = active.templateId;
            }
            if (templateId === undefined) {
              editor.dispatchCommand(RESOLVE_CANVAS_SELECTION_TARGET_COMMAND, {
                resolve: (address) => {
                  const page = acceptedPages?.pages.find(
                    (candidate) =>
                      candidate.id === address.targetId &&
                      candidate.sectionKey === target.sectionKey,
                  );
                  if (page?.templateId != null) templateId = page.templateId;
                },
              });
            }
            const entered = regionEditing.enter({
              ...target,
              templateId: templateId ?? "default",
            });
            if (entered) $preparePagesDOMSelection(editor);
            return entered;
          },
          COMMAND_PRIORITY_EDITOR,
        ),
      () =>
        editor.registerCommand(
          EXIT_PAGE_REGION_COMMAND,
          () => {
            const exited = regionEditing.exit();
            if (exited) $preparePagesDOMSelection(editor);
            return exited;
          },
          COMMAND_PRIORITY_EDITOR,
        ),
      () =>
        editor.registerCommand(
          KEY_DOWN_COMMAND,
          (event) => {
            if (
              event.key !== "Escape" ||
              event.defaultPrevented ||
              event.isComposing ||
              !regionEditing.exit()
            ) {
              return false;
            }
            $preparePagesDOMSelection(editor);
            event.preventDefault();
            event.stopPropagation();
            return true;
          },
          COMMAND_PRIORITY_LOW,
        ),
      () =>
        editor.registerCommand(
          UPDATE_PAGE_FORMAT_COMMAND,
          (payload) =>
            editor.isEditable() && $updatePageFormat(payload, editingPolicy),
          COMMAND_PRIORITY_EDITOR,
        ),
      () =>
        editor.registerCommand(
          UPDATE_PAGE_COLUMNS_COMMAND,
          (payload) =>
            editor.isEditable() && $updatePageColumns(payload, editingPolicy),
          COMMAND_PRIORITY_EDITOR,
        ),
      () =>
        editor.registerCommand(
          UPDATE_PAGE_SECTION_START_COMMAND,
          (payload) =>
            editor.isEditable() &&
            $updatePageSectionStart(payload, editingPolicy),
          COMMAND_PRIORITY_EDITOR,
        ),
      () =>
        editor.registerCommand(
          UPDATE_PAGE_TEMPLATE_OPTIONS_COMMAND,
          (payload) =>
            editor.isEditable() &&
            $updatePageTemplateOptions(payload, editingPolicy, (target) => {
              editor.dispatchCommand(EDIT_PAGE_REGION_COMMAND, target);
            }),
          COMMAND_PRIORITY_EDITOR,
        ),
      () =>
        editor.registerCommand(
          UPDATE_PAGE_NUMBERING_COMMAND,
          (payload) =>
            editor.isEditable() && $updatePageNumbering(payload, editingPolicy),
          COMMAND_PRIORITY_EDITOR,
        ),
      () =>
        editor.registerCommand(
          SET_PAGE_REGION_LINK_COMMAND,
          (payload) => {
            if (!editor.isEditable()) return false;
            const changed = $setPageRegionLink(payload, editingPolicy);
            if (changed) $preparePagesDOMSelection(editor);
            return changed;
          },
          COMMAND_PRIORITY_EDITOR,
        ),
      () =>
        editor.registerCommand(
          REMOVE_PAGE_REGION_COMMAND,
          (payload) => {
            if (!editor.isEditable()) return false;
            const removed = $removePageRegion(payload, editingPolicy, () =>
              regionEditing.exit(),
            );
            if (removed) $preparePagesDOMSelection(editor);
            return removed;
          },
          COMMAND_PRIORITY_EDITOR,
        ),
      () =>
        editor.registerCommand(
          INSERT_SECTION_BREAK_COMMAND,
          (payload) =>
            editor.isEditable() && $insertSectionBreak(payload, editingPolicy),
          COMMAND_PRIORITY_EDITOR,
        ),
      () =>
        editor.registerCommand(
          MERGE_PAGE_SECTION_COMMAND,
          (payload) =>
            editor.isEditable() &&
            $mergePageSectionWithPrevious(payload, editingPolicy),
          COMMAND_PRIORITY_EDITOR,
        ),
      () =>
        editor.registerCommand(
          INSERT_BLANK_PAGE_COMMAND,
          () => editor.isEditable() && $insertBlankPage(editingPolicy),
          COMMAND_PRIORITY_EDITOR,
        ),
      () =>
        editor.registerCommand(
          CONFIGURE_PAGE_NUMBERS_COMMAND,
          (payload) => {
            if (!editor.isEditable()) return false;
            const configured = $configurePageNumbers(payload, editingPolicy);
            if (configured) $preparePagesDOMSelection(editor);
            return configured;
          },
          COMMAND_PRIORITY_EDITOR,
        ),
      () =>
        editor.registerCommand(
          SET_BLOCK_PAGINATION_POLICY_COMMAND,
          (payload) =>
            editor.isEditable() &&
            $setSelectionBlockPaginationPolicy(payload, editingPolicy),
          COMMAND_PRIORITY_EDITOR,
        ),
      () =>
        registerEditorRootCssVariables(
          editor,
          Object.freeze({
            ...toPagesDomCssVariables(visualTheme),
            ...toPagesLabelCssVariables(labels),
          }),
        ),
      () =>
        registerPagesDOMRegionActivation(editor, {
          labels,
          editingPolicy,
          showCropMarks,
          showBreakMarkers,
          showSectionMarkers,
          $enterRegion: (target) => {
            editor.dispatchCommand(EDIT_PAGE_REGION_COMMAND, target);
          },
          $exitRegion: () => {
            editor.dispatchCommand(EXIT_PAGE_REGION_COMMAND, undefined);
          },
        }),
      () => editor.registerNodeTransform(RootNode, $validatePagesRootNode),
      () =>
        editor.registerNodeTransform(
          RootNode,
          $validatePagesRootBlockPaginationPolicies,
        ),
      () =>
        editor.registerNodeTransform(
          PageSectionNode,
          $normalizePageSectionNode,
        ),
      () =>
        editor.registerNodeTransform(
          PageSectionNode,
          $validatePageSectionBlockPaginationPolicies,
        ),
      () =>
        editor.registerNodeTransform(PageRegionNode, $normalizePageRegionNode),
      () =>
        editor.registerNodeTransform(
          PageRegionNode,
          $validatePageRegionBlockPaginationPolicies,
        ),
      () => editor.registerNodeTransform(PageBreakNode, $validatePageBreakNode),
      () => editor.registerNodeTransform(PageFieldNode, $validatePageFieldNode),
      () =>
        editor.registerCommand(
          INSERT_PAGE_BREAK_COMMAND,
          () =>
            editor.isEditable() && $insertPageBreakAtSelection(editingPolicy),
          COMMAND_PRIORITY_EDITOR,
        ),
      () =>
        editor.registerCommand(
          INSERT_PAGE_FIELD_COMMAND,
          (payload) =>
            editor.isEditable() && $insertPageFieldAtSelection(payload),
          COMMAND_PRIORITY_EDITOR,
        ),
      () => registerPageBreakKeyBinding(editor),
      () =>
        canvas?.output.registerNodeAdapter(PageBreakCanvasNodeAdapter) ??
        (() => {}),
      () =>
        canvas?.output.registerNodeAdapter(
          createPageFieldCanvasNodeAdapter(visualTheme),
        ) ?? (() => {}),
      () =>
        canvas?.output.registerDocumentComposer(
          createPagesDocumentComposer({
            isEditable: () => editor.isEditable(),
            showEditingGuides,
            editingPolicy,
            pageGap: config.pageGap,
            surfaceEdgeGap: config.surfaceEdgeGap ?? 0,
            visualTheme,
            labels,
            onAcceptedArtifact(artifact) {
              acceptedPages = artifact;
              layoutSummary.onAcceptedArtifact(artifact);
            },
          }),
        ) ?? (() => {}),
    );
    return unregister;
  },
});
