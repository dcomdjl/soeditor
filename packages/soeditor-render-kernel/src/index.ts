/**
 * Backend- and Surface-neutral document render kernel contracts.
 *
 * Keep this entry explicit: adding an export is a public API decision and must
 * be backed by a production adopter outside this package.
 */
export {
  createCanvasFlowArtifact,
  getCanvasFlowLayout,
  getCanvasFlowVisualExtents,
} from "./flow/artifact.js";
export type {
  CanvasFlowArtifact,
  CanvasFlowDependencyMetadata,
  CanvasFlowSourceMetadata,
} from "./flow/types.js";
export {
  FontRegistrationError,
  FontRegistryError,
  GraphicsDisposedError,
  ParagraphLayoutError,
} from "./graphics/errors.js";
export { createParagraphArtifactStore } from "./graphics/paragraph-artifact-store.js";
export {
  computeImageRects,
  roundedRectPathCommands,
} from "./graphics/paint-geometry.js";
export { TextIndexMap } from "./graphics/text-index-map.js";
export type {
  CanvasGraphicsProvider,
  DirectedTextRect,
  FontAssetInput,
  FontStyleDescriptor,
  GraphicsAffineTransform,
  GraphicsBoxShadowSpec,
  GraphicsColor,
  GraphicsLinearGradient,
  GraphicsPaintSpec,
  GraphicsPathCommand,
  GraphicsRect,
  GraphicsStrokeSpec,
  ParagraphArtifact,
  ParagraphArtifactBuildContext,
  ParagraphArtifactCandidate,
  ParagraphHit,
  ParagraphInput,
  ParagraphLineFragment,
  ParagraphLineMetricResolution,
  ParagraphLineMetricStyle,
  ParagraphPlaceholder,
  ParagraphPlaceholderRect,
  ParagraphRange,
  ParagraphStyleSpec,
  ParagraphTextRun,
  RasterCanvas,
  RasterSurface,
  TextDecorationStyleSpec,
  TextStyleSpec,
  VectorGlyphRun,
  VectorSurface,
  VectorTargetRenderer,
  VisualCaretDirection,
} from "./graphics/types.js";
export {
  CanvasAdapterProjectionError,
  throwAdapterProjectionError,
  validateCanvasCommandToken,
  validateCanvasProjectionNodeShape,
  validateOptionalNonNegativeFinite,
  validatePlainProjectionRecord,
  validateProjectionChildKind,
  validateSingleLineText,
  validateStyleKeys,
} from "./projection/adapter-projection-boundary.js";
export { snapshotCanvasAtom } from "./projection/atom-projection-snapshot.js";
export type { CanvasAtomProjectionSnapshotHooks } from "./projection/atom-projection-snapshot.js";
export {
  freezeAtomVectorVisual,
  freezeAtomVisual,
} from "./projection/atom-visual-snapshot.js";
export type { CanvasAtomVisualSnapshotHooks } from "./projection/atom-visual-snapshot.js";
export { freezeBlockGridGeometry } from "./projection/block-grid-snapshot.js";
export { assertCanvasPlainDataGraph } from "./projection/boundary-budget.js";
export { snapshotInteractionPayload } from "./projection/interaction-payload-snapshot.js";
export {
  composeCanvasDocumentProjection,
  createCanvasProjectionCapabilities,
} from "./projection/document-projection.js";
export type {
  CanvasDocumentProjection,
  CanvasProjectionUnit,
} from "./projection/document-projection.js";
export {
  freezeBlockParagraphStyle,
  freezeBoxStyle,
  freezeChromeStyle,
  freezeGlyphStyle,
  freezeInlineFormattingContext,
  freezeTextStyle,
  freezeTransientTextStyle,
  validateInlineChromeGeometry,
  validateProjectionVisibility,
} from "./projection/projection-style-snapshot.js";
export type {
  CanvasActivationCommandPayload,
  CanvasAtom,
  CanvasAtomGridVisual,
  CanvasAtomInteractionStyle,
  CanvasAtomResizeConfig,
  CanvasAtomResizeHandle,
  CanvasAtomResizePayload,
  CanvasAtomVisual,
  CanvasBlock,
  CanvasBlockChild,
  CanvasBlockContainer,
  CanvasBlockContainerChild,
  CanvasBlockFloat,
  CanvasBlockGrid,
  CanvasBlockGridCell,
  CanvasBlockGridCellChromeStyle,
  CanvasBlockGridColumnSizing,
  CanvasBlockGridControlAxis,
  CanvasBlockGridControlsConfig,
  CanvasBlockGridControlsPayload,
  CanvasBlockGridInteractionStyle,
  CanvasBlockGridResizeAxis,
  CanvasBlockGridResizeConfig,
  CanvasBlockGridResizePayload,
  CanvasBlockGridSelectionPayload,
  CanvasDomOverlayDescriptor,
  CanvasInlineChild,
  CanvasInlineChromeGeometry,
  CanvasInlineContainer,
  CanvasInlineContentStyle,
  CanvasInlineDecoration,
  CanvasInlineDecorations,
  CanvasInlineFormattingContext,
  CanvasInteraction,
  CanvasMarker,
  CanvasMarkerVisual,
  CanvasNodeBoundaryAnchor,
  CanvasNodeEditingMode,
  CanvasProjectionCapabilities,
  CanvasProjectionNode,
  CanvasProjectionVisibility,
  CanvasTextRun,
  CanvasVectorPathCommand,
  CanvasVectorPrimitive,
} from "./projection/types.js";
export type { LayoutPoint, LayoutRect } from "./shared/geometry.js";
export {
  inlineCaretMutationDomain,
  isInlineCaretAction,
  isPresentationInlineCaretAction,
  resolveInlineCaretActionAtOffset,
  resolveInlineOwnerPointerIntent,
  canComposeInlineOwnerRange,
  isWholeOwnerSelectionTarget,
  resolveInlineShellDeletion,
} from "./shared/inline-caret.js";
export type {
  InlineCaretAction,
  InlineCaretPartPolicy,
  InlineOwnerNavigationRequest,
  InlineOwnerPointerIntent,
  InlineShellDeletion,
} from "./shared/inline-caret.js";
export {
  adjacentInlineCaretStop,
  extendedGraphemeBoundaries,
  groupInlineCaretStops,
  isInlineCaretGraphemeBoundary,
  isInlineCaretSpanGraphemeAligned,
  isInlineCaretStopAddressCurrent,
  nearestInlineCaretOccurrence,
  sideOwnedByGrapheme,
} from "./shared/inline-caret-stops.js";
export type {
  InlineCaretAffinity,
  InlineCaretPartSnapshot,
  InlineCaretStopGeometry,
  InlineCaretStopGroup,
  InlineCaretVisualStop,
} from "./shared/inline-caret-stops.js";
export {
  inlineOwnerArrowNavigationRequest,
  inlineOwnerOutwardSides,
  resolveInlineOwnerArrow,
} from "./shared/inline-owner-navigation.js";
export type {
  InlineOwnerArrowContext,
  InlineOwnerArrowInput,
  InlineOwnerArrowOutcome,
  InlineOwnerArrowOwner,
  InlineOwnerContentCaret,
  InlineOwnerEdgeAction,
  InlineOwnerLogicalEdge,
  InlineOwnerOutwardSides,
  InlineOwnerProposedMove,
} from "./shared/inline-owner-navigation.js";
export { classifyInlineCaretKey } from "./shared/inline-caret-keys.js";
export type {
  InlineCaretKeyDecision,
  InlineCaretKeyInput,
  InlineCaretKeyState,
} from "./shared/inline-caret-keys.js";
export {
  snapshotReadonlyMap,
  snapshotReadonlySet,
} from "./shared/runtime-readonly-collections.js";
export { encodeStableIdentity } from "./shared/stable-identity.js";
export type { StableIdentityValue } from "./shared/stable-identity.js";
export {
  canvasColorTokenToRenderColor as parseCanvasColor,
  normalizeCanvasColorToken,
} from "./style/color-token.js";
export { findCssTopLevel, splitCssTopLevel } from "./style/css-scanner.js";
export {
  parseCanvasAbsoluteLength,
  parseCanvasTextShadows,
} from "./style/css-values.js";
export type {
  CanvasBlockParagraphStyle,
  CanvasBoxShadow,
  CanvasBoxStyle,
  CanvasChromeStyle,
  CanvasTextLineMark,
  CanvasCornerRadii,
  CanvasGlyphStyle,
  CanvasPaint,
  CanvasStroke,
  CanvasTextStyle,
  CanvasTransientTextStyle,
} from "./style/types.js";

