import type { LexicalNode } from "lexical";
import type {
  CanvasChromeStyle,
  CanvasInlineDecorations,
  CanvasTextStyle,
} from "@soeditor/render-kernel";

/** Additive presentation; never replaces a node's adapter, content or source map. */
export interface CanvasInlinePresentation {
  readonly decorations?: CanvasInlineDecorations;
  /** Text runs retain explicit source styles; decoration lines are combined. */
  readonly textStyle?: CanvasTextStyle;
  /** Optional additive paint-only chrome (e.g. border) for non-text atoms & inline/block owners. */
  readonly chromeStyle?: CanvasChromeStyle;
  /**
   * Hide an atom, inline owner or block from layout, paint and hit-testing
   * while it stays source-backed (for example deleted content in a clean view).
   * Text runs ignore it.
   */
  readonly visibility?: "visible" | "hidden";
}

export interface CanvasInlinePresentationSource {
  readonly id: string;
  /** Called in the projected immutable EditorState's read scope. */
  $read(node: LexicalNode): CanvasInlinePresentation | undefined;
  /** Presentation-only changes invalidate layout without writing an EditorState. */
  subscribe(listener: () => void): () => void;
}
