/** Canvas product authoring contract owned by the Canvas Surface package. */
export { CanvasSurfaceExtension } from "./extension/canvas-surface-extension.js";
export type { CanvasSurfaceExtensionOutput } from "./extension/canvas-surface-extension.js";
export { defineCanvasNodeAdapter } from "./extension/canvas-node-adapter.js";
export {
  CANVAS_POINTER_DOUBLE_CLICK_COMMAND,
  CANVAS_POINTER_TARGET_COMMAND,
  CANVAS_ATOM_RESIZE_ACTIVITY_COMMAND,
  RESOLVE_CANVAS_NODE_RECT_COMMAND,
  RESOLVE_CANVAS_TARGET_RECT_COMMAND,
  RESOLVE_CANVAS_SELECTION_TARGET_COMMAND,
  RESOLVE_CANVAS_SELECTION_RECTS_COMMAND,
  RESOLVE_CANVAS_SOURCE_RECTS_COMMAND,
  SCROLL_CANVAS_SOURCE_INTO_VIEW_COMMAND,
  CAPTURE_CANVAS_VIEW_COMMAND,
} from "./extension/inline-interaction.js";
export type {
  CanvasPointerDoubleClickPayload,
  CanvasScrollAlignment,
  CanvasViewRaster,
  ScrollCanvasSourceIntoViewPayload,
} from "./extension/inline-interaction.js";
export type {
  CanvasInlineFocusSource,
  CanvasNodeViewportRect,
  CanvasTargetViewportRect,
} from "./extension/inline-interaction.js";
export { defineCanvasDomOverlayRenderer } from "./extension/canvas-dom-overlay.js";
export type {
  CanvasDomOverlayRenderer,
  CanvasDomOverlaySnapshot,
} from "./extension/canvas-dom-overlay.js";
export { defineCanvasBlockBoxStyleResolver } from "./extension/canvas-block-box-style-resolver.js";
export type { CanvasTransientRangeOverlaySource } from "./extension/canvas-transient-range-overlay.js";

export { normalizeCanvasColorToken } from "@soeditor/render-kernel";
export type {
  InlineCaretAction,
  InlineCaretPartPolicy,
  InlineOwnerNavigationRequest,
} from "@soeditor/render-kernel";
export type {
  CanvasActivationCommandPayload,
  CanvasAtomInteractionStyle,
  CanvasAtomResizeConfig,
  CanvasAtomResizeHandle,
  CanvasAtomResizePayload,
  CanvasAtomVisual,
  CanvasBlockFloat,
  CanvasBlockGridCell,
  CanvasBlockGridCellChromeStyle,
  CanvasBlockGridColumnSizing,
  CanvasBlockGridControlsConfig,
  CanvasBlockGridControlsPayload,
  CanvasBlockGridInteractionStyle,
  CanvasBlockGridResizeConfig,
  CanvasBlockGridResizePayload,
  CanvasBlockGridSelectionPayload,
  CanvasBoxShadow,
  CanvasBoxStyle,
  CanvasChromeStyle,
  CanvasTextLineMark,
  CanvasGlyphStyle,
  CanvasInlineDecoration,
  CanvasInlineContentStyle,
  CanvasInlineDecorations,
  CanvasInlineFormattingContext,
  CanvasInteraction,
  CanvasMarker,
  CanvasMarkerVisual,
  CanvasTextStyle,
  CanvasTransientTextStyle,
} from "@soeditor/render-kernel";
export type {
  CanvasBlockBoxStyleResolver,
  CanvasNodeAdapter,
  CanvasProjectionContext,
} from "./runtime/projection/types.js";
export type {
  CanvasDocumentComposerContribution,
  CanvasDocumentSpecContext,
} from "./runtime/composition/types.js";
export type { CanvasFlowArtifact } from "@soeditor/render-kernel";
export type {
  CanvasDocumentComposeContext,
  CanvasPaintTextReplacement,
  CanvasPlacementPlan,
  CanvasTargetBorder,
  CanvasTargetLabel,
  CanvasTargetDecoration,
  CanvasVisualFragmentPlacement,
  CanvasVisualFragmentSourceOwnership,
  CanvasVisualFragmentSourceRange,
  CanvasVisualTarget,
  CanvasVisualTargetAppearance,
} from "@soeditor/render-kernel";
export type {
  CanvasFragmentBreakPolicy,
  CanvasFragmentationDiagnostic,
  CanvasLinearFlowFragmentationArtifact,
} from "@soeditor/render-kernel";

export { createInlineOwnerOutlinePath } from "./extension/owner-outline.js";
export type { InlineOwnerOutlineRect } from "./extension/owner-outline.js";

export type { CanvasInlinePresentationSource } from "./extension/canvas-inline-presentation.js";