export {
  resolveAtomResizeDimensions,
  atomResizeCursor,
} from "./shared/atom-resize.js";
export type {
  AtomResizeDirection,
  AtomResizeLimits,
} from "./shared/atom-resize.js";

// fragmentation
export { fragmentCanvasFlow } from "./fragmentation/fragmentation-engine.js";
export { fragmentCanvasLinearFlow } from "./fragmentation/linear-flow-fragmentation.js";
export type {
  CanvasFragmentBreakPolicy,
  CanvasFragmentainerSpec,
  CanvasFragmentationDiagnostic,
  CanvasLinearFlowFragmentationArtifact,
  CanvasLinearFlowFragmentationInput,
  CanvasLinearFlowFragmenter,
} from "./fragmentation/types.js";

// layout
export {
  atomVisualParagraphs,
  layoutAtomVisualIntrinsic,
  layoutPlainAtomIntrinsic,
} from "./layout/atom-visual-intrinsic-layout.js";
export type { AtomVisualTextIntrinsicLayout } from "./layout/atom-visual-intrinsic-layout.js";
export {
  canvasBlockHorizontalInsets,
  createBlockBoxGeometry,
  intrinsicBlockContentHeight,
  resizeBlockBoxGeometry,
  resolveCanvasBlockBoxStyle,
} from "./layout/block-box.js";
export {
  layoutUnpositionedBlockGrid,
  relayoutUnpositionedBlockGrid,
} from "./layout/block-grid-layout.js";
export {
  editableBlocksInBlocks,
  editableBlocksInLayout,
  equalGridCellPaths,
  findBlockInLayout,
  gridCellForBlockKey,
  gridCellForSourceKey,
  gridCellPathForBlockKey,
  gridCellPathForSourceKey,
  outerGridCellForBlockKey,
} from "./layout/block-tree.js";
export type { BlockGridCellPath } from "./layout/block-tree.js";
export {
  adjacentGridCell,
  adjustGridSelectionFocus,
  gridCornerCells,
  resolveGridRangeNormalization,
  resolvePointerExtensionBase,
} from "./layout/grid-selection.js";
export type {
  GridRangeNormalization,
  GridSelectionCell,
  GridSelectionCellPair,
  GridSelectionDirection,
  GridSelectionScope,
} from "./layout/grid-selection.js";
export {
  blockForKey,
  blockIndexAtOrBeforeY,
  blocksInVerticalRange,
  createBlockFlowIndex,
} from "./layout/flow-index.js";
export {
  mergeParagraphTextStyle,
  normalizeParagraphLineHeight,
  paragraphResourceFingerprint,
  resolveInlineTextStyle,
  resolveParagraphTypography,
} from "./layout/graphics-text-style.js";
export { hitTestLayout } from "./layout/hit-test.js";
export type { LayoutHit } from "./layout/hit-test.js";
export {
  hasInlineDecorationCaretRunAtOffset,
  resolveInlineDecorationCaretRun,
  resolveInlineDecorationCaretStop,
} from "./layout/inline-decoration-caret.js";
export {
  affinityForHitLine,
  caretOccurrenceForOffset,
  caretRectForOffset,
  resolveLineForOffset,
} from "./layout/offset-geometry.js";
export {
  createParagraphIntrinsicLayoutFromArtifact,
  prepareParagraphIntrinsicLayout,
} from "./layout/paragraph-intrinsic-layout.js";
export type {
  ParagraphFormattingContextAddress,
  ParagraphIntrinsicLayout,
  ParagraphIntrinsicProvider,
  ParagraphLayoutBand,
} from "./layout/paragraph-intrinsic-layout.js";
export { resizeAffordancesAtPoint } from "./layout/resize-affordance-index.js";
export {
  composeCanvasFlowLayout,
  layoutBlockParagraph,
  layoutCanvasProjectionUnit,
} from "./layout/projection-layout.js";
export type { CanvasFlowLayoutUnit } from "./layout/projection-layout.js";
export { stackBlocks } from "./layout/stack-blocks.js";
export { translateBlockLayout } from "./layout/translate-layout.js";
export { DEFAULT_CANVAS_BLOCK_GAP_LINE_FRACTION } from "./layout/types.js";
export type {
  BlockGridLayout,
  BlockAtomLayout,
  BlockAtomRun,
  BlockGridCellLayout,
  BlockInlineFormattingRun,
  BlockLayout,
  BlockNodeSelectionRun,
  BlockSourceRange,
  BlockTextRun,
  CanvasInlineCaretStop,
  CaretAffinity,
  DocumentLayout,
  FlowLayoutArtifact,
  LayoutOptions,
  UnpositionedBlock,
  UnpositionedBlockGridLayout,
} from "./layout/types.js";

