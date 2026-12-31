import type { ElementNode, Klass } from "lexical";

import type {
  CanvasFlowArtifact,
  CanvasDocumentComposeCandidate,
  CanvasDocumentComposeContext,
  CanvasDocumentComposeInput,
} from "@soeditor/render-kernel";

export interface CanvasFlowRequest {
  readonly id: string;
  readonly storyId: string;
  readonly root: ElementNode;
  readonly inlineSize: number;
  readonly padding?: number;
}

/** Available only while the Surface reads one candidate EditorState. */
export interface CanvasDocumentSpecContext {
  requestFlow(request: CanvasFlowRequest): CanvasFlowArtifact;
}

/**
 * Live-node authoring bridge. Pure composition DTOs and algorithms belong to
 * Render Kernel; only node-class registration and source traversal stay here.
 */
export interface CanvasDocumentComposerContribution<
  TNode extends ElementNode = ElementNode,
  TDocumentSpec = unknown,
  TArtifact = unknown,
> {
  readonly id: string;
  readonly ownerNode: Klass<TNode>;
  /** Pure selection dependency of the placement plan, read in an EditorState. */
  getSelectionKey?(): string;
  createDocumentSpec(
    nodes: readonly TNode[],
    context: CanvasDocumentSpecContext,
  ): TDocumentSpec;
  compose(
    input: CanvasDocumentComposeInput<TDocumentSpec>,
    previousAcceptedArtifact: TArtifact | null,
    context: CanvasDocumentComposeContext,
  ): CanvasDocumentComposeCandidate<TArtifact>;
  onAcceptedArtifact?(artifact: TArtifact | null): void;
}

export type AnyCanvasDocumentComposerContribution =
  CanvasDocumentComposerContribution<ElementNode, unknown, unknown>;
