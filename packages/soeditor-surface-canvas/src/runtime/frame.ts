import type { EditorState } from "lexical";

import type { DocumentLayout } from "@soeditor/render-kernel";

export interface CanvasFrameGeometry {
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  /** Scrollable painted width in CSS pixels (after zoom). */
  readonly canvasWidth: number;
  /** Scrollable painted height in CSS pixels (after zoom). */
  readonly canvasHeight: number;
  readonly contentWidth: number;
  readonly zoom: number;
  readonly dpr: number;
  readonly padding: number;
  readonly lineHeight: number;
}

/** Internal atomic snapshot consumed by paint and every interactive hit-test. */
export interface AcceptedCanvasFrame {
  readonly sequence: number;
  readonly editorState: EditorState;
  readonly geometryRevision: number;
  readonly adapterRevision: number;
  readonly geometry: CanvasFrameGeometry;
  readonly formalLayout: DocumentLayout;
  readonly presentedLayout: DocumentLayout;
}
