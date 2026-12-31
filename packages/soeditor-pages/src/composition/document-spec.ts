import { $isPageRegionEmpty } from "../document/page-region-node.js";
import type {
  CanvasDocumentSpecContext,
  CanvasFragmentBreakPolicy,
} from "@soeditor/surface-canvas/extension";
import { $isElementNode, type ElementNode } from "lexical";

import {
  $getBlockPaginationPolicy,
  DEFAULT_BLOCK_PAGINATION_POLICY,
  blockPaginationPoliciesEqual,
  toCanvasFragmentBreakPolicy,
} from "../pagination/block-pagination-policy.js";
import { $isPageBreakNode } from "../pagination/page-break-node.js";
import { $isPageFieldNode } from "../fields/page-field-node.js";
import {
  $getPageTemplateIds,
  type PageSectionNode,
} from "../document/page-section-node.js";
import { $resolveEffectivePageRegion } from "../document/section-inheritance.js";
import type {
  PageFieldRegion,
  PageFieldSpec,
  PageSectionSpec,
  PageTemplateFlowSpec,
} from "./pages-compose-artifact.js";
import {
  snapshotPagesReadonlyMap,
  snapshotPagesReadonlySet,
} from "./runtime-readonly-collections.js";
import type { PagesVisualTheme } from "../presentation/visual-theme.js";
import type { PageTemplateId } from "../model/page-template.js";
import { pageColumnWidth } from "../model/page-columns.js";
import {
  DEFAULT_PAGES_EDITING_POLICY,
  isPageRegionEditingAllowed,
  type PagesEditingPolicy,
} from "../model/page-policy.js";
import {
  $getPagesActiveEditingRegion,
  type PagesActiveEditingRegion,
} from "../editing/active-region.js";

export interface PageDocumentSpec {
  readonly showEditingGuides?: boolean;
  readonly sections: readonly PageSectionSpec[];
  readonly pageGap: number;
  readonly surfaceEdgeGap?: number;
  readonly visualTheme: PagesVisualTheme;
  readonly activeEditingRegion: PagesActiveEditingRegion;
}

export interface PagesDocumentSpecOptions {
  readonly showEditingGuides?: boolean;
  readonly pageGap: number;
  readonly surfaceEdgeGap: number;
  readonly visualTheme: PagesVisualTheme;
  readonly editingPolicy?: PagesEditingPolicy;
}

/**
 * Compiles live Pages document semantics into the immutable, Surface-neutral
 * document spec consumed by the composer. This is the only composition-layer
 * owner allowed to traverse PageSection source nodes.
 */
