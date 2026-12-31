import type {
  CanvasDocumentComposeContext,
  CanvasDocumentComposerContribution,
  CanvasDocumentSpecContext,
  CanvasFlowArtifact,
} from "@soeditor/surface-canvas/extension";

import { PageSectionNode } from "../document/page-section-node.js";
import { $getPagesActiveEditingRegion } from "../editing/active-region.js";
import type { PagesEditingPolicy } from "../model/page-policy.js";
import {
  composePagesDocument,
  type PagesComposeArtifact,
} from "./pages-compose-artifact.js";
import {
  createPagesDocumentSpec,
  type PageDocumentSpec,
} from "./document-spec.js";
import {
  normalizePagesVisualTheme,
  type PagesVisualTheme,
} from "../presentation/visual-theme.js";
import type { PagesLabels } from "../presentation/labels.js";

export interface PagesDocumentComposerOptions {
  readonly isEditable?: () => boolean;
  readonly showEditingGuides?: boolean;
  readonly editingPolicy?: PagesEditingPolicy;
  readonly pageGap: number;
  readonly surfaceEdgeGap?: number;
  readonly visualTheme: PagesVisualTheme;
  readonly labels?: PagesLabels;
  readonly onAcceptedArtifact?: (artifact: PagesComposeArtifact | null) => void;
}

export type { PageDocumentSpec } from "./document-spec.js";

/**
 * Page Domain Adapter composition root.
 */
export function createPagesDocumentComposer(
  options: PagesDocumentComposerOptions,
): CanvasDocumentComposerContribution<
  PageSectionNode,
  PageDocumentSpec,
  PagesComposeArtifact
> {
  if (!Number.isFinite(options.pageGap) || options.pageGap < 0) {
    throw new RangeError("Pages pageGap must be non-negative and finite");
  }
  const surfaceEdgeGap = options.surfaceEdgeGap ?? 0;
  if (!Number.isFinite(surfaceEdgeGap) || surfaceEdgeGap < 0) {
    throw new RangeError(
      "Pages surfaceEdgeGap must be non-negative and finite",
    );
  }
  const visualTheme = normalizePagesVisualTheme(options.visualTheme);

  return Object.freeze({
    id: "@soeditor/pages/document-composer",
    ownerNode: PageSectionNode,
    getSelectionKey: () => JSON.stringify($getPagesActiveEditingRegion()),
    ...(options.onAcceptedArtifact === undefined
      ? {}
      : { onAcceptedArtifact: options.onAcceptedArtifact }),
    createDocumentSpec(
      nodes: readonly PageSectionNode[],
      context: CanvasDocumentSpecContext,
    ) {
      return createPagesDocumentSpec(nodes, context, {
        showEditingGuides:
          options.showEditingGuides !== false &&
          options.isEditable?.() === true,
        pageGap: options.pageGap,
        surfaceEdgeGap,
        visualTheme,
        ...(options.editingPolicy === undefined
          ? {}
          : { editingPolicy: options.editingPolicy }),
      });
    },
    compose(
      input: Readonly<{
        readonly spec: PageDocumentSpec;
        readonly flows: readonly CanvasFlowArtifact[];
      }>,
      previousAccepted: PagesComposeArtifact | null,
      context: CanvasDocumentComposeContext,
    ) {
      const artifact = composePagesDocument(
        input.spec.sections,
        input.flows,
        {
          viewportWidth: context.viewportWidth,
          pageGap: input.spec.pageGap,
          surfaceEdgeGap: input.spec.surfaceEdgeGap ?? 0,
          visualTheme: input.spec.visualTheme,
          ...(options.labels === undefined ? {} : { labels: options.labels }),
          activeEditingRegion: input.spec.activeEditingRegion,
          showEditingGuides: input.spec.showEditingGuides === true,
          changedBlockKeys: context.changedObjectKeys,
          intrinsicChangedBlockKeys: context.intrinsicChangedObjectKeys,
        },
        previousAccepted,
        context.fragmentLinearFlow,
      );

      return Object.freeze({
        placement: Object.freeze({
          width: artifact.width,
          height: artifact.height,
          targets: artifact.targets,
        }),
        artifact,
        diagnostics: Object.freeze(
          artifact.diagnostics.map((diagnostic) =>
            Object.freeze({
              // Relaxing a placement preference leaves the content intact.
              // Overflow, missing geometry and unknown cases block output.
              outputIntegrity:
                diagnostic.code === "PAGE_GRID_AVOID_RELAXED" ||
                diagnostic.code === "PAGE_WIDOW_ORPHAN_CONSTRAINT" ||
                diagnostic.code === "PAGE_KEEP_CONSTRAINT_OVERFLOW" ||
                diagnostic.code === "PAGE_GRID_MINIMUM_UNITS_CONSTRAINT"
                  ? ("complete" as const)
                  : diagnostic.code === "PAGE_FIELD_CAPACITY"
                    ? ("degraded" as const)
                    : ("incomplete" as const),
              code: diagnostic.code,
              message: diagnostic.message,
              ...(diagnostic.nodeKey === undefined
                ? diagnostic.blockKey === undefined
                  ? {}
                  : { ownerKey: diagnostic.blockKey }
                : { ownerKey: diagnostic.nodeKey }),
            }),
          ),
        ),
      });
    },
  });
}
