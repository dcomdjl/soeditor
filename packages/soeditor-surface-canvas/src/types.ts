import type {
  CanvasGraphicsProvider,
  GraphicsColor,
  ParagraphStyleSpec,
  TextStyleSpec,
  VectorTargetRenderer,
} from "@soeditor/render-kernel";
import type {
  EditorSurface,
  SurfaceDiagnostic as CoreSurfaceDiagnostic,
} from "@soeditor/core/surface";

import type { CanvasViewRaster } from "./extension/inline-interaction.js";
import type { CanvasImageLoader } from "./runtime/image-cache.js";

export interface CanvasAttachTarget {
  readonly mode: "canvas";
  readonly container: HTMLElement;
  readonly options: CanvasAttachOptions;
}

export interface CanvasSurfaceTextStyle extends TextStyleSpec {
  readonly color: GraphicsColor;
  readonly heightMultiplier: number;
}

export interface CanvasAttachOptions {
  readonly graphicsProvider: CanvasGraphicsProvider;
  readonly textStyle: CanvasSurfaceTextStyle;
  readonly paragraphStyle?: ParagraphStyleSpec;
  readonly imageLoader?: CanvasImageLoader;
  readonly onImageReleaseError?: (error: unknown) => void;
  /** Observes terminal and recoverable failures. On terminal failure the
   * session lease is released after cleanup, before this callback. */
  readonly onError?: (error: unknown) => void;
  readonly width?: number;
  readonly height?: number;
  readonly zoom?: number;
  readonly padding?: number;
  readonly blockGap?: number;
  readonly background?: string;
  /** Mounted backings plus shared scratch and transfer buffers, default 256 MiB. */
  readonly maxActiveRasterBytes?: number;
}

export interface CanvasSurface extends EditorSurface {
  readonly kind: "canvas";
  getDiagnostics(): readonly CanvasSurfaceDiagnostic[];
  /** All composer targets in plan order at unzoomed CSS sizes. Rejects continuous flow, drafts, stale frames and incomplete or degraded content. */
  captureTargets(): Promise<
    readonly (CanvasViewRaster & { readonly targetId: string })[]
  >;
  /** Paint all clean, unscaled composer targets synchronously, borrowing only the current frame. */
  readonly renderTargets: VectorTargetRenderer;
  setZoom(zoom: number): void;
  getZoom(): number;
  getScrollOffset(): Readonly<{ x: number; y: number }>;
  setScrollOffset(offset: Readonly<{ x: number; y: number }>): void;
  getCapabilities(): CanvasSurfaceCapabilities;
  refresh(): void;
}

export type CanvasSurfaceFailureStage =
  | "attach"
  | "ownership"
  | "projection"
  | "layout"
  | "composition"
  | "paint"
  | "interaction"
  | "resource"
  | "overlay"
  | "unknown";

export type CanvasSurfaceFailureDiagnosticCode =
  | "SURFACE_ATTACH_FAILED"
  | "SURFACE_OWNERSHIP_LOST"
  | "SURFACE_RENDER_FAILED"
  | "SURFACE_INTERACTION_FAILED"
  | "SURFACE_RESOURCE_FAILED"
  | "SURFACE_OVERLAY_FAILED"
  | "SURFACE_INTERNAL_FAILED"
  | "CANVAS_RASTER_BUDGET_EXCEEDED"
  | "INVALID_CANVAS_ADAPTER_PROJECTION"
  | "INVALID_CANVAS_DOCUMENT_COMPOSITION"
  | "UNSUPPORTED_CANVAS_NODE"
  | "UNSUPPORTED_CANVAS_TEXT_STYLE";

/** Canvas-owned diagnostic schema layered over Core's lifecycle envelope. */
export interface CanvasSurfaceDiagnostic extends CoreSurfaceDiagnostic {
  readonly code:
    | "DEGRADED_TEXT"
    | "UNSUPPORTED_NODE"
    | "COMPOSER_DIAGNOSTIC"
    | "PRESENTATION_FAILED"
    | "SURFACE_FAILED";
  readonly outputIntegrity?: "complete" | "degraded" | "incomplete";
  readonly nodeType?: string;
  readonly nodeKey?: string;
  readonly adapterId?: string;
  readonly composerId?: string;
  readonly ownerKey?: string;
}

export interface CanvasSurfaceCapabilities {
  readonly semanticAccessibility: "unsupported-use-dom-surface";
  readonly editing: "editable" | "partial" | "readonly";
  readonly ime: "text" | "partial" | "unsupported";
  readonly imePlatformValidation: "unverified";
  readonly unsupportedNodeTypes: readonly string[];
  readonly readonlyNodeTypes: readonly string[];
  readonly imeUnsupportedNodeTypes: readonly string[];
}
