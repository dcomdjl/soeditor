import type { AnyLexicalExtensionArgument } from "@lexical/extension";
import type { InitialEditorConfig } from "lexical";

/** Convenience builder options. Canonical composition uses Lexical extensions. */
export interface CreateEditorOptions extends InitialEditorConfig {
  readonly extensions?: readonly AnyLexicalExtensionArgument[];
}

/** Surface-neutral lifecycle/diagnostic contract shared by concrete packages. */
export interface EditorSurface {
  readonly kind: "canvas" | "dom";
  readonly ready: Promise<void>;
  readonly closed: Promise<void>;
  focus(): void;
  blur(): void;
  getDiagnostics(): readonly SurfaceDiagnostic[];
  dispose(): void;
}

/**
 * Host-owned inherited flow rhythm token shared by DOM/Canvas presentation.
 * Concrete Surfaces decide how their own logical value is materialized.
 */
export const SOEDITOR_FLOW_BLOCK_GAP_CSS_VARIABLE = "--soeditor-flow-block-gap";

/**
 * Host-owned inherited unitless line-height multiplier shared by DOM/Canvas
 * presentation (the Canvas `textStyle.heightMultiplier`). The DOM Surface
 * resolves every flow element's line-height from it and rounds it to whole
 * pixels, as SkParagraph rounds every line advance.
 */
export const SOEDITOR_LINE_HEIGHT_CSS_VARIABLE = "--soeditor-line-height";

/**
 * Surface-owned failure stage identifier. Core deliberately does not
 * enumerate concrete render-pipeline stages.
 */
export type SurfaceFailureStage = string;

export interface SurfaceDiagnostic {
  /** Surface-owned stable diagnostic code. */
  readonly code: string;
  readonly message: string;
  readonly diagnosticCode?: string;
  readonly stage?: SurfaceFailureStage;
  readonly property?: string;
  readonly capability?: string;
  /** Surface-specific safe metadata kept opaque by the lifecycle kernel. */
  readonly details?: Readonly<Record<string, string>>;
}

export class SurfaceDisposedError extends Error {
  constructor(message = "The editor surface has been disposed") {
    super(message);
    this.name = "SurfaceDisposedError";
  }
}
