import type { LayoutRect } from "@soeditor/render-kernel";

export interface CanvasNativeTextEditEvent {
  readonly inputType: string;
  readonly data: string | null;
  /** Normalized event text, falling back to the backend transient buffer. */
  readonly text: string;
  readonly isComposing: boolean;
  preventDefault(): void;
}

export interface CanvasNativeCompositionEvent {
  readonly text: string;
  preventDefault(): void;
}

interface CanvasNativeTextInputHandlers {
  readonly beforeInput: (event: CanvasNativeTextEditEvent) => void;
  readonly input: (event: CanvasNativeTextEditEvent) => void;
  readonly compositionStart: (event: CanvasNativeCompositionEvent) => void;
  readonly compositionUpdate: (event: CanvasNativeCompositionEvent) => void;
  readonly compositionEnd: (event: CanvasNativeCompositionEvent) => void;
  readonly copy: (event: ClipboardEvent) => void;
  readonly cut: (event: ClipboardEvent) => void;
  readonly paste: (event: ClipboardEvent) => void;
}

export interface CanvasTextInputGeometrySnapshot {
  /** Zoomed CSS coordinates in the Canvas scroll document. */
  readonly caretHostCssRect: LayoutRect;
  /** Viewport-client CSS coordinates; device-pixel ratio is never applied. */
  readonly caretClientCssRect: LayoutRect;
  /** Client bounds of the Canvas scrollport content box. */
  readonly controlClientRect: LayoutRect;
  /** Current text-service selection bounds in client CSS coordinates. */
  readonly selectionClientRect: LayoutRect;
}

/**
 * Platform input adapter owned by one Canvas Surface.
 *
 * It owns native resources, event normalization, transient native buffer,
 * focus, and geometry publication. It never owns Lexical state, composition
 * receipts, or durable selection.
 */
export interface CanvasNativeTextInputBackend {
  readonly kind: "textarea-proxy";
  readonly focusTarget: HTMLElement;
  readonly ownedNodes: readonly Node[];
  bind(handlers: CanvasNativeTextInputHandlers): () => void;
  focus(options?: FocusOptions): void;
  blur(): void;
  resetTransientText(): void;
  updateGeometry(snapshot: CanvasTextInputGeometrySnapshot | null): void;
  dispose(): void;
}