export { emptyParagraphFormattingContextRect } from "./layout/inline-formatting-geometry.js";

export {
  atomResizeHandleRects,
  atomResizePreviewRect,
} from "./layout/atom-resize-geometry.js";

// composition
export type {
  CanvasDocumentComposeCandidate,
  CanvasDocumentComposeContext,
  CanvasDocumentComposeDiagnostic,
  CanvasDocumentComposeInput,
  CanvasDocumentSource,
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
} from "./composition/types.js";

// scene
export {
  canvasScenePlacementAddressKey,
  createCanvasSceneModel,
} from "./scene/model.js";
export { validateCanvasPlacementPlan } from "./scene/placement-plan-validation.js";
export { assertCanvasSceneInvariantsForTest } from "./scene/invariants.js";
export {
  preferredVisualPlacementForSceneCaretOccurrence,
  preferredVisualPlacementForSceneSourcePoint,
  sourcePointForSceneTargetPoint,
  visualPlacementsForSceneSourcePoint,
  visualPlacementsForSceneCaretOccurrence,
} from "./scene/source-map.js";
export type {
  CanvasSceneLogicalSourcePoint,
  CanvasSceneCaretSource,
} from "./scene/source-map.js";
export type {
  CanvasSceneModel,
  CanvasScenePlacement,
  CanvasScenePlacementAddress,
  CanvasSceneStoryLayout,
  CanvasSceneSourceOccurrence,
  CanvasSceneTarget,
} from "./scene/types.js";

