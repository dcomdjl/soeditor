import type { EditorState } from "lexical";

import { snapshotReadonlySet } from "@soeditor/render-kernel";
import type { CanvasPlacementPlan } from "@soeditor/render-kernel";

import type { CompositionAuthorityReceipt } from "../interaction/ime-composition.js";
import type { CanvasFrameGeometry } from "../frame.js";
import type { CanvasViewportAuthority } from "./canvas-viewport-authority.js";

/**
 * Immutable authority receipt for one formal presentation candidate.
 *
 * It owns no candidate resources and performs no publication. The receipt only
 * freezes the revisions/input set that a render attempt must revalidate before
 * target mutation and again before crossing the publication barrier.
 */
interface CanvasPresentationCandidateReceipt {
  readonly editorState: EditorState;
  readonly geometryRevision: number;
  readonly updateRevision: number;
  readonly imageRevision: number;
  readonly fontRevision: number;
  readonly compositionAuthority: CompositionAuthorityReceipt;
  readonly dirtyNodeKeys: ReadonlySet<string>;
  readonly forceFullFlowLayout: boolean;
  isCurrent(input: CanvasPresentationCandidateCurrentnessInput): boolean;
}

interface CanvasPresentationCandidateCurrentnessInput {
  readonly editorState: EditorState;
  readonly updateRevision: number;
  readonly imageRevision: number;
  readonly fontRevision: number;
  readonly compositionAuthority: CompositionAuthorityReceipt;
  readonly geometry: CanvasFrameGeometry;
  readonly plan: CanvasPlacementPlan;
}

export function createCanvasPresentationCandidateReceipt(input: {
  readonly editorState: EditorState;
  readonly viewportAuthority: CanvasViewportAuthority;
  readonly updateRevision: number;
  readonly imageRevision: number;
  readonly fontRevision: number;
  readonly compositionAuthority: CompositionAuthorityReceipt;
  readonly dirtyNodeKeys: ReadonlySet<string>;
  readonly forceFullFlowLayout: boolean;
}): CanvasPresentationCandidateReceipt {
  const viewportAuthority = input.viewportAuthority;
  const geometryRevision = viewportAuthority.getRevision();
  const updateRevision = input.updateRevision;
  const imageRevision = input.imageRevision;
  const fontRevision = input.fontRevision;
  const compositionAuthority = input.compositionAuthority;
  const dirtyNodeKeys = snapshotReadonlySet(input.dirtyNodeKeys);

  return Object.freeze({
    editorState: input.editorState,
    geometryRevision,
    updateRevision,
    imageRevision,
    fontRevision,
    compositionAuthority,
    dirtyNodeKeys,
    forceFullFlowLayout: input.forceFullFlowLayout,
    isCurrent(candidate: CanvasPresentationCandidateCurrentnessInput) {
      return (
        candidate.editorState === input.editorState &&
        candidate.updateRevision === updateRevision &&
        candidate.imageRevision === imageRevision &&
        candidate.fontRevision === fontRevision &&
        candidate.compositionAuthority === compositionAuthority &&
        viewportAuthority.isGeometryCurrent(
          geometryRevision,
          candidate.geometry,
          candidate.plan,
        )
      );
    },
  });
}
