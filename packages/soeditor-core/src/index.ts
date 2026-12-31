/**
 * @soeditor/core — Lexical + Surface lifecycle microkernel.
 *
 * Lexical owns document semantics. Concrete DOM/Canvas runtimes live in their
 * dedicated Surface packages and acquire one editor-owned Surface lease here.
 */
export { createEditor } from "./editor/create-editor.js";
export {
  blurEditorSurface,
  focusEditorSurface,
  getEditorSurfaceSource,
  getSurfaceCompositionSource,
  hasMountedEditorSurface,
  isEditorComposing,
  SoeditorExtension,
  SurfaceBridgeExtension,
} from "./editor/soeditor-extension.js";
export {
  SOEDITOR_FLOW_BLOCK_GAP_CSS_VARIABLE,
  SOEDITOR_LINE_HEIGHT_CSS_VARIABLE,
  SurfaceDisposedError,
} from "./surface/types.js";
export type {
  CreateEditorOptions,
  EditorSurface,
  SurfaceDiagnostic,
  SurfaceFailureStage,
} from "./surface/types.js";
export type {
  EditorSurfaceSnapshot,
  EditorSurfaceSource,
} from "./surface/surface-source.js";
export type {
  SurfaceCompositionPoint,
  SurfaceCompositionRange,
  SurfaceCompositionSnapshot,
  SurfaceCompositionSource,
  SurfaceCompositionStorage,
} from "./surface/composition-source.js";