// paint
export {
  canvasBlockDamageForBlockChange,
  canvasBlockPaintBoundsForBlock,
  canvasBlocksIntersectingPaintRect,
  canvasFlowPaintBounds,
} from "./paint/block-paint-bounds.js";
export {
  canvasChromePaintBounds,
  compileCanvasChromePaintOperations,
} from "./paint/chrome.js";
export type {
  CanvasChromePaintOperation,
  CanvasChromePaintPhase,
} from "./paint/chrome.js";
export {
  compileCanvasPrimitiveDisplayList,
  compileCanvasTargetBackground,
} from "./paint/compile-display-list.js";
export {
  materializeDevicePixelAlignedFillRect,
  materializeDevicePixelAlignedStrokePath,
  materializeDevicePixelAlignedStrokeRect,
} from "./paint/device-pixel-alignment.js";
export type {
  CanvasDisplayListInput,
  CanvasPaintInteractionState,
  CanvasSelectionSegment,
  CanvasTransientRangeOverlaySnapshot,
} from "./paint/display-list-input.js";
export { markerVisualRect } from "./paint/marker-visual.js";
export {
  paragraphRasterDamageForBlockChange,
  paragraphRasterPaintBoundsForBlock,
} from "./paint/paragraph-paint-bounds.js";
export {
  compileParagraphRasterDisplayList,
  paragraphRasterDisplayCommandBounds,
  paragraphRasterRectsIntersect,
} from "./paint/paragraph-raster-display-list.js";
export type {
  ParagraphRasterAtomTextOverlay,
  ParagraphRasterCompileOptions,
  ParagraphRasterDisplayCommand,
  ParagraphRasterDisplayList,
} from "./paint/paragraph-raster-display-list.js";
export {
  selectionHighlightRects,
  textRangeChromeRects,
} from "./paint/selection-geometry.js";
export { compileCanvasTargetDisplayList } from "./paint/target-display-list.js";
export type {
  CanvasNonTextDisplayCommand,
  CanvasPrimitiveDisplayList,
  CanvasTargetBackgroundDisplayCommand,
  CanvasTargetDisplayList,
  CanvasTargetDisplayOrigin,
} from "./paint/target-display-list.js";
export {
  canvasVectorPaintBounds,
  compileCanvasVectorPaintOperations,
} from "./paint/vector.js";
export type { CanvasVectorPaintOperation } from "./paint/vector.js";
export { INLINE_VALUE_EDGE_PART_ID } from "./shared/inline-caret.js";
