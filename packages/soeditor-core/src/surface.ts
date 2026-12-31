export { mountEditorSurface } from "./surface/runtime-mount.js";
export type {
  MountedEditorSurface,
  SurfaceMountDescriptor,
  SurfaceRuntimeFactory,
} from "./surface/runtime-mount.js";
export type {
  SurfaceCompositionActivity,
  SurfaceCompositionPoint,
  SurfaceCompositionPublisher,
  SurfaceCompositionRange,
  SurfaceCompositionSnapshot,
  SurfaceCompositionSource,
  SurfaceCompositionStorage,
} from "./surface/composition-source.js";
export type {
  EditorSurfaceSnapshot,
  EditorSurfaceSource,
} from "./surface/surface-source.js";
export {
  createManagedSurfaceFailure,
  ManagedSurfaceFailure,
  managedSurfaceDiagnostic,
} from "./surface/failure.js";
export type {
  SurfaceFailureDiagnosticCode,
  SurfaceFailureOptions,
} from "./surface/failure.js";
export { createSurfaceLifecycle } from "./surface/lifecycle.js";
export type {
  SurfaceLifecycle,
  SurfaceLifecycleOptions,
  SurfaceLifecycleState,
} from "./surface/lifecycle.js";
export { observeSurfaceOwnershipChain } from "./surface/observe-ownership.js";
export type {
  EditorSurface,
  SurfaceDiagnostic,
  SurfaceFailureStage,
} from "./surface/types.js";
export {
  SOEDITOR_FLOW_BLOCK_GAP_CSS_VARIABLE,
  SOEDITOR_LINE_HEIGHT_CSS_VARIABLE,
  SurfaceDisposedError,
} from "./surface/types.js";
export { registerEditorRootCssVariables } from "./surface/editor-root-css-variables.js";
export {
  blurEditorSurface,
  focusEditorSurface,
  getEditorSurfaceSource,
  getSurfaceCompositionSource,
  hasMountedEditorSurface,
  isEditorComposing,
} from "./editor/soeditor-extension.js";
export type { EditorRootCssVariables } from "./surface/editor-root-css-variables.js";
export {
  $applyInlineCaretAction,
  $getAdjacentInlineCaretNode,
  $resolveInlineCaretActionPoint,
  INLINE_CARET_BOUNDARY_UPDATE_TAG,
} from "./editor/inline-caret-selection.js";
export type {
  InlineCaretSelectionAction,
  InlineCaretSelectionPoint,
  InlineCaretSelectionTarget,
} from "./editor/inline-caret-selection.js";
export { installExceptionSafeEditorDisposeBridge } from "./editor/editor-dispose-bridge.js";
