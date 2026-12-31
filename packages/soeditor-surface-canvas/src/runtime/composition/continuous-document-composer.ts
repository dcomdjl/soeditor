import { RootNode } from "lexical";

import { createContinuousCanvasPlan } from "./continuous-plan.js";
import type {
  CanvasFlowArtifact,
  CanvasDocumentComposeContext,
  CanvasDocumentComposeInput,
  CanvasLinearFlowFragmentationArtifact,
} from "@soeditor/render-kernel";
import type { CanvasDocumentComposerContribution } from "./types.js";

interface CanvasContinuousComposeArtifact {
  readonly flow: CanvasFlowArtifact | null;
  readonly fragmentation: CanvasLinearFlowFragmentationArtifact | null;
}

/**
 * Canvas Surface's built-in unpaged composer. It participates in the same accepted
 * artifact lifecycle as product composers and directly returns the final
 * placement contract.
 */
export const CONTINUOUS_DOCUMENT_COMPOSER: CanvasDocumentComposerContribution<
  RootNode,
  null,
  CanvasContinuousComposeArtifact
> = Object.freeze({
  id: "@soeditor/core/continuous-document",
  ownerNode: RootNode,
  createDocumentSpec: () => null,
  compose(
    input: CanvasDocumentComposeInput<null>,
    previousAcceptedArtifact: CanvasContinuousComposeArtifact | null,
    context: CanvasDocumentComposeContext,
  ) {
    if (input.flows.length > 1) {
      throw new Error("Core continuous arrangement requires exactly one flow");
    }
    const flow = input.flows[0] ?? null;
    const fragmentation =
      flow === null
        ? null
        : context.fragmentLinearFlow({
            flow,
            fragmentainerAt(index) {
              return Object.freeze({
                id: `core:continuous:${index}`,
                rect: Object.freeze({
                  x: 0,
                  y: 0,
                  width: flow.metrics.inlineSize,
                  height: Math.max(
                    flow.metrics.lineHeight,
                    flow.metrics.blockSize,
                  ),
                }),
                // Raster tiling is owned by the Surface. A viewport/zoom-sized
                // tile must never become a semantic break inside parallel cells.
                blockSize: "unbounded",
                writingMode: "horizontal-tb" as const,
              });
            },
            intrinsicChangedObjectKeys: context.intrinsicChangedObjectKeys,
            previousAcceptedArtifact:
              previousAcceptedArtifact?.fragmentation ?? null,
          });
    const placement = createContinuousCanvasPlan(input.flows, fragmentation, {
      viewportWidth: context.viewportWidth,
      viewportHeight: context.viewportHeight,
    });
    return Object.freeze({
      placement,
      artifact: Object.freeze({
        flow,
        fragmentation,
      }),
      diagnostics: Object.freeze(
        (fragmentation?.diagnostics ?? []).map((diagnostic) =>
          Object.freeze({
            outputIntegrity:
              diagnostic.code === "FRAGMENT_CONSTRAINT"
                ? ("complete" as const)
                : ("incomplete" as const),
            code: diagnostic.code,
            message: diagnostic.message,
            ...(diagnostic.ownerKey === undefined
              ? {}
              : { ownerKey: diagnostic.ownerKey }),
          }),
        ),
      ),
    });
  },
});