export function createPagesDocumentSpec(
  nodes: readonly PageSectionNode[],
  context: CanvasDocumentSpecContext,
  options: PagesDocumentSpecOptions,
): PageDocumentSpec {
  const activeEditingRegion = $getPagesActiveEditingRegion();
  const editingPolicy = options.editingPolicy ?? DEFAULT_PAGES_EDITING_POLICY;
  // Share a single requested flow across sections linked to the same upstream
  // header/footer story whenever they share the same content width.
  const requestedRegionFlowIds = new Map<string, string>();
  const requestSharedRegionFlow = (
    ownerSectionKey: string,
    kind: PageFieldRegion,
    ownerTemplateId: PageTemplateId,
    region: ElementNode,
    inlineSize: number,
  ): string => {
    const baseStoryId = `pages:${ownerSectionKey}:${kind}@${ownerTemplateId}`;
    const widthBucket = Math.round(inlineSize * 100);
    const cacheKey = `${baseStoryId}:${widthBucket}`;
    const existing = requestedRegionFlowIds.get(cacheKey);
    if (existing !== undefined) {
      return existing;
    }
    const flowId = requestedRegionFlowIds.has(baseStoryId)
      ? `${baseStoryId}:w${widthBucket}`
      : baseStoryId;
    requestedRegionFlowIds.set(cacheKey, flowId);
    if (!requestedRegionFlowIds.has(baseStoryId)) {
      requestedRegionFlowIds.set(baseStoryId, flowId);
    }
    context.requestFlow({
      id: flowId,
      storyId: baseStoryId,
      root: region,
      inlineSize,
    });
    return flowId;
  };

  const sections = nodes.map((page, sectionIndex) => {
    const pageKey = page.getKey();
    const format = page.getPageFormat();
    const columns = page.getPageColumns();
    const contentWidth =
      format.size.width - format.margins.left - format.margins.right;
    const bodyColumnWidth = pageColumnWidth(format, columns);
    const bodyFlowId = `pages:${pageKey}:body`;
    const templateIds = $getPageTemplateIds(page);
    const { breakPolicies, forcedBreakSourceKeys } =
      collectBodyPaginationData(page);

    context.requestFlow({
      id: bodyFlowId,
      storyId: "pages:body",
      root: page,
      inlineSize: bodyColumnWidth,
    });

    const templates = new Map<PageTemplateId, PageTemplateFlowSpec>();
    const pageFields: PageFieldSpec[] = [];
    for (const templateId of templateIds) {
      const headerResolved = $resolveEffectivePageRegion(
        page,
        "header",
        templateId,
      );
      const footerResolved = $resolveEffectivePageRegion(
        page,
        "footer",
        templateId,
      );
      const headerOwnerKey = headerResolved.ownerSection.getKey();
      const footerOwnerKey = footerResolved.ownerSection.getKey();
      const templateHeaderFlowId = requestSharedRegionFlow(
        headerOwnerKey,
        "header",
        headerResolved.ownerTemplateId,
        headerResolved.region,
        contentWidth,
      );
      const templateFooterFlowId = requestSharedRegionFlow(
        footerOwnerKey,
        "footer",
        footerResolved.ownerTemplateId,
        footerResolved.region,
        contentWidth,
      );

      const headerEditable =
        isPageRegionEditingAllowed(editingPolicy, {
          sectionKey: pageKey,
          sectionIndex,
          region: "header",
          templateId,
        }) &&
        (!headerResolved.linkedFromPrevious ||
          isPageRegionEditingAllowed(editingPolicy, {
            sectionKey: headerOwnerKey,
            sectionIndex: headerResolved.ownerSectionIndex,
            region: "header",
            templateId: headerResolved.ownerTemplateId,
          }));
      const footerEditable =
        isPageRegionEditingAllowed(editingPolicy, {
          sectionKey: pageKey,
          sectionIndex,
          region: "footer",
          templateId,
        }) &&
        (!footerResolved.linkedFromPrevious ||
          isPageRegionEditingAllowed(editingPolicy, {
            sectionKey: footerOwnerKey,
            sectionIndex: footerResolved.ownerSectionIndex,
            region: "footer",
            templateId: footerResolved.ownerTemplateId,
          }));

      templates.set(
        templateId,
        Object.freeze({
          headerFlowId: templateHeaderFlowId,
          footerFlowId: templateFooterFlowId,
          headerEmpty: $isPageRegionEmpty(headerResolved.region),
          footerEmpty: $isPageRegionEmpty(footerResolved.region),
          headerOwnerSectionKey: headerOwnerKey,
          headerOwnerTemplateId: headerResolved.ownerTemplateId,
          headerLinkedFromPrevious: headerResolved.linkedFromPrevious,
          headerEditable,
          footerOwnerSectionKey: footerOwnerKey,
          footerOwnerTemplateId: footerResolved.ownerTemplateId,
          footerLinkedFromPrevious: footerResolved.linkedFromPrevious,
          footerEditable,
        }),
      );
      collectPageFields(
        headerResolved.region,
        "header",
        templateId,
        pageFields,
      );
      collectPageFields(
        footerResolved.region,
        "footer",
        templateId,
        pageFields,
      );
    }

    return Object.freeze({
      key: pageKey,
      format,
      columns,
      sectionStart: page.getSectionStart(),
      numbering: page.getPageNumbering(),
      bodyFlowId,
      templates: snapshotPagesReadonlyMap(templates),
      templateOptions: page.getPageTemplateOptions(),
      breakPolicies,
      forcedBreakSourceKeys,
      pageFields: Object.freeze(pageFields),
    });
  });

  return Object.freeze({
    sections: Object.freeze(sections),
    showEditingGuides: options.showEditingGuides === true,
    pageGap: options.pageGap,
    surfaceEdgeGap: options.surfaceEdgeGap,
    visualTheme: options.visualTheme,
    activeEditingRegion,
  });
}

function collectPageFields(
  root: ElementNode,
  region: PageFieldRegion,
  templateId: PageTemplateId,
  fields: PageFieldSpec[],
): void {
  const pending = [...root.getChildren()].reverse();
  while (pending.length > 0) {
    const node = pending.pop()!;
    if ($isPageFieldNode(node)) {
      fields.push(
        Object.freeze({
          key: node.getKey(),
          kind: node.getKind(),
          reservedDigits: node.getReservedDigits(),
          alignment: node.getAlignment(),
          numberFormat: node.getNumberFormat(),
          region,
          templateId,
        }),
      );
      continue;
    }
    if ($isElementNode(node)) {
      pending.push(...[...node.getChildren()].reverse());
    }
  }
}

function collectBodyPaginationData(root: ElementNode): {
  readonly breakPolicies: ReadonlyMap<string, CanvasFragmentBreakPolicy>;
  readonly forcedBreakSourceKeys: ReadonlySet<string>;
} {
  const policies = new Map<string, CanvasFragmentBreakPolicy>();
  const forcedBreakSourceKeys = new Set<string>();
  const directBodyKeys = new Set(
    root.getChildren().map((child) => child.getKey()),
  );
  const pending = [...root.getChildren()];
  while (pending.length > 0) {
    const node = pending.pop()!;
    if ($isPageBreakNode(node)) {
      forcedBreakSourceKeys.add(node.getKey());
      continue;
    }
    if (!$isElementNode(node)) {
      continue;
    }
    if (!node.isInline() && directBodyKeys.has(node.getKey())) {
      const policy = $getBlockPaginationPolicy(node);
      if (
        !blockPaginationPoliciesEqual(policy, DEFAULT_BLOCK_PAGINATION_POLICY)
      ) {
        policies.set(node.getKey(), toCanvasFragmentBreakPolicy(policy));
      }
    }
    pending.push(...node.getChildren());
  }
  return Object.freeze({
    breakPolicies: snapshotPagesReadonlyMap(policies),
    forcedBreakSourceKeys: snapshotPagesReadonlySet(forcedBreakSourceKeys),
  });
}
