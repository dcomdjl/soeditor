import type { LayoutRect } from "../shared/geometry.js";
import type { FlowLayoutArtifact } from "../layout/types.js";
import {
  createCanvasFlowProtocolSnapshot,
  type CanvasFlowArtifact,
  type CanvasFlowDependencyMetadata,
  type CanvasFlowSourceMetadata,
} from "./types.js";

/** Module-private keys keep the raw layout out of the product-facing protocol type. */
const FLOW_LAYOUT: unique symbol = Symbol("canvasFlowLayout");
const FLOW_VISUAL_EXTENTS: unique symbol = Symbol("canvasFlowVisualExtents");

interface CanvasFlowArtifactBacking extends CanvasFlowArtifact {
  readonly [FLOW_LAYOUT]: FlowLayoutArtifact;
  readonly [FLOW_VISUAL_EXTENTS]: CanvasFlowVisualExtents;
}

/** Render-kernel-owned bounded visual overflow sidecar. */
export interface CanvasFlowVisualExtents {
  readonly bounds: LayoutRect;
}

export function createCanvasFlowArtifact(input: {
  readonly id: string;
  readonly storyId: string;
  readonly source: CanvasFlowSourceMetadata;
  readonly dependencies: CanvasFlowDependencyMetadata;
  readonly layout: FlowLayoutArtifact;
  readonly visualExtents: CanvasFlowVisualExtents;
}): CanvasFlowArtifact {
  const backing: CanvasFlowArtifactBacking = Object.freeze({
    ...createCanvasFlowProtocolSnapshot({
      id: input.id,
      storyId: input.storyId,
      source: input.source,
      dependencies: input.dependencies,
      metrics: {
        inlineSize: input.layout.width,
        blockSize: input.layout.height,
        lineHeight: input.layout.lineHeight,
      },
    }),
    [FLOW_LAYOUT]: input.layout,
    [FLOW_VISUAL_EXTENTS]: Object.freeze({
      bounds: Object.freeze({ ...input.visualExtents.bounds }),
    }),
  });
  return backing;
}

export function getCanvasFlowLayout(
  artifact: CanvasFlowArtifact,
): FlowLayoutArtifact {
  return (artifact as CanvasFlowArtifactBacking)[FLOW_LAYOUT];
}

export function getCanvasFlowVisualExtents(
  artifact: CanvasFlowArtifact,
): CanvasFlowVisualExtents {
  return (artifact as CanvasFlowArtifactBacking)[FLOW_VISUAL_EXTENTS];
}
