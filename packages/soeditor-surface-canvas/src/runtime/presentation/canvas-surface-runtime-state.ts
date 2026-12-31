import type { TargetPaintDamage } from "./target-paint-invalidation.js";
import type { EditorState } from "lexical";
import type {
  CanvasAtomResizePayload,
  CanvasBlockGridResizePayload,
  CanvasPaintInteractionState,
  CanvasScenePlacementAddress,
  CanvasTransientRangeOverlaySnapshot,
  CaretAffinity,
} from "@soeditor/render-kernel";
import type { CompositionAuthorityReceipt } from "../interaction/ime-composition.js";
import type { canvasRenderFailure } from "./canvas-surface-failure.js";
import type { CanvasPresentationFrame } from "./presentation-frame.js";

export type TransientRangeOverlayPaintSnapshot = Readonly<{
  readonly authority: CanvasPresentationFrame;
  readonly sourceRevision: number;
  readonly overlays: readonly CanvasTransientRangeOverlaySnapshot[];
}>;

export type CanvasRuntimePaintContext = Readonly<{
  readonly presentation: CanvasPresentationFrame;
  readonly overlaySnapshot: TransientRangeOverlayPaintSnapshot;
  readonly damageByTargetId: ReadonlyMap<string, TargetPaintDamage> | null;
  readonly allowStale: boolean;
}>;

/** Every authority whose change may make a previously failed layout succeed. */
export type CanvasSurfaceRenderVersion = Readonly<{
  readonly editorState: EditorState;
  readonly updateRevision: number;
  readonly geometryRevision: number;
  readonly imageRevision: number;
  readonly fontRevision: number;
  readonly overlaySourceRevision: number;
  readonly compositionAuthority: CompositionAuthorityReceipt;
}>;

/**
 * Mutable per-attach state shared by the Canvas Surface runtime's render,
 * paint, input-presentation and interaction wiring. One record per Surface.
 */
export interface CanvasSurfaceRuntimeState {
  accepted: CanvasPresentationFrame | null;
  acceptedTransientRangeOverlaySnapshot: TransientRangeOverlayPaintSnapshot | null;
  /** Presentation being staged/painted synchronously inside setPlan()/repaint(). */
  paintContext: CanvasRuntimePaintContext | null;
  failedPresentation: {
    readonly version: CanvasSurfaceRenderVersion;
    readonly error: ReturnType<typeof canvasRenderFailure>;
  } | null;
  readonly inlineScrollOffsets: Map<string, number>;
  frameSequence: number;
  inputPresentationSequence: number;
  focused: boolean;
  activeStoryId: string | null;
  activeVisualAddress: Pick<
    CanvasScenePlacementAddress,
    "targetId" | "placementId"
  > | null;
  visualAffinity: {
    readonly blockKey: string;
    readonly offset: number;
    readonly affinity: CaretAffinity;
  } | null;
  pointerPaintState: CanvasPaintInteractionState;
  resizePreview: CanvasBlockGridResizePayload | CanvasAtomResizePayload | null;
  imeDebugTrackedBlockKey: string | null;
  imageRevision: number;
  paintedImageRevision: number;
}

export function createCanvasSurfaceRuntimeState(): CanvasSurfaceRuntimeState {
  return {
    accepted: null,
    acceptedTransientRangeOverlaySnapshot: null,
    paintContext: null,
    failedPresentation: null,
    inlineScrollOffsets: new Map(),
    frameSequence: 0,
    inputPresentationSequence: 0,
    focused: false,
    activeStoryId: null,
    activeVisualAddress: null,
    visualAffinity: null,
    pointerPaintState: Object.freeze({
      hoveredKey: null,
      pressedKey: null,
    }),
    resizePreview: null,
    imeDebugTrackedBlockKey: null,
    imageRevision: 0,
    paintedImageRevision: 0,
  };
}
